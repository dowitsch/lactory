// Factory console v2 — app shell (R2: shell + conversation + inline needs · R3: board + context panel). No framework, no build.
// State in via SSE (/api/stream), mutations out via the /api POSTs. Served at / (→ /v2/); shared modules live in ../../js.
import { visibleLanes, lastReplyTs, needTitle, needItems, laneOf, syncTeams } from '../../js/model.js';
import { notifyOnce, setBooted } from '../../js/ui/notify.js'; // shared 'factory-seen' key: v1 and v2 never ping twice
import { parseHash, writeHashFor, defaultLane, inboxItems, laneNeeds, isLane, withAnswered, LANE_NAME, VIEWS } from './logic.js';
import { post as rawPost, connectState } from './api.js';
import { initShell, renderRail, renderTopbar, renderLaneList, renderBanners, renderSignals } from './shell.js';
import { initConversation, renderLaneHead, renderTimeline, settleScroll, resetConversation, syncStale } from './conversation.js';
import { initActions, renderActions, pruneAnswers, isDone, answeredKeys } from './actions.js';
import { initComposer, renderComposer, focusComposer } from './composer.js';
import { renderInbox } from './inbox.js';
import { initBoard, renderBoard, markSelected } from './board.js';
import { initPanel, renderPanel, panelPush, panelTop, panelClose, panelOpen, panelStack } from './panel.js';
import { initCardPanel } from './cardpanel.js';
import { initRunPanel } from './runpanel.js';
import { initArchPanel } from './archpanel.js';
import { initPulse, renderPulse } from './pulse.js';
import { initJanitor, renderJanitor } from './janitor.js';
import { initSettings, renderSettings } from './settings.js';
import { initFloor, renderFloor, syncFloor } from './floor.js';
import { initDesigner, renderDesigner } from './designer.js';
import { linkifyIds } from './links.js';
import { initPalette, togglePalette, refreshPalette } from './palette.js';
import { initVoice, voiceOnState } from './voice.js';
import { initViewport } from './viewport.js';
import { initSimple, renderSimple, simpleOn } from './simple.js';

const $ = (id) => document.getElementById(id);
const store = {
  get: (k, d = null) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const READ_KEY = 'factory-lane-read'; // shared with v1: a reply read in one console is read in the other
const LANE_KEY = 'factory-v2-lane';

const portraitMod = await import('../../js/scene/portrait.js').catch((e) => { console.warn('v2: portraits not loaded', e); return null; });

const initial = parseHash(location.hash);
const ctx = {
  S: null, // optimistic view of `raw` (needs answered here are already gone)
  raw: null, // last state push
  booted: false,
  connected: false,
  everConnected: false,
  view: VIEWS.includes(initial?.view) ? initial.view : 'lane',
  lane: initial?.lane || store.get(LANE_KEY, 'foreman'),
  laneFromHash: initial?.view === 'lane' && !!initial.lane,
  cardFromHash: initial?.card || null,
  runFromHash: initial?.run || null,
  readMap: (() => { try { return JSON.parse(store.get(READ_KEY, '{}')) || {}; } catch { return {}; } })(),
  receipts: [],
  portraitSVG: portraitMod?.portraitSVG || null,
  items: () => inboxItems(ctx.S),
  openItems: () => inboxItems(ctx.S).filter((i) => !isDone(i.key)),
  post: (path, data) => rawPost(path, data, { readOnly: !!ctx.S?.readOnly, onError: toast }),
  toast,
  addReceipt: (r) => { ctx.receipts.push(r); if (ctx.receipts.length > 40) ctx.receipts.shift(); },
  setLane,
  setView,
  render: () => render(),
  stickToBottom: () => settleScroll({ force: true }),
  openCard: (id, trigger) => panelPush(ctx, { kind: 'card', id }, trigger),
  openRun: (id, trigger) => panelPush(ctx, { kind: 'run', id }, trigger),
  openPulse: (key, trigger) => panelPush(ctx, { kind: 'pulse', id: key }, trigger),
  onPanel: () => { writeHash(); markSelected(openCardId(), { scroll: true }); },
};
const wantLane = ctx.lane; // may be an own team: known once the first state arrived
if (!isLane(ctx.lane)) ctx.lane = 'foreman';
if (initial?.fix) history.replaceState(null, '', writeHashFor({ view: 'lane', lane: ctx.lane, card: initial.card || null, run: initial.run || null })); // unknown #lane=<x>
/** The card shown in the panel (deepest card entry, so a drill-down from it keeps the board highlight). */
function openCardId() {
  return panelStack().filter((e) => e.kind === 'card').at(-1)?.id || null;
}

// ---------- toast + announcements ----------
let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}
function announce(msg) {
  const a = $('announce');
  a.textContent = '';
  requestAnimationFrame(() => { a.textContent = msg; });
}

// ---------- routing ----------
function writeHash() {
  const top = panelTop();
  const h = writeHashFor({ view: ctx.view, lane: ctx.lane, card: top?.kind === 'card' ? top.id : null, run: top?.kind === 'run' ? top.id : null });
  if (location.hash !== h) history.replaceState(null, '', h);
}
function setLane(lane, { focus = false, composer = false } = {}) {
  if (!isLane(lane)) return;
  const changed = lane !== ctx.lane || ctx.view !== 'lane';
  ctx.lane = lane;
  ctx.view = 'lane';
  store.set(LANE_KEY, lane);
  if (changed) resetConversation();
  writeHash();
  render();
  if (composer || (focus && matchMedia('(min-width: 1024px)').matches)) focusComposer();
}
function setView(view) {
  if (VIEWS.includes(view)) {
    const changed = ctx.view !== view;
    ctx.view = view;
    writeHash();
    render();
    if (changed && !panelOpen()) $(`${view}Title`)?.closest('.view')?.querySelector('.scroller')?.scrollTo(0, 0);
    return;
  }
  setLane(ctx.lane);
}
addEventListener('hashchange', () => {
  const h = parseHash(location.hash);
  if (!h) return;
  if (h.view === 'lane') setLane(h.lane || ctx.lane); else setView(h.view); // unknown lane → current lane, hash rewritten
  const top = panelTop();
  if (h.card && (top?.kind !== 'card' || top.id !== h.card)) ctx.openCard(h.card, null);
  else if (h.run && (top?.kind !== 'run' || top.id !== h.run)) ctx.openRun(h.run, null);
  else if (!h.card && !h.run && top) panelClose(ctx, { restore: false });
});
// any T-xxx button anywhere (board card, id link in the conversation / inbox / panel) opens the card panel
document.addEventListener('click', (e) => {
  const run = e.target.closest('[data-run-open]');
  if (run) { e.preventDefault(); ctx.openRun(run.dataset.runOpen, run); return; }
  const b = e.target.closest('[data-card]');
  if (!b || b.disabled) return;
  e.preventDefault();
  ctx.openCard(b.dataset.card, b);
});

// ---------- render ----------
function safe(fn, ...args) {
  try { return fn(...args); } catch (e) { console.error(`v2 render ${fn.name} failed`, e); return undefined; }
}
const seenNeeds = new Set();
// v1 TURN_TITLE (js/app.js) — same wording, so a ping reads the same in both consoles
const TURN_TITLE = { foreman: 'Foreman reported back', 'foreman-b': 'Foreman B reported back', product: 'Product replied', quick: 'Quick dev replied', ux: '🎨 UX lead reported', bob: 'Bob replied', janitor: '🧹 Janitor replied' };
/** Browser notifications + beep with v1's keys (need:, review:, turn:, sig:, jrep:). Before setBooted() keys are only marked seen. */
function notifyAll(s) {
  for (const i of needItems(s)) notifyOnce(`need:${i.id}`, `${s.project?.title || 'Factory'} needs you`, needTitle(i));
  for (const t of (s.board?.tasks || []).filter((x) => x.status === 'waiting')) notifyOnce(`review:${t.id}:${t.updated}`, `Ready for review: ${t.id}`, t.title);
  for (const e of s.timeline || []) {
    if (e.type === 'turn') notifyOnce(`turn:${e.ts}`, TURN_TITLE[laneOf(e)] || 'Reply', e.text);
    else if (e.type === 'signal' && (e.signal === 'deploy-ok' || e.signal === 'deploy-fail')) {
      notifyOnce(`sig:${e.ts}`, 'Deploy', e.signal === 'deploy-ok' ? `🚀 deployed ${e.detail} → production` : `💥 deploy failed: ${e.detail}`);
    }
  }
  const rep = s.janitor?.report;
  if (rep) notifyOnce(`jrep:${rep.ts}`, '🧹 Janitor changed the factory', rep.detail);
}
function sideEffects(items) {
  const fresh = items.filter((i) => !seenNeeds.has(i.key));
  for (const i of items) seenNeeds.add(i.key);
  if (ctx.booted && fresh.length) announce(`${LANE_NAME[fresh[0].lane] || 'Factory'} needs you: ${needTitle(fresh[0])}`);
  if (ctx.raw) notifyAll(ctx.raw);
}
function markRead() {
  if (ctx.view !== 'lane' || document.hidden) return;
  const ts = lastReplyTs(ctx.S, ctx.lane);
  if (ts && ctx.readMap[ctx.lane] !== ts) {
    ctx.readMap = { ...ctx.readMap, [ctx.lane]: ts };
    store.set(READ_KEY, JSON.stringify(ctx.readMap));
  }
}

function render(next) {
  if (next) { ctx.raw = next; safe(voiceOnState, next); }
  if (ctx.raw) {
    syncTeams(ctx.raw);
    pruneAnswers(inboxItems(ctx.raw));
    ctx.S = withAnswered(ctx.raw, answeredKeys()); // header / rail / sheet update right after an answer, not on the next poll
  }
  const s = ctx.S;
  renderBanners(ctx);
  if (!s) return;
  ctx.simple = simpleOn(s);
  if (!ctx.booted) {
    if (wantLane !== ctx.lane && isLane(wantLane)) ctx.lane = wantLane;
    document.body.classList.remove('is-loading');
    if (!ctx.laneFromHash) ctx.lane = defaultLane(s, { stored: simpleOn(s) && visibleLanes(s).includes('product') ? 'product' : ctx.lane });
    writeHash();
  }
  if (ctx.view === 'lane' && !visibleLanes(s).includes(ctx.lane) && !ctx.laneFromHash) ctx.lane = 'foreman';
  const items = ctx.openItems();
  $('laneView').hidden = ctx.view !== 'lane';
  $('inboxView').hidden = ctx.view !== 'inbox';
  $('boardView').hidden = ctx.view !== 'board';
  $('pulseView').hidden = ctx.view !== 'pulse';
  $('janitorView').hidden = ctx.view !== 'janitor';
  $('settingsView').hidden = ctx.view !== 'settings';
  $('floorView').hidden = ctx.view !== 'floor';
  $('designerView').hidden = ctx.view !== 'designer';
  safe(syncFloor, ctx); // pauses the scene when hidden, resizes it on show
  safe(renderSimple, ctx);
  $('laneView').dataset.lane = ctx.lane;
  safe(renderRail, ctx);
  safe(renderTopbar, ctx);
  safe(renderSignals, ctx);
  safe(renderLaneList, ctx);
  if (ctx.view === 'lane') {
    safe(renderLaneHead, ctx);
    const tl = safe(renderTimeline, ctx); // null = unchanged, true = other lane, false = new content
    const needsChanged = safe(renderActions, ctx, $('laneNeeds'), laneNeeds(s, ctx.lane));
    safe(syncStale, ctx);
    if (tl !== null && tl !== undefined) safe(linkifyIds, $('timeline'), s);
    if (needsChanged) safe(linkifyIds, $('laneNeeds'), s);
    safe(renderComposer, ctx);
    if (tl === true || !ctx.booted) settleScroll({ force: true });
    else if (tl === false || needsChanged) settleScroll({ grew: true });
  } else if (ctx.view === 'inbox') {
    if (safe(renderInbox, ctx, items)) safe(linkifyIds, $('inboxList'), s);
  } else if (ctx.view === 'pulse') {
    safe(renderPulse, ctx);
  } else if (ctx.view === 'janitor') {
    safe(renderJanitor, ctx);
  } else if (ctx.view === 'settings') {
    safe(renderSettings, ctx);
  } else if (ctx.view === 'designer') {
    safe(renderDesigner, ctx);
  } else if (ctx.view === 'floor') {
    safe(renderFloor, ctx);
  } else {
    safe(renderBoard, ctx);
  }
  safe(renderPanel, ctx);
  safe(refreshPalette);
  if (!ctx.booted && ctx.cardFromHash) { ctx.openCard(ctx.cardFromHash, null); ctx.cardFromHash = null; }
  if (!ctx.booted && ctx.runFromHash) { ctx.openRun(ctx.runFromHash, null); ctx.runFromHash = null; }
  safe(sideEffects, items);
  markRead();
  if (!ctx.booted) setBooted(); // boot-time items were only marked seen above: no ping storm on load
  ctx.booted = true;
}

// ---------- boot ----------
initViewport(); // iOS keyboard: shell = visual viewport, page pinned at 0
initVoice(ctx); // before the views: they read ctx.voice
initShell(ctx);
initConversation(ctx);
initActions(ctx);
initComposer(ctx);
initBoard(ctx);
initPanel(ctx);
initCardPanel(ctx);
initRunPanel(ctx);
initArchPanel(ctx);
initPulse(ctx);
initJanitor(ctx);
initSettings(ctx);
initSimple(ctx);
initFloor(ctx);
initDesigner(ctx);
initPalette(ctx);
// ⌘K / Ctrl+K toggles the palette (never on top of another open sheet)
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent); // Ctrl+K = kill-line in macOS text fields
document.addEventListener('keydown', (e) => {
  if (!(IS_MAC ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k' || e.isComposing) return;
  if (document.querySelector('dialog[open]:not(#palette)')) return;
  e.preventDefault();
  togglePalette(document.activeElement);
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx.S) markRead(); });
setInterval(() => { if (ctx.S && ctx.view === 'lane') { safe(renderLaneHead, ctx); safe(renderComposer, ctx); safe(syncStale, ctx); } }, 1000);
setTimeout(() => { if (!ctx.connected) { ctx.everConnected = true; renderBanners(ctx); } }, 4000); // first load hangs → say so
let linkTimer = null;
connectState({
  onState: (s) => render(s),
  onLink: (on) => {
    clearTimeout(linkTimer);
    if (on) { ctx.connected = true; ctx.everConnected = true; renderBanners(ctx); return; }
    // a blip (proxy reconnect) is not worth a banner: say "Reconnecting…" after 2 s offline
    linkTimer = setTimeout(() => { ctx.connected = false; renderBanners(ctx); }, 2000);
  },
});
