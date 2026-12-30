// 'agent' panel: job, brain, tools, rule books, memory, last messages + learnings, raw prompt (collapsed).
// Data: /api/architecture/agent/<id> (60 s cache in api.js, loaded on open).
import { esc } from '../../js/model.js';
import { getArchAgent } from './api.js';
import { friendlyName, brainLabel, toolList, splitJob, lastMessages, learningRows } from './arch-logic.js';
import { registerPanel, refreshPanel, panelTop } from './panel.js';
import { agoText } from './logic.js';
import { linkifyIds } from './links.js';
import { icon } from './icons.js';

const REFRESH_MS = 60_000;
const agents = new Map(); // id → { state, data, at, tried }

const refreshIfOurs = (ctx) => { if (panelTop()?.kind === 'agent') refreshPanel(ctx); };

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
  registerPanel('agent', {
    label: (c, e, { rich } = {}) => (rich ? `${esc(friendlyName(e.id))} <span class="cp__quiet">· agent</span>` : friendlyName(e.id)),
    sig: (c, e) => { const a = agents.get(e.id); return JSON.stringify([a?.state || 'idle', a?.at || 0]); },
    render: (c, b, e) => agentPanel(c, b, e),
  });
  document.getElementById('panelBody').addEventListener('click', (e) => {
    const top = panelTop();
    if (top?.kind === 'agent' && e.target.closest('button[data-act="arch-agent-retry"]')) loadAgent(ctx, top.id, { force: true });
  });
}
