import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { janitorConfig } from '../mini/janitor.mjs';

test('the mini janitor is on, cheap and never runs on a timer; the other roles stay', () => {
  const c = janitorConfig({ roster: { foreman: {} }, team: { lanes: 2 }, janitor: { enabled: false } });
  assert.deepEqual(c.janitor, { enabled: true, model: 'sonnet', everyMinutes: 0 });
  assert.deepEqual(Object.keys(c.roster), ['foreman', 'janitor']); assert.equal(c.team.lanes, 2);
});

test('its prompt stays short: it is paid on every wake', () => {
  assert.ok(fs.readFileSync(new URL('../mini/janitor.md', import.meta.url), 'utf8').length < 4500);
});
