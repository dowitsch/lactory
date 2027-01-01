// A crash loop is many restarts in a short time, not many over the life of a container.
import test from 'node:test'; import assert from 'node:assert/strict';
import { recentRestarts, LOOP } from '../lib/restarts.mjs';
const MIN = 60e3, T0 = Date.parse('2027-01-01T12:00:00Z');
// one check every 10 minutes; countAt(minute) = Docker's RestartCount → the highest "lately" ever seen
const worst = (countAt, { from = 0, to = 600, created = T0 } = {}) => {
  let seen = {}, max = 0;
  for (let m = from; m <= to; m += 10) { const r = recentRestarts(seen, [{ id: 'a', name: 'q', count: countAt(m), created }], T0 + m * MIN); seen = JSON.parse(JSON.stringify(r.seen)); max = Math.max(max, r.recent.q); }
  assert.ok(seen.a.length <= 5, 'the memory stays small');
  return max;
};

test('a worker that ends itself every hour is no loop, also with a deploy restart', () => assert.ok(worst((m) => 1 + Math.floor(m / 60)) < LOOP));
test('a loop right after the start is found', () => assert.ok(worst((m) => m, { to: 10 }) >= LOOP));
test('a loop after days of quiet is found', () => assert.ok(worst((m) => (m < 100 ? 7 : 7 + m - 100), { created: T0 - 9e8, to: 120 }) >= LOOP));
test('first look at an old container with a high count: no alarm; a loop that goes on is found by the next check', () => {
  const created = T0 - 9e8;
  assert.equal(worst(() => 40, { created }), 0);
  assert.ok(worst((m) => 40 + m, { created, to: 10 }) >= LOOP);
});
test('a container made new starts at zero, the old one is forgotten', () => {
  const a = recentRestarts({}, [{ id: 'a', name: 'q', count: 9, created: 0 }], T0);
  const b = recentRestarts(a.seen, [{ id: 'b', name: 'q', count: 1, created: T0 }], T0 + MIN);
  assert.equal(b.recent.q, 1); assert.deepEqual(Object.keys(b.seen), ['b']);
});
