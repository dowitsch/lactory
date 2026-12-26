// Pulse view: vital signs on top (R7d — the four DX Core 4 pillars from /api/janitor dx4, tap = metrics in place), then Live now (R7b — session strip, crew, machine activity + floor log; v1 ⚙ stats parity), pipeline strip per lane (R4b, from /api/state — the app's SSE store, no extra polling), then from GET /api/janitor
// the KPI strip (R4a), the ship timeline (R4b) and spend per agent. Janitor data is fetched on view open, then at most every
// 60 s while the view is visible (the server caches 60 s too). Window 6 h / 24 h / 7 d. No dx4 (older janitor) → the R4a KPI strip instead of the vitals.
// Panels: 'pulse' (one KPI in depth), 'shipslot' (the ships of one timeline column), 'ship' (one ship's step waterfall).
import { esc, clock } from '../../js/model.js';
import { getJanitor } from './api.js';
import {
  pulseTiles, formatKpi, agentBars, pulseEmpty, kpiList, sparkPoints, PULSE_KPIS, PULSE_WINDOWS,
  pipelineRows, shipTimeline, shipSlots, slotTicks, slotLabel, shipSummary, shipWaterfall, shipTone, shipKey,
  liveStrip, liveCrew, liveActivity, floorLog, pulseVitals, winLabel,
} from './pulse-logic.js';
import { registerPanel, refreshPanel, panelTop, panelPush } from './panel.js';
import { duration } from './logic.js';
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
const REFRESH_MS = 60_000;
let hours = 24;
let st = { state: 'idle', data: null, at: 0, hours: 24 }; // idle | loading | ready | error
let seq = 0;
let lastTry = { at: 0, hours: 0 }; // failed loads also wait 60 s (no refetch on every SSE render)
let sig = '';
let pipeSig = '';
let wide = true; // timeline has room for 12/14 columns of ≥ 44 px (else 6/7)
const PANEL_KINDS = new Set(['pulse', 'shipslot', 'ship']);
let openPillar = null; // the vital-sign tile whose metrics are expanded (one at a time)

function load(ctx, { force = false } = {}) {
  if (st.state === 'loading' && st.hours === hours) return;
  if (!force && document.hidden) return;
  if (!force && st.data && st.hours === hours && Date.now() - st.at < REFRESH_MS) return;
  if (!force && lastTry.hours === hours && Date.now() - lastTry.at < REFRESH_MS) return;
  lastTry = { at: Date.now(), hours };
  const my = ++seq;
  const want = hours;
  st = { ...st, state: st.data && st.hours === want ? 'ready' : 'loading', hours: want };
  if (st.state === 'loading') st.data = null;
  draw(ctx);
  getJanitor(want).then((j) => {
    if (my !== seq) return; // window switched meanwhile
    st = j ? { state: 'ready', data: j, at: Date.now(), hours: want } : { state: st.data ? 'ready' : 'error', data: st.data, at: st.data ? st.at : 0, hours: want, stale: !!st.data };
    draw(ctx);
    if (PANEL_KINDS.has(panelTop()?.kind)) refreshPanel(ctx);
  });
}

/** Inline SVG sparkline (decorative: the tile's text carries the numbers). Shared with the Janitor view. */
export function spark(series, { w = 120, h = 28, big = false, cls = '' } = {}) {
  if (!series) return `<span class="kpi__nospark">no trend data</span>`;
  const p = sparkPoints(series, { w, h, pad: big ? 4 : 2 });
  if (!p.segments.length) return `<span class="kpi__nospark">no data in this window</span>`;
  const lines = p.segments.map((s) => (s.includes(' ') ? `<polyline points="${s}"/>` : `<circle cx="${s.split(',')[0]}" cy="${s.split(',')[1]}" r="1.5" class="spark__pt"/>`)).join('');
  const dot = p.last ? `<circle cx="${p.last[0]}" cy="${p.last[1]}" r="${big ? 3.5 : 2.5}" class="spark__dot"/>` : '';
  return `<svg class="spark${big ? ' spark--big' : ''}${cls ? ` ${cls}` : ''}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true" focusable="false"><line x1="0" x2="${w}" y1="${h - 0.5}" y2="${h - 0.5}" class="spark__base"/>${lines}${dot}</svg>`;
}

function deltaHTML(t) {
  if (!t.delta) return `<span class="kpi__delta kpi__delta--none">${t.prev === null ? 'no previous data' : 'no comparison'}</span>`;
  const d = t.delta;
  return `<span class="kpi__delta kpi__delta--${d.tone}">${d.dir === 'flat' ? 'no change' : `${esc(d.text)} <span class="kpi__word">${d.word}</span>`}</span>`;
}

function tileHTML(t) {
  const label = `${t.label}: ${t.value}${t.delta ? `, ${t.delta.dir === 'flat' ? 'no change' : `${t.delta.text.replace(/[▲▼] /, t.delta.dir === 'up' ? 'up ' : 'down ')}, ${t.delta.word}`}` : ''} vs the previous window (${t.prevText}). Show details`;
  return `<li><button type="button" class="kpi" data-kpi="${t.key}" aria-label="${esc(label)}">
    <span class="kpi__label">${esc(t.label)}</span>
    <span class="kpi__value">${esc(t.value)}</span>
    ${deltaHTML(t)}
    ${spark(t.series)}
  </button></li>`;
}

function barsHTML(j) {
  const bars = agentBars(j.agents || []);
  if (!bars.length) return `<p class="pulse__quiet">No agent spend in this window.</p>`;
  return `<ol class="bars">${bars.map((b) => `<li class="bar">
    <span class="bar__name">${esc(b.agent)}</span><span class="bar__usd">$${b.usd >= 10 ? Math.round(b.usd) : b.usd.toFixed(2)}</span>
    <span class="bar__track" aria-hidden="true"><span class="bar__fill" style="width:${b.pct}%"></span></span></li>`).join('')}</ol>`;
}

// ---------- R4b: pipeline strip ----------
function segsHTML(r) {
  return `<span class="psegs" aria-hidden="true">${r.segments.map((x) => `<span class="pseg pseg--${x.state}" title="${esc(x.label)}">${x.state === 'now' ? '<i class="pseg__dot"></i>' : ''}</span>`).join('')}</span>`;
}

function pipeRowHTML(r) {
  if (!r.card) {
    return `<li class="pipe__row pipe__row--idle"><span class="sr-only">${esc(r.aria)}</span>
      <span class="pipe__lane" aria-hidden="true">${esc(r.name)}</span><span class="pipe__idle" aria-hidden="true">${esc(r.word === 'working' ? 'working · no card' : r.word)}</span></li>`;
  }
  const cur = r.segments.findIndex((x) => x.state === 'now' || x.state === 'wait');
  const tone = cur >= 0 ? r.segments[cur].state : r.now === 'Shipped' ? 'done' : 'todo';
  return `<li class="pipe__row"><span class="sr-only">${esc(r.aria)}</span>
    <span class="pipe__lane" aria-hidden="true">${esc(r.name)}</span>
    <span class="pipe__card"><button type="button" class="pipe__id mono" data-card="${esc(r.card.id)}" aria-label="${esc(`Open ${r.card.id}: ${r.card.title}`)}">${esc(r.card.id)}</button><span class="pipe__title" aria-hidden="true">${esc(r.card.title)}</span></span>
    <span class="pipe__stage" aria-hidden="true">${segsHTML(r)}<span class="pipe__now pipe__now--${tone}">${esc(r.now || 'Not started')}${cur >= 0 ? ` <span class="pipe__step">${cur + 1}/${r.segments.length}</span>` : ''}</span></span></li>`;
}

function pipeHTML(ctx) {
  if (!ctx.S) return `<div aria-busy="true" aria-label="Loading lanes">${'<span class="skel skel--pipe"></span>'.repeat(3)}</div>`;
  const rows = pipelineRows(ctx.S);
  if (!rows.length) return '<p class="pulse__quiet">No lanes run on this host.</p>';
  const off = ctx.everConnected && !ctx.connected ? '<p class="pulse__quiet" role="status">Live updates paused · reconnecting…</p>' : '';
  return `${off}<ol class="pipe">${rows.map(pipeRowHTML).join('')}</ol>`;
}

function drawPipe(ctx) {
  const box = $('pulsePipe');
  if (!box) return;
  const next = JSON.stringify([!!ctx.S, ctx.everConnected && !ctx.connected, pipelineRows(ctx.S)]);
  if (next === pipeSig) return;
  pipeSig = next;
  const list = box.querySelector('[data-pipe]');
  const a = document.activeElement;
  const keep = list.contains(a) && a.dataset.card ? `[data-card="${CSS.escape(a.dataset.card)}"]` : null;
  list.innerHTML = pipeHTML(ctx);
  if (keep) list.querySelector(keep)?.focus({ preventScroll: true });
}

// ---------- R7b: Live now (from the SSE state; parts re-render by signature, <details> stay as they are) ----------
let liveSig = { strip: '', crew: '', act: '' };

function face(ctx, name, status) {
  let svg = '';
  if (ctx.portraitSVG) { try { svg = ctx.portraitSVG(name, { size: 32, status }); } catch { svg = ''; } }
  return `<span class="live__face" aria-hidden="true">${svg || esc(String(name || '?')[0].toUpperCase())}</span>`;
}

function stripHTML(x) {
  if (!x) return `<div aria-busy="true" aria-label="Loading session">${'<span class="skel skel--line"></span>'.repeat(2)}</div>`;
  const cells = x.cells.map((c) => `<li class="live__cell"><b class="live__v">${esc(c.value)}</b><span class="live__l">${esc(c.label)}</span></li>`).join('');
  const trend = x.series
    ? `${spark(x.series, { w: 120, h: 28, cls: 'live__spark' })}<span class="live__l">last hour · peak ${esc(x.peak)}/min</span>`
    : '<span class="live__l">no tokens in the last hour</span>';
  return `<ul class="live__strip">${cells}<li class="live__cell live__cell--rate"><b class="live__v">${esc(x.rate)}</b><span class="live__l">tok/min</span>${trend}</li></ul>`;
}

function drawLive(ctx) {
  const box = $('pulseLive');
  if (!box) return;
  const S = ctx.S;
  const strip = liveStrip(S);
  const sStrip = JSON.stringify(strip);
  if (sStrip !== liveSig.strip) { liveSig.strip = sStrip; box.querySelector('[data-live-strip]').innerHTML = stripHTML(strip); }

  const crew = liveCrew(S);
  const sCrew = JSON.stringify([crew, !!ctx.portraitSVG]);
  if (sCrew !== liveSig.crew) {
    liveSig.crew = sCrew;
    box.querySelector('[data-crew-sub]').textContent = crew ? `${crew.shift} · ${crew.active} on the job` : 'loading…';
    box.querySelector('[data-crew-busy]').innerHTML = !crew ? '<span class="skel skel--line"></span>'
      : crew.busy.length ? `<ul class="live__rows">${crew.busy.map((a) => `<li class="live__agent">${face(ctx, a.name, a.status)}
          <span class="live__who"><span class="live__name">${esc(a.name)}${a.instances > 1 ? ` <span class="live__x">×${a.instances}</span>` : ''}</span>
          <span class="live__detail" title="${esc(a.detail)}">${esc(a.detail)}</span></span>
          <span class="live__meta">${esc(a.meta)}</span></li>`).join('')}</ul>`
        : '<p class="live__quiet">Everyone is idle.</p>';
    const idle = crew?.idle || [];
    box.querySelector('[data-idle-sum]').textContent = `Idle · ${idle.length}`;
    box.querySelector('[data-idle]').innerHTML = idle.length
      ? `<ul class="live__rows live__rows--idle">${idle.map((a) => `<li class="live__idle"><span class="live__name">${esc(a.name)}</span><span class="live__role">${esc(a.role || a.meta)}</span></li>`).join('')}</ul>`
      : '<p class="live__quiet">Nobody on the bench.</p>';
  }

  const act = liveActivity(S);
  const pa = floorLog(S);
  const sAct = JSON.stringify([act, pa]);
  if (sAct !== liveSig.act) {
    liveSig.act = sAct;
    box.querySelector('[data-act-sum]').textContent = !act ? 'Activity · loading…' : act.last ? `Activity · last event ${act.last} ago` : 'Activity · nothing yet';
    box.querySelector('[data-act]').innerHTML = act?.items.length
      ? `<ol class="live__log">${act.items.map((e) => `<li>${Number.isFinite(e.ts) ? `<time class="live__t" datetime="${esc(new Date(e.ts).toISOString())}">${esc(clock(e.ts))}</time>` : '<span class="live__t"></span>'}<span class="live__lane">${esc(e.lane)}</span><span class="live__line"><b>${esc(e.agent)}</b> ${esc(e.text)}</span></li>`).join('')}</ol>`
      : '<p class="live__quiet">Nothing yet.</p>';
    box.querySelector('[data-pa]').innerHTML = pa.length
      ? `<ol class="live__log live__log--pa">${pa.map((e) => `<li><span class="live__line"><b>${esc(e.agent)}</b> ${esc(e.text)}</span></li>`).join('')}</ol>`
      : '<p class="live__quiet">Quiet on the floor.</p>';
  }
}

const LIVE_SHELL = `<section class="live" id="pulseLive" aria-labelledby="pulse-live">
  <h2 class="pulse__h" id="pulse-live">Live now</h2>
  <div data-live-strip></div>
  <div class="live__cards">
    <section class="live__card" aria-labelledby="live-crew">
      <h3 class="live__h" id="live-crew">Crew <span class="live__sub" data-crew-sub></span></h3>
      <div data-crew-busy></div>
      <details class="live__fold"><summary class="live__sum" data-idle-sum>Idle</summary><div class="live__inner" data-idle></div></details>
    </section>
    <section class="live__card" aria-label="Machine activity and floor log">
      <details class="live__fold"><summary class="live__sum" data-act-sum>Activity</summary><div class="live__inner" data-act></div></details>
      <details class="live__fold"><summary class="live__sum">Floor log</summary><div class="live__inner" data-pa></div></details>
    </section>
  </div>
</section>`;

// ---------- R4b: ship timeline ----------
const slotFmt = (h) => (h >= 168 ? (t) => `${new Date(t).toLocaleDateString([], { weekday: 'short' })} ${clock(t)}` : clock);
const slotId = (g) => `${st.hours}:${g.from}:${g.to}`;

function timeline(j) {
  return shipTimeline(j.ships || [], { now: j.generatedAt || st.at || Date.now(), hours: st.hours, slots: shipSlots(st.hours, !wide) });
}

function shipsHTML(j) {
  const tl = timeline(j);
  const inWin = tl.slots.flatMap((g) => g.ships);
  const head = '<h2 class="pulse__h" id="pulse-ships">Ships</h2>';
  if (!inWin.length) return `<section class="pulse__sec" aria-labelledby="pulse-ships">${head}<p class="pulse__quiet">No ship attempts in the ${winLabel(st.hours)}.</p></section>`;
  const n = tl.slots.length;
  const H = 64;
  const ticks = tl.slots.map((g) => slotTicks(g, tl.max, { h: H }).map((t) => `<rect x="${g.i * 10 + 3}" y="${t.y}" width="4" height="${t.h}" class="tk--${t.tone}"/>`).join('')).join('');
  const fmt = slotFmt(st.hours);
  const hits = tl.slots.map((g) => (g.ships.length
    ? `<button type="button" class="tl__hit" data-slot="${esc(slotId(g))}" title="${esc(slotLabel(g, fmt))}" aria-label="${esc(`${slotLabel(g, fmt)}. Show ${g.ships.length === 1 ? 'ship steps' : 'ships'}`)}"></button>`
    : '<span aria-hidden="true"></span>')).join('');
  const mid = tl.slots[Math.floor(n / 2)].from;
  const sum = shipSummary(inWin);
  const legend = [['ok', 'shipped'], ['flake', 'flaky'], ['fail', 'failed']].map(([k, w]) => `<span><i class="tick tick--${k}" aria-hidden="true"></i>${w}</span>`).join('');
  return `<section class="pulse__sec pulse__sec--wide" aria-labelledby="pulse-ships">${head}
    <div class="tl">
      <svg class="tl__svg" viewBox="0 0 ${n * 10} ${H}" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <line x1="0" x2="${n * 10}" y1="${H - 0.5}" y2="${H - 0.5}" class="tl__base"/>${ticks}</svg>
      <div class="tl__hits" style="grid-template-columns:repeat(${n},minmax(0,1fr))">${hits}</div>
    </div>
    <div class="tl__axis" aria-hidden="true"><span>${esc(fmt(tl.start))}</span><span>${esc(fmt(mid))}</span><span>now</span></div>
    <p class="tl__sum">${esc(sum.text)}</p>
    <p class="tl__legend" aria-hidden="true">${legend}</p>
  </section>`;
}

// ---------- R7d: vital signs ----------
// Visible change text (arrow + "was 56 · worse") so the verdict never rides on colour alone; the aria-label carries the same.
const changeHTML = (m, cls) => (m.change ? `<span class="${cls} vital__arrow--${m.tone}" aria-hidden="true">${m.arrow ? `${m.arrow} ` : ''}${esc(m.change)}</span>` : `<span class="${cls}" aria-hidden="true"></span>`);

function vitalTileHTML(p, i) {
  const h = p.headline;
  const open = openPillar === p.id;
  const label = `${p.question} ${h.aria}. ${open ? 'Hide' : 'Show'} ${String(p.label ?? '').toLowerCase()} details`;
  return `<li class="vitals__tile" style="order:${i * 2}"><button type="button" class="kpi vital" data-pillar="${esc(p.id)}" aria-expanded="${open}"${open ? ' aria-controls="vitalMore"' : ''} aria-label="${esc(label)}">
    <span class="kpi__label vital__q">${esc(p.question)}</span>
    <span class="vital__num"><span class="kpi__value">${esc(h.value)}${h.suffix && h.value !== '—' ? `<span class="vital__unit">${esc(h.suffix)}</span>` : ''}</span></span>
    ${h.change ? changeHTML(h, 'vital__chg') : ''}
    <span class="vital__sub">${esc(h.label)}</span>
    ${p.series ? spark(p.series) : ''}
  </button></li>`;
}

function vitalRowHTML(m) {
  const inner = `<span class="vrow__l">${esc(m.label)}</span><span class="vrow__v">${esc(m.text)}</span>${changeHTML(m, 'vrow__c')}`;
  return m.drill
    ? `<li><button type="button" class="vrow vrow--btn" data-kpi="${esc(m.drill)}" aria-label="${esc(`${m.aria}. Show list`)}">${inner}${icon('chevronRight', 14)}</button></li>`
    : `<li class="vrow"><span class="sr-only">${esc(m.aria)}</span><span class="vrow__vis" aria-hidden="true">${inner}</span></li>`;
}

function vitalMoreHTML(p, i) {
  const head = p.headDrill
    ? `<li><button type="button" class="vrow vrow--btn" data-kpi="${esc(p.headDrill)}" aria-label="${esc(`${p.headline.label}: show list`)}"><span class="vrow__l">${esc(p.headline.label)}</span><span class="vrow__v vrow__v--quiet">list</span><span class="vrow__c" aria-hidden="true"></span>${icon('chevronRight', 14)}</button></li>`
    : '';
  return `<li class="vitals__more" id="vitalMore" data-half="${i < 2 ? 0 : 1}"><h3 class="sr-only">${esc(p.label)} details</h3>
    <ul class="vrows">${head}${p.metrics.map(vitalRowHTML).join('')}</ul></li>`;
}

function vitalsHTML() {
  if (st.state === 'error') return '';
  if (!st.data) {
    return `<div aria-busy="true" aria-label="Loading vital signs"><ul class="vitals">${'<li class="vitals__tile"><div class="kpi kpi--skel"><span class="skel skel--kl"></span><span class="skel skel--kv"></span><span class="skel skel--ks"></span></div></li>'.repeat(4)}</ul></div>`;
  }
  const vs = pulseVitals(st.data);
  if (!vs) return '';
  const oi = vs.findIndex((p) => p.id === openPillar);
  return `<section class="vitals-sec" aria-labelledby="pulse-vitals"><h2 class="sr-only" id="pulse-vitals">Vital signs · ${esc(winLabel(st.hours))}</h2>
    <ul class="vitals">${vs.map((p, i) => vitalTileHTML(p, i) + (i === oi ? vitalMoreHTML(p, i) : '')).join('')}</ul></section>`;
}

function bodyHTML() {
  if (st.state === 'error') {
    return `<div class="pulse__error" role="alert"><p><b>Pulse data unavailable</b></p><p class="pulse__quiet">The janitor stats did not load. The rest of the console still works.</p>
      <button type="button" class="btn pulse__retry" data-act="pulse-retry">${icon('refresh', 16)}Retry</button></div>`;
  }
  if (!st.data) {
    return `<div aria-busy="true" aria-label="Loading pulse"><div class="pulse__sec"><span class="skel skel--line"></span><span class="skel skel--tl"></span></div>
      <div class="pulse__sec"><span class="skel skel--line"></span>${'<span class="skel skel--bar"></span>'.repeat(4)}</div></div>`;
  }
  const j = st.data;
  const empty = pulseEmpty(j);
  const strip = pulseVitals(j) ? '' : `<h2 class="sr-only">Key numbers</h2><ul class="kpis">${pulseTiles(j).map(tileHTML).join('')}</ul>`; // fallback: no dx4
  return `${empty
    ? `<div class="pulse__empty"><p><b>No ships in this window</b></p><p class="pulse__quiet">Nothing shipped or tried to ship in the ${winLabel(hours)}.</p></div>`
    : `${strip}
      ${shipsHTML(j)}`}
    <section class="pulse__sec" aria-labelledby="pulse-spend">
      <h2 class="pulse__h" id="pulse-spend">Spend per agent</h2>
      ${barsHTML(j)}
    </section>`;
}

function statusText() {
  const w = winLabel(hours);
  if (st.state === 'ready' && st.data) return `${w[0].toUpperCase()}${w.slice(1)} · updated ${clock(st.data.generatedAt || st.at)}${st.stale ? ' · refresh failed' : ''}`;
  if (st.state === 'error') return 'Unavailable';
  return `${w[0].toUpperCase()}${w.slice(1)} · loading…`;
}

function draw(ctx) {
  if (ctx.view !== 'pulse') return;
  drawLive(ctx);
  drawPipe(ctx);
  const next = JSON.stringify([st.state, st.hours, hours, st.data?.generatedAt, st.at, st.stale, wide, openPillar]);
  for (const b of $('pulseWin').querySelectorAll('[data-hours]')) b.setAttribute('aria-pressed', String(Number(b.dataset.hours) === hours));
  $('pulseStatus').textContent = statusText();
  if (next === sig) return;
  sig = next;
  swap($('pulseVitals'), vitalsHTML());
  swap($('pulseData'), bodyHTML());
}

/** Re-draw a box and keep keyboard focus on the same control (by its data-* identity). */
function swap(box, html) {
  const a = document.activeElement;
  const d = box.contains(a) ? a.dataset : {};
  const keep = d.pillar ? `[data-pillar="${CSS.escape(d.pillar)}"]` : d.kpi ? `[data-kpi="${CSS.escape(d.kpi)}"]` : d.act ? `[data-act="${CSS.escape(d.act)}"]` : d.slot ? `[data-slot="${CSS.escape(d.slot)}"]` : null;
  box.innerHTML = html;
  if (keep) box.querySelector(keep)?.focus({ preventScroll: true });
}

/** Called on every main render while the Pulse view is shown. */
export function renderPulse(ctx) {
  load(ctx);
  draw(ctx);
}

// ---------- panel: one KPI in depth ----------
function panelBody(ctx, body, entry) {
  const def = PULSE_KPIS.find((d) => d.key === entry.id);
  const j = st.data;
  if (!def || !j) { body.innerHTML = `<div class="cp"><p class="cp__sentence">${st.state === 'loading' ? 'Loading…' : 'Pulse data unavailable.'}</p></div>`; return; }
  const t = pulseTiles(j).find((x) => x.key === entry.id);
  const list = kpiList(j, entry.id);
  const vals = (t.series || []).map((v, i) => [j.buckets?.[i], v]).filter(([, v]) => v !== null && v !== undefined);
  const lastVals = vals.slice(-6).reverse();
  const fmt = (v) => formatKpi(def.kind, v);
  const explain = {
    shipped: 'Cards merged and deployed in this window.',
    costPerCardUsd: 'Spend in this window divided by the cards shipped. The trend is the running value. Cards below are sorted by what they cost.',
    leadMinMedian: 'Median time from the first build to shipped. Slowest cards first.',
    shipFailRate: 'Share of ship attempts that failed (merge, tests, deploy or smoke).',
    reviewFirstPassPct: 'Share of reviewed cards whose first review passed. The janitor keeps no hourly trend for this one.',
  }[def.key];
  const item = (x) => `<li><button type="button" class="chip" data-card="${esc(x.id)}" aria-label="${esc(`${x.id}: ${x.title || ''}${x.value ? ` — ${x.value}` : ''}`)}"><span class="mono">${esc(x.id)}</span><span class="chip__t">${esc(x.title || '')}</span>${x.value ? `<span class="chip__v">${esc(x.value)}</span>` : ''}</button></li>`;
  body.innerHTML = `<div class="cp pk">
    <header class="cp__top">
      <p class="pk__value">${esc(t.value)}</p>
      <p class="cp__meta">${deltaHTML(t)}<span>previous window ${esc(t.prevText)}</span></p>
      <p class="cp__sentence">${esc(explain)}</p>
    </header>
    ${t.series ? `<section class="cp__sec" aria-labelledby="pk-trend"><h3 class="cp__h" id="pk-trend">Trend · ${winLabel(st.hours)}</h3>
      ${spark(t.series, { w: 360, h: 96, big: true })}
      ${lastVals.length ? `<dl class="pk__vals">${lastVals.map(([ts, v]) => `<div><dt>${esc(clock(ts))}</dt><dd>${esc(fmt(v))}</dd></div>`).join('')}</dl>` : ''}</section>` : ''}
    ${['shipped', 'costPerCardUsd', 'leadMinMedian', 'shipFailRate'].includes(def.key) ? `<section class="cp__sec" aria-labelledby="pk-list"><h3 class="cp__h" id="pk-list">${def.key === 'shipFailRate' ? 'Failed ships' : 'Cards'} <span class="cp__quiet">${list.length}</span></h3>
      ${list.length ? `<ul class="chips">${list.map(item).join('')}</ul>` : '<p class="cp__quiet">Nothing in this window.</p>'}</section>` : ''}
  </div>`;
}

// ---------- panels: one timeline column · one ship ----------
const taskTitle = (ctx, id) => (ctx.S?.board?.tasks || []).find((t) => t.id === id)?.title || '';
const findShip = (id) => (st.data?.ships || []).find((x) => shipKey(x) === id) || null;
const notHere = (body, what) => { body.innerHTML = `<div class="cp"><p class="cp__sentence">${st.state === 'loading' ? 'Loading…' : st.state === 'error' ? 'Pulse data unavailable.' : what}</p></div>`; };

function parseSlot(id) {
  const [h, from, to] = String(id).split(':').map(Number);
  return Number.isFinite(from) && Number.isFinite(to) ? { h, from, to } : null;
}
function slotShips(id) {
  const p = parseSlot(id);
  if (!p || !st.data) return null;
  return (st.data.ships || []).filter((x) => { const ts = Number.isFinite(x.endedAt) ? x.endedAt : x.startedAt; return ts >= p.from && ts < p.to; })
    .sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0));
}
const slotRange = (id) => { const p = parseSlot(id); if (!p) return ''; const f = slotFmt(p.h); return `${f(p.from)}–${f(p.to)}`; };

function shipSentence(w) {
  if (w.tone === 'fail') return `Failed at ${w.failed}`;
  return `${w.total ? `Shipped in ${duration(w.total)}` : 'Shipped'}${w.tone === 'flake' ? ' · needed a retry (flaky)' : ''}`;
}

function slotPanel(ctx, body, entry) {
  const list = slotShips(entry.id);
  if (!list || !list.length) { notHere(body, 'No ships in this slot any more.'); return; }
  const item = (x) => {
    const w = shipWaterfall(x);
    const what = w.tone === 'fail' ? `failed at ${w.failed}` : w.tone === 'flake' ? 'shipped · flaky' : 'shipped';
    return `<li><button type="button" class="chip" data-ship="${esc(shipKey(x))}" aria-label="${esc(`${x.task} ${taskTitle(ctx, x.task)} · ${what}${w.total ? ` · ${duration(w.total)}` : ''} · ended ${x.endedAt ? clock(x.endedAt) : 'running'}. Show steps`)}">
      <i class="tick tick--${shipTone(x)}" aria-hidden="true"></i><span class="mono">${esc(x.task)}</span><span class="chip__t">${esc(w.tone === 'fail' ? `Failed at ${w.failed}` : taskTitle(ctx, x.task))}</span><span class="chip__v">${esc(x.endedAt ? clock(x.endedAt) : 'running')}</span></button></li>`;
  };
  body.innerHTML = `<div class="cp">
    <header class="cp__top"><p class="cp__sentence">${esc(shipSummary(list).text)}</p></header>
    <section class="cp__sec" aria-labelledby="ss-list"><h3 class="cp__h" id="ss-list">Ships · ${esc(slotRange(entry.id))}</h3><ul class="chips">${list.map(item).join('')}</ul></section>
  </div>`;
}

function shipPanel(ctx, body, entry) {
  const x = findShip(entry.id);
  if (!x) { notHere(body, 'This ship is no longer in the window.'); return; }
  const w = shipWaterfall(x);
  const title = taskTitle(ctx, x.task);
  const row = (r) => {
    const ms = r.ms === null ? (r.state === 'skip' ? 'not run' : '—') : duration(r.ms);
    const flag = r.state === 'fail' ? '<span class="sr-only"> · failed</span>' : '';
    return `<li class="wf__row wf__row--${r.state}"><span class="wf__label">${esc(r.label)}${flag}</span>
      <span class="wf__track" aria-hidden="true">${r.width ? `<span class="wf__bar" style="left:${r.left}%;width:${r.width}%"></span>` : ''}</span>
      <span class="wf__ms">${esc(r.state === 'skip' && r.ms !== null ? `${ms} · skipped` : ms)}</span></li>`;
  };
  body.innerHTML = `<div class="cp sp">
    <header class="cp__top">
      <p class="sp__sentence sp--${w.tone}"><i class="tick tick--${w.tone}" aria-hidden="true"></i>${esc(shipSentence(w))}</p>
      <p class="cp__meta"><span>${esc(clock(x.startedAt))}–${esc(x.endedAt ? clock(x.endedAt) : 'running')}</span>${x.sha ? `<span class="mono">${esc(String(x.sha).slice(0, 8))}</span>` : ''}</p>
      ${w.reason ? `<p class="sp__reason">${esc(w.reason)}</p>` : ''}
    </header>
    <ul class="chips"><li><button type="button" class="chip" data-card="${esc(x.task)}" aria-label="${esc(`Open ${x.task}: ${title}`)}"><span class="mono">${esc(x.task)}</span><span class="chip__t">${esc(title || 'Open card')}</span></button></li></ul>
    <section class="cp__sec" aria-labelledby="sp-steps"><h3 class="cp__h" id="sp-steps">Steps <span class="cp__quiet">${esc(w.total ? `${duration(w.total)} total` : 'no timing recorded')}</span></h3>
      <ol class="wf">${w.rows.map(row).join('')}</ol></section>
  </div>`;
}

export function initPulse(ctx) {
  $('pulseBody').innerHTML = `<div class="pulse__vitals" id="pulseVitals"></div>${LIVE_SHELL}<section class="pulse__sec pulse__sec--wide" id="pulsePipe" aria-labelledby="pulse-pipe"><h2 class="pulse__h" id="pulse-pipe">Lanes now</h2><div data-pipe></div></section>
    <div class="pulse__data" id="pulseData"></div>`;
  $('pulseWin').innerHTML = PULSE_WINDOWS.map((w) => `<button type="button" class="win__btn" data-hours="${w.hours}" aria-pressed="${w.hours === hours}">${w.label}</button>`).join('');
  $('pulseWin').addEventListener('click', (e) => {
    const b = e.target.closest('[data-hours]');
    if (!b || Number(b.dataset.hours) === hours) return;
    hours = Number(b.dataset.hours);
    load(ctx);
    draw(ctx);
  });
  $('pulseBody').addEventListener('click', (e) => {
    const pil = e.target.closest('[data-pillar]');
    if (pil) { openPillar = openPillar === pil.dataset.pillar ? null : pil.dataset.pillar; draw(ctx); return; }
    const k = e.target.closest('[data-kpi]');
    if (k) { ctx.openPulse(k.dataset.kpi, k); return; }
    const slot = e.target.closest('[data-slot]');
    if (slot) {
      const list = slotShips(slot.dataset.slot) || [];
      if (list.length === 1) panelPush(ctx, { kind: 'ship', id: shipKey(list[0]) }, slot);
      else panelPush(ctx, { kind: 'shipslot', id: slot.dataset.slot }, slot);
      return;
    }
    if (e.target.closest('[data-act="pulse-retry"]')) load(ctx, { force: true });
  });
  $('pulseBody').addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !openPillar || !$('pulseVitals').contains(e.target)) return;
    e.stopPropagation();
    const id = openPillar;
    openPillar = null;
    draw(ctx);
    $('pulseVitals').querySelector(`[data-pillar="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  });
  // refresh at most every 60 s, only while the view is visible
  setInterval(() => { if (ctx.view === 'pulse' && !document.hidden) load(ctx); }, 15_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx.view === 'pulse') load(ctx); });
  registerPanel('pulse', {
    label: (c, e) => PULSE_KPIS.find((d) => d.key === e.id)?.label || 'Pulse',
    sig: () => JSON.stringify([st.state, st.hours, st.data?.generatedAt]),
    render: (c, body, e) => panelBody(c, body, e),
  });
  const dataSig = () => JSON.stringify([st.state, st.hours, st.data?.generatedAt]);
  registerPanel('shipslot', {
    label: (c, e, { rich } = {}) => (rich ? `Ships <span class="cp__quiet">· ${esc(slotRange(e.id))}</span>` : `Ships ${slotRange(e.id)}`),
    sig: dataSig,
    render: (c, body, e) => slotPanel(c, body, e),
  });
  registerPanel('ship', {
    label: (c, e, { rich } = {}) => { const t = String(e.id).split('@')[0]; return rich ? `<span class="mono">${esc(t)}</span> <span class="cp__quiet">· ship</span>` : `Ship ${t}`; },
    sig: (c, e) => JSON.stringify([dataSig(), taskTitle(c, String(e.id).split('@')[0])]),
    render: (c, body, e) => shipPanel(c, body, e),
  });
  $('panelBody').addEventListener('click', (e) => {
    if (panelTop()?.kind !== 'shipslot') return;
    const b = e.target.closest('[data-ship]');
    if (b) panelPush(ctx, { kind: 'ship', id: b.dataset.ship }, b);
  });
  // timeline columns: 12/14 when each is ≥ 44 px wide, else 6/7 (phone, narrow main next to the panel)
  const measure = () => {
    const el = $('pulseBody');
    const cs = getComputedStyle(el);
    const w = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    if (!(w > 0)) return;
    const next = w >= shipSlots(168, false) * 44; // content width; the 7 d view has the most columns
    if (next !== wide) { wide = next; draw(ctx); }
  };
  new ResizeObserver(measure).observe($('pulseBody'));
}
