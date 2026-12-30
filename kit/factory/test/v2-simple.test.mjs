// node --test factory/test/v2-simple.test.mjs — simple view (local installs) + the suggested first change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSimple, siteLinks, railLanes } from '../server/public/v2/js/simple-logic.js';
import { firstChange } from '../lib/first-change.mjs';

test('simple view: on for local installs, the user’s own choice wins', () => {
  assert.equal(isSimple({ project: { local: true } }, null), true);
  assert.equal(isSimple({ project: { local: false } }, null), false);
  assert.equal(isSimple({ project: {} }, null), false);
  assert.equal(isSimple({ project: { local: true } }, '1'), false); // advanced switched on
  assert.equal(isSimple({ project: {} }, '0'), true);
});

test('site links: Preview = newest waiting card, Live = production; only http(s) links', () => {
  const s = { project: { prodUrl: 'http://localhost:8301' }, board: { tasks: [
    { id: 'T-001', status: 'waiting', preview: 'http://localhost:10201', updated: '2026-01-01T00:00:00Z' },
    { id: 'T-002', status: 'waiting', preview: 'http://localhost:10202', updated: '2026-01-02T00:00:00Z' },
    { id: 'T-003', status: 'done', preview: 'http://localhost:10203', updated: '2026-01-03T00:00:00Z' }] } };
  assert.deepEqual(siteLinks(s), { preview: 'http://localhost:10202', live: 'http://localhost:8301' });
  assert.deepEqual(siteLinks({ project: { prodUrl: '' }, board: { tasks: [{ status: 'waiting', preview: 'javascript:alert(1)' }] } }), { preview: null, live: null });
  assert.deepEqual(siteLinks({}), { preview: null, live: null });
});

test('rail lanes: simple shows the Product chat, plus a lane that needs you', () => {
  const all = ['foreman', 'product', 'quick', 'janitor'];
  assert.deepEqual(railLanes(all, true, () => false), ['product']);
  assert.deepEqual(railLanes(all, true, (l) => l === 'foreman'), ['product', 'foreman']);
  assert.deepEqual(railLanes(all, false, () => false), all);
  assert.deepEqual(railLanes(['foreman'], true, () => false), ['foreman']);
});

test('first change: only for a local app with an empty board and a team that can build it', () => {
  const ok = { local: true, runner: true, tasks: [], title: 'Plant Diary' };
  const c = firstChange(ok);
  assert.equal(c.title, 'Put my name and style on the homepage');
  assert.match(c.why, /Plant Diary/); assert.match(c.why, /factory\/vision\.md/);
  assert.equal(firstChange({ ...ok, tasks: [{ status: 'dropped' }] }), null);
  assert.equal(firstChange({ ...ok, local: false }), null);
  assert.equal(firstChange({ ...ok, runner: false }), null);
});
