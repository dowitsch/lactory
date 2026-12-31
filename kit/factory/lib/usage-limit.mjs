// 📉 The account's real usage limits (5-hour window + week), shared by every session on this host.
// Claude Code streams a rate_limit_event with the used share of both windows. Every runner (all lanes, the HQ's Chief) appends it to
// AF_HOME/usage-limit.jsonl; everyone reads the same plan from it. The human, 2026-12-31: anticipate the limit, never hit it, without
// slowing development: optional work gives way first, then new cards on the extra lanes, and only right before the wall everything.
//   ok     nothing changes
//   slow   on course to hit a limit → optional work waits (⚡ PERF, UX rounds, own-team loops)
//   brake  close to it as well      → only lane A starts new cards; running cards go on everywhere
//   stop   5 h ≥ 95 % / week ≥ 97 % → no lane gets a new nudge until the reset; the human's chat still works
import fs from 'node:fs';
import path from 'node:path';
import { AF_HOME } from './af-home.mjs';

export const LIMIT_FILE = path.join(AF_HOME, 'usage-limit.jsonl');
const H = 3600_000, WEEK = 7 * 24 * H, FIVE = 5 * H;
export const LEVELS = ['ok', 'slow', 'brake', 'stop'];

/** rate_limit_info → one sample { ts, h5, h5Reset, wk, wkReset, by } or null. Pure. */
export function sampleOf(info, by = '', now = Date.now()) {
  const w = info?.unifiedWindows || {}; const a = w.five_hour, b = w.seven_day;
  if (typeof a?.utilization !== 'number' && typeof b?.utilization !== 'number') return null;
  return { ts: now, h5: a?.utilization ?? null, h5Reset: (a?.resetsAt || 0) * 1000, wk: b?.utilization ?? null, wkReset: (b?.resetsAt || 0) * 1000, by };
}
let lastKey = '', lastAt = 0;
export function noteLimit(info, by, file = LIMIT_FILE) {
  const s = sampleOf(info, by); if (!s) return null;
  const key = `${s.h5}:${s.h5Reset}:${s.wk}`;
  if (key === lastKey && s.ts - lastAt < 60_000) return s;
  lastKey = key; lastAt = s.ts;
  try { fs.appendFileSync(file, JSON.stringify(s) + '\n'); cache = null; } catch { /* no HQ state dir: no shared plan */ }
  return s;
}
export function readSamples(file = LIMIT_FILE, bytes = 256 * 1024) {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size; const len = Math.min(size, bytes); const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      return buf.toString('utf8').split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((s) => s?.ts);
    } finally { fs.closeSync(fd); }
  } catch { return []; }
}

/** Samples → { level, why, h5: { used, resetAt, perHour, atReset, fullAt }, week: { used, resetAt, even, atReset } }. Pure. */
export function limitPlan(samples, now = Date.now()) {
  const last = samples.at(-1);
  if (!last) return null;
  const plan = { ts: last.ts, level: 'ok', why: '', h5: null, week: null };
  const raise = (level, why) => { if (LEVELS.indexOf(level) > LEVELS.indexOf(plan.level)) { plan.level = level; plan.why = why; } };
  const pc = (x) => `${Math.round(x * 100)} %`;
  const at = (t) => `${new Date(t).toISOString().slice(11, 16)} UTC`;
  const five = samples.filter((s) => s.h5 != null && s.h5Reset > now && Math.abs(s.h5Reset - last.h5Reset) < 60_000);
  if (five.length) { // a window whose reset has passed is empty: nothing to brake for
    const used = five.at(-1).h5; const resetAt = five.at(-1).h5Reset;
    // pace = the last 45 min; a short history falls back to the average since the window opened
    const from = five.find((s) => s.ts >= now - 45 * 60_000);
    const span = from ? (now - from.ts) / H : 0; const sinceStart = Math.max(0.25, (now - (resetAt - FIVE)) / H);
    const perHour = span >= 0.25 ? Math.max(0, used - from.h5) / span : five.at(-1).ts < now - 45 * 60_000 ? 0 : used / sinceStart;
    const atReset = used + perHour * ((resetAt - now) / H);
    plan.h5 = { used, resetAt, perHour, atReset, fullAt: perHour > 0 ? now + ((1 - used) / perHour) * H : 0 };
    if (used >= 0.95) raise('stop', `5-hour limit ${pc(used)} used, reset ${at(resetAt)}`);
    else if (used >= 0.75 && atReset > 1) raise('brake', `5-hour limit ${pc(used)} used, full ~${at(plan.h5.fullAt)}, reset ${at(resetAt)}`);
    else if (used >= 0.3 && atReset > 0.95) raise('slow', `5-hour limit ${pc(used)} used, at this pace full ~${at(plan.h5.fullAt)}, reset ${at(resetAt)}`);
  }
  if (last.wk != null && last.wkReset > now) {
    const used = last.wk; const gone = Math.min(1, Math.max(0, 1 - (last.wkReset - now) / WEEK)); // share of the week that has passed
    plan.week = { used, resetAt: last.wkReset, even: gone, atReset: gone >= 1 / 14 ? used / gone : null };
    if (used >= 0.97) raise('stop', `weekly limit ${pc(used)} used`);
    else if (used > gone + 0.2) raise('brake', `weekly limit ${pc(used)} used, an even pace would be ${pc(gone)}`);
    else if (used > gone + 0.1) raise('slow', `weekly limit ${pc(used)} used, an even pace would be ${pc(gone)}`);
  }
  return plan;
}
let cache = null;
export function usageLimit(now = Date.now()) {
  if (!cache || now - cache.at > 10_000) cache = { at: now, plan: limitPlan(readSamples(), now) };
  return cache.plan;
}
const atLeast = (level, plan) => LEVELS.indexOf(plan?.level || 'ok') >= LEVELS.indexOf(level);
/** Optional work waits (from "slow" on). */
export const savingLimit = (plan = usageLimit()) => atLeast('slow', plan);
/** May this lane get this team-loop action now? Finishing, fixing and shipping go on until "stop". Pure given the plan. */
export function limitAllows(action, lane, plan = usageLimit()) {
  if (atLeast('stop', plan)) return false;
  if (action === 'plan') return !atLeast('slow', plan); // planning ahead is optional
  return !(atLeast('brake', plan) && lane !== 'A' && lane !== 'avengers' && ['build', 'adopt', 'loop'].includes(action));
}
/** One line for prompts and the HQ. always = also when everything is fine. */
export function limitLine(plan = usageLimit(), always = false) {
  if (!plan || (!always && plan.level === 'ok')) return '';
  const pc = (x) => `${Math.round(x * 100)} %`; const parts = [];
  if (plan.h5) parts.push(`5 h ${pc(plan.h5.used)} used, pace ${pc(plan.h5.perHour)}/h, reset ${new Date(plan.h5.resetAt).toISOString().slice(11, 16)} UTC`);
  if (plan.week) parts.push(`week ${pc(plan.week.used)} used, even pace ${pc(plan.week.even)}, reset ${new Date(plan.week.resetAt).toISOString().slice(5, 16).replace('T', ' ')} UTC`);
  const todo = { ok: '', slow: ' → no optional work, juniors for mechanical slices, one agent at a time where it costs no waiting', brake: ' → finish what runs, at most one agent at a time, no optional work', stop: ' → finish this step, commit, end your turn; work goes on after the reset' }[plan.level];
  return `📉 Usage limit: ${parts.join(' · ')} · ${plan.level}${plan.why ? ` (${plan.why})` : ''}${todo}. CI and reviews are never skipped.`;
}
