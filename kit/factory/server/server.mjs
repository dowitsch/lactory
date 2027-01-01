// Factory server — zero dependencies.
// 1) Tails factory/state/events.jsonl and folds it into live state (agents, timeline, tokens).
// 2) Streams that state to the browser (Server-Sent Events).
// 3) With FACTORY_RUNNER=1: runs the foreman as a headless Claude Code session the browser can talk to.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextWork, draining, claimLane, trainBefore, autoApprove, autoApprovePath, fullSendState, paths, board, gates, session, config, agentRoster, writeJSON, readJSON, withLock, appendEvent, STATE, drainPath, avengerState, avengerMode, avengerPath, avengerReportPath, AVENGERS } from '../lib/store.mjs';
import { briefRule, reviewNote, loopTask, loopMessage } from '../lib/loop-brief.mjs';
import { createRunner } from './runner.mjs';
import { hqDirectives, hostLine, underPressure } from '../lib/hq-link.mjs';
import { limitAllows, limitLine, savingLimit } from '../lib/usage-limit.mjs';
import { allowedModel } from '../lib/models.mjs';
import { execFileSync, execFile } from 'node:child_process';
import { createVoice, voiceRoute } from './voice.mjs';
import { readOnlyBlocks, accessCheck, bobPermissionDecision } from './guards.mjs';
import { bobRoute, bobTick, BOB_PROMPT } from './bob.mjs';
import { ensureToken, openTickets as bobOpenTickets, BOB_FILE } from '../lib/bob.mjs';
import { UX_DIR, UX_PROMPT, uxCfg, uxPrepare, uxTick } from './ux.mjs';
import { overview as archOverview, agentDetail as archAgent } from '../lib/architecture.mjs';
import { contextRoute, CONTEXT_NOTE } from './context.mjs';
import { janitorStats, recordHealth } from '../lib/janitor-stats.mjs';
import { staticTarget } from './static.mjs';
import { project, prompt, fill } from '../lib/project.mjs';
import { pausedUntil } from '../lib/ordered-pause.mjs';
import { firstChange } from '../lib/first-change.mjs';
import { activeDesign, markRunning, handovers, ensureShared, mcpServers, saveDesign, undo, saveAs, savedDesign, savedDesigns, saveToLibrary, library, skills, catalog, history, revision, applying } from '../lib/design-store.mjs';
import { isOn, team as designTeam, teamBrief, linkRight, normalize as normalizeDesign, BUILTIN } from '../lib/design.mjs';
import { createTeams, teamsTick } from './teams.mjs';
import { createMove, movingNow } from './move.mjs';

const PORT = Number(process.env.FACTORY_PORT || project.consolePort);
const BIND = (process.env.FACTORY_BIND || '0.0.0.0').split(',');
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ROOT_DIR_TEAM = process.env.FACTORY_ROOT || project.dirs.team; // the team's tree (PROJECT_HOME/app)
const LOCAL = !!process.env.AF_LOCAL; // installed on someone's own computer (install.sh / macOS)
const ACTIVITY_MAX = 120;
const TIMELINE_MAX = 300;
const WINDOW_MIN = 60;
const READ_ONLY = process.env.FACTORY_READONLY === '1'; // preview: no POST may write the live board (guards.mjs)

// Timeline = what the human cares about. Activity = what the machines are doing.
const TIMELINE_TYPES = new Set(['chat', 'turn', 'permission', 'gate', 'learn', 'runner', 'cycle', 'night', 'janitor', 'bob']);
const TIMELINE_SIGNALS = new Set(['ci-pass', 'ci-fail', 'deploy-start', 'deploy-ok', 'deploy-fail']);

// ---------- state ----------
let agents, activity, timeline, metrics, links, perMinute, tokenRate, lastEventTs;

function resetState() {
  agents = {};
  activity = [];
  timeline = [];
  links = {};
  perMinute = {};
  tokenRate = {};
  lastEventTs = 0;
  metrics = { tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, toolCalls: 0, dispatches: 0, ciPass: 0, ciFail: 0, guards: 0, errors: 0, prompts: 0, learned: 0, cost: 0 };
  ensureAgent('foreman');
  for (const a of agentRoster()) ensureAgent(a.name, a);
}

function ensureAgent(name, meta = {}) {
  if (!agents[name]) {
    const r = config().roster?.[name] || {};
    agents[name] = {
      name,
      dept: r.dept || (name === 'foreman' ? 'Command' : 'Guests'),
      icon: r.icon || 'bot',
      role: r.role || meta.description?.split('.')[0]?.slice(0, 80) || 'Helper agent',
      model: meta.model || null,
      status: name === 'foreman' ? 'offline' : 'idle',
      detail: '',
      since: 0,
      lastTs: 0,
      tools: 0,
      runs: 0,
      instances: [],
      tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      context: 0,
      usedModel: null,
    };
  }
  return agents[name];
}

function setStatus(a, status, ts, detail) {
  if (a.status !== status) a.since = ts;
  a.status = status;
  a.lastTs = ts;
  if (detail) a.detail = detail;
}

function apply(e) {
  const ts = e.ts || Date.now();
  lastEventTs = Math.max(lastEventTs, ts);
  const minute = Math.floor(ts / 60000);
  const a = ensureAgent(e.agent === 'you' ? 'foreman' : e.agent || 'foreman');
  const tracked = a.name !== 'foreman' && e.agentId;
  // 🎨 which lane an agent is working for (subagent events carry their runner's lane): the floor seats UX-lane agents in the UX studio
  if (e.lane && a.name !== e.lane && ['tool', 'status', 'permission'].includes(e.type)) a.lane = e.lane;
  if (e.type === 'dispatch' && e.target && e.lane) ensureAgent(e.target).lane = e.lane;

  if (e.type === 'usage') {
    for (const k of ['input', 'output', 'cacheRead', 'cacheWrite']) {
      a.tokens[k] += e[k] || 0;
      metrics.tokens[k] += e[k] || 0;
    }
    if (e.context) a.context = e.context;
    if (e.model) a.usedModel = e.model;
    tokenRate[minute] = (tokenRate[minute] || 0) + (e.output || 0);
    return;
  }
  perMinute[minute] = (perMinute[minute] || 0) + 1;

  switch (e.type) {
    case 'prompt':
      metrics.prompts++;
      setStatus(a, 'thinking', ts, 'Reading your message');
      break;
    case 'chat':
      if (e.role === 'human') setStatus(ensureAgent('foreman'), 'thinking', ts, 'Reading your message');
      break;
    case 'turn':
      metrics.cost = e.cost || metrics.cost;
      setStatus(a, 'idle', ts, 'Reported back');
      break;
    case 'tool':
      metrics.toolCalls++;
      a.tools++;
      if (tracked && !a.instances.includes(e.agentId)) a.instances.push(e.agentId);
      setStatus(a, 'working', ts, e.detail);
      break;
    case 'dispatch': {
      metrics.dispatches++;
      const t = ensureAgent(e.target);
      t.runs++;
      setStatus(t, 'thinking', ts, e.detail);
      links[`${a.name}→${t.name}:${ts}`] = { from: a.name, to: t.name, ts };
      setStatus(a, 'working', ts, `Delegating to ${t.name}`);
      break;
    }
    case 'returned': {
      const t = ensureAgent(e.target);
      for (const k of Object.keys(links)) if (links[k].to === t.name) { delete links[k]; break; }
      if (!Object.values(links).some((l) => l.to === t.name)) {
        t.instances = [];
        setStatus(t, 'idle', ts, e.detail ? `Done: ${e.detail}` : 'Done');
      }
      setStatus(a, 'thinking', ts, `Checking ${t.name}'s result`);
      break;
    }
    case 'status':
      if (tracked && e.detail === 'started' && !a.instances.includes(e.agentId)) a.instances.push(e.agentId);
      if (tracked && e.status === 'idle') a.instances = a.instances.filter((i) => i !== e.agentId);
      if (a.name !== 'foreman' && e.status === 'idle' && a.instances.length) break;
      setStatus(a, e.status, ts, e.detail);
      break;
    case 'permission':
      setStatus(a, e.status === 'waiting' ? 'waiting' : 'working', ts, e.detail);
      break;
    case 'error':
      metrics.errors++;
      break;
    case 'guard':
      metrics.guards++;
      break;
    case 'signal':
      if (e.signal === 'ci-pass') metrics.ciPass++;
      if (e.signal === 'ci-fail') metrics.ciFail++;
      if (e.signal === 'reset') resetState();
      break;
    case 'learn':
      metrics.learned++;
      break;
    case 'runner':
      if (e.action === 'exit') setStatus(ensureAgent('foreman'), 'offline', ts, e.detail);
      if (e.action === 'start') setStatus(ensureAgent('foreman'), 'idle', ts, 'Session ready');
      break;
    case 'session-end':
      for (const x of Object.values(agents)) {
        x.instances = [];
        setStatus(x, x.name === 'foreman' ? 'offline' : 'idle', ts, x.name === 'foreman' ? 'Session ended' : x.detail);
      }
      links = {};
      break;
  }

  if (TIMELINE_TYPES.has(e.type) || (e.type === 'signal' && TIMELINE_SIGNALS.has(e.signal)) || (e.type === 'task' && ['added', 'done', 'waiting', 'approve', 'feedback', 'drop'].includes(e.action))) {
    timeline.push(e);
    if (timeline.length > TIMELINE_MAX) timeline.splice(0, timeline.length - TIMELINE_MAX);
  } else if (!(e.type === 'status' && !e.detail)) {
    activity.push(e);
    if (activity.length > ACTIVITY_MAX) activity.splice(0, activity.length - ACTIVITY_MAX);
  }
}

// ---------- tail events.jsonl ----------
let offset = 0;
let partial = '';

function readNew() {
  let size;
  try { size = fs.statSync(paths.events).size; } catch { return false; }
  if (size < offset) { offset = 0; partial = ''; resetState(); }
  if (size === offset) return false;
  const fd = fs.openSync(paths.events, 'r');
  const buf = Buffer.alloc(size - offset);
  fs.readSync(fd, buf, 0, buf.length, offset);
  fs.closeSync(fd);
  offset = size;
  const lines = (partial + buf.toString('utf8')).split('\n');
  partial = lines.pop();
  for (const l of lines) {
    if (!l.trim()) continue;
    try { apply(JSON.parse(l)); } catch {}
  }
  return true;
}

function initialLoad() {
  resetState();
  try {
    const size = fs.statSync(paths.events).size;
    offset = Math.max(0, size - 4_000_000);
    if (offset > 0) partial = '\n';
  } catch {}
  readNew();
  const now = Date.now();
  for (const a of Object.values(agents)) {
    if (['working', 'thinking', 'waiting'].includes(a.status) && now - a.lastTs > 30 * 60 * 1000) {
      setStatus(a, a.name === 'foreman' ? 'offline' : 'idle', a.lastTs, a.detail);
      a.instances = [];
    }
  }
  links = Object.fromEntries(Object.entries(links).filter(([, l]) => now - l.ts < 30 * 60 * 1000));
}

// ---------- runner ----------
let dirty = true;
const PRODUCT_PROMPT = () => prompt('product');
const onChange = () => { dirty = true; };
const enabled = process.env.FACTORY_RUNNER === '1';
// 🧩 The design this console runs (read once: a saved change restarts the console when everyone is idle)
const DESIGN = activeDesign(); const D = DESIGN.design;
if (DESIGN.custom) try { ensureShared(D); } catch (e) { console.error(`design files: ${e.message}`); }
if (enabled && !READ_ONLY) try { markRunning(DESIGN); } catch (e) { console.error(`design: ${e.message}`); }
if (DESIGN.broken) console.error('factory/design.json is not readable: running the Standard design');
const teamOn = (id, fallback = true) => (DESIGN.custom ? isOn(D, id, fallback) : fallback);
const brief = (id) => { const h = DESIGN.custom ? handovers() : []; return DESIGN.custom ? `\n\n${teamBrief(D, id, ROOT_DIR_TEAM)}${h.length ? `\nTeams that left wrote handover notes. Read one when you take over its card or its job: ${h.join(', ')}` : ''}` : ''; };
/** Leader model + tools from the design for a built-in team; `own` = what config.json says. */
const leadArgs = (id, own) => { const m = (DESIGN.custom && designTeam(D, id)?.leader.model) || own; return m && m !== 'inherit' ? ['--model', m] : []; };
const tools = (id) => (DESIGN.custom ? { mcpServers: () => mcpServers(D, id) } : {});
// 📘 foreman playbook: factory/foreman.md (moved out of CLAUDE.md 2026-12-25 so subagents don't load it) — re-read at every session start
const FOREMAN_PLAYBOOK = () => { try { return fill(fs.readFileSync(path.join(ROOT_DIR_TEAM, 'factory/foreman.md'), 'utf8')); } catch { return 'Read factory/foreman.md — your foreman playbook — before anything else.'; } };
const runner = enabled ? createRunner({ port: PORT, onChange, appendSystemPrompt: () => FOREMAN_PLAYBOOK() + brief('foreman'), extraArgs: leadArgs('foreman'), ...tools('foreman') }) : null;
const product = enabled && teamOn('product') ? createRunner({ port: PORT, onChange, name: 'product', appendSystemPrompt: () => `${PRODUCT_PROMPT()}\n${CONTEXT_NOTE(ROOT_DIR_TEAM)}${brief('product')}`, extraArgs: leadArgs('product', config().runner?.productModel), ...tools('product') }) : null;
const JANITOR_DIR = project.dirs.janitor;
const JANITOR_PROMPT = () => prompt('janitor');
const janitorCfg = () => ({ model: 'opus', everyMinutes: 0, enabled: true, ...(config().janitor || {}) });
const janitor = enabled && teamOn('janitor', !!janitorCfg().enabled) ? createRunner({
  port: PORT, onChange, name: 'janitor', appendSystemPrompt: () => JANITOR_PROMPT() + brief('janitor'), extraArgs: leadArgs('janitor', janitorCfg().model), ...tools('janitor'), cwd: JANITOR_DIR,
  prepare: () => { if (!fs.existsSync(JANITOR_DIR)) execFileSync('git', ['-C', ROOT_DIR_TEAM, 'worktree', 'add', '-q', '--detach', JANITOR_DIR, 'main']); },
}) : null;
const QUICK_DIR = project.dirs.quick;
const QUICK_PROMPT = () => prompt('quick');
const quick = enabled && teamOn('quick') ? createRunner({
  port: PORT, onChange, name: 'quick', appendSystemPrompt: () => `${QUICK_PROMPT()}\n${CONTEXT_NOTE(ROOT_DIR_TEAM)}${brief('quick')}`, cwd: QUICK_DIR,
  extraArgs: leadArgs('quick', config().runner?.quickModel), ...tools('quick'),
  prepare: () => { if (!fs.existsSync(QUICK_DIR)) execFileSync('git', ['-C', ROOT_DIR_TEAM, 'worktree', 'add', '-q', '--detach', QUICK_DIR, 'main']); },
}) : null;
// 🛟 Bob: first-level support for the app's users (off by default). Read-only, enforced 3× (--tools/--disallowedTools, the bob-guard
// PreToolUse hook via --settings, every permission request auto-denied in /api/permission). Woken only by bobTick.
const BOB_DIR = process.env.FACTORY_BOB_DIR || project.dirs.bob;
const BOB_TOKEN_FILE = process.env.FACTORY_BOB_TOKEN_FILE || path.join(project.dirs.secrets, 'bob-token');
const bobCfg = () => ({ enabled: false, model: 'sonnet', ...(config().bob || {}) }); // off by default: needs an in-app client (lactory docs/bob.md)
// Layer 2 if the hook ever crashes/times out: explicit denies (deny beats any allow) — mutating tools + commands.
const BOB_DENY = ['Edit', 'Write', 'NotebookEdit', 'Agent', 'Task', 'WebFetch', 'WebSearch',
  ...['make', 'rm', 'mv', 'cp', 'chmod', 'tee', 'dd', 'truncate', 'sed -i', 'npm', 'npx', 'php', 'composer', 'ssh', 'scp', 'sudo', 'kill', 'pkill',
    'git commit', 'git stash', 'git worktree', 'git push', 'git reset', 'git checkout', 'git switch', 'git merge', 'git rebase', 'git clean', 'git branch',
    'git tag', 'git apply', 'git am', 'git cherry-pick', 'git restore', 'git rm', 'git mv', 'git add',
    'docker compose', 'docker exec', 'docker run', 'docker restart', 'docker stop', 'docker start', 'docker rm', 'docker kill', 'docker volume',
    'docker system', 'docker image', 'docker network', 'docker cp',
    'systemctl --user restart', 'systemctl --user stop', 'systemctl --user start',
    'node factory/bin/factory.mjs task move', 'node factory/bin/factory.mjs task add', 'node factory/bin/factory.mjs tell', 'node factory/bin/factory.mjs gate', 'node factory/bin/factory.mjs bob reply',
  ].map((c) => `Bash(${c}:*)`)];
const BOB_HOOKS = JSON.stringify({ permissions: { deny: BOB_DENY }, hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `"${process.execPath}" "${path.join(ROOT_DIR, 'factory/runner/bob-guard.mjs')}"`, timeout: 5 }] }] } });
const bob = enabled && teamOn('bob', !!bobCfg().enabled) ? createRunner({
  port: PORT, onChange, name: 'bob', appendSystemPrompt: BOB_PROMPT, cwd: BOB_DIR, env: { FACTORY_BOB_DIR: BOB_DIR },
  extraArgs: [
    ...leadArgs('bob', bobCfg().model),
    '--permission-mode', 'default', // overrides runner.permissionMode (bypass): no hook allow → no tool (fail closed)
    '--tools', 'Read,Grep,Glob,Bash',
    '--disallowedTools', 'Edit,Write,NotebookEdit,Agent,Task,WebFetch,WebSearch',
    '--strict-mcp-config',
    '--setting-sources', 'user', // never the bob tree's .claude/settings.json (its allow list would auto-allow make/git/docker)
    '--settings', BOB_HOOKS,
  ],
  prepare: () => { if (!fs.existsSync(BOB_DIR)) execFileSync('git', ['-C', ROOT_DIR_TEAM, 'worktree', 'add', '-q', '--detach', BOB_DIR, 'main']); },
}) : null;
try { ensureToken(BOB_TOKEN_FILE); } catch (e) { console.error(`bob token: ${e.message}`); } // zero setup (deploy.sh writes it too)
// 🛤 Lane B: a second foreman in its own worktree, building an independent merge train in parallel (only under 🚀 full send).
const LANE_B_DIR = project.dirs.laneB;
const LANE_B_PROMPT = () => prompt('lane-b');
const laneB = enabled && teamOn('foreman-b', Number(config().team?.lanes || 1) >= 2) ? createRunner({
  port: PORT, onChange, name: 'foreman-b', appendSystemPrompt: () => `${FOREMAN_PLAYBOOK()}\n\n${LANE_B_PROMPT()}${brief('foreman-b')}`, extraArgs: leadArgs('foreman-b'), ...tools('foreman-b'), cwd: LANE_B_DIR, env: { FACTORY_LANE: 'B' },
  prepare: () => { if (!fs.existsSync(LANE_B_DIR)) execFileSync('git', ['-C', ROOT_DIR_TEAM, 'worktree', 'add', '-q', '--detach', LANE_B_DIR, 'main']); },
}) : null;
// 🎨 UX lane: chat with the human (vision) + night loop (uxTick) on ux/main in PROJECT_HOME/lane-ux.
const ux = enabled && teamOn('ux', config().ux?.enabled !== false) ? createRunner({
  port: PORT, onChange, name: 'ux', appendSystemPrompt: () => `${UX_PROMPT()}\n${CONTEXT_NOTE(ROOT_DIR_TEAM)}${brief('ux')}${briefRule('ux', 'UX', UX_DIR, 'ux/main')}`, extraArgs: leadArgs('ux', uxCfg().model), ...tools('ux'), cwd: UX_DIR, env: { FACTORY_LANE: 'UX' }, prepare: uxPrepare,
}) : null;
// 🦸 AVENGERS: the senior team, one expert per role, on Opus. In Avenger mode they are the only ones working (every other
// runner is held, the Chief pauses); in normal mode they answer only the human. Design team "avengers" (designer) sets members + model.
const AV_TEAM = () => designTeam(D, AVENGERS) || { leader: {}, members: [], steps: [] };
const avModel = () => { const m = AV_TEAM().leader.model || config().avengers?.model || 'opus'; return m === 'inherit' ? 'opus' : allowedModel(m); };
const AVENGER_DIR = config().avengers?.dir || path.join(project.home, 'lane-avengers');
const avTeamText = () => { const t = AV_TEAM(); return t.members.length ? t.members.map((m) => `- ${m.step ? `${m.step}: ` : ''}${m.agent}`).join('\n') : '- (no agents: do the work yourself)'; };
const AVENGERS_PROMPT = () => fill(prompt('avengers'), { AVENGER_DIR, AVENGER_TEAM: avTeamText(), AVENGER_REPORT: avengerReportPath() });
const avengers = enabled && teamOn(AVENGERS, config().avengers?.enabled !== false) ? createRunner({
  port: PORT, onChange, name: AVENGERS, cwd: AVENGER_DIR, env: { FACTORY_LANE: AVENGERS, CLAUDE_CODE_SUBAGENT_MODEL: avModel() },
  appendSystemPrompt: () => `${FOREMAN_PLAYBOOK()}\n\n${AVENGERS_PROMPT()}\n${CONTEXT_NOTE(ROOT_DIR_TEAM)}${brief(AVENGERS)}`,
  extraArgs: ['--model', avModel()], ...tools(AVENGERS),
  prepare: () => { if (!fs.existsSync(AVENGER_DIR)) execFileSync('git', ['-C', ROOT_DIR_TEAM, 'worktree', 'add', '-q', '--detach', AVENGER_DIR, 'main']); },
}) : null;
const teams = enabled && DESIGN.custom ? createTeams({ port: PORT, onChange, design: D, playbook: FOREMAN_PLAYBOOK, note: CONTEXT_NOTE(ROOT_DIR_TEAM), root: ROOT_DIR }) : {}; // 🧩 the human's own teams
const runners = [runner, product, janitor, quick, laneB, bob, ux, avengers, ...Object.values(teams)].filter(Boolean);
const BY_LANE = { foreman: teamOn('foreman') ? runner : null, product, janitor, quick, bob, 'foreman-b': laneB, ux, [AVENGERS]: avengers, ...teams };
const move = createMove({ design: D, custom: DESIGN.custom, runners: BY_LANE, dirs: { foreman: ROOT_DIR_TEAM, 'foreman-b': project.dirs.laneB, ux: UX_DIR, quick: QUICK_DIR, janitor: JANITOR_DIR, [AVENGERS]: AVENGER_DIR, ...Object.fromEntries(Object.keys(teams).map((id) => [id, path.join(project.home, `lane-${id}`)])) } });
if (enabled && !READ_ONLY) try { move.boot(); } catch (e) { console.error(`move: ${e.message}`); }
let moveAt = 0; let moveErr = '';
const laneRunner = (lane) => BY_LANE[lane] || (lane && lane !== 'foreman' ? null : runner);
let lastChange = { at: 0, v: null };
/** Newest change to how the factory works (git, so at most once a minute): the console shows a dot when it wasn't you. */
const designChange = () => { if (Date.now() - lastChange.at > 60_000) { let v = null; try { const h = history(30)[0]; v = h && { rev: h.commit, by: h.by }; } catch { /* no git here */ } lastChange = { at: Date.now(), v }; } return lastChange.v; };
const designInfo = () => ({ move: move.info(), change: designChange(), name: D.name, custom: DESIGN.custom, broken: !!DESIGN.broken, applying: applying.busy, error: applying.error, teams: D.teams.map((t) => ({ id: t.id, name: t.name, on: BY_LANE[t.id] !== null && !!BY_LANE[t.id], own: !BUILTIN.includes(t.id), about: t.job })) });


// ---------- 🌙 night mode: the human is away → decide alone, keep going until the board is done ----------
// 🚀 FULL SEND replaced night mode + auto-approve: one switch, no human in the loop.
const night = { get on() { return fullSendState().on === true; }, get since() { return fullSendState().since || 0; } };
const HELD_GATES = new Set(['deploy', 'destructive', 'dependency', 'agentChange']);
const NIGHT_ON = () => prompt('full-send');

function recommended(q) {
  const opts = q.options || [];
  return (opts.find((o) => /recommended/i.test(`${o.label} ${o.description || ''}`)) || opts[0] || { label: 'Your call — decide with best judgment' }).label.replace(/\s*\(recommended\)\s*/i, '');
}
/** Answer a permission/question request without the human. Returns null when night mode is off. */
function nightDecision(req, force = false) {
  if (!night.on && !force) return null;
  if (req.tool_name === 'AskUserQuestion') {
    const answers = {};
    for (const q of req.input?.questions || []) {
      answers[q.question] = recommended(q);
      appendEvent({ type: 'night', agent: 'foreman', detail: `auto-answered "${q.header || q.question}" → ${answers[q.question]}` });
    }
    return { behavior: 'allow', updatedInput: { ...req.input, answers } };
  }
  if (!night.on) return null; // not full send: the human decides
  // Only risky things reach this tool (the guard hook's ask list). FULL SEND: allowed, except the hard limits.
  const what = String(req.input?.command || req.input?.file_path || req.input?.notebook_path || '');
  if (JANITOR_LIMITS.test(what) || /\bcurl\b.*\|\s*(ba)?sh/.test(what)) {
    appendEvent({ type: 'night', agent: 'foreman', detail: `🚫 hard limit (even in full send): ${what.slice(0, 120)}` });
    return { behavior: 'deny', message: 'Hard limit even in FULL SEND: production goes only through the shipper (task move → approved), never edit .env, never git push, never pipe curl into a shell. Find another way or skip it.' };
  }
  appendEvent({ type: 'night', agent: 'foreman', detail: `🚀 full send allowed ${req.tool_name}: ${what.slice(0, 120)}` });
  return { behavior: 'allow', updatedInput: req.input };
}
/** The janitor is the boss: everything the guard would ask about is allowed — except the human's hard limits. */
// Hard limits: the production checkout on this host (PROD_DIR) + config.hardLimitPaths, prod compose/targets, .env, git push.
const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PROD_DIRS = [project.prodSsh ? '' : project.prodDir, ...(config().hardLimitPaths || [])].filter(Boolean).map(escRe);
const JANITOR_LIMITS = new RegExp(`${PROD_DIRS.length ? `(${PROD_DIRS.join('|')})(\\/|\\s|$|["'])|` : ''}compose\\.prod\\.yaml|\\bmake\\s+(deploy|prod-)|scripts\\/deploy\\.sh|\\bgit\\s+push\\b|(^|[\\s\\/"'])\\.env(\\s|$|["'])|project\\.env`);
function janitorDecision(req) {
  if (req.tool_name === 'AskUserQuestion') return nightDecision(req, true);
  const what = String(req.input?.command || req.input?.file_path || req.input?.notebook_path || '');
  if (JANITOR_LIMITS.test(what)) {
    appendEvent({ type: 'janitor', agent: 'janitor', detail: `🚫 blocked (human's hard limit): ${what.slice(0, 140)}` });
    return { behavior: 'deny', message: "Hard limit (production, .env or git push): not yours to do. Put it in your report as a proposal for the human." };
  }
  return { behavior: 'allow', updatedInput: req.input };
}
function nightGates() {
  const teamAuto = config().team?.auto !== false;
  if ((!night.on && !teamAuto) || !runner) return;
  // kind 'question' = a taste question for the human that never blocks anyone (the asker continues on its default): it stays
  // OPEN for the human; auto-approving it (2026-12-30: UX director G-7 closed 60 ms after opening) hid it from the board.
  for (const g of gates().items.filter((x) => x.status === 'open' && x.kind !== 'question')) {
    // Day + team mode: spec/merge/deploy gates are handled by the Kanban (approve = ship); risky kinds wait for the human
    // but never block the loop (the card is parked in waiting). Night: risky kinds are deferred.
    if (!night.on && HELD_GATES.has(g.kind) && g.kind !== 'deploy') continue;
    const held = g.kind === 'deploy' || (!night.on && HELD_GATES.has(g.kind)); // full send: everything but deploy gates is approved
    const note = g.kind === 'deploy' ? 'No deploy gates: production deploys happen through the shipper when a card is approved (full send: task move T-x waiting approves it). Continue.' : held ? 'Waiting for the human. Park the card in waiting with the question in its note, continue with other work.' : night.on ? 'Approved — 🚀 FULL SEND.' : 'Auto-approved (autonomous team mode — the human reviews the preview on the Kanban board instead).';
    const closed = closeGate(g.id, held ? 'rejected' : 'approved', note);
    if (!closed) continue;
    appendEvent({ type: 'night', agent: 'foreman', loop: !night.on, detail: `${held ? 'deferred' : 'auto-approved'} gate ${g.id}: ${g.question}` });
    cardRunner(g.task).prompt(`[Gate ${g.id}${g.task ? ` · ${g.task}` : ''}] "${g.question}" → ${held ? 'DEFERRED' : 'APPROVED (auto)'}. ${note}`, { fromHuman: false });
  }
}
// ---------- team loop: whenever the foreman is free, hand it the next Kanban card ----------
const nudgeState = {};
/** 🧽 Token hygiene: a long-lived session re-reads its whole context on every API call (foreman avg ctx was 196k, peak 365k).
 *  At a card boundary the board, spec, plan and learnings hold all the memory we need → start the next card in a fresh session. */
/** Last chat turns of a lane (from events.jsonl tail) as a short recap for a hard-cap fresh session. */
function chatRecap(lane, turns = 8) {
  try {
    const fd = fs.openSync(paths.events, 'r'); const size = fs.fstatSync(fd).size; const len = Math.min(size, 2_000_000);
    const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, size - len); fs.closeSync(fd);
    const chats = [];
    for (const line of buf.toString('utf8').split('\n')) {
      if (!line.includes('"type":"chat"') || !line.includes(`"lane":"${lane}"`)) continue;
      try { const e = JSON.parse(line); if (e.lane === lane && e.text) chats.push(e); } catch { /* partial line */ }
    }
    const last = chats.slice(-turns);
    if (!last.length) return '';
    return `(Recap of our chat so far — your previous session was reset at its context cap:\n${last.map(e => `${e.role === 'human' ? 'Human' : 'You'}: ${String(e.text).replace(/\s+/g, ' ').slice(0, 500)}`).join('\n')}\n)\n\n`;
  } catch { return ''; }
}
function freshThenPrompt(rn, msg, why, onSent) {
  appendEvent({ type: 'runner', agent: rn.name || 'foreman', action: 'fresh', detail: `fresh session (${why}) — context reset for token hygiene` });
  rn.newSession();
  setTimeout(() => { if (consoleStopping) return; rn.prompt(msg, { fromHuman: false }); onSent?.(); }, 6000);
}
// systemd stop: runner.mjs exits 300 ms after SIGTERM, but its claude children die first → lanes look free and the tick starts
// rounds in a dying process (2026-12-25 08:17:05: the daily UX sweep was marked done, its prompt never sent; same double 'fresh' 03:32:37).
let consoleStopping = false;
for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { consoleStopping = true; });
/** A `make ci` started with run_in_background (Bash) is invisible to r.background, but the runner re-invokes the foreman when it
 *  exits. Nudging meanwhile = "still running" turns in fresh sessions + a false stuck alarm (T-187 2026-12-23: 23:25/23:36 nudges). */
function makeCiRunning(dir) {
  // returns the age in ms of the youngest `make ci` running in dir, or 0 (none)
  let best = 0;
  try {
    const up = Number(fs.readFileSync('/proc/uptime', 'utf8').split(' ')[0]) * 1000;
    for (const pid of fs.readdirSync('/proc').filter(d => /^\d+$/.test(d))) {
      try {
        // make ci, or a direct test run a foreman measures with (docker compose exec … php artisan test / pest): foli 2026-12-30
        // 4 'continue' nudges in 3 min on such a run → false 'team seems stuck' + paused loop
        const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
        if (!cmd.startsWith('make\0ci') && !/^(docker|flock)\0.*\0(artisan\0test|vendor\/bin\/pest)(\0|$)/.test(cmd)) continue;
        if (fs.readlinkSync(`/proc/${pid}/cwd`) !== dir) continue;
        const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
        const start = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]) * 10; // clock ticks (100/s) → ms
        const age = Math.max(1, up - start);
        if (!best || age < best) best = age;
      } catch { /* process gone */ }
    }
  } catch { /* no /proc */ }
  return best;
}
function teamNudge() {
  if (avengerMode()) { if (avengers) teamNudgeLane(AVENGERS, avengers); return; } // 🦸 only the Avengers take cards
  if (teamOn('foreman')) teamNudgeLane('A', runner);
  for (const [id, rn] of Object.entries(teams)) if (D.board.take.includes(id)) teamNudgeLane(id, rn); // 🧩 own teams that build cards
  if (laneB && night.on) teamNudgeLane('B', laneB);
}
function teamNudgeLane(lane, rn) {
  if (!rn) return;
  const st = (nudgeState[lane] ||= { last: 0, key: '', repeats: 0 });
  const who = lane === 'A' ? 'foreman' : lane === 'B' ? 'foreman-b' : lane;
  const auto = config().team?.auto !== false;
  if (!auto && !night.on && lane !== AVENGERS) return;
  const r = rn.snapshot();
  if (r.working || r.queued || r.pending.length || r.resumeAt > Date.now()) return;
  if (Date.now() - st.last < Number(process.env.FACTORY_NUDGE_MS || 45_000)) return;
  const b = board();
  const n = lane === AVENGERS ? avengerWork(b) : nextWork(b, { skipShip: true, lane });
  if (!n) return;
  if (!limitAllows(n.action, lane)) return; // 📉 close to a usage limit: new cards wait, near the wall every nudge waits
  if (n.action === 'loop') return avengerLoop(n, st, rn, r);
  if (n.action === 'adopt') adoptCard(n.task.id);
  // Ordered pause (last note "PAUSED … until HH:MM UTC"): no nudges, and the counter resets so the loop starts by itself at that time.
  if (n.action === 'continue' && pausedUntil(n.task) > Date.now()) { st.repeats = 0; st.key = ''; return; }
  // A builder/reviewer still runs in the background → the runner re-invokes the foreman when it reports. Nudging meanwhile
  // only buys "still waiting" turns and a false "team seems stuck" alarm (T-186 2026-12-23: 4 idle nudges). Nudge again after 45 min without a board change.
  // Same for 'fix': a card stays in `changes` while its re-test make ci runs (T-209 2026-12-24: 4 repeated ship-conflict nudges → stuck alarm).
  const upd = Date.parse(n.task.updated || '') || 0;
  // make ci is judged by its OWN age (< 30 min), not the card's: a 2nd/3rd CI run after a fix starts > 45 min after the last
  // board change (T-210 2026-12-24 05:36: 17.5-min re-test began 41 min after the last update → false stuck alarm).
  const ciAge = makeCiRunning(lane === 'A' ? ROOT_DIR_TEAM : lane === 'B' ? LANE_B_DIR : lane === AVENGERS ? cardDir(n.task) : path.join(project.home, `lane-${lane}`));
  // 60 min: with 3 lanes on 4 cores one make ci took 36+ min (T-202 2026-12-24 12:38 → false stuck alarm at the old 30-min cap).
  // While a CI runs the repeat counter resets, so the loop never stays paused after the CI ends.
  if ((n.action === 'continue' || n.action === 'fix') && ciAge && ciAge < 60 * 60_000) { st.repeats = 0; st.key = ''; return; }
  if ((n.action === 'continue' || n.action === 'fix') && (r.background || []).length && Date.now() - upd < 45 * 60_000) return;
  // 🔕 Same card, no board change since the last nudge → back off 3 → 12 → 30 min instead of a 'still waiting' turn every 45 s
  // (2026-12-30 04:45–05:05: 8 nudges on T-539 while its test run went on; each one a paid turn and a false stuck alarm).
  const key0 = `${n.action}:${n.task.id}:${n.task.status}:${n.task.updated}`;
  if (key0 === st.key && Date.now() - st.last < Math.min(30 * 60_000, Number(process.env.FACTORY_NUDGE_MS || 45_000) * 4 ** (st.repeats + 1))) return;
  if (n.action === 'build') claimLane(n.task.id, lane);
  const key = `${n.action}:${n.task.id}:${n.task.status}:${n.task.updated}`;
  st.repeats = key === st.key ? st.repeats + 1 : 0;
  st.key = key;
  st.last = Date.now();
  if (st.repeats === 4) appendEvent({ type: 'night', agent: who, detail: `team seems stuck on ${n.task.id} (lane ${lane}, no board change after 4 nudges) — pausing the loop until something changes` });
  if (st.repeats >= 4) return;
  let msg = {
    ship: `✅ ${n.task.id} was APPROVED by the human on the Kanban board. Ship it now (KANBAN LOOP → ship): merge ${n.task.branch || `feat/${n.task.id}`} into main, make ci, make deploy, preview down, task move ${n.task.id} done.`,
    fix: `💬 The human gave FEEDBACK on ${n.task.id}. Run \`node factory/bin/factory.mjs next\` to read it, then apply it on ${n.task.branch || `feat/${n.task.id}`} (KANBAN LOOP → fix).`,
    continue: `▶ ${n.task.id} is still in progress (${n.task.status}). Continue it (KANBAN LOOP).`,
    build: `📋 Next card: ${n.task.id} "${n.task.title}". Start it now (KANBAN LOOP → build).`,
    adopt: adoptMessage(n.task),
  }[n.action];
  if (lane === AVENGERS && n.task.adopted === AVENGERS && n.action !== 'adopt') msg += ` (A card you took over: work in ${cardDir(n.task)}, keep its card notes current.)`;
  appendEvent({ type: 'night', agent: who, loop: true, detail: `team loop${lane === 'A' ? '' : ` [lane ${lane}]`} → ${n.action} ${n.task.id}` });
  const hq = [hqDirectives(), hostLine(), limitLine()].filter(Boolean).join('\n'); // 🎯 the human's HQ directives ride on every nudge
  if (hq) msg = `${msg}\n\n${hq}`;
  if (lane !== AVENGERS) rn.setModel(CARD_MODELS.includes(n.task.model) ? n.task.model : null); // 🎛 card's model (opus/sonnet) for this lane's foreman; inherit-subagents follow
  if (n.action === 'build' && config().team?.freshSessionPerCard !== false && r.sessionId && !(r.background || []).length) return freshThenPrompt(rn, msg, `new card ${n.task.id}`);
  rn.prompt(msg, { fromHuman: false });
}
function setNight(on) {
  if (!!on === night.on) return;
  writeJSON(autoApprovePath(), { on: !!on, since: Date.now() });
  appendEvent({ type: 'night', agent: 'you', loop: true, detail: on ? '🚀 FULL SEND ON — no human in the loop: decide, install, ship, deploy' : '✋ Full send OFF — finished cards wait for your review again' });
  if (!runner) return;
  if (on) {
    for (const rr of runners) for (const p of rr.snapshot().pending) { const d = rr.name === 'product' ? null : nightDecision({ tool_name: p.tool, input: p.input }, true); if (d) rr.decide(p.id, d); }
    runner.prompt(NIGHT_ON(), { fromHuman: false });
    nightGates();
    for (const t of board().tasks) if (t.status === 'waiting') { /* cards already finished ship now */ }
  } else {
    runner.prompt('✋ FULL SEND is OFF. Back to normal: finished cards get a preview and go to waiting for the human; ask before risky steps (the console will show the human).', { fromHuman: false });
  }
}


// 🦸 Which runner owns a card (gate answers and takeover messages go there, not always to lane A).
const LANE_RUNNER = () => ({ A: runner, B: laneB, UX: ux, [AVENGERS]: avengers });
const LANE_NAME_OF = { A: 'foreman', B: 'foreman-b', UX: 'ux' };
function cardRunner(id) { const t = id && board().tasks.find((x) => x.id === id); const l = t?.lane || 'A'; return LANE_RUNNER()[l] || BY_LANE[l] || runner; }
const cardDir = (t) => { const l = t?.adopted === AVENGERS ? t.lane || 'A' : t?.lane || 'A'; return l === 'B' ? LANE_B_DIR : l === 'A' ? ROOT_DIR_TEAM : l === AVENGERS ? AVENGER_DIR : path.join(project.home, `lane-${l}`); };
const ACTIVE_CARD = ['changes', 'building', 'review'];
const byRank = (a, c) => a.rank - c.rank;
// 🔁 loops the Avengers may continue from their brief (only loops that run here)
const AV_LOOPS = () => [ux && { lane: 'ux', name: 'UX', dir: UX_DIR, branch: 'ux/main' }].filter(Boolean);
/** The Avengers' next job: their own cards → cards they took over → take over a paused builder's card → a paused loop's brief item. */
function avengerWork(b) {
  const own = nextWork(b, { skipShip: true, lane: AVENGERS });
  if (own) return own;
  const took = b.tasks.filter((t) => t.adopted === AVENGERS && ACTIVE_CARD.includes(t.status)).sort(byRank)[0];
  if (took) return { action: took.status === 'changes' ? 'fix' : 'continue', task: took };
  const paused = b.tasks.filter((t) => !t.adopted && ACTIVE_CARD.includes(t.status) && ['A', 'B'].includes(t.lane || 'A') && !pausedUntil(t)).sort(byRank)[0];
  if (paused && avengerMode()) return { action: 'adopt', task: paused };
  const loop = avengerMode() && loopTask(AV_LOOPS());
  return loop ? { action: 'loop', loop } : null;
}
function adoptCard(id) {
  withLock('board', () => { const b = board(); const t = b.tasks.find((x) => x.id === id); if (t) { t.adopted = AVENGERS; t.adoptedAt = new Date().toISOString(); writeJSON(paths.board, b); } });
  appendEvent({ type: 'night', agent: AVENGERS, lane: AVENGERS, loop: true, detail: `🦸 took over ${id} from a paused lane` });
}
const adoptMessage = (t) => `🦸 No free card, so take over ${t.id} "${t.title}" (${t.status}): lane ${t.lane || 'A'} was building it when Avenger mode paused it. Work IN ITS TREE: cd ${cardDir(t)} (branch ${t.branch || `feat/${t.id}`}; git status shows its unfinished work — never check that branch out in your own tree). Read the card (node factory/bin/factory.mjs task show ${t.id}) and continue the KANBAN LOOP from where it stands. Add a card note when you start and after every step (task note ${t.id} "…"), so lane ${t.lane || 'A'} can take it back when it wakes. Write an avenger-report block.`;
function avengerLoop(n, st, rn, r) {
  if ((r.background || []).length) return;
  const k = n.loop.key;
  if (k === st.key && Date.now() - st.last < Math.min(30 * 60_000, Number(process.env.FACTORY_NUDGE_MS || 45_000) * 4 ** (st.repeats + 1))) return;
  st.repeats = k === st.key ? st.repeats + 1 : 0; st.key = k; st.last = Date.now();
  if (st.repeats >= 4) return;
  appendEvent({ type: 'night', agent: AVENGERS, lane: AVENGERS, loop: true, detail: `🔁 ${n.loop.name} loop item → ${n.loop.item.slice(0, 100)}` });
  rn.prompt(loopMessage(n.loop), { fromHuman: false });
}
// ---------- 🦸 Avenger mode: only the Avengers (the senior team) work; everyone else and the HQ's Chief pause ----------
const hhmm = (t = Date.now()) => new Date(t).toISOString().slice(11, 16);
const appendReport = (text) => { try { fs.mkdirSync(path.dirname(avengerReportPath()), { recursive: true }); fs.appendFileSync(avengerReportPath(), text); } catch (e) { console.error(`avenger report: ${e.message}`); } };
function setAvenger(on) {
  const st = avengerState();
  if (!!on === (st.on === true)) return { ok: true, on: !!on };
  if (on && !avengers) return { error: 'The Avengers are switched off in this factory (designer → Avengers, or config avengers.enabled)' };
  const now = Date.now();
  if (on) {
    writeJSON(avengerPath(), { on: true, since: now });
    appendReport(`${fs.existsSync(avengerReportPath()) ? '\n' : '# 🦸 Avenger report\nWhat the Avengers did while the rest of the factory was paused. The Janitor reads it when normal mode is back and tells every lane what it missed.\n'}\n# Avenger mode ON ${new Date(now).toISOString().slice(0, 10)} ${hhmm(now)} UTC\n`);
    appendEvent({ type: 'night', agent: 'you', loop: true, detail: `🦸 AVENGER MODE ON — only the Avengers work (${avModel()}); every other lane, loop and the Chief pause` });
    for (const rr of runners) if (rr !== avengers) rr.hold();
    avengers.prompt(`🦸 AVENGER MODE IS ON (since ${hhmm(now)} UTC). You are the whole factory now: the console gives you cards like a builder lane. Keep the avenger report (${avengerReportPath()}) up to date after every card and decision.`, { fromHuman: false });
  } else {
    const cards = board().tasks.filter((t) => t.lane === AVENGERS && Date.parse(t.updated || 0) >= (st.since || 0));
    appendReport(`\n# Avenger mode OFF ${hhmm(now)} UTC (on since ${hhmm(st.since || now)})\nCards on the Avengers' lane: ${cards.length ? cards.map((t) => `${t.id} ${t.status} "${t.title}"`).join(' · ') : 'none'}\n`);
    const took = board().tasks.filter((t) => t.adopted === AVENGERS && !['done', 'dropped'].includes(t.status));
    const hold = [...new Set(took.map((t) => LANE_NAME_OF[t.lane || 'A']).filter(Boolean))]; // their lanes wait until the Avengers handed over
    writeJSON(avengerPath(), { on: false, since: 0, lastOn: st.since || 0, lastOff: now, debrief: now, hold });
    appendEvent({ type: 'night', agent: 'you', loop: true, detail: '🦸 Avenger mode OFF — the factory wakes up; the Janitor tells every lane what it missed' });
    if (avengers) avengers.prompt('🦸 Normal mode is back: the other lanes wake up. Write your last avenger-report block NOW (what you are on, what is unfinished). Finish the card you are on (it stays yours), start no new cards, and from now on work only when the human writes to you.' + (took.length ? ` Cards you TOOK OVER from paused lanes (${took.map((t) => t.id).join(', ')}): do not finish them — commit your work in progress on their branch, write a handover note on each card (task note), then leave them; their lanes take them back once you are idle.` : '') + (AV_LOOPS().length ? ' Loop items you were on: commit, tick/log them in the loop brief.' : ''), { fromHuman: false });
    for (const rr of runners) if (rr !== avengers && !hold.includes(rr.name)) rr.release();
  }
  return { ok: true, on: !!on };
}
/** After Avenger mode: once the Avengers wrote their last report block (idle, or 15 min at most), the janitor debriefs every lane. */
function avengerDebrief() {
  const st = avengerState();
  if (st.on || !st.debrief) return;
  const a = avengers?.snapshot();
  if (a && (a.working || a.queued) && Date.now() - st.debrief < 15 * 60_000) return;
  writeJSON(avengerPath(), { ...st, debrief: 0, hold: [] });
  const took = board().tasks.filter((t) => t.adopted === AVENGERS);
  if (took.length) withLock('board', () => { const b = board(); for (const t of b.tasks) if (t.adopted === AVENGERS) { delete t.adopted; t.notes = [...(t.notes || []), { at: new Date().toISOString(), by: AVENGERS, text: `🦸 handed back to lane ${t.lane || 'A'} after Avenger mode (they worked on it in ${cardDir({ lane: t.lane })}; see the notes above and git log)` }]; } writeJSON(paths.board, b); });
  for (const name of st.hold || []) {
    const rr = BY_LANE[name]; if (!rr) continue;
    const mine = took.filter((t) => LANE_NAME_OF[t.lane || 'A'] === name).map((t) => t.id);
    if (mine.length) rr.prompt(`🦸 While you were paused the Avengers took over ${mine.join(', ')} in your tree. Before you continue: read the card notes (task show), git log and git status — their work in progress is committed on the branch. Then continue the card.`, { fromHuman: false });
    rr.release();
  }
  const archive = `avenger-report-${new Date(st.debrief).toISOString().slice(0, 16).replace(/[-:T]/g, '')}.md`;
  const msg = `🦸 DEBRIEF: Avenger mode ran ${hhmm(st.lastOn || st.debrief)}–${hhmm(st.debrief)} UTC while every other lane was paused. Read ${avengerReportPath()} now. Then tell each lane what it missed with node factory/bin/factory.mjs tell <lane> "…" (foreman, foreman-b, ux, product, quick — only lanes that are on): what shipped, decisions that bind them, cards and code areas the Avengers touched that they work in. One short message per lane, only what matters to it; skip a lane with nothing relevant. Then move the report to ${path.join(path.dirname(avengerReportPath()), archive)} so the next run starts fresh, and say in one line who you told what.`;
  if (janitor) { janitor.prompt(msg, { fromHuman: false }); appendEvent({ type: 'janitor', agent: 'janitor', detail: 'woke up: 🦸 avenger debrief' }); }
  else if (runner) runner.prompt(msg.replace('tell each lane', 'take what concerns you, and tell each other lane'), { fromHuman: false });
}

// ---------- 🧹 watchdog (free) + janitor (LLM, only when needed) ----------
const JAN_FILE = path.join(STATE, 'janitor.json');
let jan = readJSON(JAN_FILE, { lastRun: 0, lastActivityCount: 0 });
const saveJan = () => writeJSON(JAN_FILE, jan);
function wakeJanitor(reason) {
  if (!janitor || avengerMode()) return; // 🦸 the janitor sleeps through Avenger mode
  const js = janitor.snapshot();
  if (js.working || js.queued || js.resumeAt > Date.now()) return;
  if (Date.now() - (jan.lastRun || 0) < 20 * 60_000 && !/^(human|deep)/.test(reason)) return; // max every 20 min (the hourly report always runs)
  if (/^(team loop|foreman busy)/.test(reason) && reason === jan.lastReason && (jan.sameCount || 0) >= 2) return; // same problem twice → stop burning tokens, wait for change
  jan.sameCount = reason === jan.lastReason ? (jan.sameCount || 0) + 1 : 1;
  jan.lastRun = Date.now();
  jan.lastReason = reason;
  saveJan();
  const r = runner?.snapshot();
  const tasks = board().tasks.filter((t) => t.status !== 'done' && t.status !== 'dropped').map((t) => `${t.id} ${t.status} r${t.rank} "${t.title}"`);
  const usage = Object.fromEntries(agents ? Object.values(agents).filter((a) => a.tokens).map((a) => [a.name, a.tokens]) : []);
  const recent = timeline.slice(-25).map((e) => `${new Date(e.ts).toISOString().slice(11, 16)} ${e.lane || ''} ${e.type} ${String(e.detail || e.text || '').split('\n')[0].slice(0, 120)}`);
  appendEvent({ type: 'janitor', agent: 'janitor', detail: `woke up: ${reason}` });
  const since = jan.lastAnalysis ? new Date(jan.lastAnalysis).toISOString() : 'never';
  if (/^deep analysis/.test(reason)) { jan.lastAnalysis = Date.now(); saveJan(); }
  // 🩺 mechanical health check first (async: it calls back into /api/state) — findings go to the top of the wake message
  execFile(process.execPath, [path.join(paths.agents, '../../factory/bin/janitor-health.mjs')], { timeout: 150_000, cwd: path.join(paths.agents, '../..') }, (err, out) => {
    const health = String(out || '').trim() || `health check failed: ${err?.message || 'no output'}`;
    try { recordHealth(STATE, health); } catch {}
    sendJanitor(reason, since, r, tasks, usage, recent, health, js);
  });
}
function sendJanitor(reason, since, r, tasks, usage, recent, health, js) {
  const hqBlock = [hqDirectives(), hostLine(), limitLine()].filter(Boolean).join('\n');
  const jmsg = (`${/^deep/.test(reason) ? 'DEEP ANALYSIS' : 'Check-up'}. Trigger: ${reason} · last deep analysis: ${since}
${hqBlock ? `${hqBlock}\n` : ''}🩺 Health (factory/bin/janitor-health.mjs — act on every ❌ first, explain every ⚠ in your report):
${health}
Foreman: ${JSON.stringify({ status: r?.status, working: r?.working, queued: r?.queued, pending: r?.pending?.length, resumeAt: r?.resumeAt, background: r?.background?.map((b) => b.who) })}
Full send: ${night.on} · Team auto: ${config().team?.auto !== false}
Open cards: ${tasks.join(' | ') || 'none'}
Tokens per agent (session totals): ${JSON.stringify(usage)}
Foreman-lane cost so far (lane A main session only; not UX/janitor/subagents — use janitor-report): $${(r?.cost || 0).toFixed(2)}
Recent timeline:
${recent.join('\n')}`);
  // routine wake-ups start fresh (memory = factory/state/janitor-notes.md); a chat with the human keeps its session —
  // unless it is already ≥ 120k (janitor session b97b0b8b: 337 calls, avg 186k / max 367k ctx, $40 in 6h, 2026-12-22)
  if (!/^human/.test(reason) && config().janitor?.freshSession !== false && js.sessionId && !js.pending?.length && (Date.now() - (jan.lastHuman || 0) > 30 * 60_000 || (js.ctx || 0) >= 120_000)) return freshThenPrompt(janitor, jmsg, reason.slice(0, 40));
  janitor.prompt(jmsg, { fromHuman: false });
}
/** UI truth: an agent only shows as working if the runner still sees it (stream activity) or it spoke within 3 min. */
function reconcileAgents() {
  if (!runner) return;
  const live = new Set([...(runner.snapshot().background || []).map((b) => b.who), ...(runner.snapshot().steps || []).filter((x) => x.state === 'run').map((x) => x.who)]);
  const now = Date.now();
  for (const a of Object.values(agents)) {
    if (['foreman', 'product', 'janitor'].includes(a.name)) continue;
    if (['working', 'thinking', 'waiting'].includes(a.status) && !live.has(a.name) && now - a.lastTs > 3 * 60_000) {
      setStatus(a, 'idle', now, 'finished (no activity)');
      a.instances = [];
      dirty = true;
    }
  }
}
function watchdog() {
  if (!runner) return;
  reconcileAgents();
  const r = runner.snapshot();
  const now = Date.now();
  const hasWork = !!nextWork(undefined, { skipShip: true });
  // 1) busy but silent for 20 min (and no background agent talking) → maybe hung
  if (r.status === 'busy' && r.live && now - r.live.since > 20 * 60_000 && !(r.background || []).length && !r.pending.length) wakeJanitor('foreman busy but silent for 20+ min — hung tool?');
  // 2) work exists, nobody works, the team loop gave up (stuck counter)
  if (hasWork && !r.working && (nudgeState.A?.repeats || 0) >= 4) wakeJanitor(`team loop stuck: ${nudgeState.A?.key}`);
  // 3) work exists but the loop is off and night mode off for 2h → remind via janitor
  // 4) routine deep analysis: OFF by default (everyMinutes 0) — the Chief Janitor (HQ) runs the hourly analysis for every
  //    factory; this janitor wakes on local trouble (1–2) and when the Chief or the human writes. everyMinutes > 0 re-enables it.
  const jc = janitorCfg();
  const everyMin = Number(jc.everyMinutes ?? (jc.everyHours ? jc.everyHours * 60 : 0)) || 0;
  const activity = timeline.length;
  if (everyMin > 0 && now - (jan.lastAnalysis || 0) > everyMin * 60_000) {
    const quiet = activity === jan.lastActivityCount;
    jan.lastActivityCount = activity;
    wakeJanitor(`deep analysis (every ${everyMin} min${quiet ? ', quiet hour' : ''}): keep it running + optimize`);
  }
}

// ---------- snapshot ----------
const count = (file, re) => { try { return (fs.readFileSync(file, 'utf8').match(re) || []).length; } catch { return 0; } };

function snapshot() {
  const now = Date.now();
  const nowMin = Math.floor(now / 60000);
  const spark = [];
  const tokenSpark = [];
  for (let m = nowMin - WINDOW_MIN + 1; m <= nowMin; m++) {
    spark.push(perMinute[m] || 0);
    tokenSpark.push(tokenRate[m] || 0);
  }
  const cfg = config();
  const s = session();
  const run = runner?.snapshot() || null;
  const b = board();
  // A stage pointing at a finished card is stale (the shipper finishes cards, nobody resets the lane): show it idle.
  const finished = new Set((b?.tasks || []).filter((t) => ['done', 'dropped'].includes(t.status)).map((t) => t.id));
  const live = (st) => (st?.stageTask && finished.has(st.stageTask) ? { ...st, stage: 'idle', stageTask: null } : st);
  const top = live({ stage: s.stage || 'idle', stageTask: s.stageTask || null });
  const lanes = Object.fromEntries(Object.entries(s.lanes || {}).map(([k, l]) => [k, live(l)]));
  const out = {
    now,
    lastEventTs,
    stage: top.stage,
    stageTask: top.stageTask,
    lanes,
    cycle: s.cycle || 0,
    project: { slug: project.slug, title: project.title, hqUrl: project.hqUrl, appUrl: project.appUrl, prodUrl: project.prodUrl, local: LOCAL },
    firstChange: suggestedChange(),
    autonomy: cfg.autonomy,
    contextWindow: cfg.contextWindow || 200000,
    agents: Object.values(agents),
    activity: activity.slice(-60),
    timeline: timeline.slice(-150),
    board: b,
    gates: gates().items.filter((g) => g.status === 'open'),
    metrics: { ...metrics, cost: run?.cost ?? metrics.cost, learnings: count(paths.learnings, /^- /gm) },
    spark,
    tokenSpark,
    visionTodo: count(paths.vision, /_TBD/g),
    runner: run,
    shipping: { now: shipping, queue: shipQueue },
    autoApprove: autoApprove(),
    quick: quick?.snapshot() || null,
    bob: bob ? { ...bob.snapshot(), openTickets: bobOpenTickets() } : null,
    ux: ux ? { ...ux.snapshot(), run: !!uxCfg().run, card: board().tasks.find((t) => t.lane === 'UX' && !['done', 'dropped'].includes(t.status))?.id || null } : null,
    laneB: laneB ? { ...laneB.snapshot(), cards: board().tasks.filter((t) => t.lane === 'B' && !['done', 'dropped'].includes(t.status)).map((t) => t.id) } : null,
    product: product?.snapshot() || null,
    janitor: janitor ? { ...janitor.snapshot(), lastRun: jan.lastRun || 0, reason: jan.lastReason || '', say: [...timeline].reverse().find((e) => e.type === 'janitor' && !e.change)?.detail || '', report: (({ ts, detail } = {}) => (ts ? { ts, detail } : null))([...timeline].reverse().find((e) => e.type === 'janitor' && e.change)) } : null,
    team: { auto: config().team?.auto !== false },
    night: { on: false, since: 0 },
    fullSend: { on: night.on, since: night.since },
    avenger: { ...avengerState(), model: avModel(), team: AV_TEAM().members.map((m) => m.agent), report: fs.existsSync(avengerReportPath()), available: !!avengers },
    avengers: avengers ? { ...avengers.snapshot(), cards: board().tasks.filter((t) => t.lane === AVENGERS && !['done', 'dropped'].includes(t.status)).map((t) => t.id) } : null,
    readOnly: READ_ONLY,
    teams: Object.fromEntries(Object.entries(teams).map(([id, r]) => [id, r.snapshot()])),
    design: designInfo(),
  };
  return out;
}

function broadcast() {
  if (!dirty || !clients.size) return;
  dirty = false;
  const data = `event: state\ndata: ${JSON.stringify(snapshot())}\n\n`;
  for (const res of clients) res.write(data);
}

// ---------- gates answered from the UI ----------
function closeGate(id, verdict, note) {
  return withLock('gates', () => {
    const all = gates();
    const g = all.items.find((x) => x.id === id && x.status === 'open');
    if (!g) return null;
    Object.assign(g, { status: verdict, closed: new Date().toISOString(), note: note || '', by: 'human' });
    writeJSON(paths.gates, all);
    appendEvent({ type: 'gate', agent: 'you', action: verdict, gate: g.id, task: g.task, detail: g.question + (note ? ` — ${note}` : '') });
    return g;
  });
}

// ---------- the suggested first change of a new local app ----------
const suggestedChange = () => firstChange({ local: LOCAL, runner: !!runner, tasks: board().tasks, title: project.title });
/** Puts it on the board through the CLI (one place that numbers cards). Synchronous, so a double click finds a non-empty board. */
function addFirstChange() {
  const c = suggestedChange();
  if (!c) return { error: 'the board already has cards' };
  execFileSync(process.execPath, [path.join(ROOT_DIR, 'factory/bin/factory.mjs'), 'task', 'add', c.title, '--size', 'S', '--why', c.why], { cwd: ROOT_DIR, env: { ...process.env, FACTORY_ROOT: ROOT_DIR_TEAM } });
  dirty = true;
  return { ok: true };
}

// ---------- kanban actions from the UI ----------
const CARD_MODELS = ['opus', 'sonnet']; // 🎛 per-card foreman model (Kanban sheet → Model)
function kanban({ id, action, text, before }) {
  const res = withLock('board', () => {
    const b = board();
    const t = b.tasks.find((x) => x.id === id);
    if (!t) return { error: 'no such task' };
    const stamp = new Date().toISOString();
    if (action === 'approve') {
      if (t.status !== 'waiting') return { error: 'only cards in "Your review" can be approved' };
      t.status = 'approved';
    } else if (action === 'feedback') {
      if (!String(text || '').trim()) return { error: 'feedback text is empty' };
      t.feedback.push({ at: stamp, text: String(text).trim() });
      t.status = 'changes';
    } else if (action === 'drop') {
      t.status = 'dropped';
    } else if (action === 'restore') {
      t.status = 'backlog';
    } else if (action === 'model') {
      const m = String(text || '');
      if (m && !CARD_MODELS.includes(m)) return { error: `model must be one of: ${CARD_MODELS.join(', ')} (or empty = default)` };
      t.model = m || null;
    } else if (action === 'rank') {
      // put t right before `before` (or at the end) among open backlog cards
      const list = b.tasks.filter((x) => ['backlog', 'spec', 'ready', 'changes'].includes(x.status) && x.id !== t.id).sort((p, q) => p.rank - q.rank);
      const i = before ? list.findIndex((x) => x.id === before) : list.length;
      list.splice(i < 0 ? list.length : i, 0, t);
      list.forEach((x, k) => { x.rank = (k + 1) * 10; });
    } else return { error: 'unknown action' };
    t.updated = stamp;
    writeJSON(paths.board, b);
    return { ok: true, task: { id: t.id, status: t.status } };
  });
  if (res.ok && action !== 'rank') {
    appendEvent({ type: 'task', agent: 'you', action, task: id, detail: action === 'feedback' ? text : action === 'model' ? `model=${text || 'default'}` : res.task.status });
    if (action === 'drop') spawnPreviewDown(id);
    if (action === 'approve') queueShip(id);
  }
  return res;
}
// ---------- 🚀 shipper: approved cards are merged + tested + deployed by the console itself ----------
const shipQueue = [];
const autoTried = new Set();
let shipping = null;
function queueShip(id) {
  if (shipping === id || shipQueue.includes(id)) return;
  shipQueue.push(id);
  runShip();
}
function runShip() {
  if (shipping || !shipQueue.length || !runner) return;
  shipping = shipQueue.shift();
  const id = shipping;
  appendEvent({ type: 'night', agent: 'foreman', loop: true, detail: `🚀 shipping ${id}: merge → tests → deploy` });
  import('node:child_process').then(({ spawn }) => {
    const p = spawn('bash', [path.join(ROOT_DIR, 'scripts/ship.sh'), id], { cwd: ROOT_DIR, env: { ...process.env, FACTORY_ROOT: process.env.FACTORY_ROOT || ROOT_DIR } });
    let out = '';
    // full ship output on disk (Chief 2026-12-30: T-504's ⏱ split + 🧪 scope were lost — only the last 4 KB stayed in memory)
    const logFile = path.join(STATE, `ship-${id}.log`);
    try { fs.writeFileSync(logFile, `# ship ${id} ${new Date().toISOString()}\n`); } catch {}
    const take = (c) => { out = (out + c).slice(-4000); try { fs.appendFileSync(logFile, c); } catch {} for (const line of String(c).split('\n')) if (/^(▶|✅|✖|⚠|⏱|🧪|⏳)/.test(line)) appendEvent({ type: 'night', agent: 'foreman', loop: true, detail: `🚀 ${id}: ${line.slice(0, 200)}` }); };
    p.stdout.on('data', take);
    p.stderr.on('data', take);
    p.on('exit', (code) => {
      if (code === 5) wakeJanitor(`ship of ${id} failed at deploy — production may be degraded. Log: /tmp/ship-${id}.log`);
      else if (code === 8) wakeJanitor(`ship of ${id}: the merge failed without a conflict, nothing was deployed and the card stays approved. Find out why, fix it, then ship it again. Log: ${logFile}`);
      else if (code && code !== 3 && code !== 4) appendEvent({ type: 'night', agent: 'foreman', loop: true, detail: `🚀 ${id}: ship script exited ${code}: ${out.trim().split('\n').pop()}` });
      shipping = null;
      dirty = true;
      // shipped + queue empty → the runtime tree follows main (no 20-min 'runtime behind' alarm after every ship)
      if (code === 0 && !shipQueue.length) spawn('bash', [path.join(ROOT_DIR, 'scripts/runtime-sync.sh')], { cwd: ROOT_DIR, stdio: 'ignore', detached: true }).unref();
      setTimeout(runShip, 1000);
    });
  });
}
setTimeout(() => { for (const t of board().tasks) if (t.status === 'approved') queueShip(t.id); }, 3000); // after a restart

function spawnPreviewDown(id) {
  import('node:child_process').then(({ spawn }) => spawn('bash', [path.join(paths.agents, '../../scripts/preview.sh'), 'down', id], { cwd: path.join(paths.agents, '../..'), stdio: 'ignore', detached: true }).unref());
}

// ---------- http ----------
const voice = createVoice({ env: process.env, dir: process.env.FACTORY_VOICE_DIR || path.join(STATE, 'voice'), config: () => config().voice, findTurn: (lane, ts) => timeline.findLast((e) => e.type === 'turn' && (e.lane || 'foreman') === lane && e.ts === ts) });
const clients = new Set();
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2' };

function body(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1_000_000) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

const jStatsCache = new Map();
function janitorStatsCached(hours) {
  const hit = jStatsCache.get(hours);
  if (hit && Date.now() - hit.at < 60_000) return hit.data;
  const data = janitorStats({ state: STATE, hours });
  jStatsCache.clear(); jStatsCache.set(hours, { at: Date.now(), data });
  return data;
}
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

// ---------- 🧩 designer ----------
const NOW_RUNNING = JSON.stringify({ ...D, layout: 0 });
const designGet = () => { const a = activeDesign(); return { waiting: JSON.stringify({ ...a.design, layout: 0 }) !== NOW_RUNNING, design: a.design, custom: a.custom, broken: !!a.broken, rev: revision(), agents: catalog(), library: library(), skills: skills(), saved: savedDesigns(), history: history(), applying: applying.busy, error: applying.error }; };
async function designPost(what, b) {
  try {
    const wait = async (r) => { // quick in the normal case; behind a running ship it can take a while → the page keeps polling
      dirty = true; r.done.then(() => { dirty = true; });
      const why = await Promise.race([r.done, new Promise((ok) => setTimeout(() => ok(null), 20_000))]);
      return why ? { error: why } : { ok: true, nothing: !!r.nothing, pending: why === null };
    };
    const leaves = (d) => enabled && move.plan(normalizeDesign(d)).leaving.length > 0;
    if (what === '/move') { move.start(b); dirty = true; return { ok: true }; }
    if (what === '/move-cancel') { move.cancel(); dirty = true; return { ok: true }; }
    if (what === '/move-now') { move.hurry(); dirty = true; return { ok: true }; }
    if (['', '/undo'].includes(what) && movingNow()) return { error: 'A move to a new factory is running. Wait for it or cancel it first.' };
    if (what === '') return leaves(b.design) ? { error: 'A team leaves with this change, so it needs a move. Reload the page and save again.' } : await wait(saveDesign(b));
    if (what === '/undo') { const r = undo(b.commit, leaves); return r.move ? { ok: true, move: r.move } : await wait(r); }
    if (what === '/save-as') return { ok: true, ...saveAs(b) };
    if (what === '/library') { saveToLibrary(b.id); return { ok: true }; }
    return { error: 'unknown' };
  } catch (e) { return { error: String(e.message || e).split('\n')[0].slice(0, 400) }; }
}

async function api(req, res, url) {
  // Permission requests come from the local MCP helper (shared secret), not from browsers.
  if (url.pathname === '/api/permission-withdraw' && req.method === 'POST') {
    const rr = runners.find((x) => req.headers['x-factory-token'] === x.TOKEN);
    if (!rr) return json(res, 403, { error: 'forbidden' });
    return json(res, 200, { ok: rr.withdraw(await body(req)) });
  }
  if (url.pathname === '/api/permission' && req.method === 'POST') {
    const rr = runners.find((x) => req.headers['x-factory-token'] === x.TOKEN);
    if (!rr) return json(res, 403, { error: 'forbidden' });
    const reqBody = await body(req);
    // Kanban: the human is only in the loop via Product (brainstorm) and the review column → the foreman decides alone.
    const autonomous = ((rr.name === 'foreman' && config().team?.auto !== false) || (rr.name === AVENGERS && avengerMode())) && reqBody.tool_name === 'AskUserQuestion';
    // Product chat: the human is right there → their questions always go to the human. Janitor never waits for anyone.
    const decision = rr.name === 'bob' ? bobPermissionDecision() : (rr.name === 'janitor' ? janitorDecision(reqBody) : rr.name !== 'product' && nightDecision(reqBody, autonomous)) || await rr.request(reqBody);
    return json(res, 200, decision);
  }
  // Everything else mutating must come from our own UI (custom header → no cross-site forms).
  if (req.headers['x-factory-ui'] !== '1') return json(res, 403, { error: 'missing ui header' });
  const b = await body(req);
  if (url.pathname === '/api/gate') {
    const g = closeGate(b.id, b.verdict === 'rejected' ? 'rejected' : 'approved', b.note);
    if (!g) return json(res, 404, { error: 'no such open gate' });
    if (runner) cardRunner(g.task).prompt(`[Gate ${g.id}${g.task ? ` · ${g.task}` : ''}] "${g.question}" → ${g.status.toUpperCase()}${b.note ? `. Human note: ${b.note}` : ''}. Continue the pipeline accordingly.`, { fromHuman: false });
    return json(res, 200, { ok: true });
  }
  if (url.pathname.startsWith('/api/design')) { const r = await designPost(url.pathname.slice(11), b); return json(res, r.error ? 400 : 200, r); }
  if (!runner) return json(res, 409, { error: 'runner is not enabled on this host' });
  if (url.pathname === '/api/prompt') {
    const text = String(b.text || '').trim();
    if (!text) return json(res, 400, { error: 'empty' });
    const lr = laneRunner(b.lane);
    if (!lr) return json(res, 409, { error: 'this team is switched off or doesn’t exist' });
    if (b.from && DESIGN.custom && designTeam(D, b.from) && !linkRight(D, b.from, b.lane, b.kind || 'talk')) return json(res, 403, { error: 'the factory design doesn’t allow that' });
    // 🧽 Product chat never reset: 195k avg / 367k max context, $34/h (2026-12-22). Specs + cards hold its memory →
    // a human message after ≥ 20 min idle with ≥ 120k context starts a fresh session.
    // Same for the janitor and quick chats (janitor avg 186k, quick avg 120k, 2026-12-22): their memory = notes file / git.
    const FRESH_HINT = { product: 'earlier ideas live on the board and in task specs: node factory/bin/factory.mjs board / task show T-x', janitor: 'your memory = factory/state/janitor-notes.md + git log', quick: 'earlier work is in git log and the files themselves' };
    const ps = FRESH_HINT[b.lane] && lr.snapshot();
    // 'stopped' = no process since a console restart, session resumable → as idle as it gets (foli 2026-12-29 09:16: product
    // resumed a 224k session because the restarted runner was 'stopped', not 'idle', and the fresh-session rule never fired)
    const psIdle = ps && ps.sessionId && ['idle', 'stopped'].includes(ps.status) && !ps.queued && !(ps.background || []).length;
    // Hard cap: a continuous brainstorm never idles 20 min (product 245830a5: 282 calls, avg 169k, max 367k, $42 in 6h, 2026-12-23)
    // → at ≥ 250k reset even mid-chat, carrying a recap of the last chat turns so the thread isn't lost.
    const hardCap = psIdle && ps.ctx >= 250_000;
    if (hardCap || (psIdle && ps.ctx >= 120_000 && ps.idleSince && Date.now() - ps.idleSince >= 20 * 60_000)) {
      const recap = hardCap ? chatRecap(b.lane) : '';
      appendEvent({ type: 'chat', role: 'human', agent: 'you', lane: b.lane, text });
      if (b.lane === 'janitor') { jan.lastHuman = Date.now(); saveJan(); }
      freshThenPrompt(lr, `${recap}${text}\n\n(Fresh session for token hygiene — ${FRESH_HINT[b.lane]}.)`, `${b.lane} ctx ${Math.round(ps.ctx / 1000)}k, ${hardCap ? 'hard cap' : `idle ${Math.round((Date.now() - (ps.idleSince || Date.now())) / 60_000)} min`}`);
      return json(res, 200, { ok: true, fresh: true });
    }
    // Only the human lifts a usage-limit pause. `tell` from another lane or the Chief waits in the queue (D-1, 2026-12-31: any
    // agent message woke a paused build lane early, before the priority lane got the fresh budget).
    lr.prompt(text, { liftPause: !b.from && !/^\[(from|WORK from|SENT BACK by) /.test(text) });
    if (b.lane === 'janitor') { jan.lastHuman = Date.now(); saveJan(); } // keeps the chat session (no fresh reset for 30 min)
    return json(res, 200, { ok: true });
  }
  if (url.pathname.startsWith('/api/permission/')) {
    const id = url.pathname.split('/').pop();
    const ok = runners.some((x) => x.decide(id, b));
    return json(res, ok ? 200 : 404, { ok });
  }
  if (url.pathname === '/api/fullsend' || url.pathname === '/api/autoapprove' || url.pathname === '/api/night') { setNight(b.on); return json(res, 200, { ok: true, on: night.on }); }
  if (url.pathname === '/api/avenger') { const r = setAvenger(b.on); dirty = true; return json(res, r.error ? 409 : 200, r); }
  if (url.pathname === '/api/janitor') { if (!janitor) return json(res, 409, { error: 'janitor disabled' }); jan.lastRun = 0; wakeJanitor('human asked for a check-up'); return json(res, 200, { ok: true }); }
  if (['/api/stop', '/api/new-session'].includes(url.pathname) && !laneRunner(b.lane)) return json(res, 409, { error: 'this team is switched off' });
  if (url.pathname === '/api/stop') { laneRunner(b.lane).stop(); return json(res, 200, { ok: true }); }
  if (url.pathname === '/api/new-session') { laneRunner(b.lane).newSession(); return json(res, 200, { ok: true }); }
  if (url.pathname === '/api/first-change') { const r = addFirstChange(); return json(res, r.error ? 409 : 200, r); }
  if (url.pathname === '/api/task') { const r = kanban(b); return json(res, r.error ? 400 : 200, r); }
  return json(res, 404, { error: 'unknown' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    const denied = accessCheck(req);
    if (denied) { res.writeHead(denied.code, denied.headers); return res.end(denied.body); }
    if (readOnlyBlocks(req.method, url.pathname, READ_ONLY)) return json(res, 403, { error: 'preview is read-only' });
    if (await bobRoute(req, res, url, { tokenFile: BOB_TOKEN_FILE })) return; // bearer token, ticket ops only
    if (await voiceRoute(voice, req, res, url)) return;
    if (await contextRoute(req, res, url, { root: ROOT_DIR_TEAM, json })) return; // 📎 uploads (raw body, own 25 MB cap)
    if (url.pathname === '/api/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(`event: state\ndata: ${JSON.stringify(snapshot())}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (url.pathname === '/api/state') return json(res, 200, snapshot());
    if (url.pathname === '/api/design' && req.method === 'GET') return json(res, 200, designGet());
    if (url.pathname.startsWith('/api/design/saved/') && req.method === 'GET') { const d = savedDesign(url.pathname.slice(18)); return d ? json(res, 200, d) : json(res, 404, { error: 'no such design' }); }
    // 🗺 explainable factory (agent panel, who wrote to whom): overview + per-agent depth, read-only (factory/lib/architecture.mjs)
    if (url.pathname === '/api/architecture') return json(res, 200, { ...archOverview(ROOT_DIR_TEAM, paths.events, Number(url.searchParams.get('hours')) || 24) });
    if (url.pathname.startsWith('/api/architecture/agent/')) { const d = archAgent(ROOT_DIR_TEAM, paths.events, decodeURIComponent(url.pathname.slice(24)), Number(url.searchParams.get('hours')) || 24); return d ? json(res, 200, d) : json(res, 404, { error: 'unknown agent' }); }
    // 🧹 janitor state pages (additive, read-only): KPIs + series, cards, ships, agents, incidents, tunings, health — cached 60 s
    if (url.pathname === '/api/janitor' && req.method === 'GET') return json(res, 200, janitorStatsCached(Number(url.searchParams.get('hours')) || 24));
    if (url.pathname.startsWith('/api/') && req.method === 'POST') return await api(req, res, url);

    // 🎨 console v2 lives in public/v2/: a directory serves its index.html (/v2 → /v2/ so relative imports resolve)
    if (/^\/lib\/(design|move)\.mjs$/.test(url.pathname)) { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }); return fs.createReadStream(path.join(ROOT_DIR, 'factory', url.pathname)).pipe(res); } // the designer checks with the same rules
    const { file, redirect, temporary } = staticTarget(PUBLIC, url.pathname, url.search);
    if (redirect) { res.writeHead(temporary ? 302 : 301, { Location: redirect }); return res.end(); }
    if (!file) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    if (!res.headersSent) json(res, 500, { error: String(e.message || e) });
  }
});
server.requestTimeout = 0; // permission requests may wait hours for the human
server.headersTimeout = 60_000;

// 🧯 A drain left by the restart waiter (systemctl restart kills it before its EXIT trap runs) blocked new cards
// for 20 min after every restart (2026-12-23 09:10). A live waiter re-touches it within 10 s, so clearing it at boot is safe.
try { fs.unlinkSync(drainPath()); } catch {}

for (const host of BIND) {
  if (host === BIND[0]) server.listen(PORT, host, () => console.log(`🏭 Factory on http://${host}:${PORT}${runner ? ' · runner ON' : ''}`));
  else http.createServer(server.listeners('request')[0]).listen(PORT, host).requestTimeout = 0;
}

initialLoad();

const watched = {};
let teamsErr = '';
let bobTickErr = ''; // log a failing bob tick once, not every 300 ms
setInterval(() => {
  if (consoleStopping) return;
  if (readNew()) dirty = true;
  for (const f of [paths.board, paths.gates, paths.session, paths.learnings, paths.vision, paths.config, BOB_FILE]) {
    let m = 0;
    try { m = fs.statSync(f).mtimeMs; } catch {}
    if (watched[f] !== m) { watched[f] = m; dirty = true; }
  }
  nightGates();
  teamNudge();
  // 🖥 UX rounds are an optional loop: they wait while the host is under pressure or an HQ directive is open (2 build lanes, not 3)
  try { if (Date.now() - moveAt > 2000 && enabled && !READ_ONLY) { moveAt = Date.now(); if (move.tick()) dirty = true; } } catch (e) { const m = String(e.message || e).slice(0, 160); if (m !== moveErr) { moveErr = m; appendEvent({ type: 'runner', agent: 'janitor', detail: `move: ${m}` }); } }
  try { if (!avengerMode() && !movingNow() && !underPressure() && !savingLimit() && !hqDirectives() && uxTick({ ux, fresh: (rn, msg, why, cb) => freshThenPrompt(rn, `${reviewNote('ux')}${msg}`, why, cb), board: board(), ciAge: makeCiRunning(UX_DIR) })) dirty = true; } catch (e) { appendEvent({ type: 'runner', agent: 'ux', detail: `ux tick failed: ${String(e.message || e).slice(0, 120)}` }); }
  watchdog();
  avengerDebrief();
  try { if (DESIGN.custom && enabled && teamsTick({ design: D, runners: BY_LANE, fresh: freshThenPrompt, paused: !!movingNow() || draining() || underPressure() || savingLimit() || avengerMode() })) dirty = true; } catch (e) { const m = String(e.message || e).slice(0, 160); if (m !== teamsErr) { teamsErr = m; appendEvent({ type: 'runner', agent: 'janitor', detail: `team wake-up failed: ${m}` }); } }
  if (!avengerMode()) try { // 🛟 deliver handoffs (🦸 Bob sleeps through Avenger mode), report finished cards, wake Bob (cheap: plain reads unless something is pending)
    const r = bobTick({ bob, lanes: { janitor, quick, foreman: runner }, timeline, board: board(), fresh: freshThenPrompt, bobDir: BOB_DIR });
    if (r.delivered || r.woke) dirty = true;
    bobTickErr = '';
  } catch (e) { const m = String(e.message || e).slice(0, 160); if (m !== bobTickErr) appendEvent({ type: 'bob', agent: 'bob', detail: `tick failed: ${m}` }); bobTickErr = m; }
  for (const t of board().tasks) { // approved cards ship (human Approve or 🚀 full send) — one attempt per card version
    const key = `${t.id}@${t.updated}`;
    const want = t.status === 'approved' || (t.status === 'waiting' && night.on);
    if (!want || autoTried.has(key) || shipping === t.id || shipQueue.includes(t.id)) continue;
    const frontReady = trainBefore(board(), t.id).every((x) => ['waiting', 'approved', 'done', 'dropped'].includes(x.status));
    if (frontReady) { autoTried.add(key); queueShip(t.id); }
  }
  broadcast();
}, 300);
setInterval(() => { dirty = true; }, 10_000);
setInterval(() => { for (const r of clients) r.write(': ping\n\n'); }, 15_000);

// 🩺 free health probe every 10 min: a NEW ❌ finding wakes the janitor (no LLM tokens while healthy).
let lastHealthBad = '';
setInterval(() => {
  if (!janitor) return;
  execFile(process.execPath, [path.join(paths.agents, '../../factory/bin/janitor-health.mjs')], { timeout: 150_000, cwd: path.join(paths.agents, '../..') }, (err, out) => {
    try { recordHealth(STATE, String(out || '').trim() || `❌ health check failed: ${err?.message || 'no output'}`); } catch {}
    const bad = String(out || '').split('\n').filter((l) => l.startsWith('❌')).sort().join('\n');
    if (bad && bad !== lastHealthBad) wakeJanitor(`health: ${bad.split('\n')[0].slice(2, 120)}`);
    lastHealthBad = bad;
  });
}, 10 * 60_000);
