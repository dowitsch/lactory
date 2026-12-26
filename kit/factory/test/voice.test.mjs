// node --test factory/test/voice.test.mjs — ElevenLabs voice proxy (T-090 §2.1). No real ElevenLabs calls: fetch is faked.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createVoice, voiceRoute, VOICE_DEFAULTS, STT_MAX_BYTES } from '../server/voice.mjs';

const KEY = 'sk_fake_TEST_KEY_9f8e7d6c5b4a';
const T0 = new Date(2026, 11, 20, 14, 0, 0).getTime();
const dirs = [];
afterEach(() => { while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true }); });

const turns = [
  { type: 'turn', lane: undefined, ts: 1000, text: 'T-1 is **ready**. Preview: https://t-1.preview.example.test' },
  { type: 'turn', lane: 'product', ts: 2000, text: 'Added T-9 to the backlog.' },
  { type: 'turn', lane: 'janitor', ts: 3000, text: `${'x'.repeat(300)}. ${'y '.repeat(200)}` },
  { type: 'chat', lane: 'product', ts: 4000, text: 'human words' },
];
const findTurn = (lane, ts) => turns.find((e) => e.type === 'turn' && (e.lane || 'foreman') === lane && e.ts === ts);

/** Captured log + every response — the key must never show up in either. */
function setup({ env = { ELEVENLABS_API_KEY: KEY }, reply, config = {}, now } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-voice-'));
  dirs.push(dir);
  const calls = [];
  const logs = [];
  const clock = { t: T0 };
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return reply ? reply(url, init) : new Response(new Uint8Array([0xff, 0xfb, 1, 2, 3]), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
  };
  const log = { warn: (...a) => logs.push(a.join(' ')), log: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')) };
  const voice = createVoice({ env, fetchImpl, dir, config, findTurn, now: now || (() => clock.t), log });
  return { voice, calls, logs, dir, clock };
}
const leaks = (r) => JSON.stringify(r.headers).includes(KEY) || Buffer.from(r.body ?? '').toString('latin1').includes(KEY);
const body = (r) => JSON.parse(r.body);

test('TTS calls the fixed ElevenLabs endpoint for the lane voice with key header, model and no redirects', async () => {
  const { voice, calls } = setup();
  const r = await voice.tts({ lane: 'foreman', ts: 1000 });
  assert.equal(r.code, 200);
  assert.equal(r.headers['Content-Type'], 'audio/mpeg');
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url, `https://api.elevenlabs.io/v1/text-to-speech/${VOICE_DEFAULTS.lanes.foreman.voiceId}?output_format=mp3_22050_32`);
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'manual');
  assert.equal(init.headers['xi-api-key'], KEY);
  assert.ok(init.signal instanceof AbortSignal);
  const sent = JSON.parse(init.body);
  assert.equal(sent.model_id, 'eleven_flash_v2_5');
  assert.equal(sent.text, 'T-1 is ready. Preview: link.');
  assert.equal(sent.language_code, undefined);
  assert.ok(!leaks(r));
});

test('each voice lane has its own distinct voice', async () => {
  const { voice, calls } = setup();
  await voice.tts({ lane: 'foreman', ts: 1000 });
  await voice.tts({ lane: 'product', ts: 2000 });
  await voice.tts({ lane: 'janitor', ts: 3000 });
  const ids = calls.map((c) => c.url.match(/text-to-speech\/([^?]+)/)[1]);
  assert.equal(new Set(ids).size, 3);
  assert.equal(ids[1], VOICE_DEFAULTS.lanes.product.voiceId);
});

test('unknown lane or bad ts → 400, not a turn → 404, never a fetch', async () => {
  const { voice, calls } = setup();
  assert.equal((await voice.tts({ lane: 'quick', ts: 1000 })).code, 400);
  assert.equal((await voice.tts({ lane: 'foreman', ts: 'x' })).code, 400);
  assert.equal((await voice.tts({ lane: 'foreman', ts: 999 })).code, 404);
  assert.equal((await voice.tts({ lane: 'product', ts: 4000 })).code, 404); // a chat event is not a turn
  assert.equal(calls.length, 0);
});

test('text is cut to 400 chars by the sentence rule', async () => {
  const { voice, calls } = setup();
  await voice.tts({ lane: 'janitor', ts: 3000 });
  const text = JSON.parse(calls[0].init.body).text;
  assert.equal(text, `${'x'.repeat(300)}.`);
  assert.ok(text.length <= 400);
});

test('second call for the same turn is a cache hit: no fetch, no budget', async () => {
  const { voice, calls } = setup();
  const a = await voice.tts({ lane: 'foreman', ts: 1000 });
  const used = body(voice.status()).budget.used;
  const b = await voice.tts({ lane: 'foreman', ts: 1000 });
  assert.equal(calls.length, 1);
  assert.deepEqual(Buffer.from(b.body), Buffer.from(a.body));
  assert.equal(body(voice.status()).budget.used, used);
});

test('budget exceeded → 429 fallback, no fetch', async () => {
  const { voice, calls } = setup({ config: { dailyChars: 10 } });
  const r = await voice.tts({ lane: 'foreman', ts: 1000 });
  assert.equal(r.code, 429);
  assert.equal(body(r).fallback, true);
  assert.equal(calls.length, 0);
});

test('budget counts per local day and resets the next day', async () => {
  const { voice, clock } = setup({ config: { dailyChars: 40 } });
  assert.equal((await voice.tts({ lane: 'foreman', ts: 1000 })).code, 200);
  assert.equal((await voice.tts({ lane: 'product', ts: 2000 })).code, 429);
  clock.t += 24 * 3600_000;
  assert.equal((await voice.tts({ lane: 'product', ts: 2000 })).code, 200);
});

test('rate limit: max 20 upstream calls per minute', async () => {
  turns.push(...Array.from({ length: 21 }, (_, i) => ({ type: 'turn', lane: 'product', ts: 10_000 + i, text: `Reply number ${i}.` })));
  const { voice, calls, clock } = setup();
  const codes = [];
  for (let i = 0; i < 21; i++) codes.push((await voice.tts({ lane: 'product', ts: 10_000 + i })).code);
  assert.equal(codes.filter((c) => c === 200).length, 20);
  assert.equal(codes[20], 429);
  assert.equal(calls.length, 20);
  clock.t += 61_000;
  assert.equal((await voice.tts({ lane: 'product', ts: 10_020 })).code, 200);
});

test('no key → 503 fallback, no fetch; status reports tts/stt off', async () => {
  const { voice, calls } = setup({ env: {} });
  const r = await voice.tts({ lane: 'foreman', ts: 1000 });
  assert.equal(r.code, 503);
  assert.deepEqual(body(r), { fallback: true, reason: 'no key' });
  assert.equal((await voice.stt({ contentType: 'audio/webm', bytes: Buffer.from('abc') })).code, 503);
  assert.equal(calls.length, 0);
  const s = body(voice.status());
  assert.equal(s.tts, false);
  assert.equal(s.stt, false);
});

test("acme's key name ELEVEN_LAB_API_KEY works as a fallback", async () => {
  const { voice, calls } = setup({ env: { ELEVEN_LAB_API_KEY: KEY } });
  assert.equal((await voice.tts({ lane: 'foreman', ts: 1000 })).code, 200);
  assert.equal(calls[0].init.headers['xi-api-key'], KEY);
});

test('401 pauses all ElevenLabs calls for 1 h', async () => {
  const { voice, calls, clock, logs } = setup({ reply: () => new Response(JSON.stringify({ detail: { status: 'invalid_api_key', message: `bad key ${KEY}` } }), { status: 401 }) });
  const r = await voice.tts({ lane: 'foreman', ts: 1000 });
  assert.equal(r.code, 503);
  assert.equal(body(r).fallback, true);
  assert.equal((await voice.tts({ lane: 'product', ts: 2000 })).code, 503);
  assert.equal((await voice.stt({ contentType: 'audio/webm', bytes: Buffer.from('abc') })).code, 503);
  assert.equal(calls.length, 1);
  assert.equal(body(voice.status()).tts, false);
  assert.deepEqual(logs, ['voice tts 503 (status 401)']);
  clock.t += 3600_001;
  await voice.tts({ lane: 'product', ts: 2000 });
  assert.equal(calls.length, 2);
});

test('quota_exceeded pauses everything too', async () => {
  const { voice, calls } = setup({ reply: () => new Response(JSON.stringify({ detail: { status: 'quota_exceeded' } }), { status: 400 }) });
  await voice.tts({ lane: 'foreman', ts: 1000 });
  assert.equal((await voice.tts({ lane: 'product', ts: 2000 })).code, 503);
  assert.equal(calls.length, 1);
});

test('404 pauses only that voice', async () => {
  const { voice, calls } = setup({ reply: (url) => (url.includes(VOICE_DEFAULTS.lanes.foreman.voiceId) ? new Response('{}', { status: 404 }) : new Response(new Uint8Array([1, 2]), { status: 200 })) });
  assert.equal((await voice.tts({ lane: 'foreman', ts: 1000 })).code, 503);
  assert.equal((await voice.tts({ lane: 'foreman', ts: 1000 })).code, 503);
  assert.equal((await voice.tts({ lane: 'product', ts: 2000 })).code, 200);
  assert.equal(calls.length, 2);
  const s = body(voice.status());
  assert.equal(s.lanes.foreman.tts, false);
  assert.equal(s.lanes.product.tts, true);
});

test('a redirect from upstream is not followed and falls back', async () => {
  const { voice } = setup({ reply: () => new Response(null, { status: 302, headers: { Location: 'https://evil.example/' } }) });
  assert.equal((await voice.tts({ lane: 'foreman', ts: 1000 })).code, 503);
});

test('network error → 503 fallback, logged without details', async () => {
  const { voice, logs } = setup({ reply: () => { throw new TypeError(`fetch failed ${KEY}`); } });
  const r = await voice.tts({ lane: 'foreman', ts: 1000 });
  assert.equal(r.code, 503);
  assert.deepEqual(logs, ['voice tts 503 (network)']);
});

test('STT sends multipart with model_id + file and returns the transcript', async () => {
  const { voice, calls } = setup({ reply: () => Response.json({ text: ' Mach weiter mit T-3 ', language_code: 'de' }) });
  const r = await voice.stt({ contentType: 'audio/webm;codecs=opus', bytes: Buffer.from('fake-audio') });
  assert.equal(r.code, 200);
  assert.deepEqual(body(r), { text: 'Mach weiter mit T-3' });
  const { url, init } = calls[0];
  assert.equal(url, 'https://api.elevenlabs.io/v1/speech-to-text');
  assert.equal(init.redirect, 'manual');
  assert.equal(init.headers['xi-api-key'], KEY);
  assert.ok(init.body instanceof FormData);
  assert.equal(init.body.get('model_id'), 'scribe_v1');
  assert.equal(init.body.get('tag_audio_events'), 'false');
  const file = init.body.get('file');
  assert.equal(file.name, 'speech.webm');
  assert.equal(await file.text(), 'fake-audio');
  assert.ok(!leaks(r));
});

test('STT: content-type allowlist → 415, > 4 MB → 413, never a fetch', async () => {
  const { voice, calls } = setup();
  assert.equal((await voice.stt({ contentType: 'text/plain', bytes: Buffer.from('x') })).code, 415);
  assert.equal((await voice.stt({ contentType: 'video/mp4', bytes: Buffer.from('x') })).code, 415);
  assert.equal((await voice.stt({ contentType: 'audio/mp4', bytes: Buffer.alloc(STT_MAX_BYTES + 1) })).code, 413);
  assert.equal(calls.length, 0);
});

test('STT counts 200 chars of budget per request', async () => {
  const { voice } = setup({ reply: () => Response.json({ text: 'hi' }), config: { dailyChars: 300 } });
  assert.equal((await voice.stt({ contentType: 'audio/ogg', bytes: Buffer.from('a') })).code, 200);
  assert.equal(body(voice.status()).budget.used, 200);
  assert.equal((await voice.stt({ contentType: 'audio/ogg', bytes: Buffer.from('a') })).code, 429);
});

test('a bad voice id from config is rejected: no fetch, fallback', async () => {
  const { voice, calls } = setup({ config: { lanes: { foreman: { voiceId: '../../v1/user' } } } });
  const r = await voice.tts({ lane: 'foreman', ts: 1000 });
  assert.equal(r.code, 503);
  assert.equal(calls.length, 0);
  assert.equal(body(voice.status()).lanes.foreman.tts, false);
});

test('config overrides the defaults (voice id, model) and may be a getter', async () => {
  const { voice, calls } = setup({ config: () => ({ ttsModel: 'eleven_multilingual_v2', lanes: { product: { voiceId: 'AbCdEfGh12345678', name: 'Rachel' } } }) });
  await voice.tts({ lane: 'product', ts: 2000 });
  assert.match(calls[0].url, /text-to-speech\/AbCdEfGh12345678\?/);
  assert.equal(JSON.parse(calls[0].init.body).model_id, 'eleven_multilingual_v2');
  assert.equal(body(voice.status()).lanes.product.voice, 'Rachel');
});

test('status() never contains the key', () => {
  const { voice } = setup();
  const r = voice.status();
  assert.equal(r.code, 200);
  const s = body(r);
  assert.equal(s.tts, true);
  assert.deepEqual(Object.keys(s.lanes), ['foreman', 'product', 'janitor']);
  assert.ok(!leaks(r));
  assert.ok(!r.body.includes('voiceId'));
});

test('the key never appears in any response, header, cache/budget file or log line', async () => {
  const replies = [
    () => new Response(new Uint8Array([1]), { status: 200 }),
    () => new Response(JSON.stringify({ detail: KEY }), { status: 500 }),
    () => { throw new Error(KEY); },
    () => Response.json({ text: KEY.slice(0, 4) }),
  ];
  let i = 0;
  const { voice, logs, dir } = setup({ reply: (...a) => replies[Math.min(i++, replies.length - 1)](...a) });
  const out = [
    await voice.tts({ lane: 'foreman', ts: 1000 }),
    await voice.tts({ lane: 'product', ts: 2000 }),
    await voice.tts({ lane: 'janitor', ts: 3000 }),
    await voice.stt({ contentType: 'audio/wav', bytes: Buffer.from('a') }),
    voice.status(),
  ];
  for (const r of out) assert.ok(!leaks(r));
  assert.ok(!logs.join('\n').includes(KEY));
  const files = fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile());
  for (const f of files) assert.ok(!fs.readFileSync(f, 'latin1').includes(KEY), f);
});

// ---- HTTP routing (real node:http server on a random loopback port, voice faked) ----
async function withServer(voice, fn) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (!(await voiceRoute(voice, req, res, url))) { res.writeHead(418); res.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
}

test('routes: GET status without header, POSTs need the UI header, STT body capped', async () => {
  const seen = [];
  const voice = {
    status: () => ({ code: 200, headers: { 'Content-Type': 'application/json' }, body: '{"tts":false}' }),
    tts: async (x) => { seen.push(['tts', x]); return { code: 200, headers: { 'Content-Type': 'audio/mpeg' }, body: Buffer.from([1, 2]) }; },
    stt: async (x) => { seen.push(['stt', x.contentType, x.bytes.length]); return { code: 200, headers: { 'Content-Type': 'application/json' }, body: '{"text":"hi"}' }; },
  };
  await withServer(voice, async (base) => {
    assert.equal((await fetch(`${base}/api/voice`)).status, 200);
    assert.equal((await fetch(`${base}/api/other`)).status, 418);
    assert.equal((await fetch(`${base}/api/voice/tts`, { method: 'POST', body: '{"lane":"foreman","ts":1}' })).status, 403);
    const ok = await fetch(`${base}/api/voice/tts`, { method: 'POST', headers: { 'x-factory-ui': '1', 'Content-Type': 'application/json' }, body: '{"lane":"foreman","ts":1}' });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('content-type'), 'audio/mpeg');
    assert.equal((await fetch(`${base}/api/voice/stt`, { method: 'POST', headers: { 'x-factory-ui': '1', 'Content-Type': 'text/plain' }, body: 'x' })).status, 415);
    const stt = await fetch(`${base}/api/voice/stt`, { method: 'POST', headers: { 'x-factory-ui': '1', 'Content-Type': 'audio/mp4' }, body: Buffer.alloc(1000) });
    assert.deepEqual(await stt.json(), { text: 'hi' });
    const big = await fetch(`${base}/api/voice/stt`, { method: 'POST', headers: { 'x-factory-ui': '1', 'Content-Type': 'audio/webm' }, body: Buffer.alloc(STT_MAX_BYTES + 10) }).catch(() => null);
    assert.ok(!big || big.status === 413);
  });
  assert.deepEqual(seen, [['tts', { lane: 'foreman', ts: 1 }], ['stt', 'audio/mp4', 1000]]);
});
