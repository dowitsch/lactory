// node --test factory/test/v2-pulse.test.mjs — console v2 R4a Pulse pure helpers (deltas, sparklines, series, sorting).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  kpiDelta, formatKpi, sparkPoints, cumulativeRatio, leadSeries, failRateSeries, kpiSeries, pulseTiles, agentBars, pulseEmpty, kpiList,
  pipelineRows, shipTimeline, shipSlots, slotTicks, slotLabel, shipSummary, shipWaterfall, shipTone, shipKey,
  liveStrip, liveCrew, liveActivity, floorLog,
  formatVital, vitalArrow, vitalTone, vitalMetric, vitalSeries, pulseVitals, PULSE_WINDOWS, winLabel,
} from '../server/public/v2/js/pulse-logic.js';
import { parseHash, writeHashFor } from '../server/public/v2/js/logic.js';

const H = 3600_000;
const B0 = Date.UTC(2026, 11, 25, 0);
const janitor = (over = {}) => ({
  schema: 1, generatedAt: B0 + 3 * H, windowHours: 24, bucketMinutes: 60, buckets: [B0, B0 + H, B0 + 2 * H, B0 + 3 * H],
  kpis: {
    shipped: { now: 4, prev: 2 }, costPerCardUsd: { now: 6.1, prev: 4.42 }, leadMinMedian: { now: 61, prev: 123 },
    shipFailRate: { now: 0, prev: 0.13 }, reviewFirstPassPct: { now: 73, prev: 100 },
  },
  series: { shipped: [1, 0, 2, 1], spendUsd: [10, 4, 6, 4.4] },
  agents: [{ agent: 'vue-engineer', costUsd: 20, calls: 9 }, { agent: 'ux-qa', costUsd: 80, calls: 30 }, { agent: 'idle', costUsd: 0 }],
  cards: [
    { id: 'T-1', title: 'One', costUsd: 2, leadMin: 30, shippedAt: B0 + 10 * 60e3 },
    { id: 'T-2', title: 'Two', costUsd: 9, leadMin: 90, shippedAt: B0 + 2 * H + 5 * 60e3 },
    { id: 'T-3', title: 'Three', costUsd: 0, leadMin: 50, shippedAt: B0 + 2 * H + 40 * 60e3 },
    { id: 'T-4', title: 'Open', costUsd: 4, leadMin: null, shippedAt: null },
  ],
  ships: [
    { task: 'T-3', ok: true, endedAt: B0 + 2 * H + 40 * 60e3 },
    { task: 'T-3', ok: false, failedStep: 'tests', reason: 'pest red', flake: true, endedAt: B0 + 2 * H + 20 * 60e3 },
    { task: 'T-1', ok: true, endedAt: B0 + 10 * 60e3 },
  ],
  ...over,
});

test('kpiDelta: relative % with direction, tone by the good direction, and a word', () => {
  assert.deepEqual(kpiDelta(4, 2, { better: 'up' }), { dir: 'up', tone: 'good', text: '▲ 100%', word: 'better', size: 100 });
  const cost = kpiDelta(6.1, 4.42, { better: 'down', kind: 'usd' });
  assert.equal(cost.text, '▲ 38%');
  assert.equal(cost.tone, 'bad');
  assert.equal(cost.word, 'worse');
  assert.equal(kpiDelta(61, 123, { better: 'down', kind: 'min' }).tone, 'good');
});

test('kpiDelta: rates and percentages move in points, missing/zero baselines give no %', () => {
  assert.equal(kpiDelta(0, 0.13, { better: 'down', kind: 'rate' }).text, '▼ 13 pts');
  assert.equal(kpiDelta(0, 0.13, { better: 'down', kind: 'rate' }).tone, 'good');
  assert.equal(kpiDelta(73, 100, { better: 'up', kind: 'pct' }).text, '▼ 27 pts');
  assert.equal(kpiDelta(3, 0), null);
  assert.equal(kpiDelta(null, 2), null);
  assert.equal(kpiDelta(5, null), null);
  assert.deepEqual(kpiDelta(0, 0), { dir: 'flat', tone: 'flat', text: '0', word: 'no change', size: 0 });
});

test('formatKpi prints each kind and a dash for no value', () => {
  assert.equal(formatKpi('count', 4), '4');
  assert.equal(formatKpi('usd', 4.93), '$4.93');
  assert.equal(formatKpi('min', 61), '1 h 1 min');
  assert.equal(formatKpi('min', 0.4), '<1 min');
  assert.equal(formatKpi('rate', 0.125), '13%');
  assert.equal(formatKpi('pct', 73), '73%');
  assert.equal(formatKpi('usd', null), '—');
});

test('sparkPoints: scales into the box from 0, nulls split segments, flat series sits mid-height', () => {
  const p = sparkPoints([0, 5, 10], { w: 100, h: 20, pad: 0 });
  assert.deepEqual(p.segments, ['0,20 50,10 100,0']);
  assert.deepEqual(p.last, [100, 0]);
  const gaps = sparkPoints([1, null, 2, 3], { w: 30, h: 10, pad: 0 });
  assert.equal(gaps.segments.length, 2);
  assert.equal(gaps.segments[0], '0,6.7');
  assert.deepEqual(sparkPoints([0, 0], { w: 10, h: 10, pad: 0 }).segments, ['0,5 10,5']);
  assert.deepEqual(sparkPoints([null, undefined]).segments, []);
  assert.equal(sparkPoints([]).last, null);
});

test('series derivations: running cost/card, lead median and fail rate per bucket', () => {
  assert.deepEqual(cumulativeRatio([10, 4, 6], [0, 2, 1]), [null, 7, 6.67]);
  const j = janitor();
  assert.deepEqual(leadSeries(j), [30, null, 90, null]); // bucket 2: median of [90, 50] = upper middle
  assert.deepEqual(failRateSeries(j), [0, null, 0.5, null]);
  assert.deepEqual(kpiSeries(j, 'costPerCardUsd'), [10, 14, 6.67, 6.1]);
  assert.equal(kpiSeries(j, 'reviewFirstPassPct'), null);
});

test('pulseTiles: five tiles in order with value, delta and series', () => {
  const t = pulseTiles(janitor());
  assert.deepEqual(t.map((x) => x.key), ['shipped', 'costPerCardUsd', 'leadMinMedian', 'shipFailRate', 'reviewFirstPassPct']);
  assert.equal(t[1].value, '$6.10');
  assert.equal(t[1].delta.tone, 'bad');
  assert.deepEqual(t[0].series, [1, 0, 2, 1]);
  const none = pulseTiles({ kpis: {} });
  assert.equal(none[0].value, '—');
  assert.equal(none[0].delta, null);
});

test('agentBars: $ desc, zero-cost dropped, width relative to the biggest', () => {
  assert.deepEqual(agentBars(janitor().agents), [
    { agent: 'ux-qa', usd: 80, calls: 30, pct: 100 },
    { agent: 'vue-engineer', usd: 20, calls: 9, pct: 25 },
  ]);
  assert.deepEqual(agentBars([]), []);
});

test('pulseEmpty: no ships and nothing shipped in the window', () => {
  assert.equal(pulseEmpty(janitor()), false);
  assert.equal(pulseEmpty(janitor({ ships: [], kpis: { shipped: { now: 0, prev: 3 } } })), true);
  assert.equal(pulseEmpty(janitor({ ships: [] })), false); // shipped without a parsed ship attempt still counts
});

test('kpiList: shipped cards by cost desc (unshipped T-4 left out), shipped newest first, slowest lead first, failed ships', () => {
  const j = janitor();
  assert.deepEqual(kpiList(j, 'costPerCardUsd').map((x) => [x.id, x.value]), [['T-2', '$9.00'], ['T-1', '$2.00']]);
  assert.deepEqual(kpiList(j, 'shipped').map((x) => x.id), ['T-3', 'T-2', 'T-1']);
  assert.deepEqual(kpiList(j, 'leadMinMedian').map((x) => x.id), ['T-2', 'T-3', 'T-1']);
  assert.deepEqual(kpiList(j, 'shipFailRate'), [{ id: 'T-3', title: 'failed at tests · flaky · pest red', value: '', at: B0 + 2 * H + 20 * 60e3 }]);
  assert.deepEqual(kpiList(j, 'reviewFirstPassPct'), []);
});

test('hash: #pulse round-trips, with a card drilled down from it', () => {
  assert.deepEqual(parseHash('#pulse'), { view: 'pulse' });
  assert.deepEqual(parseHash('#pulse&card=T-2'), { view: 'pulse', card: 'T-2' });
  assert.equal(writeHashFor({ view: 'pulse', lane: 'foreman' }), '#pulse');
  assert.equal(writeHashFor({ view: 'pulse', lane: 'foreman', card: 'T-2' }), '#pulse&card=T-2');
});

// ---------- R4b ----------
const state = (over = {}) => ({
  now: B0, stage: 'idle', stageTask: null, timeline: [], gates: [], permissions: [], questions: [],
  runner: { status: 'busy', working: true }, laneB: { status: 'stopped', cards: [] }, ux: { status: 'idle', card: null },
  lanes: { A: { stage: 'build', stageTask: 'T-10' }, B: { stage: 'idle', stageTask: null } },
  board: { tasks: [
    { id: 'T-10', title: 'Guest list', status: 'building', lane: 'A' },
    { id: 'T-11', title: 'Quick fix', status: 'waiting', lane: null },
  ] },
  ...over,
});

test('pipelineRows: A/B/UX always, live stage drives the segments, idle lanes say so', () => {
  const rows = pipelineRows(state());
  assert.deepEqual(rows.map((r) => r.lane), ['foreman', 'foreman-b', 'ux']);
  const a = rows[0];
  assert.deepEqual(a.card, { id: 'T-10', title: 'Guest list' });
  assert.deepEqual(a.segments.map((x) => x.state), ['done', 'done', 'now', 'todo', 'todo', 'todo']);
  assert.equal(a.now, 'Build');
  assert.match(a.aria, /Builder: T-10 Guest list · stage build · step 3 of 6/);
  assert.equal(rows[1].card, null);
  assert.equal(rows[1].segments.length, 0);
  assert.match(rows[1].aria, /^Second builder: asleep$/);
  assert.equal(pipelineRows(null).length, 0);
});

test('pipelineRows: ci stage folds into CI, waiting cards park on Waiting, extra lanes appear only with a card', () => {
  const s = state({ lanes: { A: { stage: 'verify', stageTask: 'T-10' } }, ux: { status: 'busy', card: 'T-11' }, quick: { status: 'busy', card: 'T-11' }, product: { status: 'idle' } });
  const rows = pipelineRows(s);
  assert.deepEqual(rows.map((r) => r.lane), ['foreman', 'foreman-b', 'ux', 'quick']);
  assert.equal(rows[0].now, 'CI');
  const ux = rows[2];
  assert.equal(ux.segments.at(-1).label, 'Waiting');
  assert.equal(ux.segments.at(-1).state, 'wait');
  assert.match(ux.aria, /waiting for approval/);
  const fs = pipelineRows({ ...s, fullSend: { on: true } })[2];
  assert.equal(fs.segments.at(-1).state, 'now'); // full send: auto-approved = shipping
  assert.equal(fs.segments.at(-1).label, 'Ship');
});

const ship = (task, endMin, over = {}) => ({ task, ok: true, flake: false, startedAt: B0 + (endMin - 10) * 60e3, endedAt: B0 + endMin * 60e3, durationMs: 600e3, steps: { merge: 0, tests: 480e3, deploy: 100e3, smoke: 20e3 }, ...over });

test('shipSlots keeps every column ≥ 44 px: fewer slots on the phone', () => {
  assert.equal(shipSlots(24, false), 12);
  assert.equal(shipSlots(24, true), 6);
  assert.equal(shipSlots(168, false), 14);
  assert.equal(shipSlots(168, true), 7);
});

test('shipTimeline: slots cover exactly now − window … now, ships grouped newest first with outcome counts, outsiders dropped', () => {
  const now = B0 + 24 * H; // window = B0 … B0 + 24 h
  const ships = [ship('T-1', 23 * 60), ship('T-2', 23 * 60 + 20, { ok: false, failedStep: 'tests' }), ship('T-3', 22 * 60 + 5, { flake: true }), ship('T-0', -60), ship('T-x', 25 * 60), ship('T-e', 24 * 60)];
  const tl = shipTimeline(ships, { now, hours: 24, slots: 12 });
  assert.equal(tl.end - tl.start, 24 * H);
  assert.equal(tl.slots.length, 12);
  const last = tl.slots[11];
  assert.deepEqual(last.ships.map((x) => x.task), ['T-e', 'T-2', 'T-1', 'T-3']);
  assert.deepEqual([last.ok, last.flake, last.fail], [2, 1, 1]);
  assert.equal(tl.max, 4);
  assert.equal(tl.slots.slice(0, 11).every((g) => !g.ships.length), true);
});

test('slotTicks: one tick per ship stacked from the bottom, fails on top, gaps only while ticks are tall enough', () => {
  const g = { ships: [{}, {}, {}], ok: 1, flake: 1, fail: 1 };
  const t = slotTicks(g, 4, { h: 64 });
  assert.deepEqual(t.map((x) => x.tone), ['ok', 'flake', 'fail']);
  assert.deepEqual(t[0], { tone: 'ok', y: 48.5, h: 15 });
  assert.equal(t[2].y, 16.5);
  const thin = slotTicks({ ships: [{}], ok: 1, flake: 0, fail: 0 }, 40, { h: 64 });
  assert.deepEqual(thin, [{ tone: 'ok', y: 62.4, h: 1.6 }]);
  assert.deepEqual(slotTicks({ ships: [], ok: 0, flake: 0, fail: 0 }, 3), []);
});

test('slotLabel and shipSummary give the visible/aria text', () => {
  const fmt = (t) => `${new Date(t).getUTCHours()}:00`;
  assert.equal(slotLabel({ from: B0, to: B0 + 2 * H, ships: [{}, {}], fail: 1, flake: 0 }, fmt), '0:00–2:00 · 2 ships · 1 failed');
  assert.equal(slotLabel({ from: B0, to: B0 + 2 * H, ships: [{}], fail: 0, flake: 1 }, fmt), '0:00–2:00 · 1 ship · 1 flaky');
  const sum = shipSummary([ship('T-1', 10, { durationMs: 600e3 }), ship('T-2', 20, { ok: false, durationMs: 120e3 }), ship('T-3', 30, { flake: true, durationMs: 900e3 })]);
  assert.equal(sum.text, '3 ships · 1 failed · 1 flaky · median 10 min');
  assert.equal(shipSummary([]).text, '0 ships · 0 failed');
  assert.equal(shipSummary([ship('T-1', 10), ship('T-2', 20, { durationMs: 1200e3 })]).medianMs, 900e3);
});

test('shipWaterfall: sequential bars in % of the total, failed step red with reason, later steps skipped', () => {
  const ok = shipWaterfall(ship('T-1', 10));
  assert.equal(ok.total, 600e3);
  assert.deepEqual(ok.rows.map((r) => [r.key, r.left, r.width, r.state]), [['merge', 0, 0.5, 'ok'], ['tests', 0, 80, 'ok'], ['deploy', 80, 16.7, 'ok'], ['smoke', 96.7, 3.3, 'ok']]);
  assert.equal(ok.failed, null);
  const bad = shipWaterfall(ship('T-2', 10, { ok: false, failedStep: 'tests', reason: 'pest red', durationMs: 300e3, steps: { merge: 30e3, tests: 270e3 } }));
  assert.deepEqual(bad.rows.map((r) => r.state), ['ok', 'fail', 'skip', 'skip']);
  assert.deepEqual(bad.rows.slice(2).map((r) => r.width), [0, 0]);
  assert.equal(bad.failed, 'Tests');
  assert.equal(bad.reason, 'pest red');
  assert.equal(bad.tone, 'fail');
  assert.equal(shipWaterfall({ ok: false, failedStep: 'lint' }).failed, 'lint');
  assert.equal(shipTone(ship('T-1', 1, { flake: true })), 'flake');
  assert.equal(shipKey(ship('T-9', 10)), `T-9@${B0}`);
});

test('fullReason marks reasons the janitor cut (~196–200 chars) and strips half colour codes', async () => {
  const { fullReason, shipWaterfall } = await import('../server/public/v2/js/pulse-logic.js');
  assert.equal(fullReason(null), null);
  assert.equal(fullReason('merge conflict'), 'merge conflict');
  assert.equal(fullReason('z'.repeat(150)), 'z'.repeat(150));
  assert.equal(fullReason('v'.repeat(198)), `${'v'.repeat(198)}…`);
  assert.equal(fullReason(`${'w'.repeat(196)}\x1b[`), `${'w'.repeat(196)}…`);
  const cut = fullReason('x'.repeat(200));
  assert.equal(cut.length, 200);
  assert.ok(cut.endsWith('…'));
  assert.ok(shipWaterfall({ task: 'T-1', ok: false, failedStep: 'merge', reason: 'y'.repeat(200), steps: {} }).reason.endsWith('…'));
});

// ---------- R7b: Live now ----------
const NOW = B0 + 5 * H;
const liveState = (over = {}) => ({
  now: NOW,
  lastEventTs: NOW - 3 * 60e3,
  runner: { status: 'busy' },
  metrics: { tokens: { input: 1000, cacheRead: 3000, cacheWrite: 0, output: 2500 }, cost: 4.2, ciPass: 3, ciFail: 1 },
  tokenSpark: [0, 0, 1200, 3400],
  agents: [
    { name: 'vue-engineer', status: 'working', detail: 'Live now strip', since: NOW - 120e3, tokens: { input: 1000, output: 500 }, instances: [{}, {}] },
    { name: 'code-reviewer', status: 'idle', role: 'Reviews diffs', runs: 2 },
  ],
  activity: [
    { ts: NOW - 5 * 60e3, type: 'dispatch', agent: 'foreman', target: 'vue-engineer', detail: 'R7b', lane: 'ux' },
    { ts: NOW - 3 * 60e3, type: 'returned', agent: 'foreman', target: 'vue-engineer' },
  ],
  ...over,
});

test('liveStrip: usage cells, cached %, CI ratio, tok/min + last-hour series', () => {
  assert.equal(liveStrip(null), null);
  const x = liveStrip(liveState());
  assert.deepEqual(x.cells.map((c) => c.value), ['3k', '4k', '$4.20', '3/4']);
  assert.match(x.cells[1].label, /75% cached/);
  assert.equal(x.rate, '3k');
  assert.deepEqual(x.series, [0, 0, 1200, 3400]);
  assert.equal(x.peak, '3k');
  const quiet = liveStrip(liveState({ metrics: {}, tokenSpark: [0, 0] }));
  assert.deepEqual(quiet.cells.map((c) => c.value), ['0', '0', '—', '—']);
  assert.equal(quiet.series, null, 'flat-zero hour → no sparkline');
});

test('liveCrew: shift word, busy rows with meta and ×n, idle bench with role', () => {
  assert.equal(liveCrew(null), null);
  const c = liveCrew(liveState());
  assert.equal(c.shift, 'shift running');
  assert.equal(c.active, 1);
  assert.equal(c.busy[0].name, 'vue-engineer');
  assert.equal(c.busy[0].instances, 2);
  assert.equal(c.busy[0].meta, 'working · 2m · 2k tok');
  assert.deepEqual(c.idle, [{ name: 'code-reviewer', role: 'Reviews diffs', status: 'idle', meta: '2 jobs done' }]);
  assert.equal(liveCrew(liveState({ runner: null })).shift, 'read-only preview');
});

test('liveActivity: newest first, lane names, last-event ago, capped at n', () => {
  assert.equal(liveActivity(null), null);
  const a = liveActivity(liveState());
  assert.equal(a.last, '3m');
  assert.deepEqual(a.items.map((e) => [e.lane, e.text]), [['Builder', '← vue-engineer done'], ['UX', '→ vue-engineer: R7b']]);
  const many = liveState({ activity: Array.from({ length: 60 }, (_, i) => ({ ts: i, type: 'note', detail: `e${i}` })) });
  assert.equal(liveActivity(many).items.length, 40);
  assert.equal(liveActivity(many).items[0].text, 'e59');
  assert.equal(liveActivity(liveState({ lastEventTs: 0, activity: [] })).last, null);
});

test('floorLog: v1 PA lines (last 5, newest first)', () => {
  assert.deepEqual(floorLog(null), []);
  const pa = floorLog(liveState());
  assert.equal(pa.length, 2);
  assert.equal(pa[0].text, '← vue-engineer done');
});

// ---------- R7d: vital signs ----------
const dx4 = () => [
  { id: 'speed', label: 'Speed', question: 'How fast do wishes go live?',
    headline: { key: 'shippedPerDay', label: 'things live / day', unit: '/day', now: 46, prev: 56, lowerIsBetter: false, verdict: 'worse' },
    metrics: [
      { key: 'boardPerDay', label: 'board cards live / day', unit: '/day', now: 4, prev: 37, verdict: 'worse' },
      { key: 'leadMin', label: 'lead time', unit: 'min', now: 45, prev: 91, verdict: 'better' },
      { key: 'openCards', label: 'queue', unit: '', now: 0, prev: null, verdict: 'flat' },
    ] },
  { id: 'effectiveness', label: 'Effectiveness', question: 'How smoothly?',
    headline: { key: 'costPerCard', label: '$ per shipped card', unit: '$', now: 4.89, prev: 7.4, verdict: 'better' },
    metrics: [{ key: 'fixPerCard', label: 'fixes / card', unit: '', now: 1.02, prev: 0.89, verdict: 'worse' }] },
  { id: 'quality', label: 'Quality', question: 'Does it keep working?',
    headline: { key: 'changeFailRate', label: 'change failure rate', unit: '%', now: 20, prev: 13, verdict: 'bad' },
    metrics: [{ key: 'mttrMin', label: 'mttr', unit: 'min', now: null, prev: 39, verdict: 'none' }] },
  { id: 'impact', label: 'Impact', question: 'Where does the money go?',
    headline: { key: 'valuePct', label: 'value share', unit: '%', now: 60, prev: 60, verdict: 'flat' }, metrics: [] },
];

test('formatVital: per unit, null → em dash', () => {
  assert.deepEqual(formatVital('/day', 46), { value: '46', suffix: '/day' });
  assert.deepEqual(formatVital('/day', 2.25), { value: '2.3', suffix: '/day' });
  assert.deepEqual(formatVital('$', 4.89), { value: '$4.89', suffix: '' });
  assert.deepEqual(formatVital('$', 12.4), { value: '$12', suffix: '' });
  assert.deepEqual(formatVital('min', 45), { value: '45 min', suffix: '' });
  assert.deepEqual(formatVital('min', 125), { value: '2 h 5 min', suffix: '' });
  assert.deepEqual(formatVital('%', 13.4), { value: '13%', suffix: '' });
  assert.deepEqual(formatVital('', 1.02), { value: '1', suffix: '' });
  assert.deepEqual(formatVital('', 0.456), { value: '0.46', suffix: '' });
  assert.deepEqual(formatVital('%', null), { value: '—', suffix: '' });
  assert.deepEqual(formatVital('$', undefined), { value: '—', suffix: '' });
});

test('vitalArrow: real numeric direction; null when a side is missing', () => {
  assert.equal(vitalArrow(46, 56), 'down');
  assert.equal(vitalArrow(4.89, 4.1), 'up');
  assert.equal(vitalArrow(3, 3), 'flat');
  assert.equal(vitalArrow(0, null), null);
  assert.equal(vitalArrow(null, 39), null);
});

test('vitalTone: only verdict bad shouts; worse stays neutral; flat/none quiet', () => {
  assert.equal(vitalTone('bad'), 'bad');
  assert.equal(vitalTone('better'), 'good');
  assert.equal(vitalTone('worse'), 'worse');
  assert.equal(vitalTone('flat'), 'quiet');
  assert.equal(vitalTone('none'), 'quiet');
  assert.equal(vitalTone(undefined), 'quiet');
});

test('vitalMetric: text, arrow by numbers (a lower cost is ▼ even though better), aria, drill key', () => {
  const m = vitalMetric({ key: 'costPerCard', label: '$ per card', unit: '$', now: 4.89, prev: 7.4, verdict: 'better' });
  assert.equal(m.text, '$4.89');
  assert.equal(m.dir, 'down');
  assert.equal(m.arrow, '▼');
  assert.equal(m.tone, 'good');
  assert.equal(m.drill, 'costPerCardUsd');
  assert.equal(m.aria, '$ per card: $4.89, down from $7.40, better');
  assert.equal(m.change, 'was $7.40 · better');
  assert.equal(vitalMetric({ key: 'x', unit: '', now: 3, prev: 3, verdict: 'flat' }).change, 'no change');
  const n = vitalMetric({ key: 'mttrMin', label: 'mttr', unit: 'min', now: null, prev: 39, verdict: 'none' });
  assert.equal(n.text, '—');
  assert.equal(n.arrow, '');
  assert.equal(n.change, '');
  assert.equal(n.drill, null);
  assert.equal(n.aria, 'mttr: no data');
  assert.equal(vitalMetric({ key: 'boardPerDay', unit: '/day', now: 4, prev: 37 }).text, '4 /day');
  assert.equal(vitalMetric({ key: 'leadMin', unit: 'min', now: 1, prev: 1 }).aria, 'leadMin: 1 min, no change');
});

test('vitalSeries: headline → sparkline series, unmapped or empty → null', () => {
  const j = janitor();
  assert.deepEqual(vitalSeries(j, 'shippedPerDay'), [1, 0, 2, 1]);
  assert.deepEqual(vitalSeries(j, 'costPerCard'), cumulativeRatio(j.series.spendUsd, j.series.shipped));
  assert.deepEqual(vitalSeries(j, 'changeFailRate'), failRateSeries(j));
  assert.equal(vitalSeries(j, 'valuePct'), null);
  assert.equal(vitalSeries(janitor({ series: {}, ships: [] }), 'changeFailRate'), null);
  assert.equal(vitalSeries(janitor({ series: { shipped: [] } }), 'shippedPerDay'), null);
});

test('pulseVitals: four pillars with question, headline, series, metrics; drill lists keep old-tile parity', () => {
  const v = pulseVitals(janitor({ dx4: dx4() }));
  assert.deepEqual(v.map((p) => p.id), ['speed', 'effectiveness', 'quality', 'impact']);
  assert.equal(v[0].question, 'How fast do wishes go live?');
  assert.equal(v[0].headline.value, '46');
  assert.equal(v[0].headline.suffix, '/day');
  assert.equal(v[0].headline.tone, 'worse');
  assert.equal(v[2].headline.tone, 'bad');
  assert.equal(v[3].headline.dir, 'flat');
  assert.equal(v[3].series, null);
  assert.deepEqual(v[0].metrics.map((m) => m.drill), ['shipped', 'leadMinMedian', null]);
  assert.equal(v[0].headDrill, null); // boardPerDay already opens the shipped list
  assert.equal(v[1].headDrill, 'costPerCardUsd');
  assert.equal(v[2].headDrill, 'shipFailRate');
  const reachable = new Set(v.flatMap((p) => [p.headDrill, ...p.metrics.map((m) => m.drill)]).filter(Boolean));
  assert.deepEqual([...reachable].sort(), ['costPerCardUsd', 'leadMinMedian', 'shipFailRate', 'shipped']);
});

test('pulseVitals: no / empty dx4 → null (fallback to the KPI strip)', () => {
  assert.equal(pulseVitals(janitor()), null);
  assert.equal(pulseVitals(janitor({ dx4: [] })), null);
  assert.equal(pulseVitals(janitor({ dx4: { speed: 1 } })), null);
  assert.equal(pulseVitals(null), null);
  const odd = pulseVitals(janitor({ dx4: [{ id: 'speed', label: 'Speed' }] }));
  assert.equal(odd[0].headline.value, '—');
  assert.deepEqual(odd[0].metrics, []);
});

test('PULSE_WINDOWS: 6 h first; winLabel words', () => {
  assert.deepEqual(PULSE_WINDOWS.map((w) => w.hours), [6, 24, 168]);
  assert.equal(winLabel(6), 'last 6 h');
  assert.equal(winLabel(24), 'last 24 h');
  assert.equal(winLabel(168), 'last 7 days');
});
