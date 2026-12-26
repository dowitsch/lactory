// Console v2 R8b — Conversations graph: the Floor tab's "Talk" view. Leads (left) → agents (right), one curve per
// pair, thicker = more briefs in 24 h; a list of the same links underneath (keyboard / screen-reader path).
// Fetches GET /api/architecture only while the view is visible and the tab is not hidden, at most every 60 s
// (gated on the last ATTEMPT, rules/factory.md). Re-renders only when the signature changes; keeps focus.
import { esc } from '../../js/model.js';
import { getArchitecture } from './api.js';
import { talkModel, filterLinks, linkedNodes, talkStatus, shortName } from './talk-logic.js';
import { panelPush } from './panel.js';

const HOURS = 24;
const REFRESH_MS = 60_000;
const ROW = 48; // px per node row (3rem)
let st = { state: 'idle', data: null, at: 0, tried: 0 }; // idle | loading | ready | error
let selected = null;
let sig = '';
let rerender = null;
const bound = new WeakSet();

function load({ force = false } = {}) {
  const now = Date.now();
  if (st.state === 'loading' || (!force && document.hidden)) return;
  if (!force && now - st.tried < REFRESH_MS) return;
  st = { ...st, state: st.data ? 'ready' : 'loading', tried: now };
  const p = getArchitecture(HOURS, force ? { maxAgeMs: 0 } : undefined);
  if (force) rerender?.();
  p.then((j) => {
    st = j ? { state: 'ready', data: j, at: Date.now(), tried: st.tried } : { ...st, state: st.data ? 'ready' : 'error' };
    rerender?.();
  });
}

const pairId = (l) => `${l.from}→${l.to}`;

function nodeHTML(n, side, on) {
  const cls = `talk__node talk__node--${side}${n.tone ? ` talk__node--${n.tone}` : ''}${selected === n.id ? ' is-sel' : ''}${on && !on.has(n.id) ? ' is-dim' : ''}`;
  return `<li class="talk__row"><button type="button" class="${cls}" data-node="${esc(n.id)}" data-side="${side}" title="${esc(n.name)}"
    aria-pressed="${selected === n.id}" aria-label="${esc(`${n.name}, ${n.total} brief${n.total === 1 ? '' : 's'}`)}">
    <span class="talk__name">${esc(shortName(n.name))}</span><span class="talk__n">${n.total}</span></button></li>`;
}

function svgHTML(model, rows) {
  const H = rows * ROW;
  const li = new Map(model.leads.map((n, i) => [n.id, i * ROW + ROW / 2]));
  const ai = new Map(model.agents.map((n, i) => [n.id, i * ROW + ROW / 2]));
  const paths = model.links.map((l) => {
    const y1 = li.get(l.from);
    const y2 = ai.get(l.to);
    const d = `M0 ${y1} C50 ${y1} 50 ${y2} 100 ${y2}`;
    const st8 = !selected ? '' : l.from === selected || l.to === selected ? ' is-on' : ' is-off';
    return `<path class="talk__link talk__link--${l.tone}${st8}" d="${d}" stroke-width="${l.width}" vector-effect="non-scaling-stroke"/>`
      + `<path class="talk__hit" d="${d}" stroke-width="16" vector-effect="non-scaling-stroke" data-pair="${esc(pairId(l))}"/>`;
  }).join('');
  return `<svg class="talk__svg" viewBox="0 0 100 ${H}" preserveAspectRatio="none" style="height:${H}px" aria-hidden="true" focusable="false">${paths}</svg>`;
}

function listHTML(model) {
  const links = filterLinks(model.links, selected);
  const who = selected ? [...model.leads, ...model.agents].find((n) => n.id === selected)?.name : '';
  const head = `<header class="talk__lh"><h3 class="talk__h3" id="talk-briefs" tabindex="-1">Briefs${who ? ` <span class="talk__quiet">· ${esc(who)}</span>` : ''}</h3>
    ${selected ? '<button type="button" class="btn talk__all" data-talk-all>Show all</button>' : ''}</header>`;
  const row = (l) => `<li><button type="button" class="talk__item" data-pair="${esc(pairId(l))}"
    aria-label="${esc(`${l.fromName} to ${l.toName}, ${l.count} brief${l.count === 1 ? '' : 's'}${l.ago ? `, last ${l.ago}` : ''}. Open`)}">
    <span class="talk__itop"><span class="talk__pair">${esc(l.fromName)} → ${esc(l.toName)}</span><span class="talk__cnt">${l.count} brief${l.count === 1 ? '' : 's'}</span></span>
    ${l.last || l.ago ? `<span class="talk__ibot"><span class="talk__last">${esc(l.last)}</span>${l.ago ? `<span class="talk__ago">${esc(l.ago)}</span>` : ''}</span>` : ''}
    <span class="talk__bar talk__bar--${l.tone}" style="height:${l.width}px" aria-hidden="true"></span></button></li>`;
  return `<section class="talk__list" aria-labelledby="talk-briefs">${head}<ul class="talk__items">${links.map(row).join('')}</ul></section>`;
}

const intro = '<header class="talk__head"><h2 class="talk__h">Who briefed whom</h2><p class="talk__sub">Last 24 hours · thicker = more briefs</p></header>';

function html(model) {
  if (st.state === 'error' && !st.data) {
    return `<div class="talk">${intro}<div class="talk__msg" role="alert"><p>Conversations could not load</p><button type="button" class="btn talk__retry" data-talk-retry>Retry</button></div></div>`;
  }
  if (!st.data) {
    return `<div class="talk" aria-busy="true">${intro}<div class="talk__skel"><span class="sr-only">Loading…</span>${'<span class="skel talk__skrow"></span>'.repeat(4)}</div></div>`;
  }
  if (!model.links.length) return `<div class="talk">${intro}<p class="talk__msg" role="status">No briefs in the last 24 h.</p></div>`;
  const rows = Math.max(model.leads.length, model.agents.length);
  const on = selected ? linkedNodes(model.links, selected) : null;
  return `<div class="talk">${intro}
    <div class="talk__graph">
      <ul class="talk__col" aria-label="Leads">${model.leads.map((n) => nodeHTML(n, 'lead', on)).join('')}</ul>
      ${svgHTML(model, rows)}
      <ul class="talk__col" aria-label="Agents">${model.agents.map((n) => nodeHTML(n, 'agent', on)).join('')}</ul>
    </div>
    ${listHTML(model)}</div>`;
}

function focusSel(a) {
  if (!a) return null;
  if (a.dataset.node) return `[data-node="${CSS.escape(a.dataset.node)}"][data-side="${CSS.escape(a.dataset.side || '')}"]`;
  if (a.dataset.pair && a.tagName === 'BUTTON') return `button[data-pair="${CSS.escape(a.dataset.pair)}"]`;
  if (a.hasAttribute('data-talk-retry')) return '[data-talk-retry]';
  return null;
}

function draw(el, model, focusTo = undefined) {
  const next = JSON.stringify([st.state, !!st.data, model, selected]);
  if (next === sig && focusTo === undefined) return;
  sig = next;
  const a = document.activeElement;
  const keep = focusTo !== undefined ? focusTo : el.contains(a) ? focusSel(a) : null;
  el.innerHTML = html(model);
  if (keep) el.querySelector(keep)?.focus({ preventScroll: true });
}

function bind(ctx, el) {
  bound.add(el);
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-talk-retry]')) { load({ force: true }); return; }
    const model = talkModel(st.data, Date.now());
    if (e.target.closest('[data-talk-all]')) {
      const prev = selected;
      selected = null;
      draw(el, model, prev ? `[data-node="${CSS.escape(prev)}"]` : '#talk-briefs');
      return;
    }
    const node = e.target.closest('button[data-node]');
    if (node && el.contains(node)) {
      selected = selected === node.dataset.node ? null : node.dataset.node;
      draw(el, model, focusSel(node));
      return;
    }
    const pair = e.target.closest('[data-pair]');
    if (!pair || !el.contains(pair)) return;
    // a curve has no focus of its own: closing the panel returns focus to the same pair in the list
    const trigger = pair.tagName === 'BUTTON' ? pair : el.querySelector(`button[data-pair="${CSS.escape(pair.dataset.pair)}"]`);
    panelPush(ctx, { kind: 'pair', id: pair.dataset.pair }, trigger || undefined);
  });
}

/**
 * Render the Talk view into el; returns the header status sentence.
 * opts.refresh: called after a fetch finishes (re-runs the floor render, which calls back here).
 */
export function renderTalk(ctx, el, { refresh } = {}) {
  if (!bound.has(el)) bind(ctx, el);
  rerender = refresh || null;
  if (ctx.view === 'floor' && !el.hidden) load();
  const model = talkModel(st.data, Date.now());
  if (selected && !model.leads.some((n) => n.id === selected) && !model.agents.some((n) => n.id === selected)) selected = null;
  draw(el, model);
  if (st.state === 'error' && !st.data) return 'Conversations unavailable';
  if (!st.data) return 'Loading…';
  return talkStatus(model, HOURS);
}
