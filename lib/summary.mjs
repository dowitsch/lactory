// 📟 One factory at a glance, from its console's /api/state snapshot. Pure (unit-tested) — the HQ list and `lactory status` use it.
const LANES = [['runner', 'foreman'], ['laneB', 'foreman B'], ['product', 'product'], ['janitor', 'janitor'], ['quick', 'quick'], ['ux', 'UX'], ['bob', 'bob']];
const DAY = 24 * 3600_000;

/** @returns {{up: boolean, working: string[], board: Record<string, number>, needs: number, shipping: string|null, fullSend: boolean, shippedToday: number, cost: number, last: string, lastTs: number}} */
export function summarize(state, now = Date.now()) {
  if (!state || typeof state !== 'object') return { up: false, working: [], board: {}, needs: 0, shipping: null, fullSend: false, shippedToday: 0, cost: 0, last: '', lastTs: 0 };
  const tasks = Array.isArray(state.board?.tasks) ? state.board.tasks : [];
  const board = {};
  for (const t of tasks) if (!['dropped'].includes(t.status)) board[t.status] = (board[t.status] || 0) + 1;
  const line = state.line ? state.summary || {} : null; // a factory on the framework (one design, one engine) counts for itself: no built-in lanes
  const working = line ? line.working || [] : LANES.filter(([k]) => state[k]?.working).map(([, n]) => n);
  const openGates = (state.gates || []).filter((g) => g.status === 'open').length;
  const pendingPerms = LANES.reduce((n, [k]) => n + ((state[k]?.pending || []).length || 0), 0);
  const needs = line ? Number(line.needs) || 0 : openGates + pendingPerms + (board.waiting || 0);
  const shippedToday = tasks.filter((t) => t.status === 'done' && now - Date.parse(t.updated || 0) < DAY).length;
  const cost = line ? Number(line.cost) || 0 : LANES.reduce((c, [k]) => c + (Number(state[k]?.cost) || 0), 0);
  const tl = (state.timeline || []).filter((e) => e.text || e.detail);
  const live = line && tasks.filter((t) => t.status === 'done' && t.updated).sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated))[0]; // its timeline is empty: the last finished card says more
  const lastEv = live ? { text: `${live.title} is done`, ts: Date.parse(live.updated) } : tl[tl.length - 1];
  return {
    up: true,
    working,
    board,
    needs,
    shipping: (line ? line.shipping : state.shipping?.now) || null,
    fullSend: !line && !!state.fullSend?.on,
    line: !!line,
    shippedToday,
    cost: Math.round(cost * 100) / 100,
    last: lastEv ? Array.from(String(lastEv.text || lastEv.detail).replace(/\s+/g, ' ')).slice(0, 140).join('') : '', // code points: never split an emoji
    lastTs: lastEv?.ts || 0,
  };
}

/** Traffic light for the HQ list. Pure. */
export function light(sum) {
  if (!sum.up) return 'down';
  if (sum.needs) return 'needs';
  if (sum.working.length || sum.shipping) return 'working';
  return 'idle';
}
