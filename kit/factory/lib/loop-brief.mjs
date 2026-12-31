// 🔁 Loop briefs: a loop team (UX rounds …) works from its own roadmap, not from the board, so nobody can take over while it
// sleeps. Each loop keeps factory/state/shared/loop-<lane>.md: where it works, how its work ships, what it does now and an
// ordered NEXT list. In 🦸 Avenger mode the Avengers take open NEXT items when no board card is free and log what they did in
// the brief; when the loop wakes up its next round reviews those entries first. Pure text helpers + small file reads.
import fs from 'node:fs';
import path from 'node:path';
import { STATE } from './store.mjs';

export const briefPath = (lane) => path.join(STATE, 'shared', `loop-${lane}.md`);
export const AV_DONE = '## 🦸 Done by the Avengers';
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

/** Sections of a brief by heading (## …) → lines. */
export function parseBrief(text) {
  const out = { next: [], open: [], avenger: [] };
  let sec = '';
  for (const line of String(text).split('\n')) {
    const h = line.match(/^##\s+(.*)$/);
    if (h) { sec = /avenger/i.test(h[1]) ? 'avenger' : /^next/i.test(h[1].trim()) ? 'next' : ''; continue; }
    if (sec === 'next' && /^\s*[-*]\s/.test(line)) { out.next.push(line.trim()); if (/^[-*]\s+\[ \]/.test(line.trim())) out.open.push(line.trim().replace(/^[-*]\s+\[ \]\s*/, '')); }
    if (sec === 'avenger' && /^\s*[-*]\s/.test(line) && !/reviewed/i.test(line)) out.avenger.push(line.trim());
  }
  return out;
}

/** The rule every loop lead gets in its system prompt. */
export function briefRule(lane, name, dir, branch) {
  return `\n\n🔁 LOOP BRIEF (the human, 2026-12-31): keep ${briefPath(lane)} up to date — at the END of every round (and whenever your plan changes). It is how the 🦸 Avengers continue your loop while you are paused (Avenger mode, near the usage limit), and how you see what they did. Exact shape:
# ${name} loop brief
Tree: ${dir} · branch ${branch}
## How work ships
(one or two lines: the commands and gates an item needs to go live in this loop)
## Now
(what the current round does, one line)
## Next
- [ ] item — where (files/area), what done looks like   ← ordered, most important first; keep 3–8 concrete items, small enough for one round each
${AV_DONE}
(the Avengers append here; you review)
When a round starts and "${AV_DONE}" has entries without "reviewed": review them FIRST (read the commits, check the result like your own gate), fix or keep, then mark each "— reviewed ✓ <note>" (or delete it once handled). Never delete open Next items you did not finish: carry them over.`;
}

/** Note in front of a round message when the Avengers left work to review. '' when nothing waits. */
export function reviewNote(lane) {
  const b = parseBrief(read(briefPath(lane)));
  return b.avenger.length ? `🦸 While you were paused the Avengers worked from your loop brief (${briefPath(lane)}). REVIEW these first, then mark them reviewed:\n${b.avenger.slice(0, 12).join('\n')}\n\n` : '';
}

/** First loop with an open Next item → { lane, name, dir, branch, file, item, key } (key changes when the open list changes). */
export function loopTask(loops) {
  for (const l of loops) {
    const file = briefPath(l.lane); const b = parseBrief(read(file));
    if (b.open.length) return { ...l, file, item: b.open[0], key: `loop:${l.lane}:${b.open.join('|').length}:${b.open[0].slice(0, 60)}` };
  }
  return null;
}

/** What the Avengers are told when they take a loop item. */
export const loopMessage = (t) => `🔁 No board card is free for you. Continue the paused ${t.name} loop: take the FIRST open item of its loop brief ${t.file}:
"${t.item}"
Work in ITS tree ${t.dir} on branch ${t.branch} (the ${t.name} lane is paused, so the tree is yours now; never check that branch out anywhere else). Ship it the way the brief's "How work ships" says, with the quality floor. Then in the brief: tick the item ([x]) and append under "${AV_DONE}" one line: "- <item> — what you did, commit <sha>, what ${t.name} should review". Write an avenger-report block too.`;
