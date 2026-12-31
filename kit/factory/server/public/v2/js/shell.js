// Shell: rail (desktop), top bar + lane sheet + tabs (phone), lane ⋯ menu, banners. Redraws only on signature change.
import { esc, laneSnap, LANE_INFO, clock } from '../../js/model.js';
import { LANE_NAME, laneState, laneWord, laneLine, visibleLanes, unread, fullSendState, avengerState, boardBadge, titleText } from './logic.js';
import { icon } from './icons.js';
import { railLanes } from './simple-logic.js';

const $ = (id) => document.getElementById(id);
const STATE_WORD = { needs: 'needs you', working: 'working', idle: 'idle', offline: 'offline' };
const LANE_COLOR = { foreman: 'var(--lane-command)', 'foreman-b': 'var(--lane-command)', product: 'var(--lane-product)', quick: 'var(--lane-eng)', ux: 'var(--lane-eng)', bob: 'var(--lane-ops)', janitor: 'var(--lane-learning)' };
export const laneColor = (lane) => LANE_COLOR[lane] || 'var(--lane-quality)';

/** Avatar: v1 pixel portrait when available, else the lane initial; lane ring; optional status dot. */
export function avatar(ctx, lane, { state = null, sm = false } = {}) {
  let face = '';
  if (ctx.portraitSVG) { try { face = ctx.portraitSVG(lane, { size: sm ? 24 : 32 }); } catch { face = ''; } }
  if (!face) face = `<span aria-hidden="true">${esc((LANE_NAME[lane] || lane).replace(/^Lane /, '').charAt(0))}</span>`;
  const dot = state ? `<i class="dot dot--${state}" aria-hidden="true"></i>` : '';
  return `<span class="avatar${sm ? ' avatar--sm' : ''}" style="--ring:${laneColor(lane)}" aria-hidden="true">${face.replace(/role="img"[^>]*?aria-label="[^"]*"/, 'aria-hidden="true"')}${dot}</span>`;
}

/** Fill every [data-icon] placeholder once. */
export function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    if (el.dataset.iconDone) continue;
    el.innerHTML = icon(el.dataset.icon, 20);
    el.dataset.iconDone = '1';
  }
}

let railSig = '';
export function renderRail(ctx) {
  const s = ctx.S;
  const lanes = railLanes(visibleLanes(s), ctx.simple, (l) => l === ctx.lane && ctx.view === 'lane' || laneState(s, l) === 'needs');
  const name = (l) => (ctx.simple && l === 'product' ? 'Chat' : LANE_NAME[l]);
  const rows = lanes.map((l) => [l, laneState(s, l), l !== ctx.lane && unread(s, l, ctx.readMap)]);
  const count = ctx.openItems().length;
  const sig = JSON.stringify([rows, ctx.lane, ctx.view, count, !!ctx.portraitSVG, ctx.simple]);
  if (sig === railSig) return;
  railSig = sig;
  $('railLanes').innerHTML = rows.map(([l, st, un]) => {
    const cur = ctx.view === 'lane' && l === ctx.lane;
    return `<li><button type="button" class="rail__item" data-lane="${esc(l)}"${cur ? ' aria-current="page"' : ''}
      aria-label="${esc(name(l))} — ${STATE_WORD[st]}${un ? ', new reply' : ''}">${avatar(ctx, l, { state: st })}
      <span class="rail__tip" aria-hidden="true">${esc(name(l))}<small>${STATE_WORD[st]}</small></span></button></li>`;
  }).join('');
  const inbox = $('railInbox');
  if (ctx.view === 'inbox') inbox.setAttribute('aria-current', 'page'); else inbox.removeAttribute('aria-current');
  for (const [v, id] of [['board', 'railBoard'], ['pulse', 'railPulse'], ['janitor', 'railJanitor'], ['settings', 'railSettings'], ['factory', 'railDesigner']]) { if (ctx.view === v || (v === 'factory' && ctx.view === 'designer')) $(id).setAttribute('aria-current', 'page'); else $(id).removeAttribute('aria-current'); }
  inbox.setAttribute('aria-label', count ? `Inbox — ${count} need${count === 1 ? 's' : ''} you` : 'Inbox — nothing open');
  $('railCount').hidden = !count;
  $('railCount').textContent = String(count);
}

/** Full-send chip (desktop + phone), Board badge (rail + tab), tab title. Cheap, runs on every push. */
let sigSignals = '';
export function renderSignals(ctx) {
  const s = ctx.S;
  let seen = null; try { seen = localStorage.getItem('factory-design-seen'); } catch { /* private mode */ }
  const ch = s.design?.change; $('railDesignerNew').hidden = !(seen && ch && ['Janitor', 'Chief'].includes(ch.by) && ch.rev !== seen);
  const fs = fullSendState(s);
  const av = avengerState(s);
  const bb = boardBadge(s);
  const title = titleText(s);
  const sig = JSON.stringify([fs, av, bb, title]);
  if (sig === sigSignals) return;
  sigSignals = sig;
  document.title = title;
  for (const id of ['fsChip', 'fsChipTop']) {
    const el = $(id);
    el.hidden = !fs.on;
    if (fs.on) el.setAttribute('aria-label', `Full send is on${fs.since ? ` since ${clock(fs.since)}` : ''} — open Settings`);
    else el.removeAttribute('aria-label');
  }
  for (const id of ['avChip', 'avChipTop']) {
    const el = $(id);
    if (!el) continue;
    el.hidden = !av.on;
    if (av.on) el.setAttribute('aria-label', `Avenger mode is on${av.since ? ` since ${clock(av.since)}` : ''}: only the Avengers work — open Settings`);
    else el.removeAttribute('aria-label');
  }
  for (const [id, count] of [['railBoardCount', 'railBoard'], ['tabBoardCount', 'boardTab']]) {
    const badge = $(id);
    badge.hidden = !bb.count;
    badge.textContent = bb.count ? String(bb.count) : '';
    $(count).setAttribute('aria-label', bb.label);
  }
}

let topSig = '';
export function renderTopbar(ctx) {
  const s = ctx.S;
  const l = ctx.lane;
  const st = laneState(s, l);
  const count = ctx.openItems().length;
  const waiting = (s.board?.tasks || []).filter((t) => t.status === 'waiting').length;
  const word = ctx.view === 'inbox' ? (count ? `${count} open` : 'all clear') : ctx.view === 'board' ? (waiting ? `${waiting} waiting` : '') : ctx.view === 'pulse' || ctx.view === 'janitor' || ctx.view === 'settings' || ctx.view === 'factory' || ctx.view === 'designer' ? '' : laneWord(s, l);
  const others = visibleLanes(s).some((x) => x !== l && (unread(s, x, ctx.readMap) || laneState(s, x) === 'needs'));
  const sig = JSON.stringify([l, st, word, count, others, ctx.view, !!ctx.portraitSVG]);
  if (sig === topSig) return;
  topSig = sig;
  const lane = ctx.view === 'lane';
  const viewName = { inbox: 'Inbox', board: 'Board', pulse: 'Pulse', janitor: 'Janitor', settings: 'Settings', factory: 'Factory', designer: 'Factory' }[ctx.view] || 'Board';
  $('switcherAvatar').innerHTML = lane ? avatar(ctx, l, { state: st, sm: true }) : icon({ inbox: 'inbox', pulse: 'pulse', janitor: 'broom', settings: 'settings', factory: 'factory', designer: 'factory' }[ctx.view] || 'board', 20);
  $('switcherName').textContent = lane ? LANE_NAME[l] : viewName;
  const w = $('switcherWord');
  w.textContent = word;
  w.hidden = !word;
  w.className = `switcher__word${!lane ? '' : st === 'needs' ? ' is-needs' : st === 'working' ? ' is-working' : ''}`;
  $('switcherUnread').hidden = !others;
  $('switcher').setAttribute('aria-label', `${lane ? `${LANE_NAME[l]}, ${word}` : `${viewName}${word ? `, ${word}` : ''}`} — switch lane${others ? ' (other lanes have news)' : ''}`);
  $('bellCount').hidden = !count;
  $('bellCount').textContent = String(count);
  $('bell').setAttribute('aria-label', count ? `Inbox — ${count} need${count === 1 ? 's' : ''} you` : 'Inbox — nothing open');
  for (const tab of document.querySelectorAll('.tab[data-go]')) {
    const on = (tab.dataset.go === 'chat' && lane) || tab.dataset.go === ctx.view;
    if (on) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current');
  }
  const more = $('moreTab'); // Janitor + Settings + Factory live under More on the phone
  if (ctx.view === 'janitor' || ctx.view === 'settings' || ctx.view === 'factory' || ctx.view === 'designer') more.setAttribute('aria-current', 'page'); else more.removeAttribute('aria-current');
}

/** Lane list sheet (phone): each lane with status sentence and its newest report line. */
export function renderLaneList(ctx) {
  const s = ctx.S;
  if (!s || !$('laneSheet').open) return;
  const now = Date.now();
  $('laneList').innerHTML = visibleLanes(s).map((l) => {
    const st = laneState(s, l);
    const un = unread(s, l, ctx.readMap);
    const line = laneLine(s, l, now);
    return `<li><button type="button" class="lane-row" data-lane="${esc(l)}"${l === ctx.lane && ctx.view === 'lane' ? ' aria-current="true"' : ''}>
      ${avatar(ctx, l, { state: st })}
      <span><span class="lane-row__name">${esc(LANE_NAME[l])}<span class="lane-row__word${st === 'needs' ? ' is-needs' : st === 'working' ? ' is-working' : ''}">${esc(laneWord(s, l))}</span></span>
      <span class="lane-row__line">${esc(line)}</span></span>
      ${un && l !== ctx.lane ? '<i class="dot dot--unread" aria-label="new reply"></i>' : ''}
    </button></li>`;
  }).join('');
}

export function openLaneSheet(ctx) {
  const d = $('laneSheet');
  if (typeof d.showModal !== 'function') return;
  if (!d.open) d.showModal();
  renderLaneList(ctx);
  (d.querySelector('[aria-current="true"]') || d.querySelector('.lane-row'))?.focus();
}

// ---------- lane ⋯ menu ----------
let menuOpener = null;
export function openMenu(ctx, opener) {
  const m = $('laneMenu');
  const r = laneSnap(ctx.S, ctx.lane);
  const ro = !!ctx.S?.readOnly;
  m.querySelector('[data-act="stop"]').disabled = ro || !r || r.status !== 'busy';
  m.querySelector('[data-act="new-session"]').disabled = ro || !r;
  m.hidden = false;
  const b = opener.getBoundingClientRect();
  m.style.top = `${Math.round(b.bottom + 6)}px`;
  m.style.left = `${Math.round(Math.max(8, Math.min(b.right - m.offsetWidth, innerWidth - m.offsetWidth - 8)))}px`;
  menuOpener = opener;
  opener.setAttribute('aria-expanded', 'true');
  m.querySelector('[role="menuitem"]:not(:disabled)')?.focus();
}
export function closeMenu({ restore = true } = {}) {
  const m = $('laneMenu');
  if (m.hidden) return;
  m.hidden = true;
  menuOpener?.setAttribute('aria-expanded', 'false');
  if (restore) menuOpener?.focus();
  menuOpener = null;
}

/** Lane ⋯ menu + ⌘K palette: 'stop' or 'new-session' (asks first) for `lane`. */
export async function laneAction(ctx, act, lane) {
  if (act === 'stop') {
    if (await ctx.post('/api/stop', { lane })) ctx.toast(`Stopped ${LANE_NAME[lane]}`);
  } else if (act === 'new-session') {
    if (!window.confirm(`Start a new session for ${LANE_NAME[lane]}? The agent forgets this conversation's context (${LANE_INFO[lane]?.role || ''}).`)) return;
    if (await ctx.post('/api/new-session', { lane })) ctx.toast(`New session for ${LANE_NAME[lane]}`);
  }
}

export function initShell(ctx) {
  hydrateIcons();
  $('railLanes').addEventListener('click', (e) => { const l = e.target.closest('[data-lane]')?.dataset.lane; if (l) ctx.setLane(l, { focus: true }); });
  for (const b of document.querySelectorAll('[data-go]')) {
    b.addEventListener('click', () => ctx.setView(b.dataset.go === 'chat' ? 'lane' : b.dataset.go));
  }
  $('switcher').addEventListener('click', () => openLaneSheet(ctx));
  const sheet = $('laneSheet');
  sheet.addEventListener('click', (e) => {
    if (e.target === sheet || e.target.closest('[data-close]')) return sheet.close();
    const l = e.target.closest('[data-lane]')?.dataset.lane;
    if (l) { sheet.close(); ctx.setLane(l, { focus: false }); }
  });
  // phone More: Janitor, Factory, Settings, Commands
  const more = $('moreSheet');
  $('moreTab').addEventListener('click', () => {
    if (typeof more.showModal !== 'function') { more.setAttribute('open', ''); return; }
    if (!more.open) more.showModal();
    [...more.querySelectorAll('.more-row')].find((b) => b.offsetParent)?.focus();
  });
  more.addEventListener('click', (e) => {
    if (e.target === more || e.target.closest('[data-close]')) { more.close(); return; }
    if (e.target.closest('[data-go]')) more.close(); // the [data-go] listener above switches the view
  });
  for (const b of document.querySelectorAll('[data-menu="lane"]')) {
    b.addEventListener('click', (e) => { e.stopPropagation(); if ($('laneMenu').hidden) openMenu(ctx, b); else closeMenu(); });
  }
  const m = $('laneMenu');
  m.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    closeMenu();
    laneAction(ctx, b.dataset.act, ctx.lane);
  });
  m.addEventListener('keydown', (e) => {
    const items = [...m.querySelectorAll('[role="menuitem"]:not(:disabled)')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    else if (e.key === 'Tab') closeMenu({ restore: false });
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('#laneMenu')) closeMenu({ restore: false }); });
  // focus stays on the opener when every item is disabled (read-only / lane not started): Escape must still close
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !m.hidden && !m.contains(document.activeElement) && !e.defaultPrevented) { e.preventDefault(); closeMenu(); }
  });
  addEventListener('resize', () => closeMenu({ restore: false }));
}

export function renderBanners(ctx) {
  $('roBanner').hidden = !ctx.S?.readOnly;
  $('offBanner').hidden = ctx.connected || !ctx.everConnected;
}
