// Shared factory storage. Zero dependencies. Used by hooks, CLI and dashboard server.
import { RUNNING as MOVING } from './move.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isOptional, underPressure } from './hq-link.mjs';
import { savingLimit } from './usage-limit.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = process.env.FACTORY_ROOT || path.resolve(here, '../..');
export const FACTORY = path.join(ROOT, 'factory');
// config.json comes from the CODE tree (the console runtime = a detached checkout of main), not from FACTORY_ROOT: the team
// tree is the foreman's working checkout, and an old feature branch there flipped the console back to stale settings
// (2026-12-28 01:21: reset on a 3-day-old branch → janitor.everyMinutes 60 → an unwanted deep-analysis wake).
const CODE_CONFIG = path.join(path.resolve(here, '../..'), 'factory', 'config.json');
export const STATE = path.join(FACTORY, 'state');

export const paths = {
  events: path.join(STATE, 'events.jsonl'),
  gates: path.join(STATE, 'gates.json'),
  session: path.join(STATE, 'session.json'),
  board: path.join(STATE, 'board.json'), // runtime state, not in git: feature branches must not fight over it
  legacyBoard: path.join(FACTORY, 'board.json'),
  specs: path.join(STATE, 'specs'),
  config: fs.existsSync(CODE_CONFIG) ? CODE_CONFIG : path.join(FACTORY, 'config.json'),
  learnings: path.join(FACTORY, 'learnings.md'),
  vision: path.join(FACTORY, 'vision.md'),
  agents: path.join(ROOT, '.claude', 'agents'),
};

const MAX_EVENTS_BYTES = 5 * 1024 * 1024;

export function ensureState() {
  fs.mkdirSync(STATE, { recursive: true });
}

export function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return structuredClone(fallback);
  }
}

export function writeJSON(file, data) {
  ensureState();
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

/** Serialize read-modify-write across parallel agents with a mkdir lock. */
export function withLock(name, fn) {
  ensureState();
  const lock = path.join(STATE, `.${name}.lock`);
  const start = Date.now();
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch {
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 5000) fs.rmSync(lock, { recursive: true, force: true });
      } catch {}
      if (Date.now() - start > 3000) break; // never hang a hook
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
    }
  }
  try {
    return fn();
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

export function appendEvent(event) {
  ensureState();
  try {
    if (fs.statSync(paths.events).size > MAX_EVENTS_BYTES) {
      fs.renameSync(paths.events, paths.events.replace('.jsonl', `-${Date.now()}.old.jsonl`));
    }
  } catch {}
  const line = JSON.stringify({ ts: Date.now(), ...event }) + '\n';
  fs.appendFileSync(paths.events, line);
}

export const defaultConfig = {
  autonomy: 'balanced',
  gates: {},
  roster: {},
};

export function config() {
  return { ...defaultConfig, ...readJSON(paths.config, {}) };
}

export const emptyBoard = { seq: 0, tasks: [] };
// Kanban: backlog/spec/ready → building/review (team at work) → waiting (YOUR review, preview live)
// → changes (you gave feedback, back to the team) | approved (you said ship) → done | dropped
export const STATUSES = ['backlog', 'spec', 'ready', 'building', 'review', 'waiting', 'changes', 'approved', 'done', 'dropped'];

export function board() {
  if (!fs.existsSync(paths.board) && fs.existsSync(paths.legacyBoard)) {
    ensureState();
    fs.copyFileSync(paths.legacyBoard, paths.board); // one-time migration from the tracked file
  }
  const b = readJSON(paths.board, emptyBoard);
  let i = 0;
  for (const t of b.tasks) { t.rank ??= ++i * 10; t.feedback ??= []; }
  return b;
}

/** What the team should do next: ship approved → fix feedback → finish in-progress → start top of backlog. */
// 🛤 Parallel lanes: each foreman lane (A = app/, B = lane-b/, …) owns the cards it started (t.lane, default A).
// A lane never starts a card whose merge train is being worked on by another lane, so lanes never stack on each other's unfinished work.
const ACTIVE = ['building', 'review', 'changes'];
const laneOf = (t) => t.lane || 'A';
/** 🧯 Drain: scripts/restart-when-idle.sh creates state/drain so lanes finish their cards and go idle; the console restarts, then removes it. */
export const drainPath = () => path.join(STATE, 'drain');
// Capped at 20 min: a long card in one lane must not idle the other lane for hours (2026-12-20: lane B idled 1 h+ behind T-093).
export const draining = () => { try { return Date.now() - fs.statSync(drainPath()).mtimeMs < 20 * 60_000; } catch { return false; } };
/** 🚚 A move to a new factory is running (server/move.mjs): old cards get finished, new ones wait for the new factory. */
const moving = () => { const m = readJSON(path.join(STATE, 'design-move.json'), null); return m && MOVING.includes(m.phase) ? m : null; };
export function nextWork(b = board(), { skipShip = false, lane = process.env.FACTORY_LANE || 'A' } = {}) {
  const byRank = (a, c) => a.rank - c.rank;
  const move = moving(); if (move && move.phase !== 'closing') return null;
  const leave = new Set((move?.cards || []).filter((c) => c.do !== 'finish').map((c) => c.id)); // goes to another team or back to the board
  if (leave.size) b = { ...b, tasks: b.tasks.filter((t) => !leave.has(t.id)) };
  const mine = (t) => laneOf(t) === lane;
  const pick = (st) => b.tasks.filter((t) => st.includes(t.status) && mine(t)).sort(byRank)[0];
  const ship = skipShip ? null : pick(['approved']); // the console ships approved cards itself (scripts/ship.sh)
  if (ship) return { action: 'ship', task: ship };
  const fix = pick(['changes']);
  if (fix) return { action: 'fix', task: fix };
  const cont = pick(['building', 'review']);
  if (cont) return { action: 'continue', task: cont };
  // Merge trains: a card can start only when the card it rides behind is committed (waiting/approved/done).
  const ready = (t) => {
    if (!t.after) return true;
    const prev = b.tasks.find((x) => x.id === t.after);
    return !prev || ['waiting', 'approved', 'done', 'dropped'].includes(prev.status);
  };
  const otherLaneBusy = (t) => {
    const busy = b.tasks.filter((x) => ACTIVE.includes(x.status) && !mine(x));
    if (!busy.length) return false;
    const chain = new Set([t.id, ...trainBefore(b, t.id).map((x) => x.id)]);
    return busy.some((x) => (t.train && x.train === t.train) || chain.has(x.id));
  };
  if (move || draining()) return null; // 🧯 console restart pending: finish/fix running cards, start nothing new
  // 🛤 Fresh cards (< 2 min) are left alone: a foreman that just ran `task add` + `task move building` by hand must win that race (T-084, T-088 collisions).
  const settled = (t) => !t.created || Date.now() - Date.parse(t.created) > 120_000;
  // 🖥 ⚡ PERF cards are optional: under host pressure (HQ host.json) they wait — more CI on a saturated host slows every lane (2026-12-30)
  const pressured = underPressure() || savingLimit(); // 📉 same when the account is on course to hit a usage limit
  const start = b.tasks.filter((t) => ['backlog', 'spec', 'ready'].includes(t.status) && (!t.lane || t.lane === lane || !(Date.now() - Date.parse(t.laneAt || 0) < 10 * 60_000)) && ready(t) && !otherLaneBusy(t) && settled(t) && !(isOptional(t) && pressured)).sort(byRank)[0];
  if (start) return { action: 'build', task: start };
  return null;
}

/** Cards in front of `id` in its merge train (nearest first), following `after` links. */
export function trainBefore(b, id) {
  const out = [];
  let t = b.tasks.find((x) => x.id === id);
  const seen = new Set();
  while (t?.after && !seen.has(t.after)) {
    seen.add(t.after);
    t = b.tasks.find((x) => x.id === t.after);
    if (t) out.push(t);
  }
  return out;
}

/** Base branch for a card: the branch of the card it rides behind (if not shipped yet), else main. */
export function baseFor(b, t) {
  const prev = t.after && b.tasks.find((x) => x.id === t.after);
  // 🎨 UX orders (t.base = 'ux/main'): a rented lane builds on top of the UX branch
  return prev && prev.status !== 'done' && prev.status !== 'dropped' ? prev.branch || `feat/${prev.id}` : t.base || 'main';
}

/** 🚀 FULL SEND: no human in the loop at all — decide, install, ship, deploy. Replaces night mode + auto-approve. */
export const fullSendPath = () => path.join(STATE, 'fullsend.json');
export function fullSendState() {
  const legacy = readJSON(path.join(STATE, 'autoapprove.json'), { on: false }).on === true;
  return readJSON(fullSendPath(), { on: legacy, since: 0 });
}
export const fullSend = () => fullSendState().on === true;
export const autoApprovePath = fullSendPath;
export const autoApprove = fullSend;

/** 🦸 AVENGER MODE: only the Avengers work (one senior per role, on Opus). Every other lane, loop and wake-up — and the
 *  HQ's Chief — pause until it is switched off. A budget mode for when the week's limit is close. */
export const AVENGERS = 'avengers';
export const avengerPath = () => path.join(STATE, 'avenger.json');
export const avengerState = () => readJSON(avengerPath(), { on: false, since: 0 });
export const avengerMode = () => avengerState().on === true;
/** Is this runner held? In Avenger mode everyone but the Avengers; after it, a lane whose card the Avengers took over stays held
 *  until they handed it back (avenger.json hold: [runner names]). */
export const avengerHolds = (name) => { if (name === AVENGERS) return false; const st = avengerState(); return st.on === true || (st.hold || []).includes(name); };
/** What the Avengers did while everyone else slept. The janitor reads it after the mode ends and tells every lane. */
export const avengerReportPath = () => path.join(STATE, 'shared', 'avenger-report.md');

export function gates() {
  return readJSON(paths.gates, { seq: 0, items: [] });
}

export function session() {
  return readJSON(paths.session, {});
}

export function updateSession(patch) {
  return withLock('session', () => {
    const s = { ...session(), ...patch };
    writeJSON(paths.session, s);
    return s;
  });
}

/** Parse YAML-ish frontmatter of .claude/agents/*.md (only simple key: value lines). */
export function agentRoster() {
  const out = [];
  let files = [];
  try {
    files = fs.readdirSync(paths.agents).filter((f) => f.endsWith('.md'));
  } catch {}
  for (const f of files) {
    const txt = fs.readFileSync(path.join(paths.agents, f), 'utf8');
    const m = txt.match(/^---\n([\s\S]*?)\n---/);
    if (!m) continue;
    const meta = {};
    for (const line of m[1].split('\n')) {
      const kv = line.match(/^([a-zA-Z_]+):\s*(.*)$/);
      if (kv) meta[kv[1]] = kv[2].replace(/^["']|["']$/g, '');
    }
    if (meta.name) out.push(meta);
  }
  return out;
}

export function readStdin() {
  try {
    return JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return {};
  }
}

/** Claim a card for a lane (so the other lanes skip it). */
export function claimLane(id, lane) {
  return withLock('board', () => { const b = board(); const t = b.tasks.find((x) => x.id === id); if (t) { t.lane = lane; t.laneAt = new Date().toISOString(); writeJSON(paths.board, b); } return t; });
}
