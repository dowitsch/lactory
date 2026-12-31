import test from 'node:test';
import assert from 'node:assert/strict';
import { pausedUntil } from '../lib/ordered-pause.mjs';

const card = (...notes) => ({ notes: notes.map(([at, text]) => ({ at, text })) });
const note = 'PAUSED by the Chief until 04:45 UTC (shared usage limit): no agents.';

test('pause end: same day, over midnight, ended by a newer note', () => {
  assert.equal(pausedUntil(card(['2026-12-31T01:48:39Z', note])), Date.parse('2026-12-31T04:45:00Z'));
  assert.equal(pausedUntil(card(['2026-12-30T22:00:00Z', note])), Date.parse('2026-12-31T04:45:00Z'));
  assert.equal(pausedUntil(card(['2026-12-31T01:48:39Z', note], ['2026-12-31T02:00:00Z', 'RESUMED'])), 0);
  assert.equal(pausedUntil(card(['2026-12-31T01:48:39Z', 'PAUSED by the Chief, no time given'])), 0);
  assert.equal(pausedUntil({}), 0);
});
