// node --test factory/test/v2-map.test.mjs — console v2 R8a Factory map pure helpers (now text, status words, zone model).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nowText, statusWord, statusTone, cleanTitle, releaseText, mapStatus, mapModel } from '../server/public/v2/js/map-logic.js';

const NOW = Date.parse('2026-12-26T01:00:00.000Z');
const H = 3600_000;

const arch = (over = {}) => ({
  layers: [
    { id: 'loops', label: 'Continuous loops', icon: '🔁', purpose: 'Always on.', units: [
      { id: 'janitor', label: 'Janitor', kind: 'loop', cadence: 'every 60 min', status: 'working', now: 'Thinking', lastRun: NOW - 5 * 60_000 },
      { id: 'ux', label: 'UX team', kind: 'loop', cadence: 'round after round', status: 'working', now: 'cd /home/x/acme && make ci | tail -3', release: 'T-294',
        releases: [
          { id: 'T-291', title: '🎨 UX: console v2 R7b: parity gaps closed', at: new Date(NOW - 5 * H).toISOString() },
          { id: 'T-292', title: '🎨 UX: Console v2 R7c: v2 is the console', at: new Date(NOW - 2 * H).toISOString() },
        ] },
      { id: 'perf', label: 'Perf team', kind: 'loop', cadence: 'idle time only', status: 'planned', now: '', releases: [] },
    ] },
    { id: 'board', label: 'Board work', icon: '📋', purpose: 'Finite jobs.', units: [
      { id: 'product', label: 'Product (you + PO)', kind: 'intake', status: 'idle', now: '' },
      { id: 'bob', label: 'Bob (user support)', kind: 'intake', status: 'idle', open: 1 },
      { id: 'kanban', label: 'Kanban', kind: 'queue', status: 'idle', counts: { backlog: 3, building: 1, review: 0, changes: 0, waiting: 0, approved: 2 } },
      { id: 'laneA', label: 'Lane A (foreman)', kind: 'lane', status: 'working', stage: 'build', card: 'T-300', now: 'git status; ls' },
      { id: 'laneB', label: 'Lane B (foreman)', kind: 'lane', status: 'idle', stage: 'idle', card: null, now: '' },
    ] },
    { id: 'shared', label: 'Road to live', icon: '🚚', purpose: 'Same road.', units: [
      { id: 'ship', label: 'Shipper', kind: 'ship', status: 'working', card: 'T-292', from: 'loop', queue: 2, ...over.ship },
      { id: 'prod', label: 'Production', kind: 'prod', status: 'live' },
    ] },
  ],
  edges: [],
});

test('nowText: strips cd prefix, cuts at | && ;, flags commands', () => {
  assert.deepEqual(nowText('cd /home/x && cat a | jq .'), { text: 'cat a', cmd: true });
  assert.deepEqual(nowText('cd /a && cd /b && make ci && echo ok'), { text: 'make ci', cmd: true });
  assert.deepEqual(nowText('git status; ls'), { text: 'git status', cmd: true });
  assert.deepEqual(nowText('Thinking'), { text: 'Thinking', cmd: false });
  assert.deepEqual(nowText('cd /tmp'), { text: 'cd /tmp', cmd: true });
});

test('nowText: empty → null, long text truncated to 48 chars with …', () => {
  for (const v of ['', '   ', null, undefined, '| jq .', 'cd /x && ;']) assert.equal(nowText(v), null);
  const t = nowText(`Reviewing ${'x'.repeat(80)}`);
  assert.equal(t.text.length, 48);
  assert.ok(t.text.endsWith('…'));
  assert.equal(t.cmd, false);
});

test('statusWord / statusTone: every status has a word; only failures shout', () => {
  assert.deepEqual(
    ['working', 'idle', 'paused', 'queued', 'planned', 'off', 'live', 'on-demand'].map(statusWord),
    ['Working', 'Idle', 'Paused', 'Queued', 'Planned', 'Off', 'Live', 'On demand'],
  );
  assert.equal(statusTone('working'), 'work');
  assert.equal(statusTone('live'), 'ok');
  assert.equal(statusTone('idle'), 'quiet');
  assert.equal(statusTone('failed'), 'bad');
  assert.equal(statusWord('warming-up'), 'Warming up');
  assert.equal(statusWord(undefined), 'Unknown');
  assert.equal(statusTone('whatever'), 'quiet');
});

test('cleanTitle / releaseText: latest release, no emoji or UX: prefix, relative time', () => {
  assert.equal(cleanTitle('🎨 UX: console v2: 📎 attach'), 'console v2: 📎 attach');
  assert.equal(cleanTitle('Plain title'), 'Plain title');
  assert.equal(releaseText(arch().layers[0].units[1].releases, NOW), 'T-292 Console v2 R7c: v2 is the console · 2 h ago');
  assert.equal(releaseText([], NOW), null);
  assert.equal(releaseText(undefined, NOW), null);
});

test('mapStatus: working units (not the shipper) + shipping + queued ships', () => {
  assert.equal(mapStatus(arch()), '3 working · 1 shipping · 2 queued');
  assert.equal(mapStatus({ layers: [{ id: 'loops', units: [{ id: 'j', status: 'idle' }] }] }), 'All quiet');
  // the shipper waits with a queue but no card: the header must not say "All quiet" (R8c sev-1)
  assert.equal(mapStatus({ layers: [{ id: 'shared', units: [{ id: 'ship', kind: 'ship', status: 'working', card: null, queue: 1 }] }] }), '1 queued');
});

test('mapModel: loops zone — now line, release text, ghosted planned loop, janitor last run', () => {
  const m = mapModel(arch(), NOW);
  assert.equal(m.status, '3 working · 1 shipping · 2 queued');
  assert.deepEqual(m.zones.map((z) => z.kind), ['loops', 'board', 'road']);
  const [jan, ux, perf] = m.zones[0].cards;
  assert.equal(m.zones[0].icon, '🔁');
  assert.equal(m.zones[0].purpose, 'Always on.');
  assert.deepEqual(ux.now, { text: 'make ci', cmd: true });
  assert.equal(ux.release, 'T-292 Console v2 R7c: v2 is the console · 2 h ago');
  assert.equal(ux.word, 'Working');
  assert.equal(jan.release, null);
  assert.equal(jan.lastRun, '5 min ago');
  assert.equal(perf.ghost, true);
  assert.equal(perf.word, 'Planned');
  assert.equal(perf.now, null);
});

test('mapModel: board zone — intake lines, kanban chips (non-zero extras only), lanes', () => {
  const b = mapModel(arch(), NOW).zones[1];
  assert.deepEqual(b.intake.map((c) => [c.id, c.name, c.role, c.line ?? null]), [
    ['product', 'Product', 'you + PO', null],
    ['bob', 'Bob', 'user support', '1 open ticket'],
  ]);
  assert.deepEqual(b.kanban.chips, [
    { key: 'backlog', n: 3 }, { key: 'building', n: 1 }, { key: 'review', n: 0 }, { key: 'waiting', n: 0 }, { key: 'approved', n: 2 },
  ]);
  assert.equal(b.kanban.empty, false);
  const [a, bb] = b.lanes;
  assert.deepEqual([a.name, a.word, a.card, a.stage, a.now.text], ['Lane A', 'Working', 'T-300', 'build', 'git status']);
  assert.deepEqual([bb.word, bb.card, bb.stage, bb.now], ['Idle', null, '', null]);
});

test('mapModel: all-zero kanban → empty; bob with 0 / 2 tickets', () => {
  const a = arch();
  a.layers[1].units[2].counts = { backlog: 0, building: 0, review: 0, changes: 0, waiting: 0, approved: 0 };
  a.layers[1].units[1].open = 0;
  let b = mapModel(a, NOW).zones[1];
  assert.equal(b.kanban.empty, true);
  assert.equal(b.kanban.chips.length, 4);
  assert.equal(b.intake[1].line, 'No open tickets');
  a.layers[1].units[1].open = 2;
  b = mapModel(a, NOW).zones[1];
  assert.equal(b.intake[1].line, '2 open tickets');
});

test('mapModel: road — shipping from loop / board, idle, queued; prod live', () => {
  let r = mapModel(arch(), NOW).zones[2];
  assert.deepEqual([r.ship.line, r.ship.badge, r.ship.queue, r.ship.word], ['Shipping T-292', 'from UX loop', 2, 'Working']);
  assert.deepEqual([r.prod.word, r.prod.tone], ['Live', 'ok']);
  r = mapModel(arch({ ship: { card: 'T-300', from: 'board', queue: 0 } }), NOW).zones[2];
  assert.equal(r.ship.badge, 'board card');
  r = mapModel(arch({ ship: { card: null, from: null, queue: 0 } }), NOW).zones[2];
  assert.deepEqual([r.ship.line, r.ship.badge, r.ship.word], ['Idle — nothing to ship', null, 'Idle']);
  r = mapModel(arch({ ship: { card: null, from: null, queue: 1 } }), NOW).zones[2];
  assert.equal(r.ship.word, 'Queued');
});

test('mapModel: missing or empty architecture → null', () => {
  assert.equal(mapModel(undefined, NOW), null);
  assert.equal(mapModel(null, NOW), null);
  assert.equal(mapModel({}, NOW), null);
  assert.equal(mapModel({ layers: [] }, NOW), null);
});

test('mapModel: a layer missing still yields three zones', () => {
  const a = arch();
  a.layers = a.layers.filter((l) => l.id !== 'shared');
  const m = mapModel(a, NOW);
  assert.equal(m.zones.length, 3);
  assert.equal(m.zones[2].ship, null);
  assert.equal(m.zones[2].label, 'Road to live');
});

test('loop lastRun 0 means never → "not yet", not 20000 d ago', async () => {
  const { mapModel } = await import('../server/public/v2/js/map-logic.js');
  const m = mapModel({ layers: [{ id: 'loops', units: [{ id: 'janitor', label: 'Janitor', kind: 'loop', status: 'idle', lastRun: 0 }] }] }, Date.now());
  assert.match(JSON.stringify(m), /not yet/);
});
