// Composer: autogrow textarea, Enter sends to the selected lane (Shift+Enter = newline) via v1's POST /api/prompt,
// "/" on an empty line opens v1's quick commands (foreman lane only, like v1's chips).
import { composerModel, esc } from '../../js/model.js';
import { LANE_NAME, QUICK, isVoiceLane, pastedName, attachLines } from './logic.js';

const $ = (id) => document.getElementById(id);
const HOLD_MS = 300; // v1: a press this long is hold-to-talk, shorter = tap toggles
let sel = 0;

function autosize() {
  const t = $('input');
  t.style.height = 'auto';
  t.style.height = `${Math.min(200, t.scrollHeight)}px`;
}

const menuOpen = () => !$('slashMenu').hidden;
function showMenu(ctx, filter) {
  const m = $('slashMenu');
  const list = QUICK.filter((q) => q.label.startsWith(filter));
  if (ctx.lane !== 'foreman' || !list.length) { hideMenu(); return; }
  sel = Math.min(sel, list.length - 1);
  m.innerHTML = list.map((q, n) => `<button type="button" class="slash" role="option" id="slash-${n}" data-cmd="${esc(q.cmd)}" aria-selected="${n === sel}" tabindex="-1"><b>${esc(q.label)}</b><span>${esc(q.hint)}</span></button>`).join('');
  m.hidden = false;
  $('input').setAttribute('aria-activedescendant', `slash-${sel}`);
}
function hideMenu() {
  $('slashMenu').hidden = true;
  sel = 0;
  $('input').removeAttribute('aria-activedescendant');
}
/** Put text in the composer (never sends): autosized, focused, caret at the end. The palette's Commands use it too. */
export function prefillComposer(text) {
  const t = $('input');
  t.value = text;
  hideMenu();
  autosize();
  t.focus();
  t.setSelectionRange(t.value.length, t.value.length);
}
const pick = prefillComposer;
/** Mic transcript (v1 insertTranscript): appended to what is already typed, never sent. */
export function insertTranscript(text) {
  const t = $('input');
  const v = String(text || '').trim();
  if (!v) return;
  t.value = t.value.trim() ? `${t.value.trimEnd()} ${v}` : v;
  autosize();
  t.focus();
  t.setSelectionRange(t.value.length, t.value.length);
}

/** Mic (v1 parity): only on voice lanes with a voice client; dimmed when the browser can't listen or the lane is read-only. */
function renderMic(ctx, disabled) {
  const v = ctx.voice;
  const mic = $('micBtn');
  mic.hidden = !v || !isVoiceLane(ctx.lane);
  mic.disabled = !v?.canListen() || disabled;
  const listening = !!v && ctx.voiceState?.listening === ctx.lane;
  mic.classList.toggle('is-listening', listening);
  mic.setAttribute('aria-pressed', String(listening));
  mic.setAttribute('aria-label', listening ? 'Stop listening' : 'Speak (hold to talk, or tap to start and stop)');
}

let sig = '';
export function renderComposer(ctx) {
  const c = composerModel(ctx.S, ctx.lane, Date.now());
  const t = $('input');
  const ph = c.disabled ? `${LANE_NAME[ctx.lane]} is read-only here` : `Message ${LANE_NAME[ctx.lane]}${ctx.lane === 'foreman' && !globalThis.matchMedia?.('(max-width: 1023px)').matches ? ' · / for commands' : ''}`;
  renderMic(ctx, c.disabled);
  const next = JSON.stringify([ph, c.disabled, c.hint]);
  if (next === sig) return;
  sig = next;
  t.placeholder = ph;
  t.disabled = c.disabled;
  $('sendBtn').disabled = c.disabled;
  setAttachDisabled(c.disabled);
  $('hint').textContent = ctx.S.readOnly ? '' : c.hint.replace(/^⏸\s*/, ''); // read-only: the top banner says it
  if (c.disabled) hideMenu();
}

export function initComposer(ctx) {
  const t = $('input');
  t.setAttribute('aria-controls', 'slashMenu');
  t.setAttribute('aria-autocomplete', 'list');
  t.addEventListener('input', () => {
    autosize();
    const m = t.value.match(/^\/\S*$/);
    if (m) showMenu(ctx, m[0]); else hideMenu();
  });
  t.addEventListener('keydown', (e) => {
    if (menuOpen()) {
      const items = [...$('slashMenu').querySelectorAll('.slash')];
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items.forEach((b, n) => b.setAttribute('aria-selected', String(n === sel)));
        t.setAttribute('aria-activedescendant', `slash-${sel}`);
        return;
      }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); pick(items[sel].dataset.cmd); return; }
      if (e.key === 'Escape') { e.preventDefault(); hideMenu(); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit(); }
  });
  $('slashMenu').addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the textarea
  $('slashMenu').addEventListener('click', (e) => { const b = e.target.closest('[data-cmd]'); if (b) pick(b.dataset.cmd); });
  t.addEventListener('blur', () => setTimeout(hideMenu, 100));
  $('composer').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = t.value.trim();
    if (!text || t.disabled) return;
    $('sendBtn').disabled = true;
    const ok = await ctx.post('/api/prompt', { text, lane: ctx.lane });
    $('sendBtn').disabled = t.disabled;
    if (ok) { t.value = ''; autosize(); ctx.stickToBottom(); }
  });
  initMic(ctx);
  initAttach(ctx);
  if ('ResizeObserver' in window) {
    new ResizeObserver(([e]) => document.documentElement.style.setProperty('--composer-h', `${Math.round(e.target.offsetHeight)}px`)).observe($('composer'));
  }
}

// 📎 Attach (v1 parity): files go to the shared context space via POST /api/upload; the composer gets one
// "📎 <path>" line per file so the agent can Read it. Button, paste (screenshots) and drag & drop; all lanes.
let uploading = false;
function setAttachDisabled(disabled) {
  const b = $('attachBtn');
  b.disabled = disabled || uploading;
  b.setAttribute('aria-busy', String(uploading));
}
export async function uploadFiles(files, ctx) {
  const t = $('input');
  const list = [...(files || [])];
  if (!list.length || t.disabled) return;
  if (uploading) { ctx.toast('📎 still uploading — try again in a moment'); return; }
  uploading = true;
  setAttachDisabled(t.disabled);
  const paths = [];
  for (const f of list) {
    const name = pastedName(f);
    try {
      const res = await fetch('/api/upload', { method: 'POST', headers: { 'x-factory-ui': '1', 'x-filename': encodeURIComponent(name), 'content-type': 'application/octet-stream' }, body: f });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { ctx.toast(`📎 ${name}: ${j.error || `error ${res.status}`}`); continue; }
      paths.push(j.path);
    } catch { ctx.toast('📎 upload failed — is the console reachable?'); }
  }
  uploading = false;
  setAttachDisabled(t.disabled);
  if (!paths.length) return;
  t.value = attachLines(paths, t.value);
  autosize();
  t.focus();
  t.setSelectionRange(t.value.length, t.value.length);
  ctx.toast(`📎 ${paths.length} file${paths.length > 1 ? 's' : ''} in the context space — add a line and send`);
}

function initAttach(ctx) {
  const t = $('input');
  const file = $('attachInput');
  const box = t.closest('.composer__box');
  $('attachBtn').addEventListener('click', () => file.click());
  file.addEventListener('change', async () => { await uploadFiles(file.files, ctx); file.value = ''; });
  t.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); uploadFiles(files, ctx); }
  });
  box.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); box.classList.add('drop'); } });
  box.addEventListener('dragleave', (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove('drop'); });
  box.addEventListener('drop', (e) => {
    box.classList.remove('drop');
    if (e.dataTransfer?.files?.length) { e.preventDefault(); uploadFiles(e.dataTransfer.files, ctx); }
  });
}

function initMic(ctx) {
  const mic = $('micBtn');
  let recording = false;
  let downAt = 0;
  let viaPointer = false;
  const start = () => {
    const v = ctx.voice;
    if (!v || recording || mic.disabled) return;
    recording = true;
    v.listen(ctx.lane)
      .then((text) => { if (text) insertTranscript(text); else ctx.toast('🎤 Nothing heard'); })
      .catch((err) => ctx.toast(`🎤 ${err?.message || 'Microphone not available'}`))
      .finally(() => { recording = false; });
  };
  const stop = () => { if (recording) ctx.voice?.stop(); };
  mic.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); // no focus steal / long-press callout
    viaPointer = true;
    if (recording) { downAt = 0; stop(); return; }
    downAt = Date.now();
    try { mic.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    start();
  });
  const release = () => {
    if (!downAt) return;
    const held = Date.now() - downAt;
    downAt = 0;
    if (held >= HOLD_MS) stop(); // hold-to-talk; a short tap keeps recording until the next tap
  };
  mic.addEventListener('pointerup', release);
  mic.addEventListener('pointercancel', release);
  mic.addEventListener('click', (e) => {
    if (viaPointer) { viaPointer = false; return; }
    e.preventDefault();
    if (recording) stop(); else start(); // keyboard / VoiceOver: Space/Enter toggles
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && recording) ctx.voice?.cancel(); });
}

export function focusComposer() {
  const t = $('input');
  if (!t.disabled) t.focus({ preventScroll: true });
}
