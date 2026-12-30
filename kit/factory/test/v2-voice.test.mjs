// node --test factory/test/v2-voice.test.mjs — console v2 R6c voice (v1 S1 parity): pure logic only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { voiceTurns, voiceModel, findTurn, isVoiceLane, settingsModel, paletteItems, VOICE_LANES } from '../server/public/v2/js/logic.js';

const turn = (ts, lane, text = 'hi') => ({ type: 'turn', ts, ...(lane ? { lane } : {}), text });
const base = { runner: { status: 'idle' }, readOnly: false, fullSend: { on: false }, team: { auto: false }, timeline: [] };

test('voice lanes are v1\'s: foreman, product, janitor', () => {
  assert.deepEqual(VOICE_LANES, ['foreman', 'product', 'janitor']);
  assert.equal(isVoiceLane('foreman'), true);
  assert.equal(isVoiceLane('ux'), false);
  assert.equal(isVoiceLane('foreman-b'), false);
});

test('autoSpeak picks only new turns of voice lanes, once each', () => {
  const s = { timeline: [turn(90), turn(110), turn(120, 'ux'), turn(130, 'product'), { type: 'signal', ts: 140 }, turn(150, 'janitor'), turn(150, 'janitor')] };
  const picks = voiceTurns(s, 100);
  assert.deepEqual(picks.map((p) => p.key), ['foreman:110', 'product:130', 'janitor:150']);
  assert.equal(picks[0].turn, s.timeline[1]);
  const seen = new Set(['foreman:110']);
  assert.deepEqual(voiceTurns(s, 100, seen).map((p) => p.key), ['product:130', 'janitor:150']);
  assert.deepEqual(voiceTurns(s, 200), []);
  assert.deepEqual(voiceTurns(null, 0), []);
});

test('findTurn matches lane + ts (replay)', () => {
  const s = { timeline: [turn(10), turn(10, 'product'), { type: 'human', ts: 20 }] };
  assert.equal(findTurn(s, 'product', 10), s.timeline[1]);
  assert.equal(findTurn(s, 'foreman', 10), s.timeline[0]);
  assert.equal(findTurn(s, 'foreman', 20), null);
});

test('settings: voice row hidden without a client, chips only while on', () => {
  assert.equal(settingsModel(base).voice, null);
  assert.equal(voiceModel(null), null);
  const off = settingsModel(base, { voice: { on: false, muted: [] } }).voice;
  assert.equal(off.on, false);
  assert.deepEqual(off.lanes, []);
  const on = settingsModel(base, { voice: { on: true, muted: ['product'] } }).voice;
  assert.deepEqual(on.lanes, [
    { lane: 'foreman', label: 'Builder', muted: false },
    { lane: 'product', label: 'Product', muted: true },
    { lane: 'janitor', label: 'Janitor', muted: false },
  ]);
  assert.match(on.note, /read aloud/);
});

test('palette: voice toggle in Actions only when the client exists, not blocked by read-only', () => {
  assert.equal(paletteItems(base).find((i) => i.id === 'act:voice'), undefined);
  const off = paletteItems(base, { voice: { on: false } }).find((i) => i.id === 'act:voice');
  assert.deepEqual([off.group, off.label, off.kind, off.hint, off.disabled], ['Actions', 'Turn voice replies on', 'voice', 'off now', false]);
  const on = paletteItems({ ...base, readOnly: true }, { voice: { on: true } }).find((i) => i.id === 'act:voice');
  assert.deepEqual([on.label, on.disabled], ['Turn voice replies off', false]);
  assert.equal(paletteItems(base, { query: 'speak', voice: { on: false } })[0].id, 'act:voice');
});

test('markup: mic button in the composer, v1 voice client imported unchanged', () => {
  const html = readFileSync(new URL('../server/public/v2/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="micBtn"[^>]*aria-pressed="false"[^>]*hidden/);
  const js = readFileSync(new URL('../server/public/v2/js/voice.js', import.meta.url), 'utf8');
  assert.match(js, /import\('\.\.\/\.\.\/js\/voice\/voice-client\.js'\)\.catch/);
});
