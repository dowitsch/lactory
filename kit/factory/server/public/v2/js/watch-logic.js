// Factory page, Watch mode: pure helpers (no DOM). The map itself is drawn from the design (designer.js), so it always
// shows the teams this factory really has.
import { laneState, laneCard, laneSnapOf, statusSentence, lastReportLine } from './logic.js';

const plain = (t) => String(t ?? '').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
const upper = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const newest = (a, b) => (Date.parse(b.updated) || 0) - (Date.parse(a.updated) || 0);

/** What one team does right now: { state, line, card, with }. `with` = agents it is waiting for. */
export function teamNow(s, id, now = Date.now()) {
  const state = laneState(s, id); const c = laneCard(s, id); const r = laneSnapOf(s, id);
  const busy = state === 'working' || state === 'needs';
  return {
    state, card: c && !['done', 'dropped'].includes(c.status) ? { id: c.id, title: c.title } : null,
    line: busy ? upper(statusSentence(s, id, now).replace(/^needs you · /, 'waiting for: ')) : plain(lastReportLine(s, id)),
    with: [...new Set((r?.background || []).map((b) => b.who).filter(Boolean))],
  };
}

/** The board as the four boxes on the map. */
export function boardNow(tasks = []) {
  const n = (...st) => tasks.filter((t) => st.includes(t.status)).length;
  return [['Ideas', n('backlog')], ['Building', n('building', 'review', 'changes')], ['Your review', n('waiting')], ['Live', n('done')]];
}

/** Live: what is being published, what waits for it, and what went live last (newest first). */
export function liveNow(s, limit = 5) {
  const q = s?.shipping || {}; const now = q.now?.id || q.now?.task || null;
  return { now, queue: (q.queue || []).length, last: (s?.board?.tasks || []).filter((t) => t.status === 'done').sort(newest).slice(0, limit).map((t) => ({ id: t.id, title: t.title, at: Date.parse(t.updated) || 0 })) };
}

/** GET /api/architecture → what really happened between the cards on this map: { pairs: Map 'a>b' → { count, last, lastTs }, agents: { team: [{ id, count }] }, total }. */
export function usage(data, ids) {
  const on = new Set(ids); const pairs = new Map(); let total = 0;
  for (const c of data?.messages || []) if (on.has(c.from) && on.has(c.to) && c.count > 0) { pairs.set(`${c.from}>${c.to}`, c); total += c.count; }
  const agents = {};
  for (const c of data?.comms || []) if (on.has(c.from) && !on.has(c.to)) (agents[c.from] ??= []).push({ id: c.to, count: c.count });
  return { pairs, agents, total };
}

const names = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
/** "How a card travels", told with the teams of this design. `on` = ids of the teams that are switched on. */
export function tourSteps(d, on) {
  const has = (id) => on.includes(id); const team = (id) => d.teams.find((t) => t.id === id); const name = (l) => names(l.map((id) => team(id).name));
  const right = (r) => d.board[r].filter((id) => has(id) && team(id)); const take = right('take'); const add = right('add').filter((id) => !take.includes(id)); const steps = [];
  steps.push(has('product') ? { ids: ['you', 'product'], title: 'You have an idea', text: `You talk it over with ${team('product').name}, which turns it into cards.` } : { ids: ['you', 'board'], title: 'You have an idea', text: 'You write it down as a card on the board.' });
  steps.push({ ids: ['board', ...add], title: 'It waits on the board', text: add.length ? `${name(add)} can add cards too. The next free builder takes the top one.` : 'The next free builder takes the top one.' });
  for (const id of take) { const t = team(id); steps.push({ ids: [id], title: `${t.name} builds it`, text: t.steps.length ? `Step by step: ${t.steps.join(', ')}. Each step has its own agents.` : t.members.length ? `With the help of ${t.members.length} agents.` : 'The leader does the work alone.' }); }
  if (!take.length) steps.push({ ids: ['board'], title: 'Nobody builds it', text: 'No team that is switched on may take cards. Change that under Edit.' });
  if (d.checks.tests) steps.push({ ids: take.length ? take : ['board'], title: 'The tests must pass', text: 'A team can’t finish with failing tests. It keeps working until they pass.' });
  steps.push({ ids: ['you', 'board'], title: 'You try it', text: 'You get a preview. Approve it, or send it back with a comment.' });
  steps.push({ ids: ['live'], title: 'It goes live', text: 'All tests run once more, then the new version is published and checked.' });
  const quick = d.board.approve.filter((id) => has(id) && team(id)); if (quick.length) steps.push({ ids: [...quick, 'live'], title: 'The short way', text: `${name(quick)} may publish without waiting for you.` });
  if (has('janitor')) steps.push({ ids: ['janitor'], title: 'The factory looks after itself', text: `${team('janitor').name} watches all of this, fixes problems and improves the factory.` });
  return steps;
}
