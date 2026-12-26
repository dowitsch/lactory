// Context panel (R3): desktop ≥ 1024 = right panel (420 px, closed by default, chat stays wide); phone = full-height sheet.
// One back stack for both. Each drill-down kind registers a renderer: registerPanel('card', { label, sig, render }).
// Esc / back chevron = one level up; close = all the way out. Focus moves into the panel and returns to the trigger.
import { stackPush, stackPop, stackTop } from './logic.js';

const $ = (id) => document.getElementById(id);
const KINDS = {};
const desk = () => matchMedia('(min-width: 1024px)').matches;
let stack = []; // [{ kind, id }]
let triggers = []; // per depth: { el, card } — where focus goes back to
let bodySig = '';
let shownKey = '';

/**
 * def.label(ctx, entry) → short header text (string) · def.sig(ctx, entry) → redraw signature ·
 * def.render(ctx, body, entry, { fresh }) → fills body (fresh = a new entry, not a live update) ·
 * def.busy?(body) → true while the human types in the panel (skip live redraws).
 */
export function registerPanel(kind, def) { KINDS[kind] = def; }

export const panelStack = () => stack.slice();
export const panelTop = () => stackTop(stack);
export const panelOpen = () => stack.length > 0;

function triggerOf(el) {
  if (!el || el === document.body) return null;
  const keyed = ['kpi', 'slot', 'check', 'agent', 'unit', 'pair'].find((k) => el.dataset?.[k]); // Pulse / Janitor / Map drill-down buttons
  return { el, card: el.closest?.('[data-card]')?.dataset.card || null, run: el.closest?.('[data-run-open]')?.dataset.runOpen || null, sel: keyed ? `${keyed === 'pair' ? 'button' : ''}[data-${keyed}="${CSS.escape(el.dataset[keyed])}"]` : null };
}

/** Open `entry` on top of the stack (or pop back to it when it is already deeper). */
export function panelPush(ctx, entry, trigger = document.activeElement) {
  if (!KINDS[entry.kind]) return;
  const before = stack;
  const inside = $('panel').contains(trigger);
  stack = stackPush(stack, entry);
  if (stack === before) { focusHead(); return; }
  if (stack.length > before.length) triggers = [...triggers.slice(0, stack.length - 1), before.length && inside ? null : triggerOf(trigger)];
  else triggers = triggers.slice(0, stack.length);
  draw(ctx, { fresh: true });
  focusHead();
  ctx.onPanel?.();
}

/** One level back; the last level closes the panel. */
export function panelPop(ctx) {
  if (stack.length <= 1) return panelClose(ctx);
  stack = stackPop(stack);
  triggers = triggers.slice(0, stack.length);
  draw(ctx, { fresh: true });
  focusHead();
  ctx.onPanel?.();
}

export function panelClose(ctx, { restore = true } = {}) {
  if (!stack.length) return;
  const t = triggers[0];
  stack = [];
  triggers = [];
  draw(ctx, { fresh: true });
  ctx.onPanel?.();
  if (!restore) return;
  // the board redraws its cards → the original button may be gone: find the same card again
  let el = t?.el?.isConnected && t.el.offsetParent !== null ? t.el : null;
  if (!el && t?.card) el = [...document.querySelectorAll(`#main [data-card="${CSS.escape(t.card)}"]`)].find((x) => x.offsetParent !== null) || null;
  if (!el && t?.run) el = [...document.querySelectorAll(`#main [data-run-open="${CSS.escape(t.run)}"]`)].find((x) => x.offsetParent !== null) || null;
  if (!el && t?.sel) el = [...document.querySelectorAll(`#main ${t.sel}`)].find((x) => x.offsetParent !== null) || null; // redrawn meanwhile
  (el || $('main')).focus({ preventScroll: !!el });
}

function focusHead() {
  requestAnimationFrame(() => $('panelTitle')?.focus({ preventScroll: true }));
}

function setModal(on) {
  const p = $('panel');
  for (const id of ['main', 'topbar', 'tabs', 'rail']) {
    const el = $(id);
    if (!el) continue;
    if (on) el.setAttribute('inert', ''); else el.removeAttribute('inert');
  }
  if (on) { p.setAttribute('role', 'dialog'); p.setAttribute('aria-modal', 'true'); } else { p.setAttribute('role', 'complementary'); p.removeAttribute('aria-modal'); }
}

function draw(ctx, { fresh = false } = {}) {
  const p = $('panel');
  const top = stackTop(stack);
  document.body.classList.toggle('has-panel', !!top);
  p.hidden = !top;
  setModal(!!top && !desk());
  if (!top) { bodySig = ''; shownKey = ''; $('panelBody').innerHTML = ''; return; }
  const def = KINDS[top.kind];
  const key = `${top.kind}:${top.id}`;
  const body = $('panelBody');
  const sig = `${key}|${def.sig(ctx, top)}`;
  if (!fresh && sig === bodySig) return;
  if (!fresh && key === shownKey && def.busy?.(body)) return; // keep what the human types
  const isNew = key !== shownKey;
  bodySig = sig;
  shownKey = key;
  const prev = stack[stack.length - 2];
  const back = $('panelBack');
  back.hidden = !prev;
  if (prev) back.setAttribute('aria-label', `Back to ${KINDS[prev.kind]?.label(ctx, prev) || 'previous'}`);
  $('panelTitle').innerHTML = def.label(ctx, top, { rich: true });
  const a = document.activeElement;
  const keepFocus = !isNew && body.contains(a)
    ? (a.id ? `#${CSS.escape(a.id)}` : a.dataset?.act ? `[data-act="${CSS.escape(a.dataset.act)}"]` : a.dataset?.card ? `[data-card="${CSS.escape(a.dataset.card)}"]` : null)
    : null;
  const scroll = isNew ? 0 : body.scrollTop;
  def.render(ctx, body, top, { fresh: isNew });
  body.scrollTop = scroll;
  if (isNew) { body.classList.remove('is-in'); void body.offsetWidth; body.classList.add('is-in'); }
  if (keepFocus) body.querySelector(keepFocus)?.focus({ preventScroll: true });
}

/** Live update from a state push (redraws only when the top entry's signature changed). */
export function renderPanel(ctx) {
  if (!stack.length) return;
  const top = stackTop(stack);
  if (KINDS[top.kind]?.gone?.(ctx, top)) { panelClose(ctx, { restore: false }); return; }
  draw(ctx);
}

/** Force a redraw of the current entry (async data such as /api/janitor arrived). */
export function refreshPanel(ctx) { bodySig = ''; draw(ctx); }

export function initPanel(ctx) {
  $('panelBack').addEventListener('click', () => panelPop(ctx));
  $('panelClose').addEventListener('click', () => panelClose(ctx));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !stack.length) return;
    if (!$('laneMenu').hidden || document.querySelector('dialog[open]')) return; // those close themselves first
    e.preventDefault();
    panelPop(ctx);
  });
  // crossing the breakpoint switches panel ↔ modal sheet
  matchMedia('(min-width: 1024px)').addEventListener('change', () => { if (stack.length) setModal(!desk()); });
}
