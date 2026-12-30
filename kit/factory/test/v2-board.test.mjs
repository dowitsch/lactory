// node --test factory/test/v2-board.test.mjs — console v2 R3 pure helpers: board, trains, stage timeline, card panel, back stack.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  boardColumns, boardCol, firstColumn, trainCars, trainPosition, cardLive, cardState, cardSentence, stageTimeline, cardNotes,
  cardActions, stackPush, stackPop, stackTop, cardIdsIn, parseHash, writeHashFor,
} from '../server/public/v2/js/logic.js';

const NOW = new Date(2026, 11, 25, 14, 0, 0).getTime();
const H = 3600_000;
const iso = (ms) => new Date(ms).toISOString();
const task = (id, over = {}) => ({ id, title: `Card ${id}`, status: 'backlog', rank: 0, created: iso(NOW - 10 * H), updated: iso(NOW - H), notes: [], ...over });
const state = (tasks, over = {}) => ({ now: NOW, lanes: {}, board: { tasks }, fullSend: { on: false }, shipping: { now: null, queue: [] }, ...over });

test('boardCol maps statuses to the five v2 columns', () => {
  assert.equal(boardCol(task('T-1', { status: 'spec' })), 'backlog');
  assert.equal(boardCol(task('T-1', { status: 'changes' })), 'backlog');
  assert.equal(boardCol(task('T-1', { status: 'building' })), 'building');
  assert.equal(boardCol(task('T-1', { status: 'review' })), 'review');
  assert.equal(boardCol(task('T-1', { status: 'approved' })), 'waiting');
  assert.equal(boardCol(task('T-1', { status: 'done' })), 'done');
  assert.equal(boardCol(task('T-1', { status: 'dropped' })), null);
});

test('boardColumns: rank order, changes first, done = last 24 h (older folded), dropped apart', () => {
  const s = state([
    task('T-1', { rank: 2 }), task('T-2', { rank: 1 }), task('T-3', { status: 'changes', rank: 9 }),
    task('T-4', { status: 'done', updated: iso(NOW - 2 * H) }), task('T-5', { status: 'done', updated: iso(NOW - 30 * H) }),
    task('T-6', { status: 'done', updated: iso(NOW - H) }), task('T-7', { status: 'dropped' }),
  ]);
  const { cols, dropped } = boardColumns(s);
  assert.deepEqual(cols.map((c) => c.id), ['backlog', 'building', 'review', 'waiting', 'done']);
  assert.deepEqual(cols[0].cards.map((t) => t.id), ['T-3', 'T-2', 'T-1']);
  assert.deepEqual(cols[4].cards.map((t) => t.id), ['T-6', 'T-4']);
  assert.deepEqual(cols[4].older.map((t) => t.id), ['T-5']);
  assert.deepEqual(dropped.map((t) => t.id), ['T-7']);
  assert.equal(cols[1].total, 0);
});

test('trains: cars in ride order, pulled together in a column and linked first/mid/last', () => {
  const tasks = [
    task('T-10', { rank: 1 }),
    task('T-12', { train: 'guests', after: 'T-11', rank: 0 }),
    task('T-11', { train: 'guests', rank: 5 }),
    task('T-13', { train: 'guests', after: 'T-12', rank: 3 }),
    task('T-14', { rank: 4 }),
  ];
  assert.deepEqual(trainCars(tasks, 'guests').map((t) => t.id), ['T-11', 'T-12', 'T-13']);
  const back = boardColumns(state(tasks)).cols[0].cards;
  assert.deepEqual(back.map((t) => t.id), ['T-11', 'T-12', 'T-13', 'T-10', 'T-14']);
  assert.deepEqual(back.map((t) => t.link), ['first', 'mid', 'last', null, null]);
});

test('trainCars survives cycles and unknown links; trainPosition skips shipped cars', () => {
  const cyc = [task('T-1', { train: 'x', after: 'T-2' }), task('T-2', { train: 'x', after: 'T-1' })];
  assert.equal(trainCars(cyc, 'x').length, 2);
  const tasks = [
    task('T-1', { train: 'x', status: 'done' }), task('T-2', { train: 'x', after: 'T-1', status: 'waiting' }),
    task('T-3', { train: 'x', after: 'T-2', status: 'building' }), task('T-4', { train: 'x', after: 'T-99' }),
  ];
  assert.deepEqual(trainPosition(tasks, 'T-3'), { train: 'x', index: 2, total: 3, front: ['T-2'], behind: ['T-4'] });
  assert.equal(trainPosition(tasks, 'T-1').total, 4); // a shipped card still sees its whole train
  assert.equal(trainPosition([task('T-5')], 'T-5'), null);
});

test('firstColumn: Waiting when something waits for you, else the first non-empty, else Backlog', () => {
  const pick = (tasks) => firstColumn(boardColumns(state(tasks)).cols);
  assert.equal(pick([task('T-1'), task('T-2', { status: 'waiting' })]), 'waiting');
  assert.equal(pick([task('T-2', { status: 'review' })]), 'review');
  assert.equal(pick([task('T-2', { status: 'approved' }), task('T-3', { status: 'building' })]), 'building');
  assert.equal(pick([]), 'backlog');
});

test('cardLive + cardState + cardSentence describe a card in words', () => {
  const tasks = [task('T-1', { status: 'building', lane: 'B' }), task('T-2', { status: 'waiting', preview: 'https://p' }), task('T-3', { status: 'done', updated: iso(NOW - 2 * H) }), task('T-4'), task('T-5', { rank: 1 })];
  const s = state(tasks, { lanes: { B: { stage: 'verify', stageTask: 'T-1' }, A: { stage: 'idle', stageTask: null } } });
  assert.deepEqual(cardLive(s, 'T-1'), { lane: 'foreman-b', stage: 'verify' });
  assert.equal(cardLive(s, 'T-2'), null);
  assert.equal(cardSentence(s, tasks[0]), 'Second builder is verifying · stage verify');
  assert.match(cardSentence(s, tasks[1]), /^Ready for your review · open the preview/);
  assert.equal(cardSentence(s, tasks[2]), 'Shipped 2 h ago');
  assert.equal(cardSentence(s, tasks[3]), 'In the backlog · next up');
  assert.equal(cardSentence(s, tasks[4]), 'In the backlog · #2 in line');
  assert.deepEqual(cardState(s, tasks[1]), { word: 'ready for you', tone: 'needs' });
  assert.deepEqual(cardState({ ...s, fullSend: { on: true } }, tasks[1]).word, 'auto-approved');
  const ship = state([task('T-9', { status: 'approved' })], { shipping: { now: null, queue: ['T-8', 'T-9'] } });
  assert.equal(cardSentence(ship, ship.board.tasks[0]), 'Approved · 2 in the ship queue');
  const blocked = [task('T-1', { train: 'x', status: 'building' }), task('T-2', { train: 'x', after: 'T-1', status: 'waiting' })];
  assert.match(cardSentence(state(blocked), blocked[1]), /rides behind T-1/);
});

test('stageTimeline folds janitor stages into spec→plan→build→ci→review→ship with $ and ship duration', () => {
  const t = task('T-1', { status: 'building' });
  const s = state([t], { lanes: { A: { stage: 'verify', stageTask: 'T-1' } } });
  const rows = stageTimeline(s, t, { stages: { build: 3.29, verify: 1.96, intake: 0.1, spec: 0.2 } });
  assert.deepEqual(rows.map((r) => r.key), ['spec', 'plan', 'build', 'ci', 'review', 'ship']);
  assert.deepEqual(rows.map((r) => r.state), ['done', 'done', 'done', 'now', 'todo', 'todo']);
  assert.deepEqual(rows.map((r) => r.usd), [0.3, null, 3.29, 1.96, null, null]);
  const done = task('T-2', { status: 'done' });
  const d = stageTimeline(state([done]), done, null, [{ task: 'T-2', durationMs: 1000 }, { task: 'T-2', durationMs: 574497 }]);
  assert.ok(d.every((r) => r.state === 'done'));
  assert.equal(d[5].ms, 574497);
  const w = task('T-3', { status: 'waiting' });
  assert.equal(stageTimeline(state([w]), w).at(-1).state, 'wait');
  assert.equal(stageTimeline(state([w], { fullSend: { on: true } }), w).at(-1).state, 'now');
  assert.ok(stageTimeline(state([task('T-4')]), task('T-4')).every((r) => r.state === 'todo' && r.usd === null));
});

test('cardNotes newest first, folded after 3; cardActions mirror v1 per status', () => {
  const t = task('T-1', { notes: [1, 2, 3, 4, 5].map((n) => ({ at: iso(NOW - (10 - n) * H), by: 'a', text: `n${n}` })) });
  const n = cardNotes(t);
  assert.deepEqual(n.shown.map((x) => x.text), ['n5', 'n4', 'n3']);
  assert.deepEqual(n.folded.map((x) => x.text), ['n2', 'n1']);
  assert.deepEqual(cardActions(task('T-1', { status: 'waiting' })), { review: true, rank: false, restore: false, model: true, drop: true });
  assert.deepEqual(cardActions(task('T-1')), { review: false, rank: true, restore: false, model: true, drop: true });
  assert.deepEqual(cardActions(task('T-1'), { readOnly: true }).rank, false);
  assert.deepEqual(cardActions(task('T-1', { status: 'done' })), { review: false, rank: false, restore: false, model: false, drop: false });
  assert.equal(cardActions(task('T-1', { status: 'dropped' })).restore, true);
});

test('back stack: push, no duplicate top, push of a deeper entry pops back to it, cap', () => {
  const a = { kind: 'card', id: 'T-1' };
  const b = { kind: 'card', id: 'T-2' };
  const c = { kind: 'run', id: 'r1' };
  let st = stackPush([], a);
  assert.equal(stackPush(st, { ...a }), st);
  st = stackPush(stackPush(st, b), c);
  assert.deepEqual(st, [a, b, c]);
  assert.deepEqual(stackPush(st, a), [a]);
  assert.deepEqual(stackPop(st), [a, b]);
  assert.equal(stackTop([]), null);
  assert.deepEqual(stackTop(st), c);
  let big = [];
  for (let i = 0; i < 12; i++) big = stackPush(big, { kind: 'card', id: `T-${i}` }, 8);
  assert.equal(big.length, 8);
  assert.equal(big[0].id, 'T-4');
});

test('hash: #board, card deep links ride along, round trip', () => {
  assert.deepEqual(parseHash('#board'), { view: 'board' });
  assert.deepEqual(parseHash('#card=T-12'), { view: 'board', card: 'T-12' });
  assert.deepEqual(parseHash('#lane=ux&card=T-3'), { view: 'lane', lane: 'ux', card: 'T-3' });
  assert.deepEqual(parseHash('#inbox&card=T-3'), { view: 'inbox', card: 'T-3' });
  assert.equal(parseHash('#card=nope'), null);
  for (const h of ['#board', '#inbox&card=T-3', '#lane=foreman-b&card=T-200', '#lane=ux']) assert.equal(writeHashFor(parseHash(h)), h);
});

test('cardIdsIn links only ids that exist on the board', () => {
  const s = state([task('T-12'), task('T-280')]);
  assert.deepEqual(cardIdsIn('T-12 and T-280, not T-999 or XT-12; T-12 again', s), ['T-12', 'T-280']);
});

test('a lane parked on approve is not live work: the card shows "ready for you" and its ship stage waits', () => {
  const t = { id: 'T-1', title: 'x', status: 'waiting', notes: [] };
  const s = { now: Date.now(), lanes: { A: { stage: 'approve', stageTask: 'T-1' } }, board: { tasks: [t] }, fullSend: { on: false } };
  assert.equal(cardLive(s, 'T-1'), null);
  assert.equal(stageTimeline(s, t).at(-1).state, 'wait');
});
