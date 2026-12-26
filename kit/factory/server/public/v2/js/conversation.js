// Lane conversation: header (name + status sentence), messages, report cards (first line + "more"), run rows, receipts.
// Auto-scrolls to the bottom unless the human scrolled up → "New ↓" pill.
import { esc, md, clock, money, laneSnap, EMPTY_TEXT, LANE_INFO } from '../../js/model.js';
import { LANE_NAME, laneState, statusSentence, conversationRows, runLabel, reportParts, isVoiceLane, findTurn, laneAlert, STALE_TEXT } from './logic.js';
import { avatar, laneColor } from './shell.js';
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
const openRuns = new Set();
const openReports = new Set();
let headSig = '';
let tlSig = '';
let shownLane = null;
let stuck = true; // human is at the bottom → follow new content

const time = (ts) => (ts ? `<time datetime="${new Date(ts).toISOString()}">${clock(ts)}</time>` : '');

export function renderLaneHead(ctx) {
  const s = ctx.S;
  const l = ctx.lane;
  const st = laneState(s, l);
  const sentence = statusSentence(s, l, Date.now());
  const sig = JSON.stringify([l, st, sentence, !!ctx.portraitSVG]);
  if (sig === headSig) return;
  headSig = sig;
  $('laneAvatar').innerHTML = avatar(ctx, l, { state: st });
  $('laneTitle').textContent = LANE_NAME[l];
  $('laneTitle').title = LANE_INFO[l]?.role || '';
  const p = $('laneStatus');
  p.textContent = sentence;
  p.className = `lane-head__status${st === 'needs' ? ' is-needs' : st === 'working' ? ' is-working' : ''}`;
}

/** Secondary "Details" affordance → run panel (#run=<lane>:<key>, live run = key "live"). */
function detailsBtn(lane, key, what) {
  return `<button type="button" class="run__details" data-run-open="${esc(`${lane}:${key}`)}" aria-label="${esc(`Details of ${what}`)}">Details${icon('chevronRight', 14)}</button>`;
}

/** Hidden warning line of a live run row; syncStale() shows it while the lane has had no output for > 90 s. */
const staleNote = () => `<p class="run__warn" data-stale hidden>${esc(STALE_TEXT)}</p>`;

/** Show/hide the stale warning of the live row (1 s tick; the text itself is rendered with the row). */
export function syncStale(ctx) {
  const on = !!ctx.S && ctx.view === 'lane' && laneAlert(ctx.S, ctx.lane, Date.now()).stale;
  for (const el of $('timeline').querySelectorAll('[data-stale]')) el.hidden = !on;
}

function runRow(lane, r) {
  const open = openRuns.has(r.key);
  const cls = `run${r.live ? ' run--live' : ''}${r.tone === 'bad' ? ' run--bad' : ''}`;
  const steps = r.steps.map((x) => `<li class="step step--${x.kind === 'assistant' ? 'assistant' : x.tone || 'plain'}">${time(x.ts) || '<span></span>'}<i class="step__dot" aria-hidden="true"></i>
    ${x.kind === 'assistant' ? `<div class="md">${md(x.text)}</div>` : `<span class="step__text">${esc(x.text)}</span>`}</li>`).join('');
  return `<li class="${cls}" data-run="${esc(r.key)}"><div class="run__bar">
    <button type="button" class="run__toggle" aria-expanded="${open}" aria-controls="run-${esc(r.key)}">${icon('chevronRight', 16)}
      <span class="run__n">${esc(runLabel(r))}${r.live ? ' · live' : ''}</span><span class="run__last">${esc(r.last)}</span></button>
    ${detailsBtn(lane, r.live ? 'live' : r.key, `run: ${runLabel(r)}${r.live ? ', live' : ''}`)}</div>
    ${r.live ? staleNote() : ''}
    <ol class="run__steps" id="run-${esc(r.key)}"${open ? '' : ' hidden'}>${steps}</ol></li>`;
}

function reportRow(ctx, lane, r) {
  const head = r.parts.head || '(no text)';
  const open = openReports.has(r.key);
  const more = r.parts.rest
    ? `<button type="button" class="report__more" data-report="${esc(r.key)}" aria-expanded="${open}" aria-controls="rep-${esc(r.key)}">${icon('chevronRight', 14)}${open ? 'less' : 'more'}</button>`
    : '';
  return `<li class="report${r.err ? ' report--err' : ''}">${avatar(ctx, lane)}
    <div class="report__body">
      <p class="report__head">${esc(head)}</p>
      ${r.parts.rest ? `<div class="report__rest md" id="rep-${esc(r.key)}"${open ? '' : ' hidden'}>${md(r.parts.rest)}</div>` : ''}
      <div class="report__meta">${more}${time(r.ts)}${r.durationS ? `<span>${r.durationS < 60 ? `${r.durationS} s` : `${Math.round(r.durationS / 60)} min`}</span>` : ''}${r.cost ? `<span>${money(r.cost)}</span>` : ''}${ctx.voice && isVoiceLane(lane) ? `<button type="button" class="report__replay" data-replay-ts="${esc(r.ts)}" aria-label="Read this reply aloud">${icon('volume', 16)}</button>` : ''}</div>
    </div></li>`;
}

export function isNearBottom() {
  const el = $('scroller');
  return el.scrollHeight - el.scrollTop - el.clientHeight < 80;
}

export function renderTimeline(ctx) {
  const s = ctx.S;
  const lane = ctx.lane;
  const rows = conversationRows(s, lane);
  const receipts = ctx.receipts.filter((x) => x.lane === lane);
  const r = laneSnap(s, lane);
  const busy = r?.status === 'busy';
  const tail = rows.at(-1);
  const al = laneAlert(s, lane, Date.now());
  const sig = JSON.stringify([lane, rows.length, tail?.key, tail?.count, tail?.live, receipts.length, busy, !!ctx.portraitSVG, r?.live?.label, !!ctx.voice, al.background?.count || 0]);
  if (sig === tlSig) return null; // unchanged
  tlSig = sig;
  const laneChanged = shownLane !== lane;
  shownLane = lane;
  // merge receipts by time
  const all = [...rows.map((x) => ({ ...x, at: x.ts })), ...receipts.map((x) => ({ kind: 'receipt', at: x.ts, ...x }))].sort((a, b) => a.at - b.at);
  const html = all.map((i) => {
    switch (i.kind) {
      case 'human': return `<li class="msg--human"><span class="sr-only">You: </span>${esc(i.text)}${time(i.ts)}</li>`;
      case 'report': return reportRow(ctx, lane, { ...i, parts: reportParts(i.text) });
      case 'run': return runRow(lane, i);
      case 'receipt': return `<li class="receipt${i.ok ? '' : ' receipt--no'}" tabindex="-1" data-rkey="${esc(i.key)}">${icon(i.ok ? 'check' : 'x', 16)}<span>${esc(i.text)}</span></li>`;
      default: return '';
    }
  }).join('');
  let live = '';
  if (busy && tail?.kind !== 'run') {
    live = `<li class="run run--live"><div class="run__bar"><div class="run__toggle" role="status">${icon('chevronRight', 16)}<span class="run__n">Working</span><span class="run__last">${esc(r.live?.label || 'Starting')}</span></div>${detailsBtn(lane, 'live', 'the live run')}</div>${staleNote()}</li>`;
  } else if (!busy && al.background) {
    live = `<li class="run run--live run--bg"><div class="run__bar"><div class="run__toggle" role="status">${icon('chevronRight', 16)}<span class="run__n">${esc(al.background.text)}</span><span class="run__last">${esc(al.background.names)}</span></div>${detailsBtn(lane, 'live', 'the background agents')}</div></li>`;
  }
  const [b, rest] = EMPTY_TEXT[lane] || EMPTY_TEXT.foreman;
  const el = $('timeline');
  el.style.setProperty('--edge', laneColor(lane));
  el.innerHTML = html + live || `<li class="empty" title="${esc(rest)}">${esc(b)}</li>`;
  return laneChanged;
}

/** After any content change: follow the bottom if the human was there (or the lane changed), else offer the pill. */
export function settleScroll({ force = false, grew = true } = {}) {
  const el = $('scroller');
  if (force || stuck) {
    el.scrollTop = el.scrollHeight;
    $('newPill').hidden = true;
  } else if (grew) {
    $('newPill').hidden = false;
  }
}

export function initConversation(ctx) {
  const el = $('scroller');
  el.addEventListener('scroll', () => {
    stuck = isNearBottom();
    if (stuck) $('newPill').hidden = true;
  }, { passive: true });
  $('newPill').addEventListener('click', () => {
    stuck = true;
    el.scrollTo({ top: el.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    $('newPill').hidden = true;
  });
  $('timeline').addEventListener('click', (e) => {
    const run = e.target.closest('.run__toggle[aria-controls]');
    if (run) {
      const key = run.closest('[data-run]').dataset.run;
      const open = run.getAttribute('aria-expanded') !== 'true';
      run.setAttribute('aria-expanded', String(open));
      document.getElementById(run.getAttribute('aria-controls')).hidden = !open;
      if (open) openRuns.add(key); else openRuns.delete(key);
      return;
    }
    const say = e.target.closest('[data-replay-ts]');
    if (say) {
      const turn = findTurn(ctx.S, ctx.lane, Number(say.dataset.replayTs));
      if (turn) ctx.replay(ctx.lane, turn);
      return;
    }
    const rep = e.target.closest('[data-report]');
    if (rep) {
      const key = rep.dataset.report;
      const open = rep.getAttribute('aria-expanded') !== 'true';
      rep.setAttribute('aria-expanded', String(open));
      rep.lastChild.textContent = open ? 'less' : 'more';
      document.getElementById(rep.getAttribute('aria-controls')).hidden = !open;
      if (open) openReports.add(key); else openReports.delete(key);
    }
  });
}

export function resetConversation() { headSig = ''; tlSig = ''; stuck = true; }
