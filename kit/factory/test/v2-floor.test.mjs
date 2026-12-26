// node --test factory/test/v2-floor.test.mjs — console v2 R6b2 Floor view (routing, palette, agent → lane).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHash, writeHashFor, paletteItems, VIEWS } from '../server/public/v2/js/logic.js';

const html = readFileSync(new URL('../server/public/v2/index.html', import.meta.url), 'utf8');

test('#floor is a v2 view with its own hash', () => {
  assert.ok(VIEWS.includes('floor'));
  assert.deepEqual(parseHash('#floor'), { view: 'floor' });
  assert.deepEqual(parseHash('#floor&card=T-7'), { view: 'floor', card: 'T-7' });
  assert.equal(writeHashFor({ view: 'floor', lane: 'ux' }), '#floor');
  assert.equal(writeHashFor({ view: 'floor', lane: 'ux', card: 'T-7' }), '#floor&card=T-7');
});

test('palette has Go to Floor, found by floor / scene / pixel', () => {
  const s = { runner: { status: 'idle' }, timeline: [], board: { tasks: [] } };
  const go = paletteItems(s).filter((i) => i.group === 'Go to').map((i) => i.id);
  assert.ok(go.includes('view:floor'));
  for (const q of ['floor', 'scene', 'pixel']) {
    const hit = paletteItems(s, { query: q }).find((i) => i.id === 'view:floor');
    assert.ok(hit, q);
    assert.equal(hit.label, 'Floor');
    assert.equal(hit.kind, 'view');
  }
});

test('rail + phone More open #floor in v2 (no link back to v1 for the floor)', () => {
  assert.match(html, /id="railFloor" data-go="floor"/);
  assert.match(html, /class="lane-row more-row" data-go="floor"/);
  assert.match(html, /<section class="view pulse floor" id="floorView" aria-labelledby="floorTitle" hidden>/);
  assert.doesNotMatch(html, /Floor \(opens the current console\)/);
});
