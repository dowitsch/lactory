// Console v2 R8b — "How a card travels": walkthrough over the Factory map (DOM side; steps live in tour-logic.js).
// State is module-scope so it survives map.js re-renders: map.js calls tourApply(root) after every innerHTML write.
import { esc } from '../../js/model.js';
import { visibleSteps, stepAt, stepLabel } from './tour-logic.js';
import { panelOpen } from './panel.js';

let st = null; // { root, steps, i, cap, ids }
let watch = 0; // interval id: ends the tour when the map is hidden

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const isTyping = (t) => t instanceof Element && (t.closest('input, textarea, select') || t.isContentEditable);

function capHTML() {
  return `<button type="button" class="tour__close" aria-label="Close walkthrough"><span aria-hidden="true">✕</span></button>
<p class="tour__label"></p>
<h2 class="tour__title" id="tour-title"></h2>
<p class="tour__text"></p>
<div class="tour__row">
  <button type="button" class="tour__btn tour__back">Back</button>
  <span class="tour__dots" aria-hidden="true"></span>
  <button type="button" class="tour__btn tour__btn--primary tour__next">Next</button>
</div>`;
}

function paintCaption() {
  const { cap, steps, i } = st;
  const s = stepAt(i, steps);
  const last = i >= steps.length - 1;
  cap.querySelector('.tour__label').textContent = stepLabel(i, steps.length);
  cap.querySelector('.tour__title').innerHTML = esc(s.title);
  cap.querySelector('.tour__text').innerHTML = esc(s.text);
  cap.querySelector('.tour__dots').innerHTML = steps.map((_, k) => `<span class="tour__dot${k === i ? ' is-on' : ''}"></span>`).join('');
  const back = cap.querySelector('.tour__back');
  back.disabled = i === 0;
  cap.querySelector('.tour__next').textContent = last ? 'Done' : 'Next';
}

function paintMap(scroll) {
  const fmap = st.root.querySelector('.fmap');
  if (!fmap) return;
  fmap.classList.add('is-touring');
  const on = new Set(stepAt(st.i, st.steps).units);
  let first = null;
  fmap.querySelectorAll('.fmap__unit').forEach((u) => {
    const hit = on.has(u.dataset.unit);
    u.classList.toggle('is-tour-on', hit);
    if (hit && !first) first = u;
  });
  padScroller();
  if (scroll && first) centreAbove(first);
}

/** The caption is fixed over the map: pad the scroller so the last units can scroll clear of it. */
function padScroller() {
  const { root, cap } = st;
  root.style.paddingBottom = `${cap.offsetHeight + 16}px`;
}

/** Scroll `unit` to the middle of the scroller area that is not covered by the caption. */
function centreAbove(unit) {
  const { root, cap } = st;
  const sr = root.getBoundingClientRect();
  const ur = unit.getBoundingClientRect();
  const capTop = cap.getBoundingClientRect().top;
  const visible = Math.max(0, Math.min(sr.bottom, capTop) - sr.top);
  const unitTop = ur.top - sr.top + root.scrollTop;
  const top = Math.max(0, unitTop - (visible - ur.height) / 2);
  root.scrollTo({ top, behavior: reduced() ? 'auto' : 'smooth' });
}

function onResize() { if (st) padScroller(); }

function go(i) {
  if (!st) return;
  if (i >= st.steps.length) { tourEnd(); return; }
  st.i = Math.max(0, i);
  paintCaption();
  paintMap(true);
  const next = st.cap.querySelector('.tour__next');
  if (document.activeElement?.disabled) next.focus();
}

function onKey(e) {
  if (!st) return;
  // A panel or palette on top owns the keys (one Esc closes one layer).
  if (e.defaultPrevented || panelOpen() || document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') { e.preventDefault(); tourEnd(); return; }
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  if (isTyping(e.target) || e.altKey || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  go(st.i + (e.key === 'ArrowRight' ? 1 : -1));
}

/** Start the walkthrough over the map in `root`. Focus returns to the start button (re-queried by class) on close. */
export function tourStart(root) {
  tourEnd(false);
  const ids = [...root.querySelectorAll('[data-unit]')].map((u) => u.dataset.unit);
  const steps = visibleSteps(ids);
  if (!steps.length) return;
  const cap = document.createElement('div');
  cap.className = 'tour';
  cap.setAttribute('role', 'dialog');
  cap.setAttribute('aria-modal', 'false');
  cap.setAttribute('aria-labelledby', 'tour-title');
  cap.innerHTML = capHTML();
  cap.addEventListener('click', (e) => {
    if (e.target.closest('.tour__close')) tourEnd();
    else if (e.target.closest('.tour__next')) go(st.i + 1);
    else if (e.target.closest('.tour__back')) go(st.i - 1);
  });
  document.body.appendChild(cap);
  document.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);
  st = { root, steps, i: 0, cap };
  go(0);
  cap.querySelector('.tour__next').focus({ preventScroll: true });
  watch = setInterval(() => { if (st && st.root.offsetParent === null) tourEnd(false); }, 500);
}

/** Re-apply highlight classes after map.js rewrote innerHTML; ends the tour if the map is no longer visible. */
export function tourApply(root) {
  if (!st || st.root !== root) return;
  if (root.offsetParent === null) { tourEnd(false); return; }
  paintMap(false);
}

/** End the walkthrough. `refocus` (default true) returns focus to the start button. */
export function tourEnd(refocus = true) {
  if (!st) return;
  const { root, cap } = st;
  st = null;
  clearInterval(watch);
  document.removeEventListener('keydown', onKey);
  window.removeEventListener('resize', onResize);
  cap.remove();
  root.style.paddingBottom = '';
  root.querySelector('.fmap')?.classList.remove('is-touring');
  root.querySelectorAll('.is-tour-on').forEach((u) => u.classList.remove('is-tour-on'));
  if (refocus) root.querySelector('.fmap__tourbtn')?.focus({ preventScroll: true });
}
