// 🎨 UX lane (2026-12-22, the human's request): a UI/UX team that works on a long-lived branch ux/main in its own worktree,
// keeps main as upstream (merges it in every round) and runs all night once the human says go.
// Since 2026-12-23 (config ux.autoShip, the human's call) every gated item ships straight to production via `ux candidate`
// (approved at once, normal shipper); with autoShip=false the human's Approve ships it (card flag manualApprove). The worktree is PROJECT_HOME/lane-ux, so the Makefile's lane mode (one-off containers) applies.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { config, draining, readJSON, STATE } from '../lib/store.mjs';
import { project, prompt } from '../lib/project.mjs';

export const UX_DIR = project.dirs.laneUx;
export const UX_BRANCH = 'ux/main';
export const UX_STATE = () => path.join(STATE, 'ux.json'); // { run } — runtime switch, untracked (config.json is tracked)
export const uxCfg = () => ({ run: false, model: 'opus', maxBuilders: 2, ...(config().ux || {}), ...readJSON(UX_STATE(), {}) });

export const UX_PROMPT = () => prompt('ux');

export function uxPrepare() {
  if (fs.existsSync(UX_DIR)) return;
  const team = project.dirs.team;
  let hasBranch = true;
  try { execFileSync('git', ['-C', team, 'rev-parse', '--verify', '-q', UX_BRANCH], { stdio: 'ignore' }); } catch { hasBranch = false; }
  execFileSync('git', ['-C', team, 'worktree', 'add', '-q', ...(hasBranch ? [UX_DIR, UX_BRANCH] : ['-b', UX_BRANCH, UX_DIR, 'main'])]);
}

// 🚧 Files that open feature cards are changing right now (their branch vs main). The UX lane editing them = a merge conflict at
// ship time (foli 2026-12-29: T-482 + T-498 both failed to ship on the new vacuum files while lanes A/B built the same feature).
export function handsOff(board) {
  const team = project.dirs.team, out = new Map();
  for (const t of board.tasks || []) {
    if (t.lane === 'UX' || !['building', 'review', 'waiting', 'approved', 'changes'].includes(t.status)) continue;
    let names = '';
    try { names = execFileSync('git', ['-C', team, 'diff', '--name-only', `main...${t.branch || `feat/${t.id}`}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch {}
    for (const f of names.split('\n')) if (f && !/^(docs|factory|\.claude)\//.test(f)) out.set(f, [...(out.get(f) || []), t.id]);
  }
  return [...out].map(([f, ids]) => `${f} (${ids.join(',')})`);
}
const HANDS_OFF = (off) => (off.length ? `\n🚧 HANDS OFF this round — open feature cards are changing these files; editing them = a merge conflict when either ships. Pick an item that touches none of them: ${off.slice(0, 40).join(', ')}${off.length > 40 ? ` … (+${off.length - 40})` : ''}` : '');
const ROUND = (fb, off = []) => `🎨 UX NIGHT LOOP — next round. Follow PHASE 2 of your instructions exactly (merge main → make ci (you may design/edit while this baseline ci runs, but then a lint/format failure only in files YOU just edited is NOT a baseline failure: run make fix and go on — never re-run the whole make ci for it; the gate's make ci is the real check) → next item from docs/ux/journal.md → design/build → code-reviewer → fixes → make fix (BEFORE the gate: otherwise the gate's make ci fails lint on your formatting and runs twice) → ux-qa gate (no edits while it runs) → make fix again only if the gate wrote new e2e specs → commit → journal → end turn). BUILDER BRIEF = CONTEXT PACK (janitor, measured: vue-engineer with a vague brief $6–7.5/run, 15+ explore calls, ctx →210k; with file lists $1.8–3.2): name the exact files it edits + 1–2 reference files to copy + the CSS/test file, say \"do not explore beyond these files\", and split a view into ≤ 2 slices of one file cluster each.${HANDS_OFF(off)}${fb ? `\n💬 FEEDBACK on shipped UX (the human, or a failed ship) — handle it FIRST:\n${fb}` : ''}`;

// Daily regression sweep (prompt: "once a day ~06:30 local time ux-qa runs the FULL sweep"). Until 2026-12-25 nothing triggered it:
// every round is a fresh session without a clock, so 60+ live UX rounds shipped with per-section gates only and no full sweep ever ran.
const SWEEP_STATE = () => path.join(STATE, 'ux-sweep.json'); // { date: 'YYYY-MM-DD' (project timezone) of the last sweep round started }
const SWEEP = () => prompt('ux-sweep');
// factory-apply syncs factory files into this tree (git checkout main -- f = staged). Left there they make the round's
// "git merge main" abort ("local changes would be overwritten", 2026-12-26 08:03 reproduced) or slip into a ux commit (07:56).
// Before each round: drop local changes that equal main — the merge brings the same content back.
export function dropSyncedCopies(dir = UX_DIR) {
  try {
    const g = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const files = new Set([...g('diff', '--name-only').split('\n'), ...g('diff', '--cached', '--name-only').split('\n')].filter(Boolean));
    for (const f of files) {
      if (!/^(CLAUDE\.md|AGENTS\.md|\.claude\/|factory\/|scripts\/|Makefile$|compose\.preview\.yaml$)/.test(f)) continue;
      try { g('diff', '--quiet', 'main', '--', f); } catch { continue; } // differs from main = the lane's own edit, keep it
      try { g('checkout', '-q', 'HEAD', '--', f); } catch {}
    }
  } catch {}
}
export function sweepDue(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: project.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map((p) => [p.type, p.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const due = Number(parts.hour) * 60 + Number(parts.minute) >= 6 * 60 + 30 && readJSON(SWEEP_STATE(), {}).date !== date;
  return due ? date : null;
}

/** Called every console tick: when the night loop is on and the UX lead is free, start the next round in a fresh session. */
export function uxTick({ ux, fresh, board, ciAge = 0 }) {
  if (!ux || !uxCfg().run || draining()) return false;
  const r = ux.snapshot();
  if (r.working || r.queued || r.pending.length || r.resumeAt > Date.now()) return false;
  // The lead ends its turn while a background agent or a run_in_background `make ci` runs; the runner re-invokes THAT session when
  // it finishes. A fresh round meanwhile throws the result away (2026-12-24 20:14-20:53: 11 fresh sessions, round 39 never shipped).
  if ((r.background || []).length) return false;
  if (ciAge && ciAge < 60 * 60_000) return false;
  if (Date.now() - (uxTick.last || 0) < 60_000) return false; // one round start per minute at most
  uxTick.last = Date.now();
  dropSyncedCopies();
  const card = board.tasks.find((t) => t.lane === 'UX' && t.status === 'changes');
  const fb = card ? (card.feedback || []).filter((f) => !f.done).map((f) => `- ${f.text}`).join('\n') : '';
  const sweepDate = fb ? null : sweepDue(); // failed-ship / human feedback first, then the daily sweep
  if (sweepDate) {
    // mark the day done only once the prompt was really sent (a console stop between fresh and prompt lost it, 2026-12-25 08:17)
    fresh(ux, SWEEP(), 'ux daily regression sweep', () => fs.writeFileSync(SWEEP_STATE(), JSON.stringify({ date: sweepDate })));
    return true;
  }
  fresh(ux, ROUND(fb, handsOff(board)), 'ux round');
  return true;
}
