// Board view (R3): Backlog · Building · Review · Waiting · Done (24 h). Card = title first, id + lane + size quiet,
// live stage dot, train badge (cars of one train in a column are drawn as one linked group). Phone: segmented column picker.
// Tapping a card opens the card panel (panel.js). Redraws only on signature change and keeps focus on the same card.
import { esc } from '../../js/model.js';
import { boardColumns, firstColumn, cardLive, cardState, trainPosition, canPitchIdea, LANE_NAME, BOARD_LANE } from './logic.js';
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
let sig = '';
let picked = null; // phone column; null = pick on first render
const openFolds = new Set(); // 'older' | 'dropped'
let selected = null; // card open in the panel (aria-current + accent ring)

function laneLabel(t) {
  return t.lane && BOARD_LANE[t.lane] ? LANE_NAME[BOARD_LANE[t.lane]].replace(/^Lane /, '') : '';
}

function cardHTML(s, t) {
  const st = cardState(s, t);
  const live = cardLive(s, t.id);
  const tp = t.train ? trainPosition(s.board.tasks, t.id) : null;
  const lane = laneLabel(t);
  const word = live ? live.stage : st.word;
  const label = [`${t.id}: ${t.title}`, word, lane && `lane ${lane}`, t.size && `size ${t.size}`, tp && `train ${tp.train}, car ${tp.index} of ${tp.total}`].filter(Boolean).join(', ');
  return `<li class="bcard-wrap"${t.link ? ` data-link="${esc(t.link)}"` : ''}>
    <button type="button" class="bcard tone-${st.tone}" data-card="${esc(t.id)}"${t.train ? ` data-train="${esc(t.train)}"` : ''} aria-label="${esc(label)}">
      <span class="bcard__title">${esc(t.title || t.id)}</span>
      <span class="bcard__meta">
        <i class="sdot sdot--${live ? 'live' : st.tone}" aria-hidden="true"></i>
        <span class="bcard__word">${esc(word)}</span>
        <span class="mono bcard__id">${esc(t.id)}</span>${lane ? `<span>${esc(lane)}</span>` : ''}${t.size ? `<span>${esc(t.size)}</span>` : ''}
        ${tp && tp.total > 1 ? `<span class="tbadge">${icon('train', 14)}${esc(tp.train)} <span class="tbadge__n">${tp.index}/${tp.total}</span></span>` : ''}
      </span>
    </button></li>`;
}

function fold(s, key, title, list) {
  if (!list.length) return '';
  return `<details class="fold" data-fold="${key}"${openFolds.has(key) ? ' open' : ''}><summary>${icon('chevronRight', 14)}${esc(title)} <span class="fold__n">${list.length}</span></summary>
    <ul class="bcards">${list.map((t) => cardHTML(s, { ...t, link: null })).join('')}</ul></details>`;
}

/** Board header sentence: what needs you first, then what the team does. */
function summary(s, cols) {
  const n = (id) => cols.find((c) => c.id === id)?.cards.length || 0;
  const you = cols.find((c) => c.id === 'waiting')?.cards.filter((t) => t.status === 'waiting').length || 0;
  const fb = cols.find((c) => c.id === 'backlog')?.cards.filter((t) => t.status === 'changes').length || 0;
  const parts = [];
  if (you && !s.fullSend?.on) parts.push(`${you} wait${you === 1 ? 's' : ''} for you`);
  if (fb) parts.push(`${fb} with your feedback`);
  if (n('building') + n('review')) parts.push(`${n('building') + n('review')} at work`);
  if (n('done')) parts.push(`${n('done')} shipped today`);
  return parts.join(' · ') || `${n('backlog')} in the backlog`;
}

export function renderBoard(ctx) {
  const s = ctx.S;
  const { cols, dropped } = boardColumns(s);
  if (!picked || !cols.some((c) => c.id === picked)) picked = firstColumn(cols);
  $('boardIdea').hidden = !canPitchIdea(s); // no Product lane on this host → no silent fallback to lane A
  const tasks = s.board?.tasks || [];
  const next = JSON.stringify([tasks.map((t) => [t.id, t.status, t.rank, t.title, t.size, t.lane, t.train, t.after, t.updated]), s.lanes, s.stage, s.stageTask, !!s.fullSend?.on, picked, Math.floor((s.now || 0) / 600_000)]);
  if (next === sig) return false;
  sig = next;
  $('boardStatus').textContent = summary(s, cols);
  const root = $('boardCols');
  const active = document.activeElement;
  const focusCard = root.contains(active) ? active.closest('[data-card]')?.dataset.card : null;
  const focusTab = $('boardSeg').contains(active) ? active.dataset.col : null;
  $('boardSeg').innerHTML = cols.map((c) => `<button type="button" role="tab" class="seg__btn" id="tab-${c.id}" data-col="${c.id}" aria-controls="col-${c.id}" aria-selected="${c.id === picked}" tabindex="${c.id === picked ? 0 : -1}">${esc(c.title)}${c.total ? `<span class="seg__n">${c.total}</span>` : ''}</button>`).join('');
  root.innerHTML = cols.map((c) => `
    <section class="col${c.id === picked ? ' is-picked' : ''}" id="col-${c.id}" data-col="${c.id}" role="tabpanel" aria-labelledby="colh-${c.id}">
      <h2 class="col__head" id="colh-${c.id}">${esc(c.title)}<span class="col__n">${c.total || ''}</span>${c.hint ? `<small>${esc(c.hint)}</small>` : ''}</h2>
      ${c.cards.length ? `<ul class="bcards">${c.cards.map((t) => cardHTML(s, t)).join('')}</ul>` : `<p class="col__empty">${c.id === 'done' ? 'Nothing shipped in the last 24 h' : 'Nothing here'}</p>`}
      ${c.id === 'done' ? fold(s, 'older', 'Older', c.older) + fold(s, 'dropped', 'Dropped', dropped) : ''}
    </section>`).join('');
  if (focusCard) root.querySelector(`[data-card="${CSS.escape(focusCard)}"]`)?.focus({ preventScroll: true });
  if (focusTab) $('boardSeg').querySelector(`[data-col="${focusTab}"]`)?.focus();
  showPicked();
  markSelected(selected);
  return true;
}

/**
 * Mark the card open in the panel (aria-current + ring). `scroll`: bring it into view inside the board scroller —
 * on desktop the 420 px panel narrows the board and the card's column can sit off-screen (horizontal scroll).
 */
export function markSelected(id, { scroll = false } = {}) {
  selected = id || null;
  const root = $('boardCols');
  for (const el of root.querySelectorAll('.bcard[aria-current]')) el.removeAttribute('aria-current');
  if (!selected) return;
  const el = root.querySelector(`.bcard[data-card="${CSS.escape(selected)}"]`);
  if (!el) return;
  el.setAttribute('aria-current', 'true');
  if (!scroll || !matchMedia('(min-width: 1024px)').matches) return;
  // after the panel's grid column has laid out
  requestAnimationFrame(() => {
    if (el.isConnected && el.offsetParent !== null) el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
}

/** Phone: keep the picked segment in view (5 segments can overflow a narrow screen). */
function showPicked() {
  const seg = $('boardSeg');
  const b = seg.querySelector('[aria-selected="true"]');
  if (!b || !seg.clientWidth) return;
  const l = b.offsetLeft - seg.offsetLeft;
  if (l < seg.scrollLeft || l + b.offsetWidth > seg.scrollLeft + seg.clientWidth) seg.scrollLeft = l - 8;
}

function pick(col, { focus = false } = {}) {
  picked = col;
  for (const b of $('boardSeg').querySelectorAll('[role="tab"]')) {
    const on = b.dataset.col === col;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    if (on && focus) b.focus();
  }
  for (const c of $('boardCols').querySelectorAll('.col')) c.classList.toggle('is-picked', c.dataset.col === col);
  showPicked();
  $('boardScroll').scrollTop = 0;
  sig = ''; // the next state push keeps the pick
}

export function initBoard(ctx) {
  const seg = $('boardSeg');
  seg.addEventListener('click', (e) => { const b = e.target.closest('[data-col]'); if (b) pick(b.dataset.col); });
  seg.addEventListener('keydown', (e) => {
    const tabs = [...seg.querySelectorAll('[role="tab"]')];
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    pick(tabs[(to + tabs.length) % tabs.length].dataset.col, { focus: true });
  });
  const cols = $('boardCols');
  cols.addEventListener('toggle', (e) => {
    const k = e.target.dataset?.fold;
    if (!k) return;
    if (e.target.open) openFolds.add(k); else openFolds.delete(k);
  }, true);
  // hover/focus a train car → its whole train lights up (cars may sit in different columns)
  const hl = (train) => { for (const el of cols.querySelectorAll('.bcard.is-train')) el.classList.remove('is-train'); if (train) for (const el of cols.querySelectorAll(`.bcard[data-train="${CSS.escape(train)}"]`)) el.classList.add('is-train'); };
  cols.addEventListener('pointerover', (e) => hl(e.target.closest('.bcard')?.dataset.train || null));
  cols.addEventListener('pointerleave', () => hl(null));
  cols.addEventListener('focusin', (e) => hl(e.target.closest('.bcard')?.dataset.train || null));
  cols.addEventListener('focusout', () => hl(null));
  $('boardIdea').addEventListener('click', () => ctx.setLane('product', { focus: true, composer: true }));
}
