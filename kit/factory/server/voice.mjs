// Voice proxy for the factory console : ElevenLabs TTS for real agent replies + STT for the composer.
// The API key lives only in this process' env (ELEVENLABS_API_KEY) — never in responses, logs, errors or state.
// createVoice() is pure (inject fetch/clock/log); voiceRoute() is the only part that touches node:http.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { speakable } from './public/js/lib/speakable.js';

export const ELEVENLABS = 'https://api.elevenlabs.io';
export const VOICE_LANES = ['foreman', 'product', 'janitor'];
export const STT_MAX_BYTES = 4 * 1024 * 1024;
const TTS_MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const PAUSE_MS = 60 * 60_000;
const RATE_PER_MIN = 20;
const CACHE_MAX_FILES = 300;
const STT_COST_CHARS = 200;
const VOICE_ID = /^[A-Za-z0-9]{8,40}$/;
const STT_TYPES = { 'audio/webm': 'webm', 'audio/mp4': 'mp4', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/mpeg': 'mp3' };

/** Code defaults (D4): they must work even when factory/config.json has no `voice` block. */
export const VOICE_DEFAULTS = Object.freeze({
  ttsModel: 'eleven_flash_v2_5',
  sttModel: 'scribe_v1',
  dailyChars: 30_000,
  maxChars: 400,
  lanes: {
    foreman: { voiceId: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', rate: 1.0, pitch: 0.9 },
    product: { voiceId: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah', rate: 1.05, pitch: 1.15 },
    janitor: { voiceId: 'N2lVS1w4EtoT3dr4eOWO', name: 'Callum', rate: 0.95, pitch: 0.75 },
  },
});

const MODEL = /^[a-z0-9_]{2,60}$/;
const num = (v, d, lo, hi) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);

/** Merge `config.voice` over the defaults; invalid values fall back (models) or disable that lane's ElevenLabs voice (ids). */
export function voiceSettings(override = {}) {
  const o = override && typeof override === 'object' ? override : {};
  const d = VOICE_DEFAULTS;
  const lanes = {};
  for (const lane of VOICE_LANES) {
    const l = { ...d.lanes[lane], ...(o.lanes?.[lane] || {}) };
    lanes[lane] = {
      voiceId: typeof l.voiceId === 'string' && VOICE_ID.test(l.voiceId) ? l.voiceId : null,
      name: String(l.name || d.lanes[lane].name).slice(0, 40),
      rate: num(l.rate, d.lanes[lane].rate, 0.5, 2),
      pitch: num(l.pitch, d.lanes[lane].pitch, 0, 2),
    };
  }
  return {
    ttsModel: MODEL.test(o.ttsModel || '') ? o.ttsModel : d.ttsModel,
    sttModel: MODEL.test(o.sttModel || '') ? o.sttModel : d.sttModel,
    dailyChars: Math.floor(num(o.dailyChars, d.dailyChars, 0, 10_000_000)),
    maxChars: Math.floor(num(o.maxChars, d.maxChars, 50, 2000)),
    lanes,
  };
}

const reply = (code, body, headers = {}) => ({ code, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }, body: JSON.stringify(body) });
const fallback = (code, reason) => reply(code, { fallback: true, reason });

/**
 * @param {object} o
 * @param {Record<string,string|undefined>} o.env            reads ELEVENLABS_API_KEY (fallback ELEVEN_LAB_API_KEY)
 * @param {typeof fetch} [o.fetchImpl]
 * @param {string} o.dir                                       cache + budget directory (created lazily)
 * @param {object|(() => object)} [o.config]                   the `voice` block (or a getter, re-read per call)
 * @param {(lane: string, ts: number) => object|undefined} o.findTurn
 * @param {() => number} [o.now]
 * @param {{ warn: Function }} [o.log]
 */
export function createVoice({ env = {}, fetchImpl = fetch, dir, config = {}, findTurn = () => undefined, now = Date.now, log = console }) {
  const key = String(env.ELEVENLABS_API_KEY || env.ELEVEN_LAB_API_KEY || '').trim();
  const settings = () => voiceSettings(typeof config === 'function' ? config() : config);
  let pausedUntil = 0;
  const voicePaused = new Map();
  let calls = [];
  let sttBusy = false;

  const paused = () => pausedUntil > now();
  const voiceOk = (id) => !!id && !((voicePaused.get(id) || 0) > now());

  // ---- budget (per local day, file-backed so restarts don't reset it) ----
  const budgetFile = () => path.join(dir, 'budget.json');
  const today = () => { const d = new Date(now()); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  function budgetUsed() {
    try { const b = JSON.parse(fs.readFileSync(budgetFile(), 'utf8')); return b.day === today() ? Number(b.used) || 0 : 0; } catch { return 0; }
  }
  function charge(chars) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${budgetFile()}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ day: today(), used: budgetUsed() + chars }));
      fs.renameSync(tmp, budgetFile());
    } catch {}
  }
  const overBudget = (chars) => budgetUsed() + chars > settings().dailyChars;

  // ---- rate (upstream calls only; cache hits are free) ----
  function rateLimited() {
    const t = now();
    calls = calls.filter((x) => t - x < 60_000);
    if (calls.length >= RATE_PER_MIN) return true;
    calls.push(t);
    return false;
  }

  // ---- cache ----
  const cacheDir = () => path.join(dir, 'tts');
  const cacheFile = (model, voiceId, text) => path.join(cacheDir(), `${crypto.createHash('sha256').update(`${model}|${voiceId}|${text}`).digest('hex')}.mp3`);
  function cacheGet(file) {
    try { const b = fs.readFileSync(file); const t = new Date(now()); fs.utimesSync(file, t, t); return b; } catch { return null; }
  }
  function cachePut(file, bytes) {
    try {
      fs.mkdirSync(cacheDir(), { recursive: true });
      fs.writeFileSync(file, bytes);
      const files = fs.readdirSync(cacheDir()).filter((f) => f.endsWith('.mp3')).map((f) => { const p = path.join(cacheDir(), f); return { p, m: fs.statSync(p).mtimeMs }; });
      if (files.length > CACHE_MAX_FILES) for (const f of files.sort((a, b) => a.m - b.m).slice(0, files.length - CACHE_MAX_FILES)) fs.rmSync(f.p, { force: true });
    } catch {}
  }

  /** Upstream failure → pause rules: bad key / quota pause everything 1 h, 404 pauses that voice. */
  async function failed(kind, res, voiceId) {
    let quota = false;
    try { quota = JSON.parse(new TextDecoder().decode(await readCapped(res, 64 * 1024)))?.detail?.status === 'quota_exceeded'; } catch {}
    if (res.status === 401 || res.status === 403 || quota) pausedUntil = now() + PAUSE_MS;
    else if (res.status === 404 && voiceId) voicePaused.set(voiceId, now() + PAUSE_MS);
    log.warn(`voice ${kind} 503 (status ${res.status}${quota ? ', quota' : ''})`);
    return fallback(503, quota ? 'quota' : `upstream ${res.status}`);
  }
  const call = (url, init) => fetchImpl(url, { ...init, method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { ...init.headers, 'xi-api-key': key } });

  return {
    status() {
      const s = settings();
      const up = !!key && !paused();
      const lanes = Object.fromEntries(VOICE_LANES.map((l) => [l, { voice: s.lanes[l].name, rate: s.lanes[l].rate, pitch: s.lanes[l].pitch, tts: up && voiceOk(s.lanes[l].voiceId) }]));
      return reply(200, { tts: up, stt: up, lanes, budget: { used: budgetUsed(), limit: s.dailyChars } });
    },

    async tts({ lane, ts } = {}) {
      if (!VOICE_LANES.includes(lane)) return reply(400, { error: 'unknown lane' });
      if (!Number.isSafeInteger(ts) || ts <= 0) return reply(400, { error: 'bad ts' });
      const turn = findTurn(lane, ts);
      if (!turn || turn.type !== 'turn') return reply(404, { error: 'no such turn' });
      const s = settings();
      const text = speakable(turn.text || '', s.maxChars);
      if (!text) return reply(404, { error: 'nothing to say' });
      if (!key) return fallback(503, 'no key');
      const voiceId = s.lanes[lane].voiceId;
      if (!voiceId) return fallback(503, 'voice not configured');
      if (paused() || !voiceOk(voiceId)) return fallback(503, 'paused');
      const file = cacheFile(s.ttsModel, voiceId, text);
      const hit = cacheGet(file);
      if (hit) return { code: 200, headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, max-age=86400' }, body: hit };
      if (overBudget(text.length)) return fallback(429, 'daily budget');
      if (rateLimited()) return fallback(429, 'rate');
      let res;
      try {
        res = await call(`${ELEVENLABS}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_22050_32`, {
          headers: { 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
          body: JSON.stringify({ text, model_id: s.ttsModel }),
        });
      } catch (e) { log.warn(`voice tts 503 (${e?.name === 'TimeoutError' ? 'timeout' : 'network'})`); return fallback(503, 'network'); }
      if (res.status < 200 || res.status >= 300) return failed('tts', res, voiceId);
      let audio;
      try { audio = await readCapped(res, TTS_MAX_BYTES); } catch { log.warn('voice tts 503 (too large)'); return fallback(503, 'bad audio'); }
      if (!audio.length) return fallback(503, 'bad audio');
      charge(text.length);
      cachePut(file, audio);
      return { code: 200, headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, max-age=86400' }, body: audio };
    },

    async stt({ contentType, bytes } = {}) {
      const type = String(contentType || '').split(';')[0].trim().toLowerCase();
      const ext = STT_TYPES[type];
      if (!ext) return reply(415, { error: 'unsupported audio type' });
      if (!bytes?.length) return reply(400, { error: 'empty audio' });
      if (bytes.length > STT_MAX_BYTES) return reply(413, { error: 'audio too large' });
      if (!key) return fallback(503, 'no key');
      if (paused()) return fallback(503, 'paused');
      if (sttBusy) return fallback(429, 'busy');
      if (overBudget(STT_COST_CHARS)) return fallback(429, 'daily budget');
      if (rateLimited()) return fallback(429, 'rate');
      sttBusy = true;
      try {
        const form = new FormData();
        form.append('model_id', settings().sttModel);
        form.append('tag_audio_events', 'false');
        form.append('file', new Blob([bytes], { type }), `speech.${ext}`);
        let res;
        try { res = await call(`${ELEVENLABS}/v1/speech-to-text`, { headers: { Accept: 'application/json' }, body: form }); } catch (e) { log.warn(`voice stt 503 (${e?.name === 'TimeoutError' ? 'timeout' : 'network'})`); return fallback(503, 'network'); }
        if (res.status < 200 || res.status >= 300) return failed('stt', res, null);
        let text = '';
        try { text = String(JSON.parse(new TextDecoder().decode(await readCapped(res, 512 * 1024)))?.text ?? ''); } catch { log.warn('voice stt 503 (bad reply)'); return fallback(503, 'bad reply'); }
        charge(STT_COST_CHARS);
        return reply(200, { text: text.trim().slice(0, 4000) });
      } finally {
        sttBusy = false;
      }
    },
  };
}

/** Read a fetch Response body, aborting above `max` bytes. */
export async function readCapped(res, max) {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel().catch(() => {}); throw new Error('body too large'); }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

/** Raw request body (STT upload), stream-counted: above `max` bytes it stops reading and resolves null (caller answers 413 + closes). */
export function readRaw(req, max = STT_MAX_BYTES) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length'] || 0) > max) { req.pause(); return resolve(null); }
    const parts = [];
    let size = 0;
    const onData = (c) => {
      size += c.length;
      if (size <= max) return parts.push(c);
      req.off('data', onData);
      req.pause();
      parts.length = 0;
      resolve(null);
    };
    req.on('data', onData);
    req.on('end', () => resolve(size > max ? null : Buffer.concat(parts)));
    req.on('error', reject);
  });
}

function readJsonBody(req, max = 4096) {
  return readRaw(req, max).then((b) => { try { return b ? JSON.parse(b.toString('utf8') || '{}') : null; } catch { return null; } });
}

const send = (res, r) => { res.writeHead(r.code, r.headers); res.end(r.body); };

/**
 * Routes /api/voice (GET, no secrets) and POST /api/voice/tts|stt (own-UI header required). Returns true when handled.
 * @param {ReturnType<typeof createVoice>} voice
 */
export async function voiceRoute(voice, req, res, url) {
  const p = url.pathname;
  if (p !== '/api/voice' && !p.startsWith('/api/voice/')) return false;
  if (p === '/api/voice' && req.method === 'GET') { send(res, voice.status()); return true; }
  if (req.method !== 'POST' || !['/api/voice/tts', '/api/voice/stt'].includes(p)) { send(res, reply(404, { error: 'unknown' })); return true; }
  if (req.headers['x-factory-ui'] !== '1') { res.setHeader('Connection', 'close'); send(res, reply(403, { error: 'missing ui header' })); return true; }
  if (p === '/api/voice/tts') {
    const b = await readJsonBody(req);
    if (!b) res.setHeader('Connection', 'close');
    send(res, b ? await voice.tts({ lane: b.lane, ts: b.ts }) : reply(400, { error: 'bad body' }));
    return true;
  }
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!STT_TYPES[type]) { res.setHeader('Connection', 'close'); send(res, reply(415, { error: 'unsupported audio type' })); return true; }
  const bytes = await readRaw(req, STT_MAX_BYTES);
  if (!bytes) { res.setHeader('Connection', 'close'); send(res, reply(413, { error: 'audio too large' })); return true; }
  send(res, await voice.stt({ contentType: req.headers['content-type'], bytes }));
  return true;
}
