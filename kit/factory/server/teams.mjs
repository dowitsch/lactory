// 🧩 Teams from the design that the kit doesn't know: one Claude session each, in its own copy of the code (PROJECT_HOME/lane-<id>).
// The tick wakes them: on a schedule, when a shared file changes, when a card reaches a state. At most `perDay` times.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { appendEvent, readJSON, writeJSON, STATE, board } from '../lib/store.mjs';
import { project } from '../lib/project.mjs';
import { customTeams, boardRight, parseAgent, team, teamBrief } from '../lib/design.mjs';
import { mcpServers, sharedPath, hash, fileLog } from '../lib/design-store.mjs';
import { createRunner } from './runner.mjs';

export const teamDir = (id) => path.join(project.home, `lane-${id}`);
const TAKER = (dir) => `You also build cards. Follow the Foreman playbook above with these differences: your tree is ${dir} (never the main team tree), there is no dev stack here, and make ci / make test / make lint run in lane mode by themselves. Everything you call goes through your own agents only.`;

function toMain(dir) {
  if (!fs.existsSync(dir)) { execFileSync('git', ['-C', project.dirs.team, 'worktree', 'add', '-q', '--detach', dir, 'main']); return; }
  const g = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try { if (!g('branch', '--show-current') && !g('status', '--porcelain')) g('checkout', '-q', '--detach', 'main'); } catch { /* work in progress stays */ }
}

export function createTeams({ port, onChange, design, playbook, note, root }) {
  return Object.fromEntries(customTeams(design).map((t) => {
    const dir = teamDir(t.id); const file = path.join(root, '.claude/agents', `${t.leader.agent}.md`);
    const lead = () => { try { return parseAgent(fs.readFileSync(file, 'utf8')); } catch { return { body: '', model: 'inherit', tools: [] }; } };
    const a = lead(); const model = t.leader.model || a.model;
    const args = [...(model && model !== 'inherit' ? ['--model', model] : []), ...(a.tools.length ? ['--tools', [...new Set([...a.tools, 'Agent', 'Skill'])].join(',')] : [])];
    return [t.id, createRunner({
      port, onChange, name: t.id, cwd: dir, env: { FACTORY_LANE: t.id }, extraArgs: args, prepare: () => toMain(dir), mcpServers: () => mcpServers(design, t.id),
      appendSystemPrompt: () => [boardRight(design, t.id, 'take') ? `${playbook()}\n\n${TAKER(dir)}` : '', lead().body, teamBrief(design, t.id, project.dirs.team), `The human can write to you in the console. Answer short, first line = the result. When you were woken and there is nothing useful to do, say so in one line and end.`, note].filter(Boolean).join('\n\n'),
    })];
  }));
}

/** Why should this team wake up now? Pure. `st` is its memory: { files, cards, last }. Returns reasons and the new memory. */
export function wakeReasons(t, { now, st = {}, tasks = [], files = {} }) {
  const first = !st.last; const next = { ...st, files: { ...st.files }, cards: { ...st.cards }, last: st.last || now }; const why = [];
  t.triggers.forEach((g, i) => {
    if (g.type === 'schedule' && now - (st.runs?.[i] || st.last || now) >= g.everyMinutes * 60_000) { why.push(`your schedule (every ${g.everyMinutes} minutes)`); next.runs = { ...next.runs, [i]: now }; }
    if (g.type === 'file' && files[g.file]) {
      const f = files[g.file];
      if (!first && f.hash && st.files?.[g.file] !== f.hash && f.by !== t.id) why.push(`${f.path} was changed${f.by ? ` by ${f.by}` : ''}`);
      next.files[g.file] = f.hash;
    }
    if (g.type === 'card') {
      const key = `${i}`; const ids = tasks.filter((x) => x.status === g.status).map((x) => `${x.id}@${x.updated}`);
      if (!first) for (const x of tasks) if (x.status === g.status && !(st.cards?.[key] || []).includes(`${x.id}@${x.updated}`)) why.push(`card ${x.id} "${x.title}" is now "${g.status}"`);
      next.cards[key] = ids;
    }
  });
  return { why, next };
}

const FILE = path.join(STATE, 'teams.json');
let last = 0;
/** Every few seconds from the console's loop. Built-in teams with triggers in the design are woken the same way. */
export function teamsTick({ design, runners, fresh, paused = false }) {
  const now = Date.now(); if (now - last < 5000) return false; last = now;
  const teams = design.teams.filter((t) => t.triggers.length && runners[t.id]); if (!teams.length) return false;
  const all = readJSON(FILE, {}); const log = fileLog(); let woke = false;
  const files = Object.fromEntries(design.files.map((f) => { const h = hash(sharedPath(f)); return [f.id, { path: f.path, hash: h, by: log[f.id]?.hash === h ? log[f.id].by : '' }]; }));
  const day = new Date(now).toISOString().slice(0, 10); const tasks = board().tasks;
  for (const t of teams) {
    const { why, next } = wakeReasons(t, { now, st: all[t.id], tasks, files });
    next.pending = [...new Set([...(next.pending || []), ...why])].slice(-10);
    if (next.day !== day) Object.assign(next, { day, count: 0, told: false });
    const r = runners[t.id].snapshot(); const max = Number(t.perDay) || 24;
    if (next.pending.length && next.count >= max && !next.told) { next.told = true; appendEvent({ type: 'runner', agent: t.id, lane: t.id, action: 'limit', detail: `woken ${max}× today, that is the limit. It answers when you write; the rest waits until tomorrow` }); }
    if (next.pending.length && !paused && next.count < max && !r.working && !r.queued && !r.pending.length && !(r.resumeAt > now) && now - (next.woke || 0) > 60_000) {
      const msg = `You were woken because ${next.pending.join('; ')}. Do your team's job now.`;
      Object.assign(next, { pending: [], woke: now, count: next.count + 1 }); woke = true;
      appendEvent({ type: 'night', agent: t.id, lane: t.id, loop: true, detail: msg.split('. ')[0] });
      if (r.sessionId && (r.ctx || 0) > 60_000) fresh(runners[t.id], msg, 'new wake-up'); else runners[t.id].prompt(msg, { fromHuman: false });
    }
    all[t.id] = next;
  }
  const s = JSON.stringify(all); if (s !== teamsTick.saved) { teamsTick.saved = s; writeJSON(FILE, all); }
  return woke;
}
