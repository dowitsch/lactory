// Console v2 R8a — Factory map: the Floor tab's default. Three zones from /api/state.architecture:
// loops · board pipeline · road to live. Re-renders only when the signature changes (1 s state ticks
// don't rebuild the DOM) and keeps focus on the same data-unit button. Tap a unit → panel kind 'unit'.
import { esc } from '../../js/model.js';
import { mapModel } from './map-logic.js';
import { icon } from './icons.js';
import { panelPush } from './panel.js';
import { tourStart, tourApply } from './tour.js';

let sig = '';
const bound = new WeakSet();

const dot = (c) => `<span class="fmap__dot fmap__dot--${c.tone}" aria-hidden="true"></span>`;
const top = (c, name = c.name) => `<span class="fmap__top">${dot(c)}<span class="fmap__name">${esc(name)}</span><span class="fmap__word fmap__word--${c.tone}">${esc(c.word)}</span></span>`;
const nowLine = (n) => (n ? `<span class="fmap__now">Now: ${n.cmd ? `<span class="mono">$ ${esc(n.text)}</span>` : esc(n.text)}</span>` : '');
const meta = (t) => (t ? `<span class="fmap__meta">${esc(t)}</span>` : '');
const unit = (c, cls, inner) => `<button type="button" class="fmap__unit ${cls}" data-unit="${esc(c.id)}">${inner}</button>`;

function loopHTML(c) {
  const rel = c.release ? `<span class="fmap__rel">Last release: ${esc(c.release)}</span>`
    : c.lastRun ? `<span class="fmap__rel">Last run ${esc(c.lastRun)}</span>` : '';
  return `<li>${unit(c, `fmap__unit--loop${c.ghost ? ' is-ghost' : ''}`, `${top(c)}${meta(c.cadence)}${nowLine(c.now)}${rel}`)}</li>`;
}

function kanbanHTML(k) {
  const chips = k.empty
    ? '<span class="fmap__line">Board empty</span>'
    : `<span class="fmap__chips">${k.chips.map((x) => `<span class="fmap__chip${x.n ? ' is-on' : ''}"><b>${x.n}</b> ${esc(x.key)}</span>`).join('')}</span>`;
  return unit(k, 'fmap__unit--kanban', `<span class="fmap__top"><span class="fmap__name">${esc(k.name)}</span></span>${chips}`);
}

function laneHTML(c) {
  const card = c.card || c.stage
    ? `<span class="fmap__line">${c.card ? `<span class="mono">${esc(c.card)}</span>` : ''}${c.card && c.stage ? ' · ' : ''}${esc(c.stage)}</span>` : '';
  return `<li>${unit(c, 'fmap__unit--lane', `${top(c)}${card}${nowLine(c.now)}`)}</li>`;
}

function intakeHTML(c) {
  return `<li>${unit(c, 'fmap__unit--intake', `${top(c)}${meta(c.role)}${c.line ? `<span class="fmap__line">${esc(c.line)}</span>` : ''}${nowLine(c.now)}`)}</li>`;
}

function shipHTML(s) {
  const extra = `${s.badge ? `<span class="fmap__badge">${esc(s.badge)}</span>` : ''}${s.queue > 0 ? `<span class="fmap__meta">${s.queue} in queue</span>` : ''}`;
  const line = s.card ? `Shipping <span class="mono">${esc(s.card)}</span>` : esc(s.line);
  return unit(s, 'fmap__unit--ship', `${top(s)}<span class="fmap__line">${line}</span>${extra ? `<span class="fmap__extras">${extra}</span>` : ''}`);
}

const step = (label, body) => `<li class="fmap__step"><h3 class="fmap__steph">${esc(label)}</h3>${body}</li>`;

function zoneHTML(z) {
  const head = `<header class="fmap__head"><h2 class="fmap__h" id="fmap-${esc(z.kind)}"><span class="fmap__icon" aria-hidden="true">${icon({ loops: 'loop', board: 'board', road: 'truck' }[z.kind] || 'grid', 20)}</span>${esc(z.label)}</h2>${z.purpose ? `<p class="fmap__purpose">${esc(z.purpose)}</p>` : ''}</header>`;
  let body = '';
  if (z.kind === 'loops') {
    body = z.cards.length ? `<ul class="fmap__list">${z.cards.map(loopHTML).join('')}</ul>` : '<p class="fmap__quiet">No loops run on this host.</p>';
  } else if (z.kind === 'board') {
    const steps = [];
    if (z.intake.length) steps.push(step('Intake', `<ul class="fmap__list fmap__list--row">${z.intake.map(intakeHTML).join('')}</ul>`));
    if (z.kanban) steps.push(step('Kanban', kanbanHTML(z.kanban)));
    if (z.lanes.length) steps.push(step('Lanes', `<ul class="fmap__list">${z.lanes.map(laneHTML).join('')}</ul>`));
    body = steps.length ? `<ol class="fmap__flow">${steps.join('')}</ol>` : '<p class="fmap__quiet">No board units.</p>';
  } else {
    const steps = [];
    if (z.ship) steps.push(step('Shipper', shipHTML(z.ship)));
    if (z.prod) steps.push(step('Production', unit(z.prod, 'fmap__unit--prod', top(z.prod))));
    body = steps.length ? `<ol class="fmap__flow">${steps.join('')}</ol>` : '<p class="fmap__quiet">No road to live reported.</p>';
  }
  return `<section class="fmap__zone fmap__zone--${esc(z.kind)}" aria-labelledby="fmap-${esc(z.kind)}">${head}${body}</section>`;
}

function html(ctx, model) {
  if (!ctx.S) return `<div class="fmap" aria-busy="true" aria-label="Loading the map">${'<span class="skel fmap__skel"></span>'.repeat(3)}</div>`;
  if (!model) return '<p class="fmap__msg" role="status">Map needs a newer console — try Pixel</p>';
  const tour = `<button type="button" class="fmap__tourbtn"><span class="fmap__tourglyph" aria-hidden="true">${icon('play', 14)}</span>How a card travels</button>`;
  return `<div class="fmap">${tour}${model.zones.map(zoneHTML).join('')}</div>`;
}

/** Render the map into el; returns the header status sentence. */
export function renderMap(ctx, el) {
  if (!bound.has(el)) {
    bound.add(el);
    el.addEventListener('click', (e) => {
      const t = e.target.closest('.fmap__tourbtn');
      if (t && el.contains(t)) { tourStart(el); return; }
      const b = e.target.closest('[data-unit]');
      if (b && el.contains(b)) panelPush(ctx, { kind: 'unit', id: b.dataset.unit }, b);
    });
  }
  const model = ctx.S ? mapModel(ctx.S.architecture, ctx.S.now || Date.now()) : null;
  const status = !ctx.S ? 'Loading…' : model ? model.status : 'Map unavailable';
  const next = JSON.stringify([!!ctx.S, model]);
  if (next !== sig) {
    sig = next;
    const a = document.activeElement;
    const keep = el.contains(a) && a.dataset.unit ? `[data-unit="${CSS.escape(a.dataset.unit)}"]` : null;
    el.innerHTML = html(ctx, model);
    if (keep) el.querySelector(keep)?.focus({ preventScroll: true });
  }
  tourApply(el);
  return status;
}
