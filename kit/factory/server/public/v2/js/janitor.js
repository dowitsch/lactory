// Janitor view (R5): health now + history, tunings (before → target → after + verdict), incidents (cause → fix → status),
// agents (cost, share, calls, context p50/p90/max, token trend) and the janitor's changes feed — all from GET /api/janitor
// (shared 60 s cache in api.js, so Pulse + Janitor never fetch twice). Fetched on view open, then at most every 60 s while
// the view is visible. Window 24 h / 7 d, kept in localStorage. Read-only.
// Panels: 'jcheck' (one health check's findings) · 'jagent' (one agent: cost chart, token breakdown, context).
import { esc, clock } from '../../js/model.js';
import { getJanitor } from './api.js';
import { PULSE_WINDOWS, winLabel } from './pulse-logic.js';
import { spark } from './pulse.js';
import {
  JANITOR_HOURS_KEY, janitorHours, healthSummary, healthHistory, historyFit, checkLabel, healthSentence, tuningRows, sortIncidents,
  agentRows, tokenBreakdown, seriesSummary, changeRows, usd, kfmt, CHANGES_FIRST, AGENTS_FIRST,
} from './janitor-logic.js';
import { registerPanel, refreshPanel, panelTop, panelPush } from './panel.js';
import { duration, agoText } from './logic.js';
import { linkifyIds } from './links.js';
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
const REFRESH_MS = 60_000;
const PANEL_KINDS = new Set(['jcheck', 'jagent']);
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
let hours = janitorHours(store.get(JANITOR_HOURS_KEY));
let st = { state: 'idle', data: null, at: 0, hours }; // idle | loading | ready | error
let seq = 0;
let lastTry = { at: 0, hours: 0 }; // failed loads also wait 60 s (render runs on every SSE tick)
let sig = '';
let fit = 12; // history slots that fit the strip
let showAllChanges = false;
let showAllAgents = false;
let measure = null; // set in initJanitor

const cap = (s) => `${s[0].toUpperCase()}${s.slice(1)}`;
/** Clock for 24 h, weekday + clock for 7 d. */
const tfmt = (t) => (st.hours >= 168 ? `${new Date(t).toLocaleDateString([], { weekday: 'short' })} ${clock(t)}` : clock(t));
const bucketWord = (j) => { const m = j?.bucketMinutes || 60; return m === 60 ? 'hour' : duration(m * 60_000); };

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
    st = j ? { state: 'ready', data: j, at: j.generatedAt || Date.now(), hours: want } : { state: st.data ? 'ready' : 'error', data: st.data, at: st.data ? st.at : 0, hours: want, stale: !!st.data };
    draw(ctx);
    if (PANEL_KINDS.has(panelTop()?.kind)) refreshPanel(ctx);
  });
}

// ---------- a. health ----------
const dot = (tone) => `<i class="jdot jdot--${tone}" aria-hidden="true"></i>`;
const lineLi = (l) => `<li class="jline jline--${l.level}">${dot(l.level)}<span>${esc(l.text)}</span></li>`;

function healthHTML(j) {
  const h = healthSummary(j.health, Date.now());
  const head = '<h2 class="pulse__h" id="jn-health">Health</h2>';
  if (h.tone === 'none') return `<section class="jn__sec jn__sec--health" aria-labelledby="jn-health">${head}<p class="pulse__quiet">No health check yet.</p></section>`;
  const loud = h.lines.filter((l) => l.level !== 'ok');
  const ok = h.lines.filter((l) => l.level === 'ok');
  // every check is drawn; applyFit() hides the oldest ones that do not fit (in place, so focus + panel triggers survive resizes)
  const all = healthHistory(j.health?.history);
  let histHTML = '<p class="pulse__quiet">No earlier checks in this window.</p>';
  if (all.shown.length) {
    const n = all.shown.length;
    const slots = all.shown.map((c, i) => `<button type="button" class="jh__slot jh__slot--${c.tone}" data-check="${c.at}" tabindex="${i === n - 1 ? 0 : -1}" aria-label="${esc(`${checkLabel(c, tfmt)}. Show findings`)}" title="${esc(checkLabel(c, tfmt))}"></button>`).join('');
    const bad = all.shown.filter((c) => c.tone === 'bad').length;
    const warn = all.shown.filter((c) => c.tone === 'warn').length;
    const sum = [`${n} check${n === 1 ? '' : 's'}`, bad && `${bad} with problems`, warn && `${warn} with warnings`, n - bad - warn && `${n - bad - warn} clear`].filter(Boolean).join(' · ');
    histHTML = `<div class="jh__track"><div class="jh__strip" role="group" aria-label="Health checks, oldest to newest">${slots}</div>
      <div class="jh__axis" aria-hidden="true"><span data-axis-start>${esc(tfmt(all.shown[0].at))}</span><span>${n > 1 ? esc(tfmt(all.shown[n - 1].at)) : ''}</span></div></div>
      <p class="jh__sum">${esc(sum)} <span class="pulse__quiet" data-showing></span></p>`;
  }
  return `<section class="jn__sec jn__sec--health" aria-labelledby="jn-health">${head}
    <div class="jh__now"><div class="jh">
      <p class="jh__status jh--${h.tone}">${dot(h.tone)}<span>${esc(h.sentence)}</span></p>
      <p class="jh__ago" data-ago="${h.at}">${esc(h.ago)}</p>
    </div>
    ${loud.length ? `<ul class="jlines">${loud.map(lineLi).join('')}</ul>` : ''}
    ${ok.length ? `<details class="jdis" data-key="ok-lines"><summary>${icon('chevronRight', 16)}${ok.length} check${ok.length === 1 ? '' : 's'} OK</summary><ul class="jlines">${ok.map(lineLi).join('')}</ul></details>` : ''}</div>
    <div class="jh__hist"><h3 class="jn__h3">History</h3>${histHTML}</div>
  </section>`;
}

// ---------- b. tunings ----------
const chip = (tone, text) => `<span class="vchip vchip--${tone}">${esc(text)}</span>`;

function tuningsHTML(j) {
  const rows = tuningRows(j.tunings);
  const head = `<h2 class="pulse__h" id="jn-tunings">Tunings${rows.length ? ` <span class="cp__quiet">${rows.length}</span>` : ''}</h2>`;
  if (!rows.length) return `<section class="jn__sec" aria-labelledby="jn-tunings">${head}<p class="pulse__quiet">No tunings in this window.</p></section>`;
  const item = (t) => `<li class="jcard">
    <div class="jcard__top"><p class="jcard__title">${esc(t.title)}</p>${chip(t.tone, t.verdict)}</div>
    ${t.metric ? `<p class="jcard__sub">${esc(t.metric)}${t.at ? ` · ${esc(tfmt(t.at))}` : ''}</p>` : ''}
    <ol class="jsteps">${t.steps.map((s, i) => `<li class="jstep${s.missing ? ' jstep--missing' : ''}${i === 2 ? ` jstep--${t.tone}` : ''}"><span class="jstep__lbl">${s.label}</span><span class="jstep__val">${esc(s.text)}</span></li>`).join('')}</ol>
  </li>`;
  return `<section class="jn__sec" aria-labelledby="jn-tunings">${head}<ol class="jlist">${rows.map(item).join('')}</ol></section>`;
}

// ---------- c. incidents ----------
function incidentLi(x) {
  const when = x.tone === 'ok' && x.resolvedAt && x.at ? `resolved after ${duration(x.resolvedAt - x.at)}` : x.at ? `since ${tfmt(x.at)}` : '';
  return `<li class="jcard jcard--${x.tone}">
    <div class="jcard__top"><p class="jcard__title">${esc(x.title)}</p>${chip(x.tone, cap(x.status))}</div>
    ${x.cause || x.fix ? `<dl class="jcf">${x.cause ? `<dt>Cause</dt><dd>${esc(x.cause)}</dd>` : ''}${x.fix ? `<dt><span aria-hidden="true">→ </span>Fix</dt><dd>${esc(x.fix)}</dd>` : ''}</dl>` : ''}
    <p class="jcard__sub">${[when && esc(when), x.commit && `<span class="mono">${esc(x.commit.slice(0, 8))}</span>`].filter(Boolean).join(' · ')}</p>
  </li>`;
}

function incidentsHTML(j) {
  const { open, resolved } = sortIncidents(j.incidents);
  const head = `<h2 class="pulse__h" id="jn-incidents">Incidents${open.length ? ` <span class="cp__quiet">${open.length} open</span>` : ''}</h2>`;
  if (!open.length && !resolved.length) return `<section class="jn__sec" aria-labelledby="jn-incidents">${head}<p class="pulse__quiet">No incidents in this window.</p></section>`;
  return `<section class="jn__sec" aria-labelledby="jn-incidents">${head}
    ${open.length ? `<ul class="jlist">${open.map(incidentLi).join('')}</ul>` : '<p class="pulse__quiet">Nothing open.</p>'}
    ${resolved.length ? `<details class="jdis" data-key="resolved"><summary>${icon('chevronRight', 16)}${resolved.length} resolved</summary><ul class="jlist">${resolved.map(incidentLi).join('')}</ul></details>` : ''}
  </section>`;
}

// ---------- d. agents ----------
function agentLabel(a) {
  return `${a.agent}${a.model ? `, ${a.model}` : ''}: ${a.cost}, ${a.sharePct}% of tokens, ${a.calls} calls, context p50 / p90 / max ${a.context}. Show details`;
}

function agentsHTML(j) {
  const rows = agentRows(j.agents);
  const head = `<h2 class="pulse__h" id="jn-agents">Agents${rows.length ? ` <span class="cp__quiet">by cost</span>` : ''}</h2>`;
  if (!rows.length) return `<section class="jn__sec jn__sec--agents" aria-labelledby="jn-agents">${head}<p class="pulse__quiet">No agent runs in this window.</p></section>`;
  const shown = showAllAgents ? rows : rows.slice(0, AGENTS_FIRST);
  const row = (a) => `<li><button type="button" class="ja__row" data-agent="${esc(a.agent)}" aria-label="${esc(agentLabel(a))}">
      <span class="ja__name">${esc(a.agent)}</span>
      <span class="ja__model">${a.model ? `<span class="mchip">${esc(a.model)}</span>` : ''}</span>
      <span class="ja__cost">${esc(a.cost)}</span>
      <span class="ja__share"><span class="ja__track"><span class="ja__fill" style="width:${a.sharePct}%"></span></span><span class="ja__pct">${a.sharePct}%</span></span>
      <span class="ja__calls">${a.calls.toLocaleString('en-US')}<span class="ja__unit"> calls</span></span>
      <span class="ja__ctx"><span class="ja__unit">ctx </span>${esc(a.context)}</span>
      <span class="ja__spark">${a.weighted.some((v) => typeof v === 'number' && v > 0) ? spark(a.weighted, { w: 120, h: 28, cls: 'spark--agent' }) : '<span class="pulse__quiet">no trend</span>'}</span>
    </button></li>`;
  const more = rows.length > AGENTS_FIRST
    ? `<button type="button" class="btn btn--ghost jn__more" data-act="j-agents-all" aria-expanded="${showAllAgents}">${showAllAgents ? `Show top ${AGENTS_FIRST}` : `Show all ${rows.length} agents`}</button>` : '';
  return `<section class="jn__sec jn__sec--agents" aria-labelledby="jn-agents">${head}
    <div class="ja__head" aria-hidden="true"><span>Agent</span><span>Model</span><span class="ja__r">Cost</span><span>Share of tokens</span><span class="ja__r">Calls</span><span class="ja__r">Context p50 / p90 / max</span><span>Tokens per ${esc(bucketWord(j))}</span></div>
    <ol class="ja">${shown.map(row).join('')}</ol>${more}
  </section>`;
}

// ---------- e. changes ----------
function changesHTML(j) {
  const rows = changeRows(j.changes);
  const head = `<h2 class="pulse__h" id="jn-changes">Changes${rows.length ? ` <span class="cp__quiet">${rows.length}</span>` : ''}</h2>`;
  if (!rows.length) return `<section class="jn__sec jn__sec--changes" aria-labelledby="jn-changes">${head}<p class="pulse__quiet">The janitor changed nothing in this window.</p></section>`;
  const shown = showAllChanges ? rows : rows.slice(0, CHANGES_FIRST);
  const item = (c) => {
    const dl = [...c.parts.map((p) => `<dt>${esc(p.label ? cap(p.label) : 'Note')}</dt><dd>${esc(p.text)}</dd>`), c.files ? `<dt>Files</dt><dd class="mono jc__files">${esc(c.files)}</dd>` : ''].join('');
    return `<li class="jc">
      <span class="jc__time">${c.at ? esc(tfmt(c.at)) : ''}</span>
      <div class="jc__body"><p class="jc__head">${esc(c.headline)}</p>
        ${dl ? `<details class="jdis jc__more" data-key="c:${esc(c.key)}"><summary>${icon('chevronRight', 16)}Why · what · verify</summary><dl class="jc__dl">${dl}</dl></details>` : ''}
      </div></li>`;
  };
  const more = rows.length > CHANGES_FIRST
    ? `<button type="button" class="btn btn--ghost jn__more" data-act="j-changes-all" aria-expanded="${showAllChanges}">${showAllChanges ? 'Show fewer' : `Show all ${rows.length}`}</button>` : '';
  return `<section class="jn__sec jn__sec--changes" aria-labelledby="jn-changes">${head}<ol class="jcs">${shown.map(item).join('')}</ol>${more}</section>`;
}

// ---------- view ----------
function bodyHTML() {
  if (st.state === 'error') {
    return `<div class="pulse__error" role="alert"><p><b>Janitor data unavailable</b></p><p class="pulse__quiet">The janitor stats did not load. The rest of the console still works.</p>
      <button type="button" class="btn pulse__retry" data-act="j-retry">${icon('refresh', 16)}Retry</button></div>`;
  }
  if (!st.data) {
    const sec = (n) => `<div class="jn__sec"><span class="skel skel--line"></span>${'<span class="skel skel--bar"></span>'.repeat(n)}</div>`;
    return `<div class="jn" aria-busy="true" aria-label="Loading janitor"><div class="jn__sec jn__sec--health"><span class="skel skel--line"></span><span class="skel skel--jh"></span><span class="skel skel--strip"></span></div>${sec(3)}${sec(2)}<div class="jn__sec jn__sec--agents"><span class="skel skel--line"></span>${'<span class="skel skel--bar"></span>'.repeat(5)}</div></div>`;
  }
  const j = st.data;
  return `<div class="jn">${healthHTML(j)}${tuningsHTML(j)}${incidentsHTML(j)}${agentsHTML(j)}${changesHTML(j)}</div>`;
}

function statusText() {
  const w = cap(winLabel(hours));
  if (st.state === 'ready' && st.data) return `${w} · updated ${clock(st.data.generatedAt || st.at)}${st.stale ? ' · refresh failed' : ''}`;
  if (st.state === 'error') return 'Unavailable';
  return `${w} · loading…`;
}

function focusKey(a) {
  if (a.dataset.check) return `[data-check="${CSS.escape(a.dataset.check)}"]`;
  if (a.dataset.agent) return `[data-agent="${CSS.escape(a.dataset.agent)}"]`;
  if (a.dataset.act) return `[data-act="${CSS.escape(a.dataset.act)}"]`;
  const d = a.closest('details[data-key]');
  if (d && a.tagName === 'SUMMARY') return `details[data-key="${CSS.escape(d.dataset.key)}"] > summary`;
  return null;
}

function draw(ctx) {
  if (ctx.view !== 'janitor') return;
  for (const b of $('janitorWin').querySelectorAll('[data-hours]')) b.setAttribute('aria-pressed', String(Number(b.dataset.hours) === hours));
  $('janitorStatus').textContent = statusText();
  const body = $('janitorBody');
  const next = JSON.stringify([st.state, st.hours, hours, st.data?.generatedAt, st.at, st.stale, showAllChanges, showAllAgents, !!ctx.S]);
  if (next !== sig) {
    sig = next;
    const a = document.activeElement;
    const keep = body.contains(a) ? focusKey(a) : null;
    const open = new Set([...body.querySelectorAll('details[open][data-key]')].map((d) => d.dataset.key));
    body.innerHTML = bodyHTML();
    for (const d of body.querySelectorAll('details[data-key]')) if (open.has(d.dataset.key)) d.open = true;
    if (ctx.S) linkifyIds(body, ctx.S);
    applyFit(body);
    if (keep) body.querySelector(keep)?.focus({ preventScroll: true });
    requestAnimationFrame(() => measure?.()); // the strip's width depends on the layout just drawn
  }
  // "checked 4 min ago" moves on without a redraw
  const ago = body.querySelector('[data-ago]');
  if (ago) ago.textContent = `checked ${agoText(Date.now() - Number(ago.dataset.ago))}`;
}

/** Show only the newest `fit` history slots (the rest get [hidden]); keeps one visible slot tabbable. */
function applyFit(body) {
  const strip = body.querySelector('.jh__strip');
  if (!strip) return;
  const slots = [...strip.querySelectorAll('[data-check]')];
  const n = Math.min(fit, slots.length);
  const from = slots.length - n;
  slots.forEach((el, i) => { el.hidden = i < from; });
  if (!slots.some((el) => !el.hidden && el.tabIndex === 0)) slots.forEach((el, i) => { el.tabIndex = i === slots.length - 1 ? 0 : -1; });
  const start = body.querySelector('[data-axis-start]');
  if (start && slots[from]) start.textContent = tfmt(Number(slots[from].dataset.check));
  const showing = body.querySelector('[data-showing]');
  if (showing) showing.textContent = slots.length > n ? `· showing the last ${n}` : '';
  strip.setAttribute('aria-label', `Health checks, oldest to newest${slots.length > n ? ` (last ${n} of ${slots.length})` : ''}. Arrow keys move between checks`);
}

/** Called on every main render while the Janitor view is shown. */
export function renderJanitor(ctx) {
  load(ctx);
  draw(ctx);
}

// ---------- panels ----------
const notHere = (body, what) => { body.innerHTML = `<div class="cp"><p class="cp__sentence">${st.state === 'loading' ? 'Loading…' : st.state === 'error' ? 'Janitor data unavailable.' : what}</p></div>`; };
const findCheck = (at) => healthHistory(st.data?.health?.history).shown.find((c) => String(c.at) === String(at)) || null;
const findAgent = (name) => agentRows(st.data?.agents).find((a) => a.agent === name) || null;

function checkPanel(ctx, body, entry) {
  const c = findCheck(entry.id);
  if (!c) { notHere(body, 'This check is no longer in the window.'); return; }
  body.innerHTML = `<div class="cp">
    <header class="cp__top">
      <p class="jh__status jh--${c.tone}">${dot(c.tone)}<span>${esc(healthSentence(c.bad, c.warn))}</span></p>
      <p class="cp__meta"><span>${esc(tfmt(c.at))}</span><span>${esc(agoText(Date.now() - c.at))}</span></p>
    </header>
    <section class="cp__sec" aria-labelledby="jc-find"><h3 class="cp__h" id="jc-find">Findings <span class="cp__quiet">${c.findings.length}</span></h3>
      ${c.findings.length ? `<ul class="jlines">${c.findings.map(lineLi).join('')}</ul>` : '<p class="cp__quiet">Nothing to report — all clear.</p>'}</section>
  </div>`;
  if (ctx.S) linkifyIds(body, ctx.S);
}

function agentPanel(ctx, body, entry) {
  const a = findAgent(entry.id);
  if (!a) { notHere(body, 'This agent has no runs in the window any more.'); return; }
  const j = st.data;
  const word = bucketWord(j);
  const costSum = seriesSummary(a.costSeries, j.buckets, { fmt: usd, at: tfmt });
  const tokSum = seriesSummary(a.weighted, j.buckets, { fmt: kfmt, at: tfmt });
  const hasCost = a.costSeries.some((v) => typeof v === 'number' && v > 0);
  const hasTok = a.weighted.some((v) => typeof v === 'number' && v > 0);
  const tb = tokenBreakdown(a.tokens);
  body.innerHTML = `<div class="cp pk">
    <header class="cp__top">
      <p class="pk__value">${esc(a.cost)}</p>
      <p class="cp__meta">${a.model ? `<span class="mchip">${esc(a.model)}</span>` : ''}<span>${a.calls.toLocaleString('en-US')} calls</span><span>${a.sharePct}% of tokens</span><span>${winLabel(st.hours)}</span></p>
    </header>
    <section class="cp__sec" aria-labelledby="ja-cost"><h3 class="cp__h" id="ja-cost">Cost per ${esc(word)}</h3>
      ${hasCost ? `<figure class="jfig" role="img" aria-label="${esc(`Cost per ${word}, ${winLabel(st.hours)}: ${costSum}`)}">${spark(a.costSeries, { w: 360, h: 96, big: true, cls: 'spark--agent' })}</figure><p class="jfig__sum">${esc(costSum)}</p>` : '<p class="cp__quiet">No cost recorded in this window.</p>'}
    </section>
    ${hasTok ? `<section class="cp__sec" aria-labelledby="ja-tok"><h3 class="cp__h" id="ja-tok">Weighted tokens per ${esc(word)}</h3>
      <figure class="jfig" role="img" aria-label="${esc(`Weighted tokens per ${word}: ${tokSum}`)}">${spark(a.weighted, { w: 360, h: 56, big: true })}</figure><p class="jfig__sum">${esc(tokSum)}</p></section>` : ''}
    <section class="cp__sec" aria-labelledby="ja-break"><h3 class="cp__h" id="ja-break">Tokens</h3>
      ${tb.length ? `<ul class="jtok">${tb.map((r) => `<li><span class="jtok__lbl">${r.label}</span><span class="jtok__track" aria-hidden="true"><span class="jtok__fill" style="width:${r.pct}%"></span></span><span class="jtok__val">${esc(r.text)} <span class="cp__quiet">${r.pct}%</span></span></li>`).join('')}</ul>
      ${typeof a.tokens.weighted === 'number' ? `<p class="cp__quiet">${esc(kfmt(a.tokens.weighted))} weighted (cache reads count less)</p>` : ''}` : '<p class="cp__quiet">No token data.</p>'}
    </section>
    <section class="cp__sec" aria-labelledby="ja-ctx"><h3 class="cp__h" id="ja-ctx">Context size</h3>
      <dl class="pk__vals"><div><dt>p50</dt><dd>${esc(kfmt(a.contextP50))}</dd></div><div><dt>p90</dt><dd>${esc(kfmt(a.contextP90))}</dd></div><div><dt>max</dt><dd>${esc(kfmt(a.contextMax))}</dd></div></dl>
    </section>
  </div>`;
}

// ---------- init ----------
function moveSlot(strip, e) {
  const slots = [...strip.querySelectorAll('[data-check]:not([hidden])')];
  const i = slots.indexOf(document.activeElement);
  if (i < 0) return;
  const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: slots.length - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  const t = slots[Math.max(0, Math.min(slots.length - 1, to))];
  for (const el of strip.querySelectorAll('[data-check]')) el.tabIndex = el === t ? 0 : -1;
  t.focus();
}

export function initJanitor(ctx) {
  $('janitorWin').innerHTML = PULSE_WINDOWS.map((w) => `<button type="button" class="win__btn" data-hours="${w.hours}" aria-pressed="${w.hours === hours}">${w.label}</button>`).join('');
  $('janitorWin').addEventListener('click', (e) => {
    const b = e.target.closest('[data-hours]');
    if (!b || Number(b.dataset.hours) === hours) return;
    hours = janitorHours(b.dataset.hours);
    store.set(JANITOR_HOURS_KEY, String(hours));
    load(ctx);
    draw(ctx);
  });
  const body = $('janitorBody');
  body.addEventListener('click', (e) => {
    const c = e.target.closest('[data-check]');
    if (c) { panelPush(ctx, { kind: 'jcheck', id: c.dataset.check }, c); return; }
    const a = e.target.closest('[data-agent]');
    if (a) { panelPush(ctx, { kind: 'jagent', id: a.dataset.agent }, a); return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'j-retry') load(ctx, { force: true });
    else if (act === 'j-changes-all') { showAllChanges = !showAllChanges; draw(ctx); }
    else if (act === 'j-agents-all') { showAllAgents = !showAllAgents; draw(ctx); }
  });
  body.addEventListener('keydown', (e) => { const strip = e.target.closest?.('.jh__strip'); if (strip) moveSlot(strip, e); });
  // refresh at most every 60 s, only while the view is visible; the minute tick keeps "checked … ago" honest
  setInterval(() => { if (ctx.view === 'janitor' && !document.hidden) { load(ctx); draw(ctx); } }, 15_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx.view === 'janitor') load(ctx); });
  const dataSig = () => JSON.stringify([st.state, st.hours, st.data?.generatedAt]);
  registerPanel('jcheck', {
    label: (c, e, { rich } = {}) => { const t = Number(e.id); const when = Number.isFinite(t) ? tfmt(t) : ''; return rich ? `Health check <span class="cp__quiet">· ${esc(when)}</span>` : `Health check ${when}`; },
    sig: (c) => JSON.stringify([dataSig(), !!c.S]),
    render: (c, b, e) => checkPanel(c, b, e),
  });
  registerPanel('jagent', {
    label: (c, e, { rich } = {}) => (rich ? `${esc(e.id)} <span class="cp__quiet">· agent</span>` : `Agent ${e.id}`),
    sig: dataSig,
    render: (c, b, e) => agentPanel(c, b, e),
  });
  // history strip: as many 24 px slots as fit its column
  measure = () => {
    const el = body.querySelector('.jh__hist') || body.querySelector('.jn__sec--health');
    if (!el) return;
    const cs = getComputedStyle(el);
    const w = el.clientWidth - parseFloat(cs.paddingLeft || '0') - parseFloat(cs.paddingRight || '0');
    if (!(w > 0)) return;
    const next = historyFit(w);
    if (next !== fit) { fit = next; applyFit(body); }
  };
  new ResizeObserver(() => measure()).observe(body);
}
