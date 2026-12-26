// Voice (R6c, v1 S1 parity — js/app.js "voice (S1)"): v1's voice client UNCHANGED, loaded optionally (v2 works
// without it). Reads Lane A / Product / Janitor replies aloud, per-lane mute, replay of one report, iOS audio unlock
// on the first tap. Same storage keys as v1 (inside voice-client.js), so the setting carries over between consoles.
import { voiceTurns, VOICE_LANES } from './logic.js';

const mod = await import('../../js/voice/voice-client.js').catch((e) => { console.warn('v2: voice not loaded', e); return null; });

let ctxRef = null;
let unlocked = false;
let bootTs = 0;
const spoken = new Set();

/** { on, muted: [lane] } for settings / palette, null when the client is not available (row + action hidden). */
export function voiceInfo(ctx = ctxRef) {
  const v = ctx?.voice;
  if (!v) return null;
  return { on: v.enabled(), muted: VOICE_LANES.filter((l) => v.laneMuted(l)) };
}

function enable(v) {
  v.setEnabled(true); // inside a user gesture → unlocks <audio> + speechSynthesis on iOS
  unlocked = true;
}

export function toggleVoice(ctx = ctxRef) {
  const v = ctx?.voice;
  if (!v) return;
  if (!v.enabled()) {
    enable(v);
    ctx.toast('🔊 Voice replies on (foreman, product, janitor)');
  } else {
    v.setEnabled(false);
    v.stopSpeaking();
    ctx.toast('🔇 Voice replies off');
  }
  ctx.render();
}

export function toggleLaneMute(lane, ctx = ctxRef) {
  const v = ctx?.voice;
  if (!v) return;
  v.setLaneMuted(lane, !v.laneMuted(lane));
  ctx.render();
}

/** Replay one report (🔊 on the card): turns voice on if needed — the tap is the gesture iOS wants. */
export function replay(lane, turn, ctx = ctxRef) {
  const v = ctx?.voice;
  if (!v || !turn) return;
  if (!v.enabled() || !unlocked) { enable(v); ctx.render(); }
  v.speakTurn(lane, turn, { replay: true });
}

/** Every state push: speak turns that arrived after boot (each once), only once audio is unlocked and voice is on. */
export function voiceOnState(s) {
  if (!s) return;
  if (!bootTs) bootTs = s.now || Date.now();
  const v = ctxRef?.voice;
  for (const t of voiceTurns(s, bootTs, spoken)) {
    spoken.add(t.key);
    if (v && unlocked && v.enabled()) v.speakTurn(t.lane, t.turn);
  }
}

export function initVoice(ctx) {
  ctxRef = ctx;
  ctx.voice = null;
  ctx.voiceState = { listening: null, speaking: null, mode: { stt: 'none', tts: 'none' }, error: null };
  ctx.replay = (lane, turn) => replay(lane, turn, ctx);
  if (!mod?.createVoiceClient) return;
  try {
    ctx.voice = mod.createVoiceClient({
      onState: (st) => {
        const prevErr = ctx.voiceState.error;
        ctx.voiceState = { ...ctx.voiceState, ...st };
        if (st.error && st.error !== prevErr) ctx.toast(`🔊 ${st.error}`);
        ctx.render();
      },
    });
    ctx.voice.ready?.then(() => ctx.render(), () => ctx.render());
  } catch (e) {
    console.error('v2: createVoiceClient failed', e);
    ctx.voice = null;
    return;
  }
  // iOS unlocks <audio>/speechSynthesis only inside a user gesture: the first tap anywhere resumes a stored "voice on".
  document.addEventListener('pointerdown', () => {
    const v = ctx.voice;
    if (v && !unlocked && v.enabled()) { enable(v); ctx.render(); }
  }, { capture: true });
}
