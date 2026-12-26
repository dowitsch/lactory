// Voice for the console (T-090 §2.2): speak foreman/product/janitor replies, listen for the composer.
// Server first (ElevenLabs via /api/voice/*, the key never leaves the server), browser speech as fallback.
// No DOM/browser access at import time — everything is feature-detected inside createVoiceClient().
import { speakable } from '../lib/speakable.js';

export const VOICE_LANES = ['foreman', 'product', 'janitor'];

const LS_ON = 'factory-voice';
const LS_MUTE = 'factory-voice-mute';
const SS_SPOKEN = 'factory-voice-spoken';
const AUTO_STOP_MS = 60_000;
const SERVER_COOLDOWN_MS = 5 * 60_000; // after a 429/503 use the browser voice for a while
const MIC_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg'];
const LANE_TONE = { foreman: { rate: 1.0, pitch: 0.9 }, product: { rate: 1.05, pitch: 1.15 }, janitor: { rate: 0.95, pitch: 0.75 } };
// 0.1 s of silence: played inside the enabling tap so iOS lets the shared <audio> play later without a gesture
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

const store = (s) => {
  try { return globalThis[s] || null; } catch { return null; }
};
const read = (s, k, d) => { try { const v = store(s)?.getItem(k); return v === null || v === undefined ? d : JSON.parse(v); } catch { return d; } };
const write = (s, k, v) => { try { store(s)?.setItem(k, JSON.stringify(v)); } catch {} };

/**
 * @param {{ fetchImpl?: typeof fetch, onState?: (s: object) => void }} [o]
 */
export function createVoiceClient({ fetchImpl = (...a) => globalThis.fetch(...a), onState = () => {} } = {}) {
  const g = globalThis;
  const synth = g.speechSynthesis && g.SpeechSynthesisUtterance ? g.speechSynthesis : null;
  const SR = g.SpeechRecognition || g.webkitSpeechRecognition || null;
  const canRecord = () => !!(g.MediaRecorder && g.navigator?.mediaDevices?.getUserMedia);
  const lang = () => g.navigator?.language || 'en-US';

  let status = { tts: false, stt: false, lanes: {}, budget: null };
  let ttsDownUntil = 0;
  let sttDownUntil = 0;
  const st = { listening: null, speaking: null, mode: { stt: 'none', tts: 'none' }, error: null };
  const emit = (patch = {}) => {
    Object.assign(st, patch, { mode: modes() });
    try { onState({ ...st, mode: { ...st.mode } }); } catch {}
  };
  const serverTts = () => status.tts && Date.now() > ttsDownUntil;
  const serverStt = () => status.stt && canRecord() && Date.now() > sttDownUntil;
  function modes() {
    return { stt: serverStt() ? 'elevenlabs' : SR ? 'browser' : 'none', tts: serverTts() ? 'elevenlabs' : synth ? 'browser' : 'none' };
  }

  const ready = fetchImpl('/api/voice', { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((s) => {
      if (s && typeof s === 'object') status = { ...status, ...s, lanes: s.lanes || {} };
      emit();
      return status;
    });

  // ---------------- output ----------------
  let audio = null;
  const spoken = new Set(read('sessionStorage', SS_SPOKEN, []));
  const queue = [];
  let gen = 0; // bumps on stopSpeaking() → the running item and the queue are dropped
  let current = null; // { done: () => void }

  function unlock() {
    if (!audio && g.Audio) { audio = new g.Audio(); audio.preload = 'auto'; }
    if (audio) { audio.onended = null; audio.onerror = null; audio.src = SILENT_WAV; audio.play()?.catch?.(() => {}); }
    if (synth) { try { const u = new g.SpeechSynthesisUtterance(' '); u.volume = 0; synth.speak(u); } catch {} }
  }

  function markSpoken(key) {
    spoken.add(key);
    write('sessionStorage', SS_SPOKEN, [...spoken].slice(-200));
  }

  function wait(start, maxMs) {
    return new Promise((resolve) => {
      let t;
      const done = () => { clearTimeout(t); if (current?.done === done) current = null; resolve(); };
      current = { done };
      t = setTimeout(done, maxMs); // iOS sometimes never fires 'end'
      start(done);
    });
  }

  async function viaServer(lane, turn, my) {
    const r = await fetchImpl('/api/voice/tts', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'x-factory-ui': '1' },
      body: JSON.stringify({ lane, ts: turn.ts }),
    });
    if (r.status === 429 || r.status === 503) { ttsDownUntil = Date.now() + SERVER_COOLDOWN_MS; return false; }
    if (!r.ok) return false;
    const blob = await r.blob();
    if (my !== gen || !audio) return my !== gen;
    const src = URL.createObjectURL(blob);
    let ok = true;
    await wait((done) => {
      const fail = () => { ok = false; done(); };
      audio.onended = () => done();
      audio.onerror = fail;
      audio.src = src;
      audio.play().catch(fail);
    }, 90_000);
    audio.onended = null;
    audio.onerror = null;
    URL.revokeObjectURL(src);
    return ok || my !== gen;
  }

  function pickVoice(lane) {
    const all = synth?.getVoices?.() || [];
    const want = lang().toLowerCase();
    const base = want.split('-')[0];
    const same = all.filter((v) => v.lang?.toLowerCase() === want);
    const pool = same.length ? same : all.filter((v) => v.lang?.toLowerCase().startsWith(base));
    return pool.length ? pool[VOICE_LANES.indexOf(lane) % pool.length] : null; // distinct voices where the device has several
  }

  function viaBrowser(lane, turn) {
    if (!synth) return Promise.resolve();
    const text = speakable(turn.text || '');
    if (!text) return Promise.resolve();
    const tone = { ...LANE_TONE[lane], ...(status.lanes?.[lane] || {}) };
    return wait((done) => {
      const u = new g.SpeechSynthesisUtterance(text);
      u.lang = lang();
      const v = pickVoice(lane);
      if (v) u.voice = v;
      u.rate = Number(tone.rate) || 1;
      u.pitch = Number(tone.pitch) || 1;
      u.onend = done;
      u.onerror = done;
      synth.speak(u);
    }, text.length * 120 + 8000);
  }

  let pumping = false;
  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (queue.length) {
        const { lane, turn } = queue.shift();
        const my = gen;
        emit({ speaking: lane });
        let done = false;
        if (serverTts()) { try { done = await viaServer(lane, turn, my); } catch { done = false; } }
        if (!done && my === gen) await viaBrowser(lane, turn);
        if (my === gen) emit({ speaking: null });
      }
    } finally {
      pumping = false;
      if (st.speaking) emit({ speaking: null });
    }
  }

  function stopSpeaking() {
    gen++;
    queue.length = 0;
    try { audio?.pause(); } catch {}
    try { synth?.cancel(); } catch {}
    current?.done();
    if (st.speaking) emit({ speaking: null });
  }

  /**
   * Speak a timeline `turn` event. Auto calls skip when voice is off, the lane is muted or it was spoken already.
   * `{ replay: true }` = the human asked for it (replay button): ignores mute + "already spoken", interrupts.
   */
  function speakTurn(lane, turn, { replay = false } = {}) {
    if (!VOICE_LANES.includes(lane) || !turn || !Number.isFinite(turn.ts)) return;
    const key = `${lane}:${turn.ts}`;
    if (!enabled()) return;
    if (!replay && (laneMuted(lane) || spoken.has(key))) return;
    markSpoken(key);
    if (replay) stopSpeaking();
    queue.push({ lane, turn });
    pump();
  }

  function enabled() { return read('localStorage', LS_ON, false) === true; }
  function setEnabled(on) {
    write('localStorage', LS_ON, !!on);
    if (on) unlock(); else stopSpeaking();
    emit();
  }
  function laneMuted(lane) { return read('localStorage', LS_MUTE, []).includes(lane); }
  function setLaneMuted(lane, on) {
    const set = new Set(read('localStorage', LS_MUTE, []));
    if (on) set.add(lane); else set.delete(lane);
    write('localStorage', LS_MUTE, [...set].filter((l) => VOICE_LANES.includes(l)));
    if (on && st.speaking === lane) stopSpeaking();
    emit();
  }

  // ---------------- input ----------------
  let session = null; // { stop(), cancel() }

  function canListen() { return serverStt() || !!SR; }

  async function recordAndTranscribe(lane) {
    let stream;
    try { stream = await g.navigator.mediaDevices.getUserMedia({ audio: true }); } catch { throw new Error('Microphone blocked — allow it in the browser settings'); }
    const type = MIC_TYPES.find((t) => g.MediaRecorder.isTypeSupported?.(t)) || '';
    let rec;
    try { rec = new g.MediaRecorder(stream, type ? { mimeType: type } : undefined); } catch (e) { stream.getTracks().forEach((t) => t.stop()); throw e; }
    const chunks = [];
    let cancelled = false;
    const stopped = new Promise((resolve) => { rec.onstop = resolve; rec.onerror = resolve; });
    rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
    const halt = () => { clearTimeout(timer); if (rec.state !== 'inactive') { try { rec.stop(); } catch {} } };
    const timer = setTimeout(halt, AUTO_STOP_MS);
    session = { stop: halt, cancel: () => { cancelled = true; halt(); } };
    rec.start();
    emit({ listening: lane, error: null });
    await stopped;
    stream.getTracks().forEach((t) => t.stop()); // mic indicator off
    session = null;
    emit({ listening: null });
    if (cancelled || !chunks.length) return '';
    const blob = new Blob(chunks, { type: rec.mimeType || type || 'audio/webm' });
    const r = await fetchImpl('/api/voice/stt', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': blob.type, 'x-factory-ui': '1' }, body: blob });
    if (r.ok) return String((await r.json())?.text || '').trim();
    if (r.status === 429 || r.status === 503) sttDownUntil = Date.now() + SERVER_COOLDOWN_MS;
    emit();
    throw new Error(r.status === 413 ? 'Too long — keep it under a minute' : 'Transcription unavailable — try again or type');
  }

  function recognise(lane) {
    return new Promise((resolve, reject) => {
      const rec = new SR();
      rec.lang = lang();
      rec.interimResults = false;
      rec.continuous = true;
      rec.maxAlternatives = 1;
      const parts = [];
      let failed = null;
      let cancelled = false;
      const timer = setTimeout(() => { try { rec.stop(); } catch {} }, AUTO_STOP_MS);
      rec.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) parts.push(e.results[i][0].transcript); };
      rec.onerror = (e) => { if (e.error !== 'no-speech' && e.error !== 'aborted') failed = e.error === 'not-allowed' ? 'Microphone blocked — allow it in the browser settings' : 'Speech recognition failed'; };
      rec.onend = () => {
        clearTimeout(timer);
        session = null;
        emit({ listening: null });
        if (failed && !cancelled) reject(new Error(failed));
        else resolve(cancelled ? '' : parts.join(' ').replace(/\s+/g, ' ').trim());
      };
      session = { stop: () => { try { rec.stop(); } catch {} }, cancel: () => { cancelled = true; try { rec.abort(); } catch {} } };
      try { rec.start(); } catch (e) { clearTimeout(timer); session = null; reject(e); return; }
      emit({ listening: lane, error: null });
    });
  }

  /** Start listening for `lane`; resolves the transcript after stop() / auto-stop (60 s), '' if nothing or cancelled. */
  async function listen(lane) {
    if (session) throw new Error('Already listening');
    try {
      if (serverStt()) return await recordAndTranscribe(lane);
      if (SR) return await recognise(lane);
      throw new Error('Voice input is not supported in this browser');
    } catch (e) {
      session = null;
      emit({ listening: null, error: e?.message || 'Microphone not available' });
      throw e;
    }
  }
  function stop() { session?.stop(); }
  function cancel() { session?.cancel(); }

  return { ready, enabled, setEnabled, laneMuted, setLaneMuted, canListen, listen, stop, cancel, speakTurn, stopSpeaking };
}
