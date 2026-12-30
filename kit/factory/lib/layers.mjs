// 🏗 Factory architecture (the human, 2026-12-25): TWO SEPARATE THINGS the UI must never mix —
//   🔁 CONTINUOUS LOOPS — always-on, self-paced (janitor every hour, UX round after round, perf planned). Watch them live.
//      Their releases ride the shipper but are LOOP OUTPUT (cards with lane UX/PERF), not board work.
//   📋 BOARD WORK — cards you or Bob/Product put on the Kanban, built one per lane by the foremen, shipped on approval.
// layers(snapshotParts) → /api/state.architecture. Pure (no I/O), unit-tested in factory/test/layers.test.mjs.

export const LOOP_LANES = new Set(['UX', 'PERF']); // cards from these lanes are loop releases, never board work
const OPEN = (t) => !['done', 'dropped'].includes(t.status);
const status = (r) => (!r ? 'off' : r.resumeAt ? 'paused' : r.working || r.status === 'busy' ? 'working' : 'idle');
const nowText = (r) => (r?.live?.label || (r?.status === 'busy' && r?.steps?.at(-1)?.label) || '').slice(0, 140);

/**
 * @param {object} p  { board, lanes, runner, laneB, product, janitor, ux, bob, shipping, layerCfg }
 * @returns {{ layers: object[], edges: object[] }}  layers[0] = loops, layers[1] = board
 */
export function layers(p) {
  const all = p.board?.tasks || [];
  const tasks = all.filter((t) => !LOOP_LANES.has(t.lane)); // board work only
  const count = (st) => tasks.filter((t) => t.status === st).length;
  const cardOf = (lane) => tasks.find((t) => OPEN(t) && (t.lane || 'A') === lane && ['building', 'review', 'changes'].includes(t.status))?.id || null;
  const lane = (id, label, r, l) => ({ id, label, kind: 'lane', status: status(r), stage: l?.stage || 'idle', card: l?.stageTask || cardOf(id === 'laneA' ? 'A' : 'B'), now: nowText(r) });
  const ship = p.shipping?.now;
  const shipCard = ship?.id || ship?.task || null;
  const shipLane = shipCard ? all.find((t) => t.id === shipCard)?.lane : null;
  const releases = (ln) => all.filter((t) => t.lane === ln && t.status === 'done').slice(-5).reverse().map((t) => ({ id: t.id, title: t.title, at: t.updated || null }));
  const perf = p.layerCfg?.perf || {};
  const loops = {
    id: 'loops', label: 'Continuous loops', icon: '🔁', mode: 'loop',
    purpose: 'Always on, never done: each loop measures, improves one thing, proves it and starts over. Watch them live.',
    units: [
      { id: 'janitor', label: 'Janitor', kind: 'loop', cadence: p.janitorEvery > 0 ? `every ${p.janitorEvery} min + on trouble` : 'on trouble + Chief orders (the Chief runs the hourly analysis)', status: status(p.janitor), now: nowText(p.janitor),
        improves: 'the factory itself: agents, prompts, models, flows, console', lastRun: p.janitor?.lastRun || 0 },
      { id: 'ux', label: 'UX team', kind: 'loop', cadence: 'round after round, ships each round', status: p.ux ? (p.ux.run ? status(p.ux) : 'paused') : 'off', now: nowText(p.ux),
        improves: 'how the app and this console look and feel', release: p.ux?.card || null, releases: releases('UX') },
      { id: 'perf', label: 'Perf team', kind: 'loop', cadence: 'round after round (idle time only)', status: perf.enabled ? 'idle' : 'planned', now: '',
        improves: 'speed: pages, queries, bundle, CI, ship time', releases: releases('PERF') },
    ],
  };
  const board = {
    id: 'board', label: 'Board work', icon: '📋', mode: 'board',
    purpose: 'Finite jobs: a wish becomes a card, a foreman builds it, it ships, done.',
    units: [
      { id: 'product', label: 'Product (you + PO)', kind: 'intake', status: status(p.product), now: nowText(p.product) },
      { id: 'bob', label: 'Bob (user support)', kind: 'intake', status: status(p.bob), open: p.bob?.openTickets ?? 0 },
      { id: 'kanban', label: 'Kanban', kind: 'queue', status: count('backlog') + count('changes') ? 'queued' : 'idle',
        counts: { backlog: count('backlog'), building: count('building'), review: count('review'), changes: count('changes'), waiting: count('waiting'), approved: count('approved') } },
      lane('laneA', 'Lane A (foreman)', p.runner, p.lanes?.A),
      lane('laneB', 'Lane B (foreman)', p.laneB, p.lanes?.B),
    ],
  };
  // Shared by both: the shipper and production (a loop release and a board card take the same road to live).
  const shared = {
    id: 'shared', label: 'Road to live', icon: '🚚', mode: 'shared',
    purpose: 'Both loops and board cards go live the same way: merge → tests → deploy → smoke check.',
    units: [
      { id: 'ship', label: 'Shipper', kind: 'ship', status: ship ? 'working' : 'idle', card: shipCard, from: shipCard ? (LOOP_LANES.has(shipLane) ? 'loop' : 'board') : null, queue: (p.shipping?.queue || []).length },
      { id: 'prod', label: 'Production', kind: 'prod', status: 'live' },
    ],
  };
  const edges = [
    { from: 'bob', to: 'kanban', label: 'tickets → bug cards' },
    { from: 'product', to: 'kanban', label: 'specs → cards' },
    { from: 'kanban', to: 'laneA', label: 'next card' },
    { from: 'kanban', to: 'laneB', label: 'next card' },
    { from: 'laneA', to: 'ship', label: 'approved card' },
    { from: 'laneB', to: 'ship', label: 'approved card' },
    { from: 'ship', to: 'prod', label: 'deploy + smoke' },
    { from: 'ux', to: 'ship', label: 'release each round' },
    { from: 'ux', to: 'kanban', label: 'orders backend work' },
    { from: 'perf', to: 'ship', label: 'release each round' },
    { from: 'prod', to: 'janitor', label: 'health, smoke, errors' },
    { from: 'janitor', to: 'board', label: 'rules, agents, models, flows' },
  ];
  return { layers: [loops, board, shared], edges };
}
