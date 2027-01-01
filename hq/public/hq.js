// lactory HQ client — hash routes: #/overview · #/chief · #/workers · #/f/<slug>. No build step, no dependencies.
import { creationSteps, esc, md, ago, boardChips, route, dur, chatItems, spark, paceLabel, workerState, jobCls, teamName, factoryStatus, plainLine, calm } from './hq-logic.js';
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
const ic = (name, size = 15) => icon(name, size);
for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon, Number(el.dataset.size) || 20);
let projects = [];
let creating = [];
const unfinished = (p) => p.status === 'creating' && !p.summary.up; // setup stopped halfway: continue it, don't start it
const listed = () => projects.filter((p) => !creating.includes(p.slug)); // while it is being created it has its own entry
let current = route(location.hash);
let chiefData = null;
let dirData = null;
let hostData = null;
let wData = null;
let wMsgTo = '';
let pending = null;
let feedKey = '';
let stickBottom = true; // true while the reader is at the bottom of the chat // optimistic human message until the server echoes it
let frameSlug = null;

const toast = (t) => { const el = $('toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 3500); };
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-factory-ui': '1' }, body: JSON.stringify(body || {}) }).then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => ({})) }));

async function loadProjects() {
  try {
    const d = await (await fetch('/api/projects')).json();
    projects = d.projects; creating = d.creating || [];
    renderRail(); if (current.view === 'overview') renderOverview(); if (current.view === 'factory') renderFactory();
  } catch { /* HQ restarting */ }
}
async function loadChief() {
  try { chiefData = await (await fetch('/api/chief')).json(); renderChiefDot(); notifyReport(chiefData); if (current.view === 'chief') renderChief(); } catch {}
}
async function loadDirs() {
  try { dirData = await (await fetch('/api/directives')).json(); renderDirsEverywhere(); } catch {}
}
let limitData = null;
async function loadHost() {
  try { hostData = await (await fetch('/api/host')).json(); limitData = await (await fetch('/api/limits')).json(); if (current.view === 'chief' && !current.directive) renderHost(); } catch {}
}

function renderRail() {
  $('factoryList').innerHTML = listed().map((p, i) => {
    const s = p.summary; const st = factoryStatus(p);
    return `<a class="f-item" role="listitem" href="#/f/${esc(p.slug)}" ${current.slug === p.slug ? 'aria-current="page"' : ''} title="${i < 9 ? `Key ${i + 1}` : ''}">
      <span class="dot ${st.key}" aria-hidden="true"></span><span class="label">${esc(p.title)}<span class="sub2">${esc(st.word)}</span></span>${s.needs ? `<span class="badge" aria-hidden="true">${s.needs}</span>` : ''}</a>`;
  }).join('') + creating.map((c) => `<button type="button" class="f-item" role="listitem" data-creating="${esc(c)}"><span class="dot working"></span><span class="label">${esc(c)}<span class="sub2">being created…</span></span></button>`).join('');
  for (const a of document.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === current.view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}
function renderChiefDot() {
  $('chiefDot').className = `dot ${chiefData?.working ? 'working' : 'idle'}`;
  const l = chiefData?.live;
  $('chiefRailSub').textContent = chiefData?.working ? `${l?.label || 'Working'}${chiefData.queued ? ` · +${chiefData.queued} queued` : ''}` : chiefData ? (chiefData.lastRunAt ? `Checked ${ago(chiefData.lastRunAt)}` : 'Never ran') : '';
}

function renderOverview() {
  const total = projects.reduce((a, p) => ({ shipped: a.shipped + p.summary.shippedToday, needs: a.needs + p.summary.needs, working: a.working + (p.summary.working.length ? 1 : 0) }), { shipped: 0, needs: 0, working: 0 });
  $('overviewSub').textContent = projects.length ? [`${projects.length} ${projects.length === 1 ? 'factory' : 'factories'}`, total.working && `${total.working} working`, total.shipped && `${total.shipped} shipped today`, total.needs && `${total.needs} waiting for you`].filter(Boolean).join(' · ') : '';
  $('empty').hidden = projects.length > 0 || creating.length > 0;
  $('cards').innerHTML = listed().map((p) => {
    const s = p.summary; const st = factoryStatus(p);
    const extra = [s.shipping && `<span class="chip">${ic('truck')}Publishing ${esc(s.shipping)}</span>`, s.fullSend && `<span class="chip">${ic('rocket')}Full send</span>`, p.kind === 'linked' && '<span class="chip">Linked</span>'].filter(Boolean).join('');
    return `<button class="card is-${st.key}" type="button" data-slug="${esc(p.slug)}">
      <span class="card-top"><b class="card-name">${esc(p.title)}</b><span class="state-word s-${st.key}"><i class="dot ${st.key}" aria-hidden="true"></i>${esc(st.word)}</span></span>
      <span class="last">${s.last ? `${esc(plainLine(s.last))} <span class="nowrap">· ${ago(s.lastTs)}</span>` : s.up ? 'Nothing has happened here yet.' : unfinished(p) ? 'Open it to continue the setup.' : 'Open it to start it again.'}</span>
      ${extra ? `<span class="chips">${extra}</span>` : ''}
      ${s.up ? `<span class="counts">${boardChips(s.board).map((c) => { const [n, ...w] = c.split(' '); return `<span><b>${n}</b> ${esc(w.join(' '))}</span>`; }).join('')}</span>` : ''}
    </button>`;
  }).join('');
}

function renderFactory() {
  const p = projects.find((x) => x.slug === current.slug);
  if (!p) { $('fTitle').textContent = current.slug; $('frameMsg').hidden = false; $('frameMsg').textContent = 'Unknown factory.'; return; }
  $('fDot').className = `dot ${factoryStatus(p).key}`;
  $('fTitle').textContent = p.title;
  $('view-factory').classList.toggle('own-bar', !!(p.summary.up && p.summary.line));
  $('fMeta').textContent = p.kind === 'linked' ? 'linked' : p.kind === 'adopted' ? `adopted · console :${p.consolePort}` : factoryStatus(p).word;
  const src = p.consolePath || p.url;
  const appUrl = p.appPort ? `${location.protocol}//${location.hostname}:${p.appPort}` : '';
  $('fApp').hidden = !appUrl; if (appUrl) $('fApp').href = appUrl;
  $('fLive').hidden = !p.liveUrl; if (p.liveUrl) $('fLive').href = p.liveUrl;
  $('fOpen').href = src || '#';
  if (frameSlug !== p.slug) {
    frameSlug = p.slug;
    $('frame').src = src || 'about:blank';
  }
  const down = !p.summary.up && p.kind !== 'linked';
  $('frameMsg').hidden = !down;
  if (!down) $('frameMsg').dataset.for = '';
  const state = `${p.slug}:${unfinished(p)}`;
  if (down && $('frameMsg').dataset.for !== state) $('frameMsg').innerHTML = unfinished(p) ? `<div><h2>${esc(p.title)} isn’t set up yet</h2><p>Setup stopped before it was done. Continue picks up where it stopped.</p><button type="button" class="primary" data-continue="${esc(p.slug)}">Continue</button></div>` : `<div><h2>${esc(p.title)} is not running</h2><p>Your app and its data are safe.</p><button type="button" class="primary" data-start="${esc(p.slug)}">Start it</button></div>`;
  if (down) $('frameMsg').dataset.for = state;
}

const REASON = { human: 'your message', hourly: 'hourly check', directive: 'direction' };
function liveText(c) {
  if (!c.working) {
    const next = c.lastRunAt ? Math.max(0, c.everyMinutes * 60_000 - (Date.now() - c.lastRunAt)) : 0;
    return `<span class="dot idle"></span><strong>Free</strong><span class="muted">last run ${c.lastRunAt ? ago(c.lastRunAt) : 'never'} · next check in ${dur(next)}${c.sessionId ? ` · session ${esc(c.sessionId.slice(0, 8))} (${c.sessionRuns || 0} runs)` : ' · next run starts a fresh session'}</span>`;
  }
  const l = c.live || {};
  const phase = { starting: 'starting Claude…', thinking: 'thinking…', writing: 'writing…', tool: `running ${esc(l.tool || 'a tool')}` }[l.phase] || 'working…';
  const stale = l.lastTs && Date.now() - l.lastTs > 120_000 ? ` <span class="warn-t">· no output for ${dur(Date.now() - l.lastTs)}</span>` : '';
  return `<span class="dot working"></span><strong>Working</strong><span>· ${esc(l.label || REASON[l.reason] || 'run')} · ${phase}${l.phase === 'tool' && l.detail ? ` <code>${esc(l.detail.slice(0, 90))}</code>` : ''}</span><span class="muted">· ${dur(Date.now() - (l.since || c.startedAt))} · ${l.tools || 0} tools${c.queued ? ` · ${c.queued} queued: ${c.queue.map((q) => esc(q.label)).join(', ')}` : ''}</span>${stale}`;
}
const STATE = { sent: 'Sent', queued: 'Queued: the Chief is busy, this runs next', reading: 'The Chief is on it', answered: 'Answered', failed: 'The run failed', pending: 'Sending…' };
function runHtml(r) {
  const head = `${ic(r.reason === 'human' ? 'message' : r.reason === 'directive' ? 'target' : 'broom')} ${esc(r.label || REASON[r.reason] || 'run')}`;
  const stats = r.end ? `${dur(r.end.ms)} · ${r.end.tools} tools${r.report?.cost ? ` · $${Number(r.report.cost).toFixed(2)}` : ''}${r.end.code ? ` · exit ${r.end.code}` : ''}` : `${r.tools.length} tools so far`;
  const tools = r.tools.map((t) => `<div class="tool">${esc(t.name)} ${esc(t.detail || '')}</div>`).join('');
  const lastTools = r.tools.slice(-3).map((t) => `<div class="tool">${esc(t.name)} ${esc(t.detail || '')}</div>`).join('');
  const texts = r.report ? [] : r.texts;
  const body = r.report ? `<div class="msg report"><div class="meta"><span>Chief${r.reason === 'hourly' ? ' · hourly report' : ''}</span><span>${ago(r.report.ts)}</span></div>${md(r.report.text)}</div>`
    : texts.map((t) => `<div class="msg"><div class="meta"><span>Chief</span><span>${ago(t.ts)}</span></div>${md(t.text)}</div>`).join('');
  const running = !r.end;
  return `<div class="run ${running ? 'running' : ''}"><div class="run-head"><span>${head}</span><span class="muted">${running ? '<span class="dot working"></span> ' : ''}${stats} · ${ago(r.ts)}</span></div>
    ${r.tools.length ? (running ? `<div class="tools-live">${r.tools.length > 3 ? `<div class="tool muted">… ${r.tools.length - 3} earlier steps</div>` : ''}${lastTools}</div>` : `<details class="tools" data-k="${esc(r.msgId || r.ts)}"><summary>${r.tools.length} steps</summary>${tools}</details>`) : ''}
    ${body}${running ? '<div class="typing" aria-label="Chief is working"><span></span><span></span><span></span></div>' : ''}</div>`;
}
function renderChief() {
  const c = chiefData; if (!c) return;
  if (current.directive) return renderDirective();
  $('chiefSub').textContent = `checks every ${c.everyMinutes} min · model ${c.model} · spent $${c.cost}`;
  $('liveBar').innerHTML = liveText(c);
  $('liveBar').className = `live-bar ${c.working ? 'on' : ''}`;
  $('chiefStop').disabled = !c.working && !c.queued;
  $('chiefNew').disabled = !!c.working;
  const feed = $('feed');
  // Redraw only when something changed (new event, run phase/tool, your pending message, or the minute for "x min ago").
  // A redraw every 2 s reset open <details> and moved the text under the reader (the human, 2026-12-30: "it jumps around").
  const lastEv = c.events.at(-1);
  const key = [c.events.length, lastEv?.ts, c.live?.phase, c.live?.tools, pending?.ts, Math.floor(Date.now() / 60000)].join('|');
  if (key === feedKey && feed.childElementCount) { renderSide(); return; }
  feedKey = key;
  const prevTop = feed.scrollTop;
  const open = new Set([...feed.querySelectorAll('details[open][data-k]')].map((d) => d.dataset.k));
  const items = chatItems(c.events, c.live);
  if (pending && !items.some((i) => i.kind === 'human' && i.text === pending.text && i.ts >= pending.ts - 5000)) items.push({ kind: 'human', ts: pending.ts, text: pending.text, state: 'pending' });
  else pending = null;
  feed.innerHTML = items.map((it) => {
    if (it.kind === 'human') return `<div class="msg human"><div class="meta"><span>You</span><span>${ago(it.ts)}</span></div>${md(it.text, true)}<div class="state s-${it.state}">${STATE[it.state] || ''}</div></div>`;
    if (it.kind === 'run') return runHtml(it);
    if (it.kind === 'tool') return `<div class="tool">${esc(it.name)} ${esc(it.detail || '')}</div>`;
    if (it.kind === 'chief') return `<div class="msg"><div class="meta"><span>Chief</span><span>${ago(it.ts)}</span></div>${md(it.text)}</div>`;
    if (it.kind === 'report') return `<div class="msg report"><div class="meta"><span>Chief report${it.reason === 'hourly' ? ' · hourly' : ''}${it.cost ? ` · $${Number(it.cost).toFixed(2)}` : ''}</span><span>${ago(it.ts)}</span></div>${md(it.text)}</div>`;
    return `<div class="sys ${esc(it.sub)}">${esc(calm(it.text))} <span class="muted">· ${ago(it.ts)}</span></div>`;
  }).join('') || '<p class="muted">No runs yet. The Chief checks every factory once an hour — or press “Run check now”.</p>';
  for (const d of feed.querySelectorAll('details[data-k]')) if (open.has(d.dataset.k)) d.open = true;
  feed.scrollTop = stickBottom ? feed.scrollHeight : prevTop; // follow new messages only while you are at the bottom
  renderSide();
}

// ---------- side panels ----------
function bar(done, total, expected) {
  const pct = total ? Math.min(100, (done / total) * 100) : 0;
  const ex = total && expected != null ? Math.min(100, (expected / total) * 100) : null;
  return `<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}"><span style="width:${pct}%"></span>${ex != null ? `<i style="left:${ex}%" title="expected by now: ${expected}"></i>` : ''}</div>`;
}
function dirCard(d, compact = false) {
  const p = d.progress || { done: 0, total: 0 }; const pl = paceLabel(d);
  const left = d.deadline ? (d.deadline > Date.now() ? `${dur(d.deadline - Date.now())} left` : `deadline ${ago(d.deadline)}`) : 'no deadline';
  const last = (d.steps || []).filter((s) => s.by === 'chief').at(-1);
  return `<a class="dir ${compact ? 'compact' : ''} ${esc(pl.cls)}" href="#/d/${esc(d.id)}">
    <div class="dir-top"><strong>${esc(d.id)}</strong><span class="dir-text">${esc(d.text)}</span></div>
    <div class="dir-nums"><b>${p.done}/${p.total || '?'}</b> done <span class="pill ${esc(pl.cls)}">${esc(pl.text)}</span><span class="muted">${esc(left)}</span></div>
    ${bar(p.done, p.total, d.pace?.expected)}
    ${!compact && last ? `<div class="dir-last muted">Chief ${ago(last.ts)}: ${esc(last.text.replace(/\s+/g, ' ').slice(0, 140))}</div>` : ''}
  </a>`;
}
function renderDirsEverywhere() {
  const ds = dirData?.directives || [];
  const act = ds.filter((d) => ['scoping', 'active'].includes(d.status));
  $('railDirs').innerHTML = act.map((d) => `<a class="rail-dir" href="#/d/${esc(d.id)}" title="${esc(d.text)}"><span>${esc(d.text.slice(0, 26))}${d.text.length > 26 ? '…' : ''}</span><b>${d.progress?.done || 0}/${d.progress?.total || '?'}</b></a>`).join('');
  $('overviewDirs').innerHTML = act.length ? `<h2 class="h2">Active directions</h2><div class="dir-grid">${act.map((d) => dirCard(d)).join('')}</div>` : '';
  if (current.view === 'chief') { if (current.directive) renderDirective(); else renderSide(); }
}
function renderSide() {
  const ds = dirData?.directives || [];
  const act = ds.filter((d) => ['scoping', 'active'].includes(d.status));
  const old = ds.filter((d) => !['scoping', 'active'].includes(d.status)).slice(0, 4);
  $('dirList').innerHTML = (act.map((d) => dirCard(d)).join('') || '<p class="muted small">A direction is a goal for all your factories, like “ship every open card tonight”. The Chief plans it, tells every team and reports here.</p>')
    + (old.length ? `<details class="old"><summary>${old.length} closed</summary>${old.map((d) => dirCard(d, true)).join('')}</details>` : '');
  const pr = dirData?.priorities || {};
  $('prioList').innerHTML = (pr.priorities || []).map((x) => `<li>${esc(x)}</li>`).join('') || '<li class="muted none">None set yet. The Chief picks them after its next check.</li>';
  $('prioAge').textContent = pr.updatedAt ? `set ${ago(pr.updatedAt)}` : '';
  const g = { ...(dirData?.goals?.['*'] || {}) };
  const h = hostData || {};
  const rows = [
    ['Cards shipped in 6 h', `≥ ${g.boardCardsPer6h ?? '–'}`, ''],
    ['Test run, usual / longest', `≤ ${g.ciP50 ?? '–'} / ${g.ciMax ?? '–'} min`, ''],
    ['Publishing, usual / longest', `≤ ${g.shipP50 ?? '–'} / ${g.shipMax ?? '–'} min`, ''],
    ['Dollars per card', `≤ ${g.usdPerCard ?? '–'}`, ''],
    ['Load per CPU', `≤ ${g.load ?? '–'}`, h.cpus ? `${(h.load1 / h.cpus).toFixed(1)}` : '', h.cpus && g.load && h.load1 / h.cpus > g.load],
    ['Swap', `≤ ${Math.round((g.swap ?? 0) * 100)}%`, h.swap != null ? `${Math.round(h.swap * 100)}%` : '', g.swap != null && h.swap > g.swap],
  ];
  const set = rows.filter(([, v]) => !v.includes('–')); // a goal nobody set is noise
  $('goalPanel').hidden = !Object.keys(g).length;
  $('goalList').innerHTML = `<table><tbody>${set.map(([k, v, now, bad]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td><td class="${bad ? 'bad-t' : now ? 'ok-t' : ''}">${esc(now)}</td></tr>`).join('')}</tbody></table>`;
  const fs = $('dirFactory');
  if (fs.options.length !== projects.length + 1) fs.innerHTML = '<option value="*">all</option>' + projects.map((p) => `<option value="${esc(p.slug)}">${esc(p.title)}</option>`).join('');
  renderHost();
}
const GROUP = { factory: 'factories', production: 'apps', homelab: 'other services', other: 'other' };
function renderHost() {
  const h = hostData; if (!h || !h.ts) { $('hostBox').innerHTML = '<p class="muted small">waiting for the first sample…</p>'; return; }
  $('hostAge').textContent = ago(h.ts);
  const per = h.load1 / h.cpus;
  const lv = { ok: 'ok', high: 'warn', critical: 'bad' }[h.level] || '';
  const hist = h.history || [];
  const loads = hist.map((x) => x.load1);
  const total = Object.values(h.groups || {}).reduce((a, b) => a + b, 0) || 1;
  const cap = h.cpus * 100;
  const groups = Object.entries(h.groups || {}).sort((a, b) => b[1] - a[1]);
  const top = (h.containers || []).filter((c) => c.cpu >= 1 || c.background).slice(0, 12);
  const lp = limitData?.plan;
  $('hostBox').innerHTML = `${lp ? `<div class="host-top" title="${esc(limitData.line)}"><span class="pill ${{ ok: 'ok', slow: 'warn', brake: 'warn', stop: 'bad' }[lp.level]}">${esc(lp.level)}</span> Claude limit: ${lp.h5 ? `5 h <b>${Math.round(lp.h5.used * 100)}%</b>` : '5 h window empty'}${lp.week ? ` · week <b>${Math.round(lp.week.used * 100)}%</b> (even pace ${Math.round(lp.week.even * 100)}%)` : ''}</div>` : ''}
    <div class="host-top"><span class="pill ${lv}">${esc(h.level)}</span> load <b>${h.load1.toFixed(1)}</b> on ${h.cpus} CPUs (${per.toFixed(1)}/CPU) · swap <b>${Math.round(h.swap * 100)}%</b> · RAM free ${Math.round((h.memAvail / h.memTotal) * 100)}%</div>
    <svg class="spark" viewBox="0 0 240 36" preserveAspectRatio="none" aria-label="load, last hour"><line x1="0" x2="240" y1="${36 - (h.cpus / Math.max(h.cpus * 2, ...loads)) * 36}" y2="${36 - (h.cpus / Math.max(h.cpus * 2, ...loads)) * 36}" class="ref"/><path d="${spark(loads, 240, 36, Math.max(h.cpus * 2, ...loads))}"/></svg>
    <div class="muted small">load, last ${dur((hist.at(-1)?.ts || 0) - (hist[0]?.ts || 0))} · dashed = ${h.cpus} (1 per CPU)</div>
    <div class="stack" aria-label="CPU by group">${groups.map(([g, v]) => `<span class="g-${esc(g)}" style="width:${(v / Math.max(cap, total)) * 100}%" title="${esc(GROUP[g] || g)} ${v.toFixed(0)}%"></span>`).join('')}</div>
    <div class="legend">${groups.map(([g, v]) => `<span><i class="g-${esc(g)}"></i>${esc(GROUP[g] || g)} ${v.toFixed(0)}%</span>`).join('')}<span class="muted">of ${cap}%</span></div>
    <table class="ctr"><tbody>${top.map((c) => `<tr><th title="${esc(c.project)}">${esc(c.name)}${c.background ? ` <span class="pill ${c.cap ? 'warn' : ''}" title="background container — the HQ governor caps it while factories work">${c.cap ? `capped ${c.cap} CPU` : 'background'}</span>` : ''}</th><td><div class="cbar"><span class="g-${esc(c.group)}" style="width:${Math.min(100, c.cpu / h.cpus)}%"></span></div></td><td>${c.cpu.toFixed(0)}%</td></tr>`).join('')}</tbody></table>
    ${(h.actions || []).length ? `<details class="acts"><summary>Governor: ${h.actions.length} actions · last ${ago(h.actions.at(-1).ts)}</summary>${h.actions.slice().reverse().map((a) => `<div class="small">${ago(a.ts)} · ${a.cpus ? `capped <b>${esc(a.name)}</b> to ${a.cpus} CPU` : `released <b>${esc(a.name)}</b>`} — ${esc(a.why)}${a.ok ? '' : ' (failed)'}</div>`).join('')}</details>` : `<div class="muted small">Governor ${h.governor ? 'on' : 'off'} · background: ${Object.keys(h.background || {}).map(esc).join(', ') || 'none'}</div>`}`;
}

// ---------- directive detail ----------
const KIND = { plan: 'plan', check: 'check', enforce: 'order', note: 'note', risk: 'risk', progress: 'progress', system: 'system', result: 'result' };
let stepFilter = 'all';
function renderDirective() {
  const d = (dirData?.directives || []).find((x) => x.id === current.directive);
  if (!d) { $('dTitle').textContent = current.directive; $('dBody').innerHTML = '<p class="muted">Loading…</p>'; return; }
  const p = d.progress || { done: 0, total: 0 }; const pl = paceLabel(d);
  $('dTitle').textContent = `${d.id}: ${d.text}`;
  $('dSub').innerHTML = `Given ${ago(d.createdAt)} · ${d.deadline ? `deadline ${new Date(d.deadline).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })} (${d.deadline > Date.now() ? `${dur(d.deadline - Date.now())} left` : 'passed'})` : 'no deadline'} · factories: ${esc(d.factories.join(', ').replace('*', 'all'))} · Chief checks every ${d.checkEveryMinutes || 20} min${d.lastCheckAt ? `, last ${ago(d.lastCheckAt)}` : ''}`;
  const active = ['scoping', 'active'].includes(d.status);
  $('dCancel').hidden = !active; $('dCheck').hidden = !active;
  const counts = {}; for (const s of d.steps || []) counts[s.kind] = (counts[s.kind] || 0) + 1;
  const steps = (d.steps || []).filter((s) => stepFilter === 'all' || s.kind === stepFilter).slice().reverse();
  const open = d.openCards || [];
  const byStatus = {}; for (const c of open) byStatus[c.status] = (byStatus[c.status] || 0) + 1;
  $('dBody').innerHTML = `
    <div class="d-hero ${esc(pl.cls)}">
      <div class="big"><b>${p.done}</b><span>/ ${p.total || '?'}</span></div>
      <div class="grow">${bar(p.done, p.total, d.pace?.expected)}<div class="dir-nums"><span class="pill ${esc(pl.cls)}">${esc(pl.text)}</span>${d.pace?.expected != null ? `<span class="muted">expected by now: ${d.pace.expected}</span>` : ''}${p.dropped ? `<span class="muted">${p.dropped} dropped</span>` : ''}${d.scope?.auto ? '<span class="muted">scope: every open card when given</span>' : d.scope?.kind === 'manual' ? `<span class="muted">counting: ${esc(d.scope.what || '')}</span>` : ''}</div></div>
    </div>
    <div class="d-cols">
      <section class="panel"><div class="panel-head"><h2>${ic('map', 18)}Chief's plan</h2></div>${d.plan ? `<div class="plan">${md(d.plan)}</div>` : '<p class="muted small">Not written yet — the Chief writes it at kickoff.</p>'}
        <div class="panel-head" style="margin-top:14px"><h2>${ic('board', 18)}Open cards (${open.length})</h2><span class="muted small">${Object.entries(byStatus).map(([k, v]) => `${v} ${esc(k)}`).join(' · ')}</span></div>
        <ul class="cards-open">${open.map((c) => `<li><code>${esc(c.id)}</code> <span class="pill st-${esc(c.status)}">${esc(c.status)}</span> ${esc(c.title || '')} <span class="muted small">${esc(c.factory)}</span></li>`).join('') || '<li class="muted">nothing open</li>'}</ul>
        ${(d.doneIds || []).length ? `<details><summary>${d.doneIds.length} done</summary><p class="small">${d.doneIds.map(esc).join(', ')}</p></details>` : ''}
        <form id="dNote" class="dir-form" ${active ? '' : 'hidden'}><label class="small muted" for="dNoteText">Tell the Chief about this direction (it is logged here and the Chief answers in the chat)</label><textarea id="dNoteText" rows="2" placeholder="e.g. T-533 first, the 3D house matters most"></textarea><div class="actions"><button class="primary" type="submit">Send</button></div></form>
      </section>
      <section class="panel"><div class="panel-head"><h2>${ic('list', 18)}What was done (${(d.steps || []).length})</h2></div>
        <div class="filters" role="group" aria-label="Filter steps">${['all', 'enforce', 'check', 'plan', 'risk', 'progress', 'note', 'result'].map((k) => `<button type="button" class="chip-btn ${stepFilter === k ? 'on' : ''}" data-filter="${k}">${k === 'all' ? 'all' : KIND[k]}${k !== 'all' && counts[k] ? ` ${counts[k]}` : ''}</button>`).join('')}</div>
        <ol class="steps">${steps.map((s) => `<li class="k-${esc(s.kind)}"><div class="meta"><span>${esc(KIND[s.kind] || s.kind)}</span><span>${esc(s.by)}</span><span>${new Date(s.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${ago(s.ts)}</span></div>${md(s.text)}</li>`).join('') || '<li class="muted">No steps yet.</li>'}</ol>
      </section>
    </div>`;
}

// ---------- workers ----------
async function loadWorkers() {
  try { wData = await (await fetch('/api/workers')).json(); renderWorkersRail(); if (current.view === 'workers') renderWorkers(); } catch {}
}
function renderWorkersRail() {
  const live = (wData?.workers || []).filter((w) => !w.revoked);
  const on = live.filter((w) => w.online).length; const busy = live.filter((w) => w.running.length).length;
  const bad = (wData?.issues || []).some((i) => i.severity === 'bad');
  $('workersDot').className = `dot ${bad ? 'red' : busy ? 'working' : on ? 'green' : 'idle'}`;
  $('workersRailSub').textContent = live.length ? `${on}/${live.length} online${busy ? ` · ${busy} busy` : ''}` : 'none yet';
}
function capBlock(w, d) {
  const i = w.info || {}; const c = w.cap || {}; const ld = (w.load || []).slice(-60);
  const mode = i.slotsMode !== 'auto' ? 'fixed on the machine' : d.probing?.worker === w.id ? 'load test running' : c.pin ? `pinned by ${c.pinBy || '?'}` : c.mode === 'stable' ? `stable${c.knee ? ` · knee at ${c.knee}` : ''}` : c.mode || 'ramping';
  const loads = ld.map((x) => x.load1 / (i.cpus || 1)); const mem = ld.map((x) => 100 - (x.mem ?? 100)); const busy = ld.map((x) => x.holding);
  const pr = (d.probes || []).find((p) => p.worker === w.id && p.status === 'done');
  return `<div class="w-cap">
    <div><b>${w.slots ?? i.slots} at once</b> <span class="muted small">of max ${i.maxSlots ?? i.slots} · ${esc(mode)}${i.memFreePct != null ? ` · mem free ${i.memFreePct}%` : ''}</span></div>
    ${ld.length > 1 ? `<svg class="w-spark" viewBox="0 0 240 36" preserveAspectRatio="none" aria-label="load per CPU, memory used, jobs running — last ${Math.round((Date.now() - ld[0].ts) / 60000)} min"><path d="${spark(mem, 240, 36, 100)}" class="s-mem"/><path d="${spark(loads, 240, 36, 1.5)}" class="s-load"/><path d="${spark(busy, 240, 36, Math.max(1, i.maxSlots || 1))}" class="s-busy"/></svg><div class="muted small"><span class="k-load">load/CPU</span> · <span class="k-mem">memory used</span> · <span class="k-busy">jobs running</span> — last ${Math.round((Date.now() - ld[0].ts) / 60000)} min</div>` : ''}
    ${(w.capLog || []).slice(0, 3).map((e) => `<div class="muted small">${ago(e.ts)}: ${e.from} → ${e.to} (${esc(e.by)}) — ${esc(e.why)}</div>`).join('')}
    ${pr ? `<div class="small">Last load test ${ago(pr.endedAt || pr.startedAt)}: ${pr.verdict.levels.map((l) => `<span class="chip ${l.stop ? 'warn' : ''}" title="${esc(l.stop || '')}">${l.step ? `${esc(l.step)} ` : ''}${l.k}× ${l.p50s}s</span>`).join('')} → <b>${pr.verdict.recommended}</b></div>` : ''}
  </div>`;
}
const phases = (p) => Object.entries(p || {}).map(([k, v]) => `${k} ${dur(v)}`).join(' · ');
function renderWorkers() {
  const d = wData; if (!d) return;
  const live = d.workers.filter((w) => !w.revoked);
  $('wIssues').innerHTML = d.issues.map((i) => `<div class="w-issue ${esc(i.severity)}"><b>${ic('alert')} ${esc(i.text)}</b><span class="muted small">${esc(i.hint)}</span></div>`).join('');
  const t = d.totals;
  $('wTotals').innerHTML = live.length ? `<span class="chip">24 h: ${t.jobs} jobs</span><span class="chip ok">${t.passed} passed</span><span class="chip">${t.failed} failed</span><span class="chip ${t.handedBack ? 'warn' : ''}">${t.handedBack} handed back</span><span class="chip">${t.busyMin} min of work done remotely</span>${Object.entries(d.offload || {}).map(([f, o]) => `<span class="chip" title="local because: ${esc(Object.entries(o.reasons).map(([k, v]) => `${k} ×${v}`).join(', ') || '—')}">${esc(f)} ${o.share}% remote</span>`).join('')}${d.probing ? `<span class="chip warn">${ic('gauge')}${esc(d.probing.log.at(-1)?.text || 'load test running')}</span>` : ''}` : '';
  $('wList').innerHTML = live.length ? live.map((w) => {
    const st = workerState(w); const i = w.info || {}; const day = w.day;
    return `<article class="w-card">
      <div class="card-top"><span class="dot ${st.cls === 'ok' ? (w.running.length ? 'working' : 'green') : st.cls === 'warn' ? 'yellow' : 'idle'}"></span><h2>${esc(w.name)}</h2><span class="pill ${esc(st.cls)}">${esc(st.text)}</span></div>
      <div class="muted small">${esc(i.os || '?')} ${esc(i.arch || '')} · ${i.cpus || '?'} CPUs · ${i.memGB || '?'} GB · load ${i.load1 ?? '?'} · ${esc(i.power || '?')} · ${i.slots} slot${i.slots > 1 ? 's' : ''}${i.maxCpus ? ` · cap ${i.maxCpus} CPU` : ''} · Docker ${i.docker?.ok ? `${esc(i.docker.version)}${i.docker.cpus && i.docker.cpus < i.cpus ? ` <b title="Docker Desktop runs a VM; jobs can use only its CPUs — raise it in Docker Desktop → Settings → Resources">(VM: ${i.docker.cpus} CPUs · ${i.docker.memGB} GB)</b>` : ''}` : 'not running'} · ${w.online ? `seen ${ago(w.lastSeen)}` : `last seen ${ago(w.lastSeen)}`}</div>
      ${w.running.map((r) => `<div class="w-run"><b>${esc(r.step)}</b> <span class="muted">${esc(r.factory)}/${esc(r.tree)}</span> <span class="pill">${esc(r.phase || 'starting')}</span> <span class="muted small">${dur(Date.now() - r.since)}</span>${r.tail.length ? `<pre class="w-tail">${esc(r.tail.join('\n'))}</pre>` : ''}</div>`).join('')}
      <div class="chips">${day ? `<span class="chip">24 h ${day.jobs} jobs</span><span class="chip ok">${day.passed} passed</span>${day.failed ? `<span class="chip">${day.failed} failed</span>` : ''}${day.infra ? `<span class="chip warn">${day.infra} machine errors</span>` : ''}${day.lost ? `<span class="chip warn">${day.lost} lost</span>` : ''}<span class="chip">${Math.round(day.busyMs / 60000)} min</span>${Object.entries(day.steps).map(([k, v]) => `<span class="chip" title="p50 / max of ${v.n}">${esc(k)} ${v.p50}s${d.baseline && Object.keys(d.baseline).find((b) => b.endsWith('/' + k)) ? ` <span class="muted">(host ${d.baseline[Object.keys(d.baseline).find((b) => b.endsWith('/' + k))]}s)</span>` : ''}</span>`).join('')}` : '<span class="chip">no jobs in 24 h</span>'}
        ${i.agent ? '<span class="chip">Agent on</span>' : ''}${i.autoUpdate ? '<span class="chip">Updates itself</span>' : ''}${d.hqVersion && i.version && i.version !== d.hqVersion ? `<span class="chip warn">code ${esc(String(i.version).slice(0, 7))} ≠ HQ ${esc(d.hqVersion.slice(0, 7))}</span>` : ''}</div>
      ${capBlock(w, d)}
      <label class="w-set small"><input type="checkbox" data-wpower="${esc(w.id)}" ${(w.wantSettings?.policy?.onlyOnPower ?? i.policy?.onlyOnPower) ? 'checked' : ''}> Only lend while plugged in${w.wantSettings ? ' <span class="muted">— sent, the worker applies it at its next heartbeat</span>' : i.power === 'battery' && i.policy?.onlyOnPower ? ' <span class="muted">— on battery now, so it takes no work</span>' : ''}</label>
      <div class="actions"><button type="button" class="chip-btn" data-wtalk="${esc(w.id)}">${ic('message')}Talk</button><button type="button" class="chip-btn" data-wdiag="${esc(w.id)}">${ic('pulse')}Diagnose</button><button type="button" class="chip-btn" data-wprobe="${esc(w.id)}" ${d.probing || !w.online ? 'disabled' : ''} title="Load test: real CI steps at 1, 2, 3 … at once, finds how much this machine takes">${ic('gauge')}Load test</button>${w.cap?.pin ? `<button type="button" class="chip-btn" data-wauto="${esc(w.id)}">${ic('refresh')}Auto</button>` : ''}<button type="button" class="chip-btn danger" data-wrevoke="${esc(w.id)}">Revoke</button></div>
    </article>`;
  }).join('') : `<div class="empty"><span class="empty-ic">${ic('laptop', 40)}</span><h2>No workers yet</h2><p>A worker is another computer that helps with the heavy test runs. You don’t need one to start. If it goes offline, the work simply comes back here.</p></div>`;
  $('wActive').innerHTML = d.active.length ? `<ul class="cards-open">${d.active.map((j) => `<li><span class="pill ${j.status === 'queued' ? '' : 'ok'}">${esc(j.status)}</span> <b>${esc(j.step)}</b> ${esc(j.factory)}/${esc(j.tree)} <span class="muted small">${esc(j.worker || '')} ${esc(j.phase || '')} · ${ago(j.since)}</span></li>`).join('')}</ul>` : '<p class="muted small">Nothing running remotely right now.</p>';
  for (const id of ['wDiag', 'wUpdate', 'wMsgText', 'wMsgTo']) $(id).disabled = !live.length;
  $('view-workers').querySelector('.d-cols').hidden = !live.length && !d.recent.length;
  $('wRecent').innerHTML = `<table class="w-jobs"><tbody>${d.recent.slice(0, 40).map((j) => `<tr><td class="muted small">${ago(j.endedAt)}</td><td><span class="pill ${jobCls(j.status)}">${esc(j.status)}</span></td><td><b>${esc(j.step)}</b> <span class="muted small">${esc(j.factory)}/${esc(j.tree)}</span></td><td class="small">${esc(j.workerName || '—')}</td><td class="muted small" title="${esc(j.error || '')}">${esc(phases(j.phases))}${j.error && j.status !== 'passed' && j.status !== 'failed' ? ` · ${esc(String(j.error).slice(0, 80))}` : ''}</td></tr>`).join('') || '<tr><td class="muted">no jobs yet</td></tr>'}</tbody></table>`;
  const opts = live.map((w) => `<option value="${esc(w.id)}" ${w.id === wMsgTo ? 'selected' : ''}>${esc(w.name)}</option>`).join('');
  if ($('wMsgTo').innerHTML !== opts) $('wMsgTo').innerHTML = opts;
  if (!wMsgTo && live[0]) wMsgTo = live[0].id;
  const msgs = d.messages.filter((m) => !wMsgTo || m.worker === wMsgTo).slice(-60);
  const atBottom = $('wMsgs').scrollHeight - $('wMsgs').scrollTop - $('wMsgs').clientHeight < 40;
  const html = msgs.map((m) => `<div class="w-msg from-${esc(m.from)}"><div class="meta"><span>${esc({ 'worker-agent': 'Worker agent', worker: 'Worker', chief: 'Chief', human: 'You', hq: 'HQ' }[m.from] || m.from)}${m.kind !== 'chat' ? ` · ${esc(m.kind)}` : ''}</span><span>${ago(m.ts)}</span></div>${md(m.text)}${m.data?.file ? `<div class="small muted">patch: <code>${esc(m.data.file)}</code> (${m.data.lines} lines) — the Chief reviews it</div>` : ''}</div>`).join('') || '<p class="muted small">No messages yet. The Chief talks to workers here when something looks wrong.</p>';
  if ($('wMsgs').dataset.h !== html) { $('wMsgs').innerHTML = html; $('wMsgs').dataset.h = html; if (atBottom) $('wMsgs').scrollTop = $('wMsgs').scrollHeight; }
}
async function wSend(kind, text = '') {
  if (!wMsgTo) return toast('No worker selected');
  const r = await post(`/api/workers/${wMsgTo}/message`, { text, kind });
  toast(r.ok ? (kind === 'diag' ? 'Asked for diagnostics — the answer appears here' : kind === 'update' ? 'Asked to update when idle' : 'Sent') : r.data.error || 'failed');
  loadWorkers();
}

function show() {
  current = route(location.hash);
  $('view-workers').hidden = current.view !== 'workers';
  if (current.view === 'workers') { renderWorkers(); loadWorkers(); }
  document.body.classList.toggle('in-factory', current.view === 'factory');
  for (const v of ['overview', 'chief', 'factory']) $(`view-${v}`).hidden = current.view !== v || (v === 'chief' && !!current.directive);
  $('view-directive').hidden = !(current.view === 'chief' && current.directive);
  renderRail();
  if (current.view === 'overview') { renderOverview(); renderDirsEverywhere(); }
  if (current.view === 'chief') { renderChief(); loadChief(); loadDirs(); loadHost(); }
  if (current.view === 'factory') renderFactory();
  else { frameSlug = null; $('frame').src = 'about:blank'; }
}

// events
window.addEventListener('hashchange', show);
$('cards').addEventListener('click', (e) => { const c = e.target.closest('[data-slug]'); if (c) location.hash = `#/f/${c.dataset.slug}`; });
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, iframe') || e.metaKey || e.ctrlKey || e.altKey) return;
  const n = Number(e.key);
  if (n >= 1 && n <= 9 && projects[n - 1]) location.hash = `#/f/${projects[n - 1].slug}`;
  if (e.key === '0') location.hash = '#/overview';
  if (e.key === 'c') location.hash = '#/chief';
  if (e.key === 'w') location.hash = '#/workers';
});
const sendChief = async () => {
  const text = $('chiefInput').value.trim(); if (!text) return;
  pending = { text, ts: Date.now() }; $('chiefInput').value = ''; $('chiefSend').disabled = true;
  stickBottom = true; renderChief(); $('feed').scrollTop = $('feed').scrollHeight;
  const r = await post('/api/chief/prompt', { text });
  $('chiefSend').disabled = false;
  if (!r.ok) { pending = null; $('chiefInput').value = text; renderChief(); return toast(r.data.error || 'not sent'); }
  toast(r.data.queued ? 'Queued — the Chief finishes its current run first' : 'Sent — the Chief is on it');
  loadChief();
};
$('feed').addEventListener('scroll', () => { const f = $('feed'); stickBottom = f.scrollHeight - f.scrollTop - f.clientHeight < 40; }, { passive: true });
$('chiefForm').addEventListener('submit', (e) => { e.preventDefault(); sendChief(); });
$('chiefInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendChief(); } });
$('chiefRun').addEventListener('click', async () => { await post('/api/chief/run'); toast(chiefData?.working ? 'Queued: hourly check after the current run' : 'Chief is checking every factory'); loadChief(); });
$('chiefStop').addEventListener('click', async () => { if (!confirm('Stop the Chief\'s current run and clear its queue?')) return; await post('/api/chief/stop'); toast('Stopped'); loadChief(); });
$('chiefNew').addEventListener('click', async () => { const r = await post('/api/chief/new-session'); toast(r.ok ? 'Next run starts a fresh session' : r.data.error || 'failed'); loadChief(); });
$('dirNewBtn').addEventListener('click', () => { $('dirForm').hidden = false; $('dirText').focus(); });
$('dirCancel').addEventListener('click', () => { $('dirForm').hidden = true; });
$('dirForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('dirText').value.trim(); if (!text) return;
  const f = $('dirFactory').value;
  const r = await post('/api/directives', { text, hours: $('dirHours').value || null, factories: f === '*' ? ['*'] : [f] });
  if (!r.ok) return toast(r.data.error || 'failed');
  $('dirText').value = ''; $('dirForm').hidden = true;
  toast(`${r.data.directive.id} given — the Chief is on it`);
  await loadDirs(); loadChief(); location.hash = `#/d/${r.data.directive.id}`;
});
$('dCancel').addEventListener('click', async () => { if (!confirm(`Cancel ${current.directive}?`)) return; await post(`/api/directives/${current.directive}/cancel`); loadDirs(); });
$('dCheck').addEventListener('click', async () => { await post(`/api/directives/${current.directive}/check`); toast('The Chief checks it now (or right after its current run)'); loadDirs(); loadChief(); });
$('dBody').addEventListener('click', (e) => { const b = e.target.closest('[data-filter]'); if (b) { stepFilter = b.dataset.filter; renderDirective(); } });
$('dBody').addEventListener('submit', async (e) => {
  if (e.target.id !== 'dNote') return; e.preventDefault();
  const t = $('dNoteText').value.trim(); if (!t) return;
  const r = await post(`/api/directives/${current.directive}/note`, { text: t });
  toast(r.ok ? 'Logged and sent to the Chief' : r.data.error || 'failed'); loadDirs(); loadChief();
});

$('wMsgTo').addEventListener('change', (e) => { wMsgTo = e.target.value; renderWorkers(); });
$('wMsgForm').addEventListener('submit', async (e) => { e.preventDefault(); const t = $('wMsgText').value.trim(); if (!t) return; $('wMsgText').value = ''; await wSend('chat', t); });
$('wDiag').addEventListener('click', () => wSend('diag'));
$('wUpdate').addEventListener('click', () => wSend('update'));
$('wList').addEventListener('change', async (e) => {
  const c = e.target.closest('input[data-wpower]'); if (!c) return;
  const r = await post(`/api/workers/${c.dataset.wpower}/settings`, { onlyOnPower: c.checked, by: 'human' });
  toast(r.ok ? (c.checked ? 'Lends only while plugged in' : 'Lends on battery too') : r.data.error || 'failed'); loadWorkers();
});
$('wList').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.wtalk) { wMsgTo = b.dataset.wtalk; renderWorkers(); $('wMsgText').focus(); }
  if (b.dataset.wprobe) { if (!confirm('Run a load test on this worker? It runs the factory\'s real CI steps at 1, 2, 3 … at once for ~10–20 min, then sets how many jobs it takes at once.')) return; const r = await post(`/api/workers/${b.dataset.wprobe}/probe`, { by: 'human' }); toast(r.ok ? `Load test started (levels ${r.data.levels.join(', ')})` : r.data.error || 'failed'); loadWorkers(); }
  if (b.dataset.wauto) { const r = await post(`/api/workers/${b.dataset.wauto}/capacity`, { auto: true, by: 'human' }); toast(r.ok ? 'Back to auto' : r.data.error || 'failed'); loadWorkers(); }
  if (b.dataset.wdiag) { wMsgTo = b.dataset.wdiag; await wSend('diag'); }
  if (b.dataset.wrevoke) { if (!confirm('Revoke this worker? It is disconnected at once; its running jobs go back to the factories. It needs a new pairing key to come back.')) return; const r = await post(`/api/workers/${b.dataset.wrevoke}/revoke`); toast(r.ok ? 'Revoked' : r.data.error || 'failed'); loadWorkers(); }
});
const pdlg = $('pairDialog');
$('wAdd').addEventListener('click', () => { $('pairForm').reset(); $('pairOut').hidden = true; $('pairGo').hidden = false; pdlg.showModal(); });
$('pairClose').addEventListener('click', () => pdlg.close());
$('pairForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = new FormData(e.target).get('name');
  const r = await post('/api/workers/pair', { name });
  if (!r.ok) return toast(r.data.error || 'failed');
  const url = location.origin;
  $('pairKey').value = r.data.code;
  $('pairCmd').textContent = `git clone https://github.com/dowitsch/lactory && cd lactory\n./lactory worker --hq ${url} --key ${r.data.code}${name ? ` --name "${name}"` : ''}`;
  $('pairNote').textContent = /^https:/.test(url) ? 'Behind Cloudflare Access or another login? Add its service-token headers on the worker page (or --header "Name: value").' : 'This HQ is opened over plain http — for a worker outside your network, use the https address of your reverse proxy instead.';
  $('pairOut').hidden = false; $('pairGo').hidden = true; $('pairKey').select();
  loadWorkers();
});

const dlg = $('newDialog');
let logTimer = null;
let making = null; // { slug, body } the app the dialog shows progress for
const openNew = () => {
  clearInterval(logTimer); making = null;
  for (const x of $('newIdeas').children) { x.classList.remove('on'); x.setAttribute('aria-pressed', 'false'); }
  $('newForm').reset(); $('newForm').noValidate = false; $('newAsk').hidden = false; $('newProgress').hidden = true;
  $('newSubmit').hidden = false; $('newSubmit').disabled = false; $('newSubmit').textContent = 'Create my app';
  fetch('/api/setup').then((r) => r.json()).then((d) => { $('newClaude').hidden = d.claude; $('newLogin').textContent = d.login; renderDesigns(d.designs || []); }).catch(() => {});
  if (!dlg.open) dlg.showModal();
};
// which factory builds this app: the built-in designs and the ones saved in a factory's Designer
function renderDesigns(list) {
  $('newDesigns').hidden = list.length < 2;
  $('newDesigns').innerHTML = `<legend>Factory</legend>${list.map((d, i) => `<label class="design"><input type="radio" name="design" value="${esc(d.id)}" ${i ? '' : 'checked'}><span><b>${esc(d.name)}</b>${d.own ? ' <span class="chip">yours</span>' : ''}<small>${esc(d.description || `${d.teams} teams`)}</small></span></label>`).join('')}`;
}
const ICON = { done: icon('check', 18), now: '<i class="dot working"></i>', todo: '<i class="dot down"></i>', failed: icon('x', 18) };
async function pollNew() {
  const d = await fetch(`/api/new/${making.slug}/log`).then((r) => r.json()).catch(() => null);
  if (!d || d.text === undefined) return;
  const steps = creationSteps(`${(d.marks || []).join('\n')}\n${d.text}`, d.running);
  $('newSteps').innerHTML = steps.map((s) => `<li class="${s.state}"><span aria-hidden="true">${ICON[s.state]}</span> ${esc(s.label)}${s.state === 'failed' ? ' <strong>didn’t work</strong>' : ''}</li>`).join('');
  const log = $('newLog'); log.textContent = d.text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''); log.scrollTop = log.scrollHeight;
  if (d.running) return;
  clearInterval(logTimer); loadProjects();
  if (steps.some((s) => s.state === 'failed')) {
    $('newHint').textContent = 'Nothing is lost. Try again continues where it stopped.';
    $('newSubmit').hidden = false; $('newSubmit').disabled = false; $('newSubmit').textContent = 'Try again';
  } else { toast('Your app is ready'); location.hash = `#/f/${making.slug}`; dlg.close(); }
}
function showProgress(slug, body) {
  making = { slug, body };
  $('newForm').noValidate = true; // the hidden Name field is empty when we come from the list: it must not block Try again
  $('newAsk').hidden = true; $('newProgress').hidden = false; $('newSubmit').hidden = true;
  $('newBuilding').textContent = `Building ${body.name}`; $('newHint').textContent = 'You can close this. It keeps going.';
  clearInterval(logTimer); logTimer = setInterval(pollNew, 2000); pollNew();
  if (!dlg.open) dlg.showModal();
}
$('newBtn').addEventListener('click', openNew);
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-open-new]')) openNew();
  const c = e.target.closest('[data-creating]'); if (c) showProgress(c.dataset.creating, { name: c.dataset.creating });
  const k = e.target.closest('[data-continue]');
  if (k) { k.disabled = true; const slug = k.dataset.continue; post('/api/new', { name: slug }).then((r) => { if (r.ok) showProgress(slug, { name: slug }); else { k.disabled = false; toast(r.data.error || 'Could not continue'); } loadProjects(); }); }
  const s = e.target.closest('[data-start]');
  if (s) { s.disabled = true; s.textContent = 'Starting…'; post(`/api/factory/${s.dataset.start}/start`).then((r) => { toast(r.ok ? 'Started' : r.data.error || 'Could not start'); if (!r.ok) { s.disabled = false; s.textContent = 'Start it'; } loadProjects(); }); }
});
$('newIdeas').addEventListener('click', (e) => {
  const b = e.target.closest('[data-idea]'); if (!b) return;
  const [name, pitch] = b.dataset.idea.split('|');
  for (const x of $('newIdeas').children) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }
  $('newForm').elements.name.value = name; $('newForm').elements.pitch.value = pitch;
});
$('newCancel').addEventListener('click', () => dlg.close());
dlg.addEventListener('close', () => clearInterval(logTimer));
$('newForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const feel = String(f.get('feel') || '').trim();
  const body = making?.body || { name: f.get('name'), pitch: `${f.get('pitch') || ''}${feel ? `\n\nLook and feel: ${feel}` : ''}`.trim(), prodUrl: f.get('prodUrl'), design: f.get('design') || '' };
  $('newSubmit').disabled = true;
  const r = await post('/api/new', body);
  if (!r.ok) { $('newSubmit').disabled = false; return toast(r.data.error || 'failed'); }
  showProgress(r.data.slug, body); loadProjects();
});

show();
// a new Chief report → browser notification (the hourly report used to come from each factory's janitor turn)
let lastReportTs = Number(localStorage.getItem('hq-last-report') || 0);
function notifyReport(c) {
  const r = (c?.events || []).filter((e) => e.type === 'report').at(-1);
  if (!r || r.ts <= lastReportTs) return;
  const first = !lastReportTs; lastReportTs = r.ts; localStorage.setItem('hq-last-report', String(r.ts));
  if (first || !('Notification' in window)) return; // no ping for history on the first visit
  if (Notification.permission === 'granted') new Notification('Chief report', { body: String(r.text).split('\n')[0].slice(0, 180), tag: 'chief-report' });
}
document.addEventListener('click', () => { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); }, { once: true });
loadProjects(); loadChief(); loadDirs(); loadHost(); loadWorkers();
setInterval(() => { if (current.view === 'workers') loadWorkers(); else if (Date.now() % 15000 < 2000) loadWorkers(); }, 2000);
setInterval(loadProjects, 5000);
setInterval(loadChief, 60000);
setInterval(() => { if (current.view === 'chief' || chiefData?.working) loadChief(); else if (Date.now() % 30000 < 5000) loadChief(); }, 2000);
setInterval(() => { loadDirs(); if (current.view === 'chief') loadHost(); }, 15000);
// live clock: durations tick between polls
setInterval(() => { if (current.view === 'chief' && !current.directive && chiefData) $('liveBar').innerHTML = liveText(chiefData); }, 1000);
