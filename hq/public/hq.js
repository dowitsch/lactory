// agent-factory HQ client — hash routes: #/overview · #/chief · #/f/<slug>. No build step, no dependencies.
import { esc, md, ago, boardChips, route } from './hq-logic.js';

const $ = (id) => document.getElementById(id);
let projects = [];
let creating = [];
let current = route(location.hash);
let chiefData = null;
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

function renderRail() {
  $('factoryList').innerHTML = projects.map((p, i) => {
    const s = p.summary;
    const sub = s.up ? (s.working.length ? `⚙ ${s.working.join(', ')}` : s.needs ? 'needs you' : 'idle') : (p.kind === 'linked' ? 'linked · not reachable' : 'console down');
    return `<a class="f-item" role="listitem" href="#/f/${esc(p.slug)}" ${current.slug === p.slug ? 'aria-current="page"' : ''} title="${i < 9 ? `Key ${i + 1}` : ''}">
      <span class="dot ${p.light}" aria-label="${p.light}"></span><span class="label">${esc(p.title)}<span class="sub2">${esc(sub)}</span></span>${s.needs ? `<span class="badge" aria-label="${s.needs} need you">${s.needs}</span>` : ''}</a>`;
  }).join('') + creating.map((c) => `<div class="f-item"><span class="dot working"></span><span class="label">${esc(c)}<span class="sub2">being created…</span></span></div>`).join('');
  for (const a of document.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === current.view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}
function renderChiefDot() { $('chiefDot').className = `dot ${chiefData?.working ? 'working' : 'idle'}`; }

function renderOverview() {
  const total = projects.reduce((a, p) => ({ shipped: a.shipped + p.summary.shippedToday, needs: a.needs + p.summary.needs, working: a.working + (p.summary.working.length ? 1 : 0) }), { shipped: 0, needs: 0, working: 0 });
  $('overviewSub').textContent = projects.length ? `${projects.length} factories · ${total.working} working · ${total.shipped} shipped in 24 h · ${total.needs} need you` : '';
  $('empty').hidden = projects.length > 0 || creating.length > 0;
  $('cards').innerHTML = projects.map((p) => {
    const s = p.summary;
    return `<button class="card" type="button" data-slug="${esc(p.slug)}">
      <div class="card-top"><span class="dot ${p.light}"></span><h2>${esc(p.title)}</h2>${s.needs ? `<span class="badge">${s.needs} need you</span>` : ''}</div>
      <div class="chips">${s.up ? boardChips(s.board).map((c) => `<span class="chip">${esc(c)}</span>`).join('') : `<span class="chip warn">${p.kind === 'linked' ? 'not reachable' : 'console down'}</span>`}
        ${s.shipping ? `<span class="chip ok">🚚 ${esc(s.shipping)}</span>` : ''}${s.fullSend ? '<span class="chip">🚀 full send</span>' : ''}${p.kind === 'linked' ? '<span class="chip">linked</span>' : ''}</div>
      <div class="chips">${s.working.map((w) => `<span class="chip ok">⚙ ${esc(w)}</span>`).join('')}<span class="chip">✅ ${s.shippedToday} shipped 24h</span></div>
      <div class="last">${s.last ? `${esc(s.last)} <span class="muted">· ${ago(s.lastTs)}</span>` : '<span class="muted">no activity yet</span>'}</div>
    </button>`;
  }).join('');
}

function renderFactory() {
  const p = projects.find((x) => x.slug === current.slug);
  if (!p) { $('fTitle').textContent = current.slug; $('frameMsg').hidden = false; $('frameMsg').textContent = 'Unknown factory.'; return; }
  $('fDot').className = `dot ${p.light}`;
  $('fTitle').textContent = p.title;
  $('fMeta').textContent = p.kind === 'linked' ? 'linked' : p.kind === 'adopted' ? `adopted · console :${p.consolePort}` : `console :${p.consolePort} · app :${p.appPort}`;
  const src = p.consolePath || p.url;
  const appUrl = p.appPort ? `${location.protocol}//${location.hostname}:${p.appPort}` : '';
  $('fApp').hidden = !appUrl; if (appUrl) $('fApp').href = appUrl;
  $('fOpen').href = src || '#';
  if (frameSlug !== p.slug) {
    frameSlug = p.slug;
    $('frame').src = src || 'about:blank';
  }
  const down = !p.summary.up && p.kind !== 'linked';
  $('frameMsg').hidden = !down;
  if (down) $('frameMsg').innerHTML = `<div><h2>${esc(p.title)} is not running</h2><p>Start it: <code>./af start ${esc(p.slug)}</code> · log: <code>./af logs ${esc(p.slug)}</code></p></div>`;
}

function renderChief() {
  const c = chiefData; if (!c) return;
  $('chiefSub').textContent = `${c.working ? '⚙ working now' : 'idle'} · checks every ${c.everyMinutes} min · last run ${c.lastRunAt ? ago(c.lastRunAt) : 'never'} · model ${c.model} · spent $${c.cost}`;
  const feed = $('feed');
  const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
  // collapse streamed partials: keep only the final report of a run, show partials only while working
  const evs = c.events.filter((e, i, a) => !(e.partial && a.slice(i + 1).some((x) => x.type === 'report')));
  feed.innerHTML = evs.map((e) => {
    if (e.type === 'tool') return `<div class="tool">↳ ${esc(e.name)} ${esc(e.detail || '')}</div>`;
    if (e.type === 'system') return `<div class="tool">${esc(e.text)}</div>`;
    const cls = e.role === 'human' ? 'human' : e.type === 'report' ? 'report' : '';
    const who = e.role === 'human' ? 'You' : e.type === 'report' ? `Chief report${e.reason === 'hourly' ? ' · hourly' : ''}${e.cost ? ` · $${Number(e.cost).toFixed(2)}` : ''}` : 'Chief';
    return `<div class="msg ${cls}"><div class="meta"><span>${esc(who)}</span><span>${ago(e.ts)}</span></div>${md(e.text)}</div>`;
  }).join('') || '<p class="muted">No runs yet. The Chief checks every factory once an hour — or press “Run check now”.</p>';
  if (atBottom) feed.scrollTop = feed.scrollHeight;
}

function show() {
  current = route(location.hash);
  for (const v of ['overview', 'chief', 'factory']) $(`view-${v}`).hidden = current.view !== v;
  renderRail();
  if (current.view === 'overview') renderOverview();
  if (current.view === 'chief') { renderChief(); loadChief(); }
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
});
$('chiefForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('chiefInput').value.trim(); if (!text) return;
  const r = await post('/api/chief/prompt', { text });
  if (r.ok) { $('chiefInput').value = ''; loadChief(); } else toast(r.data.error || 'not sent');
});
$('chiefInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) $('chiefForm').requestSubmit(); });
$('chiefRun').addEventListener('click', async () => { await post('/api/chief/run'); toast('Chief is checking every factory'); loadChief(); });
$('chiefStop').addEventListener('click', async () => { await post('/api/chief/stop'); loadChief(); });

const dlg = $('newDialog');
let logTimer = null;
const openNew = () => { $('newForm').reset(); $('newLog').hidden = true; $('newSubmit').disabled = false; dlg.showModal(); };
$('newBtn').addEventListener('click', openNew);
document.addEventListener('click', (e) => { if (e.target.closest('[data-open-new]')) openNew(); });
$('newCancel').addEventListener('click', () => { dlg.close(); clearInterval(logTimer); });
$('newForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  $('newSubmit').disabled = true;
  const r = await post('/api/new', { name: f.get('name'), pitch: f.get('pitch'), prodUrl: f.get('prodUrl') });
  if (!r.ok) { $('newSubmit').disabled = false; return toast(r.data.error || 'failed'); }
  const log = $('newLog'); log.hidden = false; log.textContent = 'starting…';
  clearInterval(logTimer);
  logTimer = setInterval(async () => {
    const d = await (await fetch(r.data.log)).json().catch(() => null);
    if (!d) return;
    log.textContent = d.text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''); log.scrollTop = log.scrollHeight;
    if (!d.running) { clearInterval(logTimer); loadProjects(); if (/✅ .* is running/.test(d.text)) { toast('Factory ready'); location.hash = `#/f/${r.data.slug}`; } }
  }, 2000);
  loadProjects();
});

show();
// 🔔 a new Chief report → browser notification (the hourly report used to come from each factory's janitor turn)
let lastReportTs = Number(localStorage.getItem('hq-last-report') || 0);
function notifyReport(c) {
  const r = (c?.events || []).filter((e) => e.type === 'report').at(-1);
  if (!r || r.ts <= lastReportTs) return;
  const first = !lastReportTs; lastReportTs = r.ts; localStorage.setItem('hq-last-report', String(r.ts));
  if (first || !('Notification' in window)) return; // no ping for history on the first visit
  if (Notification.permission === 'granted') new Notification('🧹 Chief report', { body: String(r.text).split('\n')[0].slice(0, 180), tag: 'chief-report' });
}
document.addEventListener('click', () => { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); }, { once: true });
loadProjects(); loadChief();
setInterval(loadProjects, 5000);
setInterval(loadChief, 60000);
setInterval(() => { if (current.view === 'chief' || chiefData?.working) loadChief(); else if (Date.now() % 30000 < 5000) loadChief(); }, 3000);
