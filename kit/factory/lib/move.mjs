// 🚚 Moving to a new factory: which teams leave, and what happens to their cards. Pure (also used by the designer page).
// The steps themselves run in server/move.mjs. Phases: closing → handover → check → switching → done (or held / failed / cancelled).
export const RUNNING = ['closing', 'handover', 'check', 'switching', 'held', 'failed'];
export const OPEN = ['building', 'review', 'changes']; // started and not finished
const KEY = { foreman: 'A', 'foreman-b': 'B', ux: 'UX' };
export const laneKey = (id) => KEY[id] || id;
export const laneTeam = (key) => Object.keys(KEY).find((k) => KEY[k] === (key || 'A')) || key;

/** `running` = ids that work right now. A team without its own switch keeps the state it has. */
export const onAfter = (d, running, known) => d.teams.filter((t) => (typeof t.enabled === 'boolean' ? t.enabled : running.includes(t.id) || !known.includes(t.id))).map((t) => t.id);
export function movePlan(before, after, tasks, running) {
  const next = onAfter(after, running, before.teams.map((t) => t.id));
  const name = (id) => (after.teams.find((t) => t.id === id) || before.teams.find((t) => t.id === id))?.name || id;
  const pick = (ids) => ids.map((id) => ({ id, name: name(id) }));
  const leaving = running.filter((id) => !next.includes(id));
  const heirs = next.filter((id) => after.board.take.includes(id)).sort((a, b) => (b === 'foreman') - (a === 'foreman'));
  const own = tasks.filter((t) => leaving.includes(laneTeam(t.lane)) && (t.lane || OPEN.includes(t.status)));
  return {
    leaving: pick(leaving), staying: pick(running.filter((id) => next.includes(id))), coming: pick(next.filter((id) => !running.includes(id))), heirs: pick(heirs),
    cards: own.filter((t) => OPEN.includes(t.status)).map((t) => ({ id: t.id, title: t.title, status: t.status, from: laneTeam(t.lane), do: 'finish' })),
    follow: own.filter((t) => ['waiting', 'approved'].includes(t.status)).map((t) => t.id),
  };
}
/** Read the human's choices: { 'T-001': 'finish' | 'board' | 'hand:<team>' }. Throws in words when one can't work. */
export function choose(plan, choices = {}) {
  return plan.cards.map((c) => {
    const v = String(choices[c.id] || c.do); const to = v.startsWith('hand:') ? v.slice(5) : null;
    if (to ? !plan.heirs.some((h) => h.id === to) : !['finish', 'board'].includes(v)) throw new Error(`${c.id}: choose what should happen with this card`);
    return { id: c.id, from: c.from, do: to ? 'hand' : v, ...(to ? { to } : {}) };
  });
}
/** Cards of teams that are gone → what to write on the board. Runs in the new factory, before anyone looks for work. */
export function settle(tasks, { on, heir, cards = [], notes = {} }) {
  const out = [];
  for (const t of tasks) {
    const from = laneTeam(t.lane); if ((!t.lane && !OPEN.includes(t.status)) || on.includes(from) || !['waiting', 'approved', ...OPEN].includes(t.status)) continue;
    const c = cards.find((x) => x.id === t.id); const open = OPEN.includes(t.status);
    const to = c?.do === 'hand' && on.includes(c.to) ? c.to : !open ? heir : null;
    const where = `${t.branch || notes[from]?.branch ? ` Code so far: branch ${t.branch || notes[from].branch}.` : ''}${notes[from]?.file ? ` Handover: ${notes[from].file}` : ''}`;
    out.push({ id: t.id, set: to ? { lane: laneKey(to) } : open ? { status: 'backlog', lane: null, laneAt: null } : { lane: null }, note: to ? `🚚 ${from} left the factory; now with ${to}.${where}` : `🚚 ${from} left the factory; back on the board.${where}` });
  }
  return out;
}
