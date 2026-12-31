import test from 'node:test';
import assert from 'node:assert/strict';
import { weekPace } from '../lib/week-pace.mjs';

const w = { resetAt: '2026-12-31T12:00:00Z', budget: 3950 };
const at = (s) => Date.parse(s);
test('week pace: warns when the week runs out before the reset', () => {
  const p = weekPace({ ...w, now: at('2027-01-01T12:00:00Z'), spent: 1240 });
  assert.equal(p.early, true); assert.equal(Math.round(p.perDay), 1240); assert.match(p.line, /^❌ .*runs out ~01-03/);
  assert.equal(weekPace({ ...w, now: at('2027-01-01T12:00:00Z'), spent: 500 }).early, false);
});
test('week pace: no alarm in the first hours, rolls over to the next week', () => {
  assert.equal(weekPace({ ...w, now: at('2026-12-31T13:00:00Z'), spent: 200 }).early, false);
  const p = weekPace({ ...w, now: at('2027-01-08T00:00:00Z'), spent: 0 });
  assert.equal(p.hoursIn, 12); assert.equal(p.end, at('2027-01-14T12:00:00Z'));
});
