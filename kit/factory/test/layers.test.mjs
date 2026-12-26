import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layers } from '../lib/layers.mjs';

test('loops and board work are separate; loop releases never count as board work', () => {
  const m = layers({
    board: { tasks: [{ id: 'T-1', status: 'backlog' }, { id: 'T-2', status: 'building', lane: 'B' }, { id: 'T-3', status: 'backlog', lane: 'UX' }, { id: 'T-4', status: 'done', lane: 'UX', title: 'R7c' }] },
    lanes: { A: { stage: 'idle' }, B: { stage: 'build', stageTask: 'T-2' } },
    runner: { status: 'idle' }, laneB: { status: 'busy', steps: [{ label: 'make ci' }] }, janitor: { status: 'busy' },
    ux: { status: 'idle', run: true }, shipping: { now: { id: 'T-4' }, queue: [] },
  });
  assert.deepEqual(m.layers.map((l) => l.mode), ['loop', 'board', 'shared']);
  const u = Object.fromEntries(m.layers.flatMap((l) => l.units).map((x) => [x.id, x]));
  assert.equal(u.kanban.counts.backlog, 1); // T-3 (UX lane) is loop work
  assert.equal(u.laneB.status, 'working');
  assert.equal(u.laneB.card, 'T-2');
  assert.equal(u.laneB.now, 'make ci');
  assert.equal(u.ship.from, 'loop');
  assert.equal(u.ux.releases[0].id, 'T-4');
  assert.equal(u.perf.status, 'planned');
  assert.ok(m.edges.every((e) => e.from && e.to));
});
