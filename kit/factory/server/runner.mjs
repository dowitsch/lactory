// Foreman runner: keeps ONE headless Claude Code session alive (claude -p, stream-json in/out)
// and connects it to the dashboard: prompts in, chat/reports out, permissions + questions via the UI.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { ROOT, STATE, appendEvent as appendEventRaw, readJSON, writeJSON, config, avengerHolds, AVENGERS } from '../lib/store.mjs';
import { project, prompt } from '../lib/project.mjs';
import { allowedModel, withModelWall } from '../lib/models.mjs';
import { noteLimit } from '../lib/usage-limit.mjs';

/**
 * One headless Claude Code session. Several can run side by side:
 *   name 'foreman' (the team lead, state/runner.json) and 'product' (backlog chat, state/runner-product.json).
 * Events carry `lane` so the console shows each conversation separately.
 */
export function createRunner({ port, onChange, name = 'foreman', appendSystemPrompt = '', extraArgs = [], cwd = ROOT, prepare = null, env = {}, mcpServers = null, held = name === AVENGERS ? null : () => avengerHolds(name) }) {
  const FILE = path.join(STATE, name === 'foreman' ? 'runner.json' : `runner-${name}.json`);
  const TOKEN = crypto.randomBytes(24).toString('hex');
  const appendEvent = (e) => appendEventRaw({ lane: name, ...e, agent: e.agent === 'foreman' ? name : e.agent });
  const saved = readJSON(FILE, {});
  const r = {
    status: 'stopped', // stopped | idle | busy
    sessionId: saved.sessionId || null,
    // ctx + idleSince survive a console restart: else the chat lanes' 'idle ≥ 20 min & ctx ≥ 120k → fresh session' rule sees
    // ctx 0 and resumes a huge session (foli 2026-12-28: product 213k resumed after a restart)
    ctx: saved.sessionId ? saved.ctx || 0 : 0,
    idleSince: saved.idleSince || 0,
    costBase: saved.cost || 0, // cost of earlier processes
    costProc: 0, // running total of the current process
    queue: [],
    proc: null,
    turnStarted: 0,
    live: null, // what the foreman is doing right now: { phase, label, since, chars }
    steps: [], // CLI-style step list of the current turn
    resumeAt: saved.resumeAt || 0, // usage limit hit → when to continue on our own
    model: allowedModel(saved.model) || null, // 🎛 per-card model (task.model, e.g. sonnet) — overrides config.runner.model for this lane
  };
  let resumeTimer = null;
  const agentOf = new Map(); // Agent tool_use id → subagent type
  const bg = new Map(); // Agent tool_use id → { who, last } — subagents still producing output (also after the foreman's turn ended)
  // 15 min: a builder inside a long Bash call (make ci ~4 min) emits nothing; finished agents are dropped at once via task-notification below.
  // The stream does not always echo the <task-notification> (lane B 2026-12-21: a finished junior kept the lane "working" 15 min).
  // Fallback: once an entry is silent > 90 s, look for its completed notification in the session transcript (checked ≤ every 30 s).
  const transcript = () => r.sessionId && path.join(os.homedir(), '.claude', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'), `${r.sessionId}.jsonl`);
  const finishedInTranscript = (id, b) => {
    if (Date.now() - b.last < 90_000 || Date.now() - (b.checked || 0) < 30_000) return false;
    b.checked = Date.now();
    try {
      const f = transcript(); const fd = fs.openSync(f, 'r'); const size = fs.fstatSync(fd).size; const len = Math.min(size, 4_000_000);
      const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, size - len); fs.closeSync(fd);
      return new RegExp(`<tool-use-id>${id}</tool-use-id>(?:\\\\n|\\s)*<output-file>[^<]*</output-file>(?:\\\\n|\\s)*<status>(?!running)`).test(buf.toString('utf8'));
    } catch { return false; }
  };
  const bgActive = () => {
    for (const [id, b] of bg) if (Date.now() - b.last >= 15 * 60_000 || finishedInTranscript(id, b)) bg.delete(id);
    return [...bg.entries()].map(([id, b]) => ({ id, who: b.who, last: b.last }));
  };
  let shuttingDown = false;
  for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { shuttingDown = true; setTimeout(() => process.exit(0), 300); });
  // (each runner registers its own once-listener; the first to fire exits after all have flagged)
  const pending = new Map(); // permission requests waiting for the human
  const answered = new Map(); // key → decision (30 s grace for bridge retries)

  const persist = () => writeJSON(FILE, { sessionId: r.sessionId, ctx: r.ctx || 0, idleSince: r.idleSince || 0, cost: r.costBase + r.costProc, busy: r.status === 'busy', resumeAt: r.resumeAt, model: r.model });

  // ---------- subscription usage limit: wait for the reset, then continue unattended ----------
  const LIMIT = /usage limit|limit reached|hit your limit|rate.?limit|out of (extra )?usage|429/i;
  function resetTime(text) {
    const epoch = text.match(/\|(\d{10})\b/); // legacy "Claude AI usage limit reached|1734567890"
    if (epoch) return Number(epoch[1]) * 1000;
    const m = text.match(/resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*\(([^)]+)\))?/i);
    if (!m) return 0;
    let h = Number(m[1]) % 12;
    if (m[3]?.toLowerCase() === 'pm') h += 12;
    if (!m[3]) h = Number(m[1]);
    const min = Number(m[2] || 0);
    // Find the next instant whose wall clock in that zone matches h:min.
    const tz = m[4] && m[4].includes('/') ? m[4] : undefined;
    const now = Date.now();
    for (let t = Math.ceil(now / 60000) * 60000; t < now + 26 * 3600e3; t += 60000) {
      const parts = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz }).format(t);
      if (parts === `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`) return t;
    }
    return 0;
  }
  // Who resumes first after a usage limit: config limitResumeDelayMin { lane: minutes } lets other lanes start later, so the
  // priority lane gets the fresh budget. Added where the limit is hit, not on a console restart.
  const resumeDelay = () => Math.max(0, Number(config().limitResumeDelayMin?.[name]) || 0) * 60e3;
  function scheduleResume(at) {
    clearTimeout(resumeTimer);
    r.resumeAt = at;
    persist();
    if (!at) return;
    resumeTimer = setTimeout(() => {
      r.resumeAt = 0;
      appendEvent({ type: 'runner', agent: 'foreman', action: 'resume', detail: 'usage limit reset → continuing' });
      const RESUME = 'Your usage limit has reset. Continue exactly where you stopped before the limit hit. If you were waiting on the human, keep waiting.';
      if (!r.queue.includes(RESUME)) r.queue.unshift(RESUME); // a failed retry must not pile up copies (janitor got ~70 on 2026-12-22)
      if (!r.proc) start(); else flush();
      changed();
    }, Math.max(1000, at - Date.now()));
  }
  if (r.resumeAt) scheduleResume(r.resumeAt); // survive console restarts
  const base = (f) => String(f || '').split('/').pop();
  const label = (name, input = {}) => {
    switch (name) {
      case 'Bash': return input.description || String(input.command || '').slice(0, 80);
      case 'Read': return `Read ${base(input.file_path)}`;
      case 'Write': return `Write ${base(input.file_path)}`;
      case 'Edit': case 'MultiEdit': return `Edit ${base(input.file_path)}`;
      case 'Grep': return `Search "${String(input.pattern || '').slice(0, 40)}"`;
      case 'Glob': return `Find ${input.pattern || ''}`;
      case 'Agent': case 'Task': return `→ ${input.subagent_type || 'agent'}: ${input.description || ''}`;
      case 'TodoWrite': return 'Update plan';
      case 'Skill': return `Skill ${input.skill || ''}`;
      case 'WebFetch': return `Fetch ${input.url || ''}`;
      case 'AskUserQuestion': return 'Asking you a question';
      default: return name?.startsWith('mcp__') ? name.split('__').slice(1).join(' › ') : name;
    }
  };
  const setLive = (phase, text) => { r.live = { phase, label: text, since: Date.now(), chars: 0 }; };
  // Partial JSON of a tool input: pull out the most telling field early.
  const peek = (json) => (json.match(/"(?:file_path|description|command|pattern|subagent_type)"\s*:\s*"([^"]{1,80})/) || [])[1];
  const changed = () => onChange?.();

  function start() {
    if (r.proc) return;
    if (held?.()) { changed(); return; } // 🦸 Avenger mode: messages wait in the queue until normal mode
    try { prepare?.(); } catch (e) { appendEvent({ type: 'runner', agent: 'foreman', action: 'exit', detail: `prepare failed: ${e.message}` }); }
    const cfg = config().runner || {};
    const mcp = {
      mcpServers: {
        factory: {
          command: process.execPath,
          args: [path.join(ROOT, 'factory/runner/permission-mcp.mjs')],
          env: { FACTORY_URL: `http://127.0.0.1:${port}`, FACTORY_TOKEN: TOKEN },
        },
      },
    };
    // Always a 0600 file, never JSON on the command line: every `ps` showed FACTORY_TOKEN there, and one landed in a session log (2026-12-31).
    const mcpArg = path.join(project.dirs.secrets, `.mcp-${name}.json`);
    fs.mkdirSync(project.dirs.secrets, { recursive: true, mode: 0o700 });
    fs.rmSync(mcpArg, { force: true }); // mode only applies to a new file
    fs.writeFileSync(mcpArg, JSON.stringify({ mcpServers: { ...(mcpServers?.() || {}), ...mcp.mcpServers } }), { mode: 0o600 });
    const args = [
      '-p', '--verbose',
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--include-partial-messages',
      '--permission-mode', cfg.permissionMode || 'default',
      '--permission-prompt-tool', 'mcp__factory__approve',
      '--mcp-config', mcpArg,
      ...extraArgs,
    ];
    const sysPrompt = typeof appendSystemPrompt === 'function' ? appendSystemPrompt() : appendSystemPrompt; // fn = re-read per session (foreman.md edits apply to the next card)
    if (sysPrompt) args.push('--append-system-prompt', sysPrompt);
    if (r.model) args.push('--model', r.model); // 🎛 per-card model (set by the team loop from task.model)
    else if (cfg.model && !extraArgs.includes('--model')) args.push('--model', cfg.model); // a lane's own model (bob, janitor) wins
    if (r.sessionId) args.push('--resume', r.sessionId);

    const bin = process.env.CLAUDE_BIN || (fs.existsSync(path.join(os.homedir(), '.local/bin/claude')) ? path.join(os.homedir(), '.local/bin/claude') : 'claude');
    r.costBase += r.costProc;
    r.costProc = 0;
    const proc = spawn(bin, withModelWall(args), { // 🧱 only the allowed models, enforced by the CLI
      cwd,
      env: { ...process.env, MCP_TOOL_TIMEOUT: String(24 * 3600 * 1000), CLAUDE_PROJECT_DIR: cwd, FACTORY_ROOT: ROOT, FACTORY_ROLE: name, FACTORY_AGENT: name, FACTORY_PORT: String(port), CONSOLE_PORT: String(port), ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    r.proc = proc;
    proc.on('error', (e) => { appendEvent({ type: 'runner', agent: 'foreman', action: 'exit', detail: `cannot start claude: ${e.message}` }); }); // never crash the console
    appendEvent({ type: 'runner', agent: 'foreman', action: 'start', detail: r.sessionId ? `resuming ${r.sessionId.slice(0, 8)}` : 'new session' });

    let buf = '';
    proc.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        try { handle(line); } catch (e) { console.error('runner: bad stream line', e.message); } // never take the console down
      }
    });
    let err = '';
    proc.stderr.on('data', (c) => { err = (err + c).slice(-2000); });
    r.status = 'idle'; // stream-json accepts input right away
    setImmediate(flush);
    proc.on('exit', (code) => {
      const interrupted = (r.status === 'busy' || bgActive().length > 0) && !r.stopRequested;
      r.proc = null;
      r.status = 'stopped';
      r.live = null;
      for (const st of r.steps) if (st.state === 'run') st.state = 'fail';
      for (const p of pending.values()) p.resolve({ behavior: 'deny', message: 'Session stopped.' });
      pending.clear();
      appendEvent({ type: 'runner', agent: 'foreman', action: 'exit', detail: code ? `exited ${code}: ${err.trim().split('\n').pop() || ''}` : 'stopped' });
      r.stopRequested = false;
      bg.clear();
      if (interrupted) {
        writeJSON(FILE, { sessionId: r.sessionId, cost: r.costBase + r.costProc, busy: true, resumeAt: r.resumeAt });
        if (!shuttingDown && !(r.resumeAt > Date.now())) { // claude crashed mid-work → bring it back now
          r.queue.unshift('Your process was interrupted mid-task (background agents were killed too). Check git status for partial work, re-dispatch what is unfinished, and continue.');
          setTimeout(start, 3000);
        }
        changed();
        return;
      }
      persist();
      changed();
      if (LIMIT.test(err) && !r.resumeAt) { const at = resetTime(err); scheduleResume((at ? at + 120e3 : Date.now() + 20 * 60e3) + resumeDelay()); }
      else if (r.queue.length && !(r.resumeAt > Date.now())) setTimeout(start, 1000); // messages waiting → come back
    });
    changed();
  }

  function handle(line) {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.type === 'rate_limit_event') { noteLimit(m.rate_limit_info, name); return; } // 📉 real 5-hour + weekly usage of the account
    if (m.parent_tool_use_id) bg.set(m.parent_tool_use_id, { who: agentOf.get(m.parent_tool_use_id) || 'agent', last: Date.now() });
    // A background agent finished: its <task-notification> names the Agent tool_use id → drop it now (not 2 min later via bgActive's timeout).
    if (!m.parent_tool_use_id && line.includes('task-notification')) {
      for (const [, id, st] of line.matchAll(/<tool-use-id>([^<]+)<\/tool-use-id>[\s\S]*?<status>(\w+)<\/status>/g)) if (st !== 'running') bg.delete(id);
    }
    if (m.type === 'system' && m.subtype === 'init') {
      if (!r.stopRequested) r.sessionId = m.session_id; // emitted at the start of every turn; a process being stopped (newSession) must not restore the old id (7/112 fresh resets resumed the old session, 2026-12-25)
      if (r.status === 'idle') { // a turn we didn't start: a background agent finished and woke the foreman
        r.status = 'busy';
        r.turnStarted = Date.now();
        setLive('thinking', 'Agent reported back → foreman reviewing');
      }
      persist();
    } else if (m.type === 'stream_event') {
      if (m.parent_tool_use_id) return; // subagent streams: their steps come via assistant messages
      const e = m.event || {};
      if (e.type === 'message_start') setLive('thinking', 'Thinking');
      else if (e.type === 'content_block_start') {
        const b = e.content_block || {};
        if (b.type === 'thinking') setLive('thinking', 'Thinking');
        else if (b.type === 'text') setLive('writing', 'Writing');
        else if (b.type === 'tool_use') { setLive('preparing', label(b.name)); r.live.tool = b.name; r.live.json = ''; }
      } else if (e.type === 'content_block_delta' && r.live) {
        const d = e.delta || {};
        const chunk = d.text || d.thinking || d.partial_json || '';
        r.live.chars += chunk.length;
        if (d.partial_json && r.live.tool && (r.live.json ??= '').length < 4000) {
          r.live.json += chunk;
          const hint = peek(r.live.json);
          if (hint) r.live.label = label(r.live.tool, { file_path: hint, description: hint, command: hint, pattern: hint, subagent_type: hint });
        }
      } else return; // other events don't change what we show
    } else if (m.type === 'assistant') {
      const who = m.parent_tool_use_id ? agentOf.get(m.parent_tool_use_id) || 'agent' : 'foreman';
      const u = m.message?.usage; // 🧽 main-session context size (what every next call re-reads)
      if (u && !m.parent_tool_use_id) r.ctx = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
      for (const b of m.message?.content || []) {
        if (b.type === 'text' && b.text.trim() && who === 'foreman') appendEvent({ type: 'chat', role: name, agent: 'foreman', text: b.text });
        if (b.type === 'tool_use') {
          if (b.name === 'Agent' || b.name === 'Task') agentOf.set(b.id, b.input?.subagent_type || 'agent');
          r.steps.push({ id: b.id, ts: Date.now(), who, label: label(b.name, b.input), state: 'run' });
          if (r.steps.length > 60) r.steps.splice(0, r.steps.length - 60);
          if (who === 'foreman') setLive('tool', label(b.name, b.input));
        }
      }
    } else if (m.type === 'user') {
      for (const b of m.message?.content || []) {
        if (b.type !== 'tool_result') continue;
        const step = r.steps.find((x) => x.id === b.tool_use_id);
        if (step) { step.state = b.is_error ? 'fail' : 'done'; step.ms = Date.now() - step.ts; }
        if (!/launched|running in the background|async/i.test(JSON.stringify(b.content || '').slice(0, 400))) bg.delete(b.tool_use_id);
        if (!m.parent_tool_use_id) setLive('thinking', 'Thinking');
      }
    } else if (m.type === 'result') {
      r.live = null;
      r.costProc = m.total_cost_usd || r.costProc;
      appendEvent({
        type: 'turn', agent: 'foreman', status: 'idle',
        text: m.result || '', ok: m.subtype === 'success' && !m.is_error,
        cost: r.costBase + r.costProc, turnCost: m.total_cost_usd, durationMs: m.duration_ms, turns: m.num_turns,
      });
      r.status = 'idle';
      r.idleSince = Date.now();
      const text = String(m.result || '');
      if (LIMIT.test(text) && (m.is_error || /^\s*(claude ai usage limit|you've hit your|you have hit your|[^.\n]{0,30}limit reached)/i.test(text))) { // a real limit error, not the foreman talking about limits
        const at = resetTime(text);
        // Known reset → 2 min after it. Unknown → try again in 20 min (a limited try costs nothing).
        const when = (at ? at + 120e3 : Date.now() + 20 * 60e3) + resumeDelay();
        appendEvent({ type: 'runner', agent: 'foreman', action: 'limit', detail: `usage limit hit → auto-continue at ${new Date(when).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', timeZone: project.tz })}` });
        scheduleResume(when);
      }
      persist();
      flush();
    }
    changed();
  }

  function flush() {
    if (!r.proc || r.status !== 'idle' || !r.queue.length) return;
    if (r.resumeAt > Date.now()) return; // limited: messages wait for the reset
    if (held?.()) return; // 🦸 Avenger mode
    const text = r.queue.shift();
    r.status = 'busy';
    r.turnStarted = Date.now();
    r.steps = [];
    setLive('thinking', 'Reading your message');
    persist();
    r.proc.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n');
    changed();
  }

  // resuming: the 1.5 s before the resume prompt is queued the runner looks idle → the console tick started a FRESH ux round and
  // threw the resumed session away (2026-12-25 12:50:27: a human request + a sweep finding lost). working stays true meanwhile.
  let resuming = !!(saved.busy && saved.sessionId);
  if (saved.busy && saved.sessionId) {
    setTimeout(() => {
      resuming = false;
      appendEvent({ type: 'runner', agent: 'foreman', action: 'resume', detail: 'console restarted mid-task → continuing' });
      r.queue.push('The factory console restarted while you were working. Any background agents you had running were killed: check git status for their partial work, re-dispatch what is unfinished, and continue exactly where you left off.');
      start();
    }, 1500);
  }

  return {
    TOKEN,
    name,
    snapshot() {
      return {
        status: r.status,
        sessionId: r.sessionId,
        resumeAt: r.resumeAt || 0,
        model: r.model,
        ctx: r.ctx || 0,
        idleSince: r.status !== 'busy' ? r.idleSince || 0 : 0,
        background: bgActive(),
        working: resuming || r.status === 'busy' || bgActive().length > 0,
        queued: r.queue.length,
        held: !!held?.(),
        cost: r.costBase + r.costProc,
        turnStarted: r.status === 'busy' ? r.turnStarted : 0,
        live: r.status === 'busy' ? (pending.size ? { phase: 'waiting', label: 'Waiting for your approval', since: [...pending.values()][0].ts, chars: 0 } : r.live && { phase: r.live.phase, label: r.live.label, since: r.live.since, chars: r.live.chars }) : null,
        steps: r.steps.slice(-25),
        pending: [...pending.values()].map(({ resolve, ...p }) => p),
      };
    },
    prompt(text, { fromHuman = true, liftPause = fromHuman } = {}) {
      appendEvent(fromHuman ? { type: 'chat', role: 'human', agent: 'you', text } : { type: 'chat', role: 'system', agent: 'foreman', text });
      if (liftPause && r.resumeAt) { // human writes during a limit pause → maybe they upgraded/reset: try now
        clearTimeout(resumeTimer);
        r.resumeAt = 0;
        persist();
        appendEvent({ type: 'runner', agent: 'foreman', action: 'resume', detail: 'pause lifted by your message → trying now' });
      }
      r.queue.push(text);
      if (!r.proc) start();
      else flush();
      changed();
    },
    /** 🦸 Avenger mode starts: end the process now (no more tokens). A turn that was running resumes after normal mode is back. */
    hold() {
      if (!r.proc) return;
      appendEvent({ type: 'runner', agent: 'foreman', action: 'hold', detail: '🦸 Avenger mode: paused until normal mode' });
      r.proc.kill('SIGINT');
      setTimeout(() => r.proc?.kill('SIGKILL'), 5000);
    },
    /** Normal mode is back: send what waited. */
    release() {
      if (!r.queue.length) return;
      if (!r.proc) start(); else flush();
      changed();
    },
    stop() {
      r.queue = [];
      r.stopRequested = true;
      r.proc?.kill('SIGINT');
      setTimeout(() => r.proc?.kill('SIGKILL'), 5000);
    },
    /** 🎛 per-card model: applies from the next process start (a running turn keeps its model). */
    setModel(m) {
      if ((m || null) === r.model) return;
      r.model = m || null;
      persist();
      appendEvent({ type: 'runner', agent: 'foreman', action: 'model', detail: r.model ? `model → ${r.model} (card setting)` : 'model → default' });
      changed();
    },
    newSession() {
      this.stop();
      r.sessionId = null; r.ctx = 0;
      persist();
      appendEvent({ type: 'runner', agent: 'foreman', action: 'new', detail: 'fresh session' });
      changed();
    },
    /** Called by the permission MCP server; resolves when the human decides. */
    request(req) {
      return new Promise((resolve) => {
        // The permission bridge long-polls with fetch, which gives up after 5 min (undici headersTimeout) and
        // re-POSTs the SAME tool call. Re-attach to the open card instead of creating a duplicate question.
        const key = req.tool_use_id || `${req.tool_name}:${JSON.stringify(req.input)}`;
        const done = answered.get(key); // answered while the bridge was between two long-polls → deliver now
        if (done) { answered.delete(key); return resolve(done); }
        const open = [...pending.values()].find((p) => p.key === key);
        if (open) { open.resolve = resolve; return; }
        const id = crypto.randomBytes(6).toString('hex');
        pending.set(id, { id, key, ts: Date.now(), tool: req.tool_name, input: req.input, resolve });
        appendEvent({ type: 'permission', agent: 'foreman', status: 'waiting', id, tool: req.tool_name, detail: req.tool_name === 'AskUserQuestion' ? req.input?.questions?.[0]?.question : `${req.tool_name} needs approval` });
        changed();
      });
    },
    /** The bridge gave up on a call (timeout/cancel) → remove its card. */
    withdraw(req) {
      const key = req.tool_use_id || `${req.tool_name}:${JSON.stringify(req.input)}`;
      for (const p of pending.values()) if (p.key === key) {
        pending.delete(p.id);
        appendEvent({ type: 'permission', agent: 'foreman', status: 'thinking', id: p.id, action: 'withdrawn', tool: p.tool, detail: `${p.tool}: withdrawn (no answer in time — the agent moved on)` });
        changed();
        return true;
      }
      return false;
    },
    decide(id, decision) {
      const p = pending.get(id);
      if (!p) return false;
      pending.delete(id);
      const out = decision.behavior === 'allow'
        ? { behavior: 'allow', updatedInput: decision.updatedInput || p.input }
        : { behavior: 'deny', message: decision.message || 'Denied by the human in the dashboard.' };
      p.resolve(out);
      answered.set(p.key, out); // a retry from the bridge within 30 s still gets the answer
      setTimeout(() => answered.delete(p.key), 30_000);
      appendEvent({ type: 'permission', agent: 'foreman', status: 'thinking', id, action: out.behavior, tool: p.tool, detail: `${p.tool}: ${out.behavior}${decision.message ? ` — ${decision.message}` : ''}` });
      changed();
      return true;
    },
  };
}
