// Card panel (R3): title, status sentence, v1-parity actions (Approve / Feedback / Preview ↗ only where v1 shows them),
// stage timeline spec→plan→build→ci→review→ship with $ per stage (janitor cards[]), fix rounds, ship attempts,
// train position, notes newest first (3 + "older"), Details = model, rank, drop, branch, raw ids.
// POSTs are v1's (kanban.js): /api/task { id, action: approve|feedback|drop|restore|model|rank, text?, before? }.
import { esc, approveCheck, rankMove, safeHttpUrl, money } from '../../js/model.js';
import { cardSentence, cardState, cardLive, stageTimeline, cardNotes, cardActions, trainPosition, duration, agoText, LANE_NAME, BOARD_LANE } from './logic.js';
import { getJanitor } from './api.js';
import { registerPanel, refreshPanel, panelTop } from './panel.js';
import { icon } from './icons.js';

const DRAFTS = {}; // feedback typing per card, survives redraws
const openNotes = new Set();
const MODELS = [['', 'Default (opus)'], ['fable', 'Fable'], ['opus', 'Opus'], ['sonnet', 'Sonnet']];
let jan = { state: 'idle', data: null }; // idle | loading | ready | missing

const taskOf = (ctx, id) => (ctx.S?.board?.tasks || []).find((t) => t.id === id) || null;
const when = (iso) => { const t = Date.parse(iso || ''); return t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''; };

function loadJanitor(ctx) {
  if (jan.state === 'loading') return;
  if (jan.state === 'ready' && Date.now() - jan.at < 60_000) return;
  jan = { ...jan, state: jan.data ? 'ready' : 'loading' };
  getJanitor(24).then((j) => {
    jan = j ? { state: 'ready', data: j, at: Date.now() } : { state: 'missing', data: null, at: Date.now() };
    if (panelTop()?.kind === 'card') refreshPanel(ctx);
  });
}

function timelineHTML(ctx, t) {
  const jcard = jan.data?.cards?.find((c) => c.id === t.id) || null;
  const rows = stageTimeline(ctx.S, t, jcard, jan.data?.ships || []);
  const loading = jan.state === 'loading';
  const total = jcard?.costUsd;
  const fix = jcard ? jcard.fixRounds : (t.feedback || []).length;
  const ships = jcard?.shipAttempts ?? null;
  const fails = jcard?.shipFails || 0;
  const facts = [
    `<span><b>${fix}</b> fix round${fix === 1 ? '' : 's'}</span>`,
    ships !== null ? `<span><b>${ships}</b> ship attempt${ships === 1 ? '' : 's'}${fails ? ` <em class="is-bad">· ${fails} failed</em>` : ''}</span>` : '',
    jcard?.leadMin ? `<span>lead time <b>${esc(duration(jcard.leadMin * 60_000))}</b></span>` : '',
    total ? `<span>total <b>${esc(money(total))}</b></span>` : '',
  ].filter(Boolean).join('');
  const word = { done: 'done', now: 'now', wait: 'waits for you', todo: 'not yet' };
  return `<section class="cp__sec" aria-labelledby="cp-stages">
    <h3 class="cp__h" id="cp-stages">Stages</h3>
    <ol class="stages">${rows.map((r) => `<li class="stage stage--${r.state}">
      <i class="stage__dot" aria-hidden="true"></i>
      <span class="stage__label">${esc(r.label)}<span class="sr-only"> — ${word[r.state]}</span></span>
      <span class="stage__ms">${r.ms ? esc(duration(r.ms)) : ''}</span>
      <span class="stage__usd">${loading ? '<span class="skel skel--num"></span>' : r.usd !== null ? esc(money(r.usd)) : ''}</span></li>`).join('')}</ol>
    <p class="cp__facts">${facts}</p>
    ${jan.state === 'missing' ? '<p class="cp__quiet">Cost per stage is unavailable right now.</p>' : ''}
  </section>`;
}

function trainHTML(ctx, t) {
  const tp = trainPosition(ctx.S.board.tasks, t.id);
  if (!tp || tp.total < 2) return '';
  const tasks = ctx.S.board.tasks;
  const car = (id) => { const x = tasks.find((y) => y.id === id); return `<li><button type="button" class="chip" data-card="${esc(id)}" aria-label="${esc(`${id}: ${x?.title || ''} — ${x ? cardState(ctx.S, x).word : ''}`)}"><span class="mono">${esc(id)}</span><span class="chip__t">${esc(x?.title || '')}</span></button></li>`; };
  return `<section class="cp__sec" aria-labelledby="cp-train">
    <h3 class="cp__h" id="cp-train">${icon('train', 16)}Train ${esc(tp.train)} <span class="cp__quiet">· car ${tp.index} of ${tp.total}</span></h3>
    ${tp.front.length ? `<p class="cp__sub">Rides behind</p><ul class="chips">${tp.front.map(car).join('')}</ul>` : '<p class="cp__sub">First car — ships first</p>'}
    ${tp.behind.length ? `<p class="cp__sub">Behind it</p><ul class="chips">${tp.behind.map(car).join('')}</ul>` : ''}
  </section>`;
}

function notesHTML(ctx, t) {
  const { shown, folded } = cardNotes(t);
  if (!shown.length) return '';
  const open = openNotes.has(t.id);
  const li = (n) => `<li class="cnote"><p class="cnote__meta"><b>${esc(n.by || 'team')}</b><time datetime="${esc(n.at || '')}" title="${esc(when(n.at))}">${esc(agoText((ctx.S.now || Date.now()) - (Date.parse(n.at || '') || 0)))}</time></p><p class="cnote__text">${esc(n.text)}</p></li>`;
  return `<section class="cp__sec" aria-labelledby="cp-notes">
    <h3 class="cp__h" id="cp-notes">Notes <span class="cp__quiet">${shown.length + folded.length}</span></h3>
    <ol class="cnotes">${shown.map(li).join('')}${open ? folded.map(li).join('') : ''}</ol>
    ${folded.length ? `<button type="button" class="linkish" data-act="notes" aria-expanded="${open}">${open ? 'Show fewer' : `Show ${folded.length} older`}</button>` : ''}
  </section>`;
}

function detailsHTML(ctx, t, acts) {
  const dis = ctx.S.readOnly ? ' disabled' : '';
  const row = (k, v) => (v || v === 0 ? `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>` : '');
  const lane = t.lane && BOARD_LANE[t.lane] ? `${LANE_NAME[BOARD_LANE[t.lane]]} (${t.lane})` : t.lane;
  return `<details class="cp__details"><summary>${icon('chevronRight', 14)}Details</summary>
    ${acts.model ? `<label class="cp__label" for="cp-model">Model for this card</label>
      <select class="field cp__select" id="cp-model" data-act="model"${dis}>${MODELS.map(([v, l]) => `<option value="${v}"${(t.model || '') === v ? ' selected' : ''}>${l}</option>`).join('')}</select>` : ''}
    ${acts.rank ? `<div class="cp__rank" role="group" aria-label="Order in backlog">
      <button type="button" class="btn" data-act="top">${icon('arrowUpTop', 16)}Top</button>
      <button type="button" class="btn" data-act="up">${icon('arrowUp', 16)}Up</button>
      <button type="button" class="btn" data-act="down">${icon('arrowDown', 16)}Down</button></div>` : ''}
    <dl class="cp__dl">
      ${row('Id', t.id)}${row('Status', t.status)}${row('Size', t.size)}${row('Model', t.model || 'default')}${row('Rank', t.rank)}
      ${row('Lane', lane)}${row('Branch', t.branch)}${row('Base', t.base)}${row('Train', t.train)}${row('After', t.after)}
      ${row('Owner', t.owner)}${row('Created', when(t.created))}${row('Updated', when(t.updated))}
    </dl>
    ${t.why ? `<p class="cp__why">${esc(t.why)}</p>` : ''}
    ${acts.drop ? `<button type="button" class="btn btn--danger" data-act="drop"${dis}>${icon('trash', 16)}Drop ${esc(t.id)}</button>` : ''}
  </details>`;
}

function render(ctx, body, entry) {
  const t = taskOf(ctx, entry.id);
  if (!t) { body.innerHTML = `<p class="cp__quiet cp__pad">${esc(entry.id)} is not on the board (any more).</p>`; return; }
  loadJanitor(ctx);
  const ro = !!ctx.S.readOnly;
  const dis = ro ? ' disabled' : '';
  const acts = cardActions(t, { readOnly: ro });
  const st = cardState(ctx.S, t);
  const live = cardLive(ctx.S, t.id);
  const lane = live ? LANE_NAME[live.lane] : t.lane && BOARD_LANE[t.lane] ? LANE_NAME[BOARD_LANE[t.lane]] : '';
  const fb = (t.feedback || []).filter((f) => !f.done).at(-1);
  const preview = acts.review ? safeHttpUrl(t.preview, location.origin) : '';
  const review = acts.review ? `<div class="cp__acts">
      <button type="button" class="btn btn--primary" data-act="approve"${dis}>${icon('check', 16)}Approve &amp; ship</button>
      ${preview ? `<a class="btn" href="${esc(preview)}" target="_blank" rel="noopener">Preview ${icon('external', 14)}<span class="sr-only"> (opens in a new tab)</span></a>` : '<span class="cp__quiet">No preview yet</span>'}
    </div>
    <details class="note cp__fb"${DRAFTS[t.id] ? ' open' : ''}><summary>${icon('message', 16)}Send feedback</summary>
      <label class="sr-only" for="cp-fb">Feedback for the team</label>
      <textarea class="field cp__ta" id="cp-fb" rows="3" placeholder="What should change? The team picks it up next."${dis}>${esc(DRAFTS[t.id] || '')}</textarea>
      <button type="button" class="btn" data-act="feedback"${dis}>Send feedback</button>
    </details>` : '';
  body.innerHTML = `<div class="cp">
    <header class="cp__top">
      <h3 class="cp__title">${esc(t.title || t.id)}</h3>
      <p class="cp__meta"><span class="state state--${st.tone}"><i class="sdot sdot--${live ? 'live' : st.tone}" aria-hidden="true"></i>${esc(live ? live.stage : st.word)}</span>
        <span class="mono">${esc(t.id)}</span>${lane ? `<span>${esc(lane)}</span>` : ''}${t.size ? `<span>size ${esc(t.size)}</span>` : ''}</p>
      <p class="cp__sentence" id="cp-sentence" tabindex="-1">${esc(cardSentence(ctx.S, t))}</p>
      ${fb ? `<p class="cp__yourfb">${icon('message', 16)}<span><b>Your feedback:</b> ${esc(fb.text)}</span></p>` : ''}
    </header>
    ${review}
    ${acts.restore ? `<div class="cp__acts"><button type="button" class="btn btn--primary" data-act="restore"${dis}>${icon('undo', 16)}Restore to backlog</button></div>` : ''}
    ${trainHTML(ctx, t)}
    ${timelineHTML(ctx, t)}
    ${notesHTML(ctx, t)}
    ${detailsHTML(ctx, t, acts)}
  </div>`;
}

async function act(ctx, id, action, extra = {}) {
  return ctx.post('/api/task', { id, action, ...extra });
}

function focusSentence() {
  requestAnimationFrame(() => document.getElementById('cp-sentence')?.focus());
}

export function initCardPanel(ctx) {
  registerPanel('card', {
    label: (c, e, { rich } = {}) => {
      const t = taskOf(c, e.id);
      return rich ? `<span class="mono">${esc(e.id)}</span><span class="sr-only">${t ? ` · ${esc(t.title)}` : ''}</span>` : e.id;
    },
    sig: (c, e) => {
      const t = taskOf(c, e.id);
      return JSON.stringify([t, !!c.S?.readOnly, !!c.S?.fullSend?.on, cardLive(c.S, e.id), c.S?.shipping, jan.state, jan.at, openNotes.has(e.id), Math.floor((c.S?.now || 0) / 60_000)]);
    },
    busy: (body) => body.contains(document.activeElement) && ['TEXTAREA', 'SELECT'].includes(document.activeElement.tagName),
    render: (c, body, e) => render(c, body, e),
  });
  const body = document.getElementById('panelBody');
  body.addEventListener('input', (e) => { const top = panelTop(); if (e.target.id === 'cp-fb' && top?.kind === 'card') DRAFTS[top.id] = e.target.value; });
  body.addEventListener('change', async (e) => {
    const top = panelTop();
    if (top?.kind !== 'card' || e.target.dataset.act !== 'model') return;
    const m = e.target.value;
    if (await act(ctx, top.id, 'model', { text: m })) ctx.toast(`${top.id} → ${m || 'default model'} (applies when the team picks it up)`);
  });
  body.addEventListener('click', async (e) => {
    const top = panelTop();
    if (top?.kind !== 'card') return;
    const btn = e.target.closest('button[data-act]');
    if (!btn || btn.disabled) return;
    const id = top.id;
    const a = btn.dataset.act;
    const tasks = ctx.S.board?.tasks || [];
    if (a === 'notes') {
      if (openNotes.has(id)) openNotes.delete(id); else openNotes.add(id);
      refreshPanel(ctx);
      document.querySelector('#panelBody [data-act="notes"]')?.focus();
      return;
    }
    if (['top', 'up', 'down'].includes(a)) {
      const before = rankMove(tasks, id, a);
      if (before === undefined) { ctx.toast(a === 'down' ? `${id} is already last` : `${id} is already first`); return; }
      if (await act(ctx, id, 'rank', { before })) ctx.toast(`${id} moved ${a === 'top' ? 'to the top' : a}`);
      return;
    }
    if (a === 'drop' && !window.confirm(`Drop ${id}? The card leaves the board and its preview is removed. You can restore it later.`)) return;
    if (a === 'approve') {
      const { front, blocked } = approveCheck(tasks, id);
      if (blocked.length) { ctx.toast(`${id} rides behind ${blocked.map((t) => `${t.id} (${t.status})`).join(', ')} — those must be ready first`); return; }
      const along = front.length ? `\n\nShips together with the cars in front of it: ${front.map((t) => t.id).join(', ')}` : '';
      if (!window.confirm(`Ship ${id} to production now?\nMerge → tests → deploy to production.${along}`)) return;
    }
    let text;
    if (a === 'feedback') {
      const ta = document.getElementById('cp-fb');
      text = ta?.value.trim();
      if (!text) { ta?.focus(); return; }
    }
    btn.disabled = true;
    const ok = await act(ctx, id, a, text ? { text } : {});
    btn.disabled = false;
    if (!ok) return;
    delete DRAFTS[id];
    ctx.toast({ approve: `${id} approved — shipping next`, feedback: `Feedback sent — ${id} goes back to the team`, drop: `${id} dropped`, restore: `${id} back in the backlog` }[a]);
    refreshPanel(ctx);
    focusSentence();
  });
}
