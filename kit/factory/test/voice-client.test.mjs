// node --test factory/test/voice-client.test.mjs — browser voice client with faked browser globals (T-090 §2.2).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceClient, VOICE_LANES } from '../server/public/js/voice/voice-client.js';

const memStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
let played;
let spokenByBrowser;
beforeEach(() => {
  played = [];
  spokenByBrowser = [];
  globalThis.localStorage = memStore();
  globalThis.sessionStorage = memStore();
  globalThis.Audio = class { play() { played.push(this.src); if (!String(this.src).startsWith('data:')) setTimeout(() => this.onended?.(), 1); return Promise.resolve(); } pause() {} };
  globalThis.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
  globalThis.speechSynthesis = { speak: (u) => { if (u.text.trim()) { spokenByBrowser.push(u); setTimeout(() => u.onend?.(), 1); } }, cancel() {}, getVoices: () => [] };
});

const status = { tts: true, stt: true, lanes: { foreman: { voice: 'George', rate: 1, pitch: 0.9 }, product: { voice: 'Sarah', rate: 1.05, pitch: 1.15 }, janitor: { voice: 'Callum', rate: 0.95, pitch: 0.75 } } };
function client({ tts = () => new Response(new Uint8Array([1, 2]), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } }) } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    if (url === '/api/voice') return Response.json(status);
    return tts(url, init);
  };
  const states = [];
  const v = createVoiceClient({ fetchImpl, onState: (s) => states.push(s) });
  return { v, calls, states };
}
// settle(): let the fake fetch → Audio → onended chain run. A fixed 30 ms raced it under host load (load 45: 'speaking' still
// 'product' → flaky selftest blocked a factory-apply, 2026-12-30). With a predicate it polls until true (max 3 s), never sleeps blind.
const settle = async (done = null) => {
  await new Promise((r) => setTimeout(r, 30));
  for (const end = Date.now() + 3000; done && !done() && Date.now() < end;) await new Promise((r) => setTimeout(r, 10));
};
const turn = (ts, text = 'Done.') => ({ type: 'turn', ts, text });

test('exports the three voice lanes', () => {
  assert.deepEqual(VOICE_LANES, ['foreman', 'product', 'janitor']);
});

test('voice is off by default: speakTurn does nothing', async () => {
  const { v, calls } = client();
  await v.ready;
  v.speakTurn('foreman', turn(1));
  await settle();
  assert.equal(calls.filter((c) => c.url === '/api/voice/tts').length, 0);
});

test('enabled: posts {lane, ts} with the UI header and plays the audio; never twice for the same turn', async () => {
  const { v, calls, states } = client();
  await v.ready;
  v.setEnabled(true);
  assert.equal(localStorage.getItem('factory-voice'), 'true');
  v.speakTurn('product', turn(7));
  v.speakTurn('product', turn(7));
  await settle(() => states.length && states.at(-1).speaking === null && states.some((s) => s.speaking === 'product'));
  const tts = calls.filter((c) => c.url === '/api/voice/tts');
  assert.equal(tts.length, 1);
  assert.deepEqual(JSON.parse(tts[0].init.body), { lane: 'product', ts: 7 });
  assert.equal(tts[0].init.headers['x-factory-ui'], '1');
  assert.ok(states.some((s) => s.speaking === 'product'));
  assert.equal(states.at(-1).speaking, null);
  assert.equal(states.at(-1).mode.tts, 'elevenlabs');
});

test('muted lane is skipped; replay ignores mute and "already spoken"', async () => {
  const { v, calls } = client();
  await v.ready;
  v.setEnabled(true);
  v.setLaneMuted('janitor', true);
  assert.equal(v.laneMuted('janitor'), true);
  v.speakTurn('janitor', turn(9));
  await settle();
  assert.equal(calls.filter((c) => c.url === '/api/voice/tts').length, 0);
  v.speakTurn('janitor', turn(9), { replay: true });
  await settle();
  v.speakTurn('janitor', turn(9), { replay: true });
  await settle();
  assert.equal(calls.filter((c) => c.url === '/api/voice/tts').length, 2);
});

test('server 503 → browser speech with the lane tone and speakable text', async () => {
  const { v } = client({ tts: () => Response.json({ fallback: true, reason: 'no key' }, { status: 503 }) });
  await v.ready;
  v.setEnabled(true);
  v.speakTurn('janitor', turn(5, '**Cleaned** up ✅ see https://x.example'));
  await settle();
  assert.equal(spokenByBrowser.length, 1);
  assert.equal(spokenByBrowser[0].text, 'Cleaned up see link.');
  assert.equal(spokenByBrowser[0].pitch, 0.75);
});

test('non-voice lanes are ignored', async () => {
  const { v, calls } = client();
  await v.ready;
  v.setEnabled(true);
  v.speakTurn('quick', turn(3));
  await settle();
  assert.equal(calls.filter((c) => c.url === '/api/voice/tts').length, 0);
});

test('status fetch failing → browser modes, no crash', async () => {
  const v = createVoiceClient({ fetchImpl: async () => { throw new Error('offline'); } });
  const s = await v.ready;
  assert.equal(s.tts, false);
  assert.equal(v.canListen(), false); // no MediaRecorder / SpeechRecognition in node
});
