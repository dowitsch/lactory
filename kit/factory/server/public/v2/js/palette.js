// ⌘K command palette (R6b): go to a view / lane / card, quick commands, switches, stop lane, new session.
// Native <dialog> + combobox input + grouped listbox; focus stays in the input (aria-activedescendant), like the
// composer's "/" menu. The options come from logic.js paletteItems (pure, tested).
import { esc } from '../../js/model.js';
import { paletteItems, PALETTE_GROUPS } from './logic.js';
import { laneAction } from './shell.js';
import { prefillComposer } from './composer.js';
import { toggleFullSend, toggleAvenger } from './settings.js';
import { voiceInfo, toggleVoice } from './voice.js';
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
const notif = () => (typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
let ctxRef = null;
let items = [];
let sel = -1;
let opener = null;

const enabled = (i) => i >= 0 && i < items.length && !items[i].disabled;
function firstEnabled(from = 0, step = 1) {
  for (let n = 0, i = from; n < items.length; n += 1, i = (i + step + items.length) % items.length) if (enabled(i)) return i;
  return -1;
}

function option(o, i) {
  const tid = o.tid ? `<span class="pal__tid">${esc(o.tid)}</span>` : '';
  const side = o.disabled ? `<span class="pal__why">${esc(o.why)}</span>` : o.hint ? `<span class="pal__hint">${esc(o.hint)}</span>` : '';
  return `<div class="pal__opt" role="option" id="pal-o-${i}" data-i="${i}" aria-selected="${i === sel}"${o.disabled ? ' aria-disabled="true"' : ''}>
    <span class="pal__label">${tid}<span class="pal__text">${esc(o.label)}</span></span>${side}</div>`;
}

function render() {
  const ctx = ctxRef;
  const query = $('palInput').value;
  const needs = ctx.openItems().length;
  items = paletteItems(ctx.S, { lane: ctx.lane, query, notif: notif(), needs, voice: voiceInfo(ctx) });
  if (!enabled(sel)) sel = firstEnabled();
  const groups = PALETTE_GROUPS.map((g, gi) => {
    const rows = items.map((o, i) => [o, i]).filter(([o]) => o.group === g);
    if (!rows.length) return '';
    return `<div role="group" aria-labelledby="pal-g-${gi}"><div class="pal__group" id="pal-g-${gi}" role="presentation">${esc(g)}</div>${rows.map(([o, i]) => option(o, i)).join('')}</div>`;
  }).join('');
  $('palList').innerHTML = groups;
  $('palList').hidden = !items.length;
  $('palEmpty').hidden = !!items.length;
  const note = $('palNote');
  note.hidden = !!query.trim() || !needs;
  note.textContent = needs ? `${needs} need${needs === 1 ? 's' : ''} you — Inbox` : '';
  $('palInput').setAttribute('aria-expanded', String(!!items.length));
  select(sel, { scroll: false });
}

function select(i, { scroll = true } = {}) {
  sel = i;
  for (const el of $('palList').querySelectorAll('[role="option"]')) el.setAttribute('aria-selected', String(Number(el.dataset.i) === sel));
  const cur = sel >= 0 ? $(`pal-o-${sel}`) : null;
  if (cur) $('palInput').setAttribute('aria-activedescendant', cur.id); else $('palInput').removeAttribute('aria-activedescendant');
  if (cur && scroll) cur.scrollIntoView({ block: 'nearest' });
}

function move(step) {
  if (!items.length) return;
  const next = firstEnabled(sel < 0 ? (step > 0 ? 0 : items.length - 1) : (sel + step + items.length) % items.length, step);
  if (next >= 0) select(next);
}

/** Close and give focus back to the opener right away (the 'close' event is async: an action's own focus must win). */
function close() {
  const back = opener;
  opener = null;
  const d = $('palette');
  if (d.open) d.close();
  if (back?.isConnected) back.focus({ preventScroll: true });
}

function run(o) {
  if (!o || o.disabled) return;
  const ctx = ctxRef;
  const trigger = opener;
  close();
  if (o.kind === 'view') ctx.setView(o.arg);
  else if (o.kind === 'lane') ctx.setLane(o.arg, { focus: true });
  else if (o.kind === 'card') ctx.openCard(o.arg, trigger);
  else if (o.kind === 'command') { ctx.setLane('foreman'); prefillComposer(o.arg); } // never sends by itself
  else if (o.kind === 'fullsend') toggleFullSend(ctx);
  else if (o.kind === 'avenger') toggleAvenger(ctx);
  else if (o.kind === 'voice') toggleVoice(ctx); // the Enter/click is the gesture iOS needs to unlock audio
  else if (o.kind === 'notify') { ctx.setView('settings'); document.querySelector('#settingsBody [data-setting="notify"]')?.focus(); }
  else if (o.kind === 'stop' || o.kind === 'new-session') laneAction(ctx, o.kind, o.arg);
}

/** Open the palette; `trigger` gets focus back on close (defaults to whatever had focus). */
export function openPalette(trigger = document.activeElement) {
  const d = $('palette');
  if (!ctxRef?.S || typeof d.showModal !== 'function' || d.open) return;
  if (document.querySelector('dialog[open]')) return; // another sheet is up: don't stack modals
  opener = trigger instanceof HTMLElement && trigger !== document.body ? trigger : null;
  $('palInput').value = '';
  sel = -1;
  render();
  d.showModal();
  $('palInput').focus();
}

export function togglePalette(trigger) {
  if ($('palette').open) close(); else openPalette(trigger);
}

export function initPalette(ctx) {
  ctxRef = ctx;
  const d = $('palette');
  const input = $('palInput');
  $('palIcon').innerHTML = icon('search', 20);
  $('palClose').innerHTML = icon('x', 20);
  input.addEventListener('input', () => { sel = -1; render(); $('palList').scrollTop = 0; });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'Home' && e.ctrlKey) { e.preventDefault(); select(firstEnabled()); }
    else if (e.key === 'End' && e.ctrlKey) { e.preventDefault(); select(firstEnabled(items.length - 1, -1)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(items[sel]); }
  });
  $('palList').addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the input
  $('palList').addEventListener('click', (e) => {
    const el = e.target.closest('[role="option"]');
    if (el) run(items[Number(el.dataset.i)]);
  });
  $('palList').addEventListener('mousemove', (e) => {
    const i = Number(e.target.closest('[role="option"]:not([aria-disabled])')?.dataset.i ?? -1);
    if (i >= 0 && i !== sel) select(i, { scroll: false });
  });
  d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('#palClose')) close(); }); // backdrop / ✕
  d.addEventListener('close', () => { // Esc (native cancel) lands here with the opener still set
    const back = opener;
    opener = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  });
  $('railPalette').addEventListener('click', (e) => openPalette(e.currentTarget));
  // phone More sheet: "Commands" closes More, then opens the palette (focus returns to the More tab)
  for (const b of document.querySelectorAll('[data-palette]')) {
    b.addEventListener('click', () => {
      b.closest('dialog')?.close();
      openPalette($('moreTab'));
    });
  }
}

/** State push while open: re-list (board/lanes may have changed), keep the selected item by id. */
export function refreshPalette() {
  if (!ctxRef?.S || !$('palette')?.open) return;
  const keep = items[sel]?.id;
  render();
  const i = items.findIndex((o) => o.id === keep);
  if (i >= 0 && enabled(i)) select(i, { scroll: false });
}
