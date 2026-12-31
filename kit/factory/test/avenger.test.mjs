// node --test factory/test/avenger.test.mjs — 🦸 Avenger mode: settings row, palette action, Avengers team in the kit designs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { settingsModel, avengerModel, avengerState, paletteItems } from '../server/public/v2/js/logic.js';
import * as D from '../lib/design.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const base = { runner: true, readOnly: false, fullSend: { on: false }, team: { auto: true }, metrics: { tokens: { input: 1, output: 1 }, cost: 0 } };

test('settings row: off → budget mode note with model + team; on → since + paused note', () => {
  const off = settingsModel({ ...base, avenger: { on: false, available: true, model: 'fable', team: ['architect', 'code-reviewer'] } }).avenger;
  assert.equal(off.on, false);
  assert.equal(off.disabled, false);
  assert.match(off.note, /fable \(2 seniors: architect, code-reviewer\)/);
  const on = avengerModel({ ...base, avenger: { on: true, since: Date.UTC(2026, 11, 31, 8, 5), available: true, model: 'fable', team: [] } });
  assert.equal(on.on, true);
  assert.match(on.note, /Everyone else and the Chief are paused/);
  assert.deepEqual(avengerState({ avenger: { on: true, since: 5 } }), { on: true, since: 5 });
});

test('settings row: disabled when the Avengers are off, read-only, or no runner — but an ON mode can always be switched off', () => {
  assert.equal(avengerModel({ ...base, avenger: { on: false, available: false } }).disabled, true);
  assert.match(avengerModel({ ...base, avenger: { on: false, available: false } }).note, /switched off in the designer/);
  assert.equal(avengerModel({ ...base, readOnly: true, avenger: { available: true } }).disabled, true);
  assert.equal(avengerModel({ ...base, runner: null, avenger: { available: true } }).disabled, true);
  assert.equal(avengerModel({ ...base, avenger: { on: true, available: false } }).disabled, false);
});

test('palette offers the switch only where Avengers exist', () => {
  const labels = (s) => paletteItems(s, { lane: 'foreman' }).filter((i) => i.group === 'Actions').map((i) => i.label);
  assert.ok(!labels(base).some((l) => /Avenger/.test(l)));
  assert.ok(labels({ ...base, avenger: { on: false, available: true } }).includes('Turn Avenger mode on'));
  assert.ok(labels({ ...base, avenger: { on: true, available: true } }).includes('Turn Avenger mode off'));
});

test('kit designs: an Avengers team, built-in, Fable leader, one expert per role, may take cards', () => {
  assert.ok(D.BUILTIN.includes('avengers'));
  for (const f of ['standard', 'mini']) {
    const d = D.normalize(JSON.parse(fs.readFileSync(path.join(HERE, '../designs', `${f}.json`), 'utf8')));
    const t = D.team(d, 'avengers');
    assert.ok(t, f);
    assert.equal(t.leader.model, 'fable');
    const agents = t.members.map((m) => m.agent);
    assert.equal(new Set(agents).size, agents.length, 'one per role');
    assert.ok(D.boardRight(d, 'avengers', 'take'));
    assert.ok(!D.boardRight(d, 'avengers', 'approve'), 'the human approves');
    assert.deepEqual(D.validate(d, fs.readdirSync(path.join(HERE, '../../.claude/agents')).map((x) => x.replace(/\.md$/, ''))), []);
    assert.equal(D.customTeams(d).some((x) => x.id === 'avengers'), false, 'the console runs it itself, not as an own team');
  }
});

test('loop brief: open Next items, Avengers entries to review, rule text', async () => {
  const { parseBrief, briefRule, AV_DONE } = await import('../lib/loop-brief.mjs');
  const b = parseBrief(`# UX loop brief\nTree: /x · branch ux/main\n## How work ships\nux candidate\n## Now\n- round 12: hub\n## Next\n- [x] done thing\n- [ ] settings groups — Settings.vue\n- [ ] house rooms — House/\n${AV_DONE}\n- settings groups — commit abc, review spacing\n- old thing — reviewed ✓ fine\n`);
  assert.deepEqual(b.open, ['settings groups — Settings.vue', 'house rooms — House/']);
  assert.deepEqual(b.avenger, ['- settings groups — commit abc, review spacing']);
  assert.match(briefRule('ux', 'UX', '/x', 'ux/main'), /## Next[\s\S]*Done by the Avengers/);
});
