// Floor view. R8a: the plain Factory map (map.js) is the default. R8b: Talk (talk.js), who briefed whom in 24 h.
// R8c Slice A: "Pixel" is the same three zones as the map (js/scene/zones-scene.js, fed /api/state.architecture),
// loaded lazily on first open (module + its CSS); paused while the view or the tab is hidden. A tap on a unit opens
// the same 'unit' panel as the map. Choice kept in localStorage 'v2.floorMode'.
// R8c Slice B: the scene gets the latest CI/deploy flash (latestFlash, bootTs = the scene's creation time) and plays
// motion beats; the toolbar's 44 × 44 "Pause animations" toggle (aria-pressed, shown in Pixel mode, kept in
// localStorage 'v2.floorMotion') snaps it still. Flash badges still show while paused. Under prefers-reduced-motion
// the toggle is hidden (the scene is always still there; floor.css has the same @media fallback).
import { latestFlash } from '../../js/model.js';
import { renderMap } from './map.js';
import { renderTalk } from './talk.js';
import { mapStatus } from './map-logic.js';
import { panelPush } from './panel.js';

const $ = (id) => document.getElementById(id);
const STYLES = ['../../css/zones.css', '../css/floor.css'];
let scene = null;
let loading = null;
let tries = 0;
let wasShown = false;
const MODE_KEY = 'v2.floorMode';
const MODES = ['map', 'talk', 'pixel'];
let mode = readMode();
const MOTION_KEY = 'v2.floorMotion';
let userPaused = readPaused();
const mqReduce = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

function readPaused() {
  try { return localStorage.getItem(MOTION_KEY) === 'paused'; } catch { return false; }
}

function readMode() {
  try { const v = localStorage.getItem(MODE_KEY); return MODES.includes(v) ? v : 'map'; } catch { return 'map'; }
}

const visible = (ctx) => ctx.view === 'floor' && mode === 'pixel' && !document.hidden;

/** Show the chosen pane and mark the toggle. */
function applyMode() {
  $('floorMap').hidden = mode !== 'map';
  $('floorTalk').hidden = mode !== 'talk';
  $('floorPixel').hidden = mode !== 'pixel';
  for (const b of $('floorMode').querySelectorAll('[data-floor-mode]')) b.setAttribute('aria-pressed', String(b.dataset.floorMode === mode));
  const m = $('floorMotion');
  if (m) {
    m.hidden = mode !== 'pixel' || !!mqReduce?.matches;
    m.setAttribute('aria-pressed', String(userPaused));
    m.classList.toggle('is-paused', userPaused);
  }
}

/** The Floor toolbar's motion toggle, next to Map | Talk | Pixel (created here: index.html has only the group). */
function motionButton() {
  if ($('floorMotion')) return $('floorMotion');
  const b = document.createElement('button');
  b.type = 'button';
  b.id = 'floorMotion';
  b.className = 'win__btn floor__motion';
  b.setAttribute('aria-label', 'Pause animations');
  b.title = 'Pause animations';
  b.innerHTML = '<span class="floor__motion-icon" aria-hidden="true"></span>';
  $('floorMode').after(b);
  return b;
}

function setMode(ctx, next) {
  if (next === mode) return;
  mode = next;
  try { localStorage.setItem(MODE_KEY, mode); } catch { /* private mode: choice lasts this session */ }
  applyMode();
  syncFloor(ctx);
  renderFloor(ctx);
}

/** Inject the scene stylesheets once; resolves when they are applied (or failed: the scene still works unstyled-ish). */
function injectStyles() {
  return Promise.all(STYLES.map((rel) => {
    const href = new URL(rel, import.meta.url).href;
    if (document.querySelector(`link[data-floor-css][href="${href}"]`)) return null;
    return new Promise((resolve, reject) => {
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = href;
      l.dataset.floorCss = '';
      l.onload = resolve;
      l.onerror = () => { l.remove(); reject(new Error(`floor: ${rel} not loaded`)); };
      document.head.append(l);
    });
  }));
}

function showMsg(kind) {
  const m = $('floorMsg');
  if (!kind) { m.hidden = true; m.innerHTML = ''; return; }
  m.hidden = false;
  m.innerHTML = kind === 'loading'
    ? '<span class="floor__spin" aria-hidden="true"></span><span>Loading the floor…</span>'
    : '<span>Floor could not load</span><button type="button" class="btn floor__retry" data-floor-retry>Retry</button>';
}

function load(ctx) {
  if (scene || loading) return loading;
  showMsg('loading');
  $('floorStatus').textContent = 'Loading…';
  const q = tries++ ? `?retry=${tries}` : ''; // a failed module fetch may be cached by URL: retry with a fresh one
  // (only the entry URL changes: a failed sub-import of zones-scene.js stays cached until a page reload)
  loading = (async () => {
    const [sceneMod] = await Promise.all([import(`../../js/scene/zones-scene.js${q}`), injectStyles()]);
    scene = sceneMod.createZoneScene($('floorStage'), {
      onUnit: (id, btn) => panelPush(ctx, { kind: 'unit', id }, btn),
    });
  })().then(() => {
    showMsg(null);
    wasShown = false; // next sync resizes
    syncFloor(ctx);
    if (ctx.view === 'floor' && mode === 'pixel') renderFloor(ctx);
  }, (e) => {
    console.error('v2: floor scene not loaded', e);
    scene = null;
    $('floorStage').innerHTML = '';
    $('floorStatus').textContent = '';
    showMsg('error');
  }).finally(() => { loading = null; });
  return loading;
}

/** Every render: pause when hidden, resize when the view comes back (the stage had no size while hidden). */
export function syncFloor(ctx) {
  const shown = ctx.view === 'floor' && mode === 'pixel';
  if (scene) {
    scene.setPaused(userPaused || !visible(ctx), !visible(ctx));
    if (shown && !wasShown) scene.resize();
  }
  wasShown = shown && !!scene;
}

export function renderFloor(ctx) {
  if (mode === 'map') { $('floorStatus').textContent = renderMap(ctx, $('floorMap')); return; }
  if (mode === 'talk') {
    $('floorStatus').textContent = renderTalk(ctx, $('floorTalk'), { refresh: () => { if (ctx.view === 'floor' && mode === 'talk') renderFloor(ctx); } });
    return;
  }
  const s = ctx.S;
  if (!s) return;
  if (!scene) { if (!$('floorMsg').querySelector('[data-floor-retry]')) load(ctx); return; }
  $('floorStatus').textContent = s.architecture ? mapStatus(s.architecture) : 'Map unavailable';
  scene.update(s.architecture, s.now || Date.now(), latestFlash(s, scene.createdAt));
}

export function initFloor(ctx) {
  motionButton().addEventListener('click', () => {
    userPaused = !userPaused;
    try { localStorage.setItem(MOTION_KEY, userPaused ? 'paused' : 'on'); } catch { /* private mode: lasts this session */ }
    applyMode();
    syncFloor(ctx);
  });
  applyMode();
  mqReduce?.addEventListener?.('change', applyMode);
  $('floorMode').addEventListener('click', (e) => {
    const b = e.target.closest('[data-floor-mode]');
    if (b) setMode(ctx, MODES.includes(b.dataset.floorMode) ? b.dataset.floorMode : 'map');
  });
  $('floorMsg').addEventListener('click', (e) => {
    if (!e.target.closest('[data-floor-retry]')) return;
    load(ctx)?.then(() => (scene ? $('floorStage') : $('floorMsg').querySelector('[data-floor-retry]'))?.focus());
  });
  document.addEventListener('visibilitychange', () => {
    syncFloor(ctx);
    // Back on the tab: feed the current state now so the stale-resync is spent on it, not on the next real change.
    // Only when the state is fresh: a frozen tab (iOS) gets a catch-up push, and that must re-sync, not replay (state is pushed every 10 s).
    if (visible(ctx) && Date.now() - (ctx.S?.now ?? 0) < 20_000) renderFloor(ctx);
  });
}
