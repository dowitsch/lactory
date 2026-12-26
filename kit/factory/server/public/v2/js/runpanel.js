// Run panel (R3b): one run of a lane — header (lane + "Run · 14 steps · 3 min"), facts for the live run
// (model, context, lane cost), the steps list (time · who · label · state · duration) and background agents.
// Entry id = "<lane>:<key>" (key "live" = the lane's current turn from the runner snapshot). The runner keeps no
// step output, so there is none to show. Live updates go through panel.js renderPanel (scroll + focus kept).
import { esc, md, clock } from '../../js/model.js';
import { LANE_NAME, runView, runLabel, parseRunId, duration, STALE_TEXT } from './logic.js';
import { registerPanel, panelPop, panelTop } from './panel.js';
import { icon } from './icons.js';
import { linkifyIds } from './links.js';

const time = (ts) => (Number.isFinite(ts) ? `<time datetime="${new Date(ts).toISOString()}">${esc(clock(ts))}</time>` : '<span></span>');
const viewOf = (ctx, id) => { const p = parseRunId(id); return p ? runView(ctx.S, p.lane, p.key, ctx.S?.now || Date.now()) : null; };
const laneOfId = (id) => parseRunId(id)?.lane || '';
const initial = (who) => esc(String(who || '?').charAt(0).toUpperCase());

function stateMark(st) {
  if (st.state === 'run') return '<span class="rstep__mark"><i class="sdot sdot--live" aria-hidden="true"></i><span class="sr-only">running</span></span>';
  if (st.state === 'done') return `<span class="rstep__mark rstep__mark--ok">${icon('check', 16)}<span class="sr-only">done</span></span>`;
  if (st.state === 'fail') return `<span class="rstep__mark rstep__mark--bad">${icon('x', 16)}<span class="sr-only">failed</span></span>`;
  return `<i class="rstep__dot${st.kind === 'assistant' ? ' rstep__dot--agent' : ''}" aria-hidden="true"></i>`;
}

function stepHTML(st) {
  const who = st.who ? `<span class="rstep__who" title="${esc(st.who)}"><span class="rstep__ini" aria-hidden="true">${initial(st.who)}</span>${esc(st.who)}</span>` : '';
  const body = st.kind === 'assistant' ? `<div class="md rstep__md">${md(st.text)}</div>` : `<span class="rstep__label">${esc(st.text)}</span>`;
  return `<li class="rstep rstep--${st.state}${st.kind === 'assistant' ? ' rstep--assistant' : ''}">
    ${time(st.ts)}${stateMark(st)}
    <div class="rstep__main"><p class="rstep__meta">${who}${st.ms ? `<span class="rstep__ms">${esc(duration(st.ms))}</span>` : ''}</p>${body}</div></li>`;
}

function render(ctx, body, entry) {
  const v = viewOf(ctx, entry.id);
  if (!v) {
    // "live" on an idle lane = the turn ended; any other key fell out of the log
    const gone = parseRunId(entry.id)?.key === 'live' ? 'This run has finished.' : 'This run is no longer in the log.';
    body.innerHTML = `<div class="cp cp--run">
      <p class="cp__sentence">${gone}</p>
      <div class="cp__acts"><button type="button" class="btn" data-act="run-close">${icon('x', 16)}Close</button></div></div>`;
    return;
  }
  const range = v.live
    ? `<span class="state state--working"><i class="sdot sdot--live" aria-hidden="true"></i>live</span><span>since ${esc(clock(v.from))}</span>`
    : `<span>${esc(clock(v.from))}${v.to && clock(v.to) !== clock(v.from) ? `–${esc(clock(v.to))}` : ''}</span>`;
  const stale = v.stale ? `<p class="cp__warn" role="status">${esc(STALE_TEXT)}</p>` : '';
  const facts = v.facts.length
    ? `<dl class="rfacts">${v.facts.map((f) => `<div><dt>${esc(f.label)}</dt><dd>${esc(f.value)}</dd></div>`).join('')}</dl>`
    : '';
  const bg = v.background.length
    ? `<section class="cp__sec" aria-labelledby="rp-bg"><h4 class="cp__h" id="rp-bg">Background agents <span class="cp__quiet">${v.background.length}</span></h4>
      <ul class="rbg">${v.background.map((b) => `<li><span class="rstep__ini" aria-hidden="true">${initial(b.who)}</span><b>${esc(b.who)}</b><span class="rbg__last">${esc(b.last)}</span></li>`).join('')}</ul></section>`
    : '';
  const steps = v.steps.length
    ? `<ol class="rsteps">${v.steps.map(stepHTML).join('')}</ol>`
    : '<p class="cp__quiet">No steps yet.</p>';
  body.innerHTML = `<div class="cp cp--run">
    <header class="cp__top">
      <h3 class="cp__title" id="rp-sentence" tabindex="-1">Run · ${esc(runLabel(v))}</h3>
      <p class="cp__meta">${range}</p>
      ${stale}
      ${facts}
    </header>
    ${bg}
    <section class="cp__sec" aria-labelledby="rp-steps"><h4 class="cp__h" id="rp-steps">Steps${v.live && v.count >= 25 ? ' <span class="cp__quiet">latest 25 tool steps</span>' : ''}</h4>${steps}</section>
  </div>`;
  linkifyIds(body.querySelector('.rsteps'), ctx.S); // T-ids in step labels open the card panel
}

export function initRunPanel(ctx) {
  registerPanel('run', {
    label: (c, e, { rich } = {}) => {
      const name = LANE_NAME[laneOfId(e.id)] || 'Run';
      return rich ? `${esc(name)} <span class="cp__quiet">· run</span>` : `${name} run`;
    },
    // redraw only on visible change: durations at display granularity (live ms grows every push)
    sig: (c, e) => { const v = viewOf(c, e.id); return JSON.stringify(v ? { ...v, ms: duration(v.ms) } : null); },
    render: (c, body, e) => render(c, body, e),
  });
  document.getElementById('panelBody').addEventListener('click', (e) => {
    if (panelTop()?.kind !== 'run') return;
    if (e.target.closest('button[data-act="run-close"]')) panelPop(ctx);
  });
}
