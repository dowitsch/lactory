// Factory map drill-downs (R8a). Map unit cards call panelPush(ctx, { kind: 'unit', id }, btn).
// 'unit' (L1): status word + dot, what it does, doing now, facts per kind, recent releases (loops), who the lead talks to.
// 'pair' (R8b, from the Talk view): one lead → agent link: how many briefs in 24 h, the last one, open either side.
// 'agent' (L2): job, brain, tools, rule books, memory, last messages + learnings, raw prompt (L3, collapsed).
// Data: ctx.S.architecture (live) + GET /api/architecture and /api/architecture/agent/<id> (60 s cache in api.js, loaded on open).
import { esc } from '../../js/model.js';
import { getArchitecture, getArchAgent } from './api.js';
import {
  friendlyName, brainLabel, toolList, shortNow, unitLead, findUnit, statusWord, unitWhat, unitFacts, releaseRows, talksTo,
  splitJob, lastMessages, learningRows,
} from './arch-logic.js';
import { pairInfo } from './talk-logic.js';
import { registerPanel, refreshPanel, panelTop, panelPush } from './panel.js';
import { agoText } from './logic.js';
import { linkifyIds } from './links.js';
import { icon } from './icons.js';

const REFRESH_MS = 60_000;
const HOURS = 24;
const KINDS = new Set(['unit', 'agent', 'pair']);
let arch = { state: 'idle', data: null, at: 0, tried: 0 }; // idle | loading | ready | error
const agents = new Map(); // id → { state, data, at, tried }

const dot = (tone) => `<i class="jdot jdot--${tone}" aria-hidden="true"></i>`;
const refreshIfOurs = (ctx) => { if (KINDS.has(panelTop()?.kind)) refreshPanel(ctx); };

function loadArch(ctx, { force = false } = {}) {
  const now = Date.now();
  if (arch.state === 'loading' || (!force && document.hidden)) return;
  if (!force && arch.data && now - arch.at < REFRESH_MS) return;
  if (!force && now - arch.tried < REFRESH_MS) return; // failures wait 60 s too (renders run on live ticks)
  arch = { ...arch, state: arch.data ? 'ready' : 'loading', tried: now };
  if (force) refreshIfOurs(ctx); // from a click; renders call this themselves and draw the loading state
  getArchitecture(HOURS).then((j) => {
    arch = j ? { state: 'ready', data: j, at: Date.now(), tried: arch.tried } : { state: arch.data ? 'ready' : 'error', data: arch.data, at: arch.at, tried: arch.tried };
    refreshIfOurs(ctx);
  });
}

function loadAgent(ctx, id, { force = false } = {}) {
  const now = Date.now();
  const a = agents.get(id) || { state: 'idle', data: null, at: 0, tried: 0 };
  if (a.state === 'loading' || (!force && document.hidden)) return;
  if (!force && a.data && now - a.at < REFRESH_MS) return;
  if (!force && now - a.tried < REFRESH_MS) return;
  agents.set(id, { ...a, state: a.data ? 'ready' : 'loading', tried: now });
  if (force) refreshIfOurs(ctx);
  getArchAgent(id).then((j) => {
    const cur = agents.get(id);
    agents.set(id, j ? { state: 'ready', data: j, at: Date.now(), tried: cur.tried } : { ...cur, state: cur.data ? 'ready' : 'error' });
    if (panelTop()?.kind === 'agent' && panelTop()?.id === id) refreshPanel(ctx);
  });
}

const errorHTML = (what, act) => `<div class="ap__err" role="alert"><p class="cp__sentence">${esc(what)}</p>
  <button type="button" class="btn ap__retry" data-act="${act}">${icon('refresh', 16)}Retry</button></div>`;
const skelRows = (n) => `<div class="ap__skel" aria-busy="true"><span class="sr-only">Loading…</span>${'<span class="skel skel--bar"></span>'.repeat(n)}</div>`;
const sec = (id, title, inner, count = null) => `<section class="cp__sec" aria-labelledby="${id}"><h3 class="cp__h" id="${id}">${esc(title)}${count !== null ? ` <span class="cp__quiet">${count}</span>` : ''}</h3>${inner}</section>`;

// ---------- L1: unit ----------
function talksHTML(leadId) {
  if (arch.state === 'error' && !arch.data) return sec('ap-talk', 'Talks to', errorHTML('Could not load who it talks to.', 'arch-retry'));
  if (!arch.data) return sec('ap-talk', 'Talks to', skelRows(3));
  const rows = talksTo(arch.data.comms, leadId);
  if (!rows.length) return sec('ap-talk', 'Talks to', '<p class="cp__quiet">No hand-offs in the last 24 h.</p>');
  const li = (r) => `<li><button type="button" class="ap__talk" id="ap-talk-${esc(r.to)}" data-agent="${esc(r.to)}" aria-label="${esc(`${r.name}, ${r.count} times in 24 h${r.last ? `, last: ${r.last}` : ''}. Open agent`)}">
    <span class="ap__talk-top"><span class="ap__talk-name">${esc(r.name)}</span><span class="ap__talk-n">${r.count}× in 24 h</span></span>
    ${r.last ? `<span class="ap__talk-last">${esc(r.last)}</span>` : ''}
    ${icon('chevronRight', 16, 'ap__talk-go')}</button></li>`;
  return sec('ap-talk', 'Talks to', `<ul class="ap__talks">${rows.map(li).join('')}</ul>`);
}

function unitPanel(ctx, body, entry) {
  const found = findUnit(ctx.S?.architecture, entry.id);
  if (!found) {
    body.innerHTML = `<div class="cp"><p class="cp__sentence">${ctx.S ? 'This part of the factory is not on the map any more.' : 'Loading…'}</p></div>`;
    return;
  }
  const { unit, layer } = found;
  const leadId = unitLead(unit.id);
  if (leadId) loadArch(ctx);
  const lead = leadId ? (arch.data?.leads || []).find((l) => l.id === leadId) : null;
  const st = statusWord(unit.status);
  const what = unitWhat(unit, lead, layer);
  const now = shortNow(unit.now);
  const facts = unitFacts(unit);
  const rel = unit.kind === 'loop' ? releaseRows(unit.releases) : [];
  body.innerHTML = `<div class="cp ap">
    <header class="cp__top">
      <p class="jh__status ap__status">${dot(st.tone)}<span>${esc(st.word)}</span></p>
      ${what ? `<p class="ap__what">${esc(what)}</p>` : ''}
    </header>
    ${now ? sec('ap-now', 'Doing now', `<p class="ap__now">${esc(now)}</p>`) : ''}
    ${facts.length ? `<dl class="ap__facts">${facts.map((f) => `<div><dt>${esc(f.label)}</dt><dd${f.card ? '' : ' data-no-link'}>${esc(f.value)}</dd></div>`).join('')}</dl>` : ''}
    ${rel.length ? sec('ap-rel', 'Recent releases', `<ul class="ap__rels">${rel.map((r) => `<li><span class="ap__rid">${esc(r.id)}</span><span class="ap__rt">${esc(r.title)}</span>${r.ago ? `<span class="ap__ago">${esc(r.ago)}</span>` : ''}</li>`).join('')}</ul>`) : ''}
    ${leadId ? talksHTML(leadId) : ''}
  </div>`;
  if (ctx.S) linkifyIds(body, ctx.S);
}

// ---------- pair (Talk view) ----------
function pairPanel(ctx, body, entry) {
  loadArch(ctx);
  if (arch.state === 'error' && !arch.data) { body.innerHTML = `<div class="cp">${errorHTML('Could not load these briefs.', 'arch-retry')}</div>`; return; }
  if (!arch.data) { body.innerHTML = `<div class="cp" aria-label="Loading briefs"><span class="skel skel--line"></span>${skelRows(3)}</div>`; return; }
  const p = pairInfo(arch.data, entry.id, Date.now());
  const l = p.link;
  const open = (id, name) => `<button type="button" class="btn ap__open" data-agent="${esc(id)}">${esc(`Open ${name}`)}${icon('chevronRight', 16)}</button>`;
  body.innerHTML = `<div class="cp ap">
    <header class="cp__top">
      <p class="ap__what">${l ? esc(`${l.count} brief${l.count === 1 ? '' : 's'} in the last ${HOURS} h`) : esc(`No briefs between them in the last ${HOURS} h`)}</p>
    </header>
    ${l && (l.last || l.ago) ? sec('ap-last', 'Last brief', `<p class="ap__brief">${esc(l.last || '—')}</p>${l.ago ? `<p class="cp__quiet">${esc(l.ago)}</p>` : ''}`) : ''}
    <div class="ap__pair-acts">${p.from ? open(p.from, p.fromName) : ''}${p.to ? open(p.to, p.toName) : ''}</div>
  </div>`;
}
const pairLabel = (c, e) => { const p = pairInfo(arch.data, e.id); return `${p.fromName} → ${p.toName}`; };

// ---------- L2: agent ----------
function agentPanel(ctx, body, entry) {
  const id = entry.id;
  loadAgent(ctx, id);
  const a = agents.get(id) || { state: 'loading' };
  if (a.state === 'error' && !a.data) { body.innerHTML = `<div class="cp">${errorHTML('Could not load this agent. The rest of the console still works.', 'arch-agent-retry')}</div>`; return; }
  if (!a.data) { body.innerHTML = `<div class="cp" aria-label="Loading agent"><span class="skel skel--line"></span>${skelRows(4)}</div>`; return; }
  const d = a.data;
  const job = splitJob(d.description || d.lead?.what || '');
  const brain = brainLabel(d.model);
  const tools = toolList(d.tools);
  const rules = (d.rules || []).filter((r) => r && r.file);
  const memory = Array.isArray(d.memory) ? d.memory.length : Number(d.memory) || 0;
  const msgs = lastMessages(d.messages);
  const learn = learningRows(d.learnings);
  const fileName = (f) => String(f).split('/').pop();
  const msgLi = (m) => `<li class="ap__msg"><span class="ap__msg-top"><span>${esc(friendlyName(m.from))}${m.to ? ` → ${esc(friendlyName(m.to))}` : ''}</span>${m.ts ? `<span class="ap__ago">${esc(agoText(Date.now() - m.ts))}</span>` : ''}</span><span class="ap__msg-text">${esc(m.text)}</span></li>`;
  body.innerHTML = `<div class="cp ap">
    <header class="cp__top">
      ${job.first ? `<p class="ap__job">${esc(job.first)}</p>` : '<p class="cp__quiet">No job description.</p>'}
      ${job.rest ? `<details class="jdis"><summary>${icon('chevronRight', 16)}More</summary><p class="ap__more">${esc(job.rest)}</p></details>` : ''}
      <p class="cp__meta">${brain ? `<span class="ap__chip ap__chip--brain">${esc(brain)}</span>` : ''}${d.stage ? `<span>${esc(d.stage)}</span>` : ''}<span>${memory ? `${memory} memory note${memory === 1 ? '' : 's'}` : 'No memory notes'}</span></p>
    </header>
    ${sec('ap-tools', 'Tools', `<ul class="ap__chips">${tools.map((t) => `<li class="ap__chip">${esc(t)}</li>`).join('')}</ul>`)}
    ${rules.length ? sec('ap-rules', 'Rule books', `<div class="ap__books">${rules.map((r) => `<details class="jdis ap__book"><summary>${icon('chevronRight', 16)}${esc(fileName(r.file))}</summary><pre class="ap__pre" tabindex="0" aria-label="${esc(fileName(r.file))}">${esc(r.text)}</pre></details>`).join('')}</div>`, rules.length) : ''}
    ${msgs.length ? sec('ap-msgs', 'Last messages', `<ul class="ap__msgs">${msgs.map(msgLi).join('')}</ul>`) : ''}
    ${learn.length ? sec('ap-learn', 'Learnings', `<ul class="ap__learn">${learn.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`) : ''}
    ${d.prompt ? `<details class="jdis ap__book"><summary>${icon('chevronRight', 16)}Prompt</summary><pre class="ap__pre" tabindex="0" aria-label="Prompt">${esc(d.prompt)}</pre></details>` : ''}
  </div>`;
}

// ---------- init ----------
export function initArchPanel(ctx) {
  registerPanel('unit', {
    label: (c, e, { rich } = {}) => {
      const label = findUnit(c.S?.architecture, e.id)?.unit.label || friendlyName(e.id);
      return rich ? esc(label) : label;
    },
    // live ticks redraw only when the unit, the map data or the minute ("… ago") changed
    sig: (c, e) => {
      const f = findUnit(c.S?.architecture, e.id);
      return JSON.stringify([f?.unit || null, f?.layer?.purpose || '', arch.state, arch.at, !!c.S?.board, Math.floor(Date.now() / 60_000)]);
    },
    render: (c, b, e) => unitPanel(c, b, e),
  });
  registerPanel('pair', {
    label: (c, e, { rich } = {}) => (rich ? esc(pairLabel(c, e)) : pairLabel(c, e)),
    sig: () => JSON.stringify([arch.state, arch.at, Math.floor(Date.now() / 60_000)]),
    render: (c, b, e) => pairPanel(c, b, e),
  });
  registerPanel('agent', {
    label: (c, e, { rich } = {}) => (rich ? `${esc(friendlyName(e.id))} <span class="cp__quiet">· agent</span>` : friendlyName(e.id)),
    sig: (c, e) => { const a = agents.get(e.id); return JSON.stringify([a?.state || 'idle', a?.at || 0]); },
    render: (c, b, e) => agentPanel(c, b, e),
  });
  document.getElementById('panelBody').addEventListener('click', (e) => {
    const top = panelTop();
    if (!KINDS.has(top?.kind)) return;
    const act = e.target.closest('button[data-act]')?.dataset.act;
    if (act === 'arch-retry') { loadArch(ctx, { force: true }); return; }
    if (act === 'arch-agent-retry' && top.kind === 'agent') { loadAgent(ctx, top.id, { force: true }); return; }
    const b = top.kind === 'unit' || top.kind === 'pair' ? e.target.closest('button[data-agent]') : null;
    if (b) panelPush(ctx, { kind: 'agent', id: b.dataset.agent }, b);
  });
}
