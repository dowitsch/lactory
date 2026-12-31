// The factory page. Watch (#factory): what happens right now. Edit (#designer): the same map, and you can change it. Teams, agents, shared files, the board and who may do what (lib/design.mjs).
// Everything edits a draft; Save turns it into one commit that the factory then runs from. Nothing here is decoration:
// each switch is a rule the hooks and the console enforce.
import { esc } from '../../js/model.js';
import { icon } from './icons.js';
import { hydrateIcons, avatar } from './shell.js';
import { laneState, agoText, isLane } from './logic.js';
import { getArchitecture } from './api.js';
import { panelPush } from './panel.js';
import { teamNow, boardNow, liveNow, usage, tourSteps } from './watch-logic.js';
import * as D from '../../lib/design.mjs';
import { movePlan, choose } from '../../lib/move.mjs';

const $ = (id) => document.getElementById(id);
const clone = (x) => JSON.parse(JSON.stringify(x));
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-+$/g, '').slice(0, 28);
const SEEN = 'factory-design-seen';
const W = 232; const SHOWN = 6; // agents per step on a card before "+3"
const MODEL_NAME = { inherit: 'Same as its leader', haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable' };
const TOOLS = [['Read', 'Read files'], ['Grep', 'Search in files'], ['Glob', 'Find files'], ['Edit', 'Change files'], ['Write', 'Create files'], ['Bash', 'Run commands'], ['WebSearch', 'Search the web'], ['WebFetch', 'Open web pages'], ['Skill', 'Use skills']];
const STATE_NAME = { backlog: 'is new', building: 'starts being built', review: 'is ready to check', waiting: 'waits for you', changes: 'was sent back', approved: 'is approved', done: 'is live' };
const ABOUT = {
  product: 'Talks with you about ideas and turns them into cards.', foreman: 'Takes cards from the board and gets them built, step by step.', 'foreman-b': 'A second builder, so two cards move at once.',
  quick: 'Makes small changes right away.', ux: 'Polishes how the app looks and feels.', janitor: 'Keeps the factory healthy and improves it.', bob: 'Answers support tickets.',
  avengers: 'The senior team, one expert per role, all on Fable. Avenger mode (Settings) pauses everyone else and lets them run the factory; otherwise they work only when you write to them.',
};
const PLACE = { product: 'the app folder', foreman: 'the app folder', janitor: 'its own copy, for changes to the factory', quick: 'its own copy, so small changes never wait', ux: 'its own copy', bob: 'its own folder, no code', 'foreman-b': 'its own copy', avengers: 'its own copy' };

let picks = {}; // move: card id → 'finish' | 'board' | 'hand:<team>'
let info = null; // last GET /api/design
let draft = null; let base = ''; let edits = {}; // edits: agent id → { description, model, tools, skills, body } | null
let sel = { kind: 'home' };
let show = { talk: true, files: true, board: true };
let arch = null; let past = false; let tour = null; let sideHtml = ''; // Watch: last 24 h, the arrows show it, the running tour { i, steps }
const watching = () => ctx?.view === 'factory';
const inView = () => ctx?.view === 'factory' || ctx?.view === 'designer';
/** What is on the map: Edit shows your draft, Watch the factory as it is saved. */
const shown = () => (watching() ? D.normalize(JSON.parse(base)) : draft);
/** The tour lights the arrows between its cards; with one card, all of that card's. */
const onTour = (e) => { const { ids } = tour.steps[tour.i]; return ids.length > 1 ? ids.includes(e.from) && ids.includes(e.to) : ids.includes(e.from) || ids.includes(e.to); };
const onMap = ['team', 'file', 'board', 'you', 'live'];
let loading = false; let failed = ''; let saving = false; let zoom = 0; let drag = null; let line = null; let timer = null; let lastLive = '';

const dirty = () => !!draft && (JSON.stringify(draft) !== base || Object.keys(edits).length > 0);
const agents = () => {
  const own = new Map((info?.agents || []).map((a) => [a.id, a]));
  for (const [id, a] of Object.entries(edits)) if (a) own.set(id, { ...a, id }); else own.delete(id);
  return [...own.values()].sort((a, b) => a.id.localeCompare(b.id));
};
const agent = (id) => agents().find((a) => a.id === id);
const teamOf = (id) => D.team(draft, id);
const nameOf = (id) => (id === 'you' ? 'You' : id === 'board' ? 'Board' : id === 'live' ? 'Live' : teamOf(id)?.name || id);
const isOn = (t, s) => (typeof t.enabled === 'boolean' ? t.enabled : s?.design?.custom === false || t.id !== 'foreman' ? s?.design?.teams?.find((x) => x.id === t.id)?.on !== false : true);
const problems = () => D.validate(draft, agents().map((a) => a.id));
const changes = () => {
  const before = Object.fromEntries((info?.agents || []).map((a) => [a.id, a])); const md = (id, a) => (a ? D.writeAgent(id, a) : '');
  return [...D.describeChanges(JSON.parse(base), draft), ...Object.entries(edits).flatMap(([id, a]) => D.describeAgent(id, md(id, before[id]), md(id, a)))];
};

// ---------- load ----------
async function load({ keep = false } = {}) {
  if (loading) return; loading = true;
  try {
    const r = await fetch('/api/design'); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Error ${r.status}`);
    const next = await r.json(); failed = '';
    if (keep && dirty()) { info = { ...info, history: next.history, applying: next.applying, error: next.error, waiting: next.waiting, saved: next.saved, library: next.library, latest: next.rev }; } else {
      info = next; info.latest = next.rev; draft = D.normalize(next.design); base = JSON.stringify(draft); edits = {};
    }
  } catch (e) { failed = String(e.message || e); }
  loading = false; paint();
}

// ---------- map ----------
const pos = (id, i = 0) => {
  const p = draft.layout[id]; if (Array.isArray(p)) return p;
  if (id === 'live') { const all = nodes().filter((n) => n.id !== 'live').map((n) => draft.layout[n.id]).filter(Array.isArray); const x = Math.max(40, ...all.map((a) => a[0])); return [x, Math.max(40, ...all.filter((a) => a[0] === x).map((a) => a[1])) + 200]; } // the end of the line: right, below the last team
  return [260 + (i % 4) * 310, 760 + Math.floor(i / 4) * 230];
};
/** First free place in the visible part of the map, else below everything. */
function freeSpot() {
  const c = $('dzCanvas'); const z = zoom || 1; const all = nodes().map((n) => box(n.id)).filter(Boolean); const [x0, y0, x1] = [c.scrollLeft / z + 40, c.scrollTop / z + 40, (c.scrollLeft + c.clientWidth) / z - W - 20];
  for (let y = y0; y < y0 + 2400; y += 40) for (let x = x0; x <= Math.max(x0, x1); x += 40) if (!all.some((b) => x < b.x + b.w + 30 && b.x < x + W + 30 && y < b.y + b.h + 30 && b.y < y + 230)) return [Math.round(x / 10) * 10, Math.round(y / 10) * 10];
  return [40, Math.round(Math.max(0, ...all.map((b) => b.y + b.h)) / 10) * 10 + 40];
}
function nodes() {
  const m = shown(); const teams = watching() ? m.teams.filter((t) => isOn(t, ctx.S)) : m.teams; // Watch leaves out teams that are off
  return [{ id: 'you', kind: 'you' }, { id: 'board', kind: 'board' }, { id: 'live', kind: 'live' }, ...teams.map((t) => ({ id: t.id, kind: 'team', t })), ...m.files.map((f) => ({ id: f.id, kind: 'file', f }))];
}
/** Every arrow is a right. from → to, `text` says it in words. */
function edges() {
  const m = shown(); const out = []; const on = (id) => D.team(m, id)?.enabled !== false;
  if (watching() && past) { // what really happened, over what is allowed
    const u = usage(arch, nodes().map((n) => n.id)); const allowed = new Set([...m.links.filter((l) => on(l.from) && on(l.to)).map((l) => `${l.from}>${l.to}`), ...['product', 'quick'].map((id) => `you>${id}`), ...u.pairs.keys()]);
    return [...allowed].map((k) => { const [from, to] = k.split('>'); const c = u.pairs.get(k); return { from, to, kind: 'talk', n: c?.count || 0, text: c ? `${c.count}×` : 'not used' }; });
  }
  out.push({ from: 'board', to: 'live', kind: 'board', text: 'after your OK' });
  if (show.talk) for (const l of m.links) if (on(l.from) && on(l.to)) out.push({ from: l.from, to: l.to, kind: l.rights.some((r) => r !== 'talk') ? 'work' : 'talk', text: l.rights.map((r) => ({ talk: 'messages', work: 'gives work', return: 'sends back' }[r])).join(', ') });
  if (show.talk) for (const id of ['product', 'quick']) if (D.team(m, id) && on(id)) out.push({ from: 'you', to: id, kind: 'talk', text: 'you chat' });
  if (show.board) for (const t of m.teams) {
    const r = D.BOARD_RIGHTS.filter((x) => m.board[x].includes(t.id)); if (!r.length || !on(t.id)) continue;
    const text = r.map((x) => ({ add: 'adds cards', take: 'builds cards', return: 'sends back', approve: 'approves' }[x])).join(', ');
    out.push(r.includes('take') ? { from: 'board', to: t.id, kind: 'board', text } : { from: t.id, to: 'board', kind: 'board', text });
  }
  if (show.files) for (const f of m.files) {
    for (const t of m.teams) {
      if (!on(t.id)) continue;
      if (f.write !== '*' && f.write.includes(t.id)) out.push({ from: t.id, to: f.id, kind: 'write', text: 'writes' });
      else if (f.read !== '*' && f.read.includes(t.id)) out.push({ from: f.id, to: t.id, kind: 'read', text: 'reads' });
    }
  }
  return out;
}
const chip = (a) => { const x = agent(a); return `<button type="button" class="dz-chip${x ? '' : ' is-bad'}" data-pick="agent:${esc(a)}">${esc(a)}${x && x.model !== 'inherit' ? `<small>${esc(MODEL_NAME[x.model] || x.model)}</small>` : ''}</button>`; };
function memberGroups(t) {
  const g = [...t.steps.map((s) => [s, t.members.filter((m) => m.step === s)]), [t.steps.length ? 'Any time' : '', t.members.filter((m) => !t.steps.includes(m.step))]].filter(([, m]) => m.length);
  return g.map(([s, m]) => { const cut = m.length > SHOWN + 1 ? SHOWN : m.length; return `<div class="dz-step">${s ? `<span>${esc(s)}</span>` : ''}<div>${m.slice(0, cut).map((x) => chip(x.agent)).join('')}${cut < m.length ? `<span class="dz-more">+${m.length - cut}</span>` : ''}</div></div>`; }).join('');
}
const who = (list) => (list === '*' ? 'everyone' : list.length ? list.map(nameOf).join(', ') : 'nobody');
const cardBtn = (c) => `<button type="button" class="dz-now" data-card="${esc(c.id)}"><b>${esc(c.id)}</b> ${esc(c.title)}</button>`;
const STATE_WORD = { needs: 'needs you', working: 'working', idle: 'free' };
/** Watch: who is it, what is it doing, on which card. */
function liveCard(n, s) {
  if (n.kind === 'you') { const c = ctx.openItems().length; return `<h3>You</h3><p>${c ? `${c} thing${c > 1 ? 's' : ''} waiting for you` : 'Nothing is waiting for you.'}</p>${c ? '<button type="button" class="btn btn--primary" data-act="go:inbox">Open inbox</button>' : ''}`; }
  if (n.kind === 'board') return `<h3>Board</h3><ol class="dz-flow">${boardNow(s?.board?.tasks).slice(0, 3).map(([l, c]) => `<li><b>${c}</b> ${l}</li>`).join('')}</ol>`;
  if (n.kind === 'live') { const l = liveNow(s, 1); return `<h3>Live</h3>${l.now ? `<p class="dz-state"><i class="dot dot--working"></i>publishing</p>${cardBtn({ id: l.now, title: s.board.tasks.find((t) => t.id === l.now)?.title || '' })}` : `<p>${l.last[0] ? `Last: ${esc(l.last[0].title)}, ${esc(agoText(Date.now() - l.last[0].at))}` : 'Nothing published yet.'}</p>`}`; }
  if (n.kind === 'file') return `<h3>${esc(n.f.path.split('/').pop())}</h3><p>${esc(n.f.about)}</p>`;
  const t = n.t; const w = teamNow(s, t.id); const u = past ? usage(arch, shown().teams.map((x) => x.id)).agents[t.id] || [] : [];
  const chips = past ? u.slice(0, 6).map((a) => [a.id, `${a.count}×`]) : w.with.map((a) => [a, '']);
  return `<h3 class="dz-who">${avatar(ctx, t.id, { sm: true })}${esc(t.name)}</h3><p class="dz-state">${w.state === 'offline' ? 'starting soon' : `<i class="dot dot--${w.state}"></i>${STATE_WORD[w.state]}`}</p>${w.card ? cardBtn(w.card) : ''}${!w.card && w.line ? `<p class="dz-last">${esc(w.line)}</p>` : ''}${chips.length ? `<div class="dz-step"><span>${past ? 'Agents used' : 'Working with'}</span><div>${chips.map(([a, c]) => `<button type="button" class="dz-chip" data-agent="${esc(a)}">${esc(a)}${c ? `<small>${c}</small>` : ''}</button>`).join('')}</div></div>` : ''}`;
}
function card(n, s) {
  if (watching()) return liveCard(n, s);
  if (n.kind === 'live') return '<h3>Live</h3><p>Your site. Cards arrive here after your OK and one last test run.</p>';
  if (n.kind === 'you') return '<h3>You</h3><p>Ideas in, previews out. You approve what goes live.</p>';
  if (n.kind === 'board') return `<h3>Board</h3><ol class="dz-flow"><li>Ideas</li><li>Building</li><li>Your review</li><li>Live</li></ol><p>${esc(`${who(draft.board.take)} build${draft.board.take.length === 1 ? 's' : ''} the cards.`)}</p>`;
  if (n.kind === 'file') return `<h3>${esc(n.f.path.split('/').pop())}</h3><p>${esc(n.f.about)}</p><p class="dz-rw"><b>Writes</b> ${esc(who(n.f.write))}</p><p class="dz-rw"><b>Reads</b> ${esc(who(n.f.read))}</p>`;
  const t = n.t; const on = isOn(t, s); const st = on ? laneState(s, t.id) : null;
  const model = t.leader.model || (t.leader.agent && agent(t.leader.agent)?.model) || '';
  return `<h3>${esc(t.name)}</h3><p class="dz-state">${on ? (st && st !== 'offline' ? `<i class="dot dot--${st}"></i>${{ needs: 'needs you', working: 'working', idle: 'free' }[st]}` : 'starts after saving') : 'off'}${model && model !== 'inherit' ? `<span>${esc(MODEL_NAME[model] || model)}</span>` : ''}</p>
    <p>${esc(t.job || ABOUT[t.id] || '')}</p>${on ? memberGroups(t) : ''}${t.triggers.length ? `<p class="dz-rw"><b>Wakes up</b> ${esc(t.triggers.map(trigText).join(', '))}</p>` : ''}`;
}
const trigText = (g) => (g.type === 'schedule' ? `every ${g.everyMinutes >= 60 && g.everyMinutes % 60 === 0 ? `${g.everyMinutes / 60} h` : `${g.everyMinutes} min`}` : g.type === 'file' ? `when ${draft.files.find((f) => f.id === g.file)?.path || '?'} changes` : `when a card ${STATE_NAME[g.status]}`);

function paintMap(ctx) {
  const s = ctx.S; const map = $('dzMap'); const focus = document.activeElement?.closest?.('#dzMap') && document.activeElement.closest('.dz-card')?.dataset.node;
  const list = nodes(); const selId = onMap.includes(sel.kind) ? sel.id || sel.kind : '';
  map.querySelectorAll('.dz-card').forEach((c) => c.remove());
  map.insertAdjacentHTML('beforeend', list.map((n, i) => {
    const [x, y] = pos(n.id, i); const off = n.kind === 'team' && !isOn(n.t, s);
    return `<article class="dz-card dz-card--${n.kind}${off ? ' is-off' : ''}${n.id === selId ? ' is-sel' : ''}${watching() && n.kind === 'team' ? ` st-${laneState(s, n.id)}` : ''}${tour && !tour.steps[tour.i].ids.includes(n.id) ? ' is-dimmed' : ''}" data-node="${esc(n.id)}" data-kind="${n.kind}" tabindex="0" role="button" aria-label="${esc(nameOf(n.id))}" style="left:${x}px;top:${y}px;width:${W}px">${card(n, s)}${n.kind === 'you' || n.kind === 'live' || watching() || s?.readOnly ? '' : '<button type="button" class="dz-plug" data-plug tabindex="-1" aria-hidden="true" title="Drag to another card to connect"></button>'}</article>`;
  }).join(''));
  spread(); size(); arrows(); if (focus) map.querySelector(`[data-node="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}
/** Cards never cover each other: the lower one moves down (on screen only, the saved place stays). */
function spread() {
  const done = [];
  for (const c of [...$('dzMap').querySelectorAll('.dz-card')].sort((a, b) => a.offsetTop - b.offsetTop)) {
    const r = { x: c.offsetLeft, y: c.offsetTop, h: c.offsetHeight };
    for (let i = 0; i < 40; i++) { const o = done.find((d) => Math.abs(d.x - r.x) < W + 10 && r.y < d.y + d.h + 28 && d.y < r.y + r.h + 28); if (!o) break; r.y = o.y + o.h + 28; }
    if (r.y !== c.offsetTop) c.style.top = `${r.y}px`; done.push(r);
  }
}
function size() {
  const map = $('dzMap'); let w = 0; let h = 0;
  for (const c of map.querySelectorAll('.dz-card')) { w = Math.max(w, c.offsetLeft + c.offsetWidth); h = Math.max(h, c.offsetTop + c.offsetHeight); }
  if (!zoom) zoom = matchMedia('(max-width: 1023px)').matches ? 0.8 : Math.max(0.6, Math.min(1, ($('dzCanvas').clientWidth - 10) / (w + 40)));
  map.style.width = `${w + 40}px`; map.style.height = `${h + 60}px`; map.style.transform = `scale(${zoom})`;
  $('dzPlane').style.width = `${(w + 40) * zoom}px`; $('dzPlane').style.height = `${(h + 60) * zoom}px`;
}
const setZoom = (z) => { zoom = z && Math.max(0.4, Math.min(1.4, z)); size(); };
function reveal(id) {
  const b = box(id); const c = $('dzCanvas'); if (!b) return; const [x, y, w, h] = [b.x, b.y, b.w, Math.min(b.h, 160)].map((v) => v * zoom);
  if (x < c.scrollLeft || x + w > c.scrollLeft + c.clientWidth) c.scrollLeft = x - 40; if (y < c.scrollTop || y + h > c.scrollTop + c.clientHeight) c.scrollTop = y - 40;
}
function box(id) { const c = $('dzMap').querySelector(`[data-node="${CSS.escape(id)}"]`); return c && { x: c.offsetLeft, y: c.offsetTop, w: c.offsetWidth, h: c.offsetHeight }; }
/** Leave each card on the side that faces the other one. `n` spreads the ends so arrows between the same cards don't cover each other. */
function route(a, b, n = 0) {
  const ax = a.x + a.w / 2; const bx = b.x + b.w / 2; const ay = a.y + a.h / 2; const by = b.y + b.h / 2; const o = 14 * n;
  const side = Math.abs(bx - ax) > (a.w + b.w) / 2 - 10;
  const lim = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  if (side) { const d = bx > ax ? 1 : -1; const y1 = lim(by, a.y + 26, a.y + a.h - 26) + o; const y2 = lim(ay, b.y + 26, b.y + b.h - 26) + o; const x1 = ax + d * a.w / 2; const x2 = bx - d * (b.w / 2 + 7); const c = Math.max(36, Math.abs(x2 - x1) / 2); return { d: `M${x1} ${y1} C${x1 + d * c} ${y1} ${x2 - d * c} ${y2} ${x2} ${y2}`, m: [(x1 + x2) / 2, (y1 + y2) / 2] }; }
  const d = by > ay ? 1 : -1; const x1 = ax + o; const x2 = bx + o; const y1 = ay + d * a.h / 2; const y2 = by - d * (b.h / 2 + 7); const c = Math.max(30, Math.abs(y2 - y1) / 2);
  return { d: `M${x1} ${y1} C${x1} ${y1 + d * c} ${x2} ${y2 - d * c} ${x2} ${y2}`, m: [(x1 + x2) / 2, (y1 + y2) / 2] };
}
function arrows(focus = null) {
  const id = tour ? null : focus || (onMap.includes(sel.kind) ? sel.id || sel.kind : null); const old = watching() && past; const pair = {};
  const list = edges().map((e) => { const a = box(e.from); const b = box(e.to); if (!a || !b) return ''; const k = [e.from, e.to].sort().join('|'); pair[k] = (pair[k] ?? -1) + 1; const r = route(a, b, pair[k]); const hot = id && (e.from === id || e.to === id); return { hot, html: `<g class="dz-edge dz-edge--${e.kind}${old && !e.n ? ' is-unused' : ''}${id ? (hot ? ' is-hot' : ' is-dim') : tour && !onTour(e) ? ' is-dim' : ''}"><path${old && e.n ? ` style="stroke-width:${Math.min(6, 1.5 + Math.sqrt(e.n))};opacity:.95"` : ''} d="${r.d}" marker-end="url(#dz-${e.kind})"/>${hot || (old && e.n && !id) ? `<text x="${r.m[0]}" y="${r.m[1] - 6 + 17 * pair[k]}" text-anchor="middle">${esc(e.text)}</text>` : ''}</g>` }; }).filter(Boolean);
  $('dzArrows').innerHTML = `<defs>${['talk', 'work', 'board', 'write', 'read'].map((k) => `<marker id="dz-${k}" class="dz-edge--${k}" viewBox="0 0 8 8" refX="6" refY="4" markerUnits="userSpaceOnUse" markerWidth="11.2" markerHeight="11.2" orient="auto-start-reverse"><path d="M0 0 8 4 0 8z"/></marker>`).join('')}</defs>${list.sort((a, b) => a.hot - b.hot).map((e) => e.html).join('')}${line ? `<path class="dz-line" d="M${line[0]} ${line[1]} L${line[2]} ${line[3]}"/>` : ''}`;
}

// ---------- inspector ----------
const opt = (v, label, cur) => `<option value="${esc(v)}"${String(v) === String(cur ?? '') ? ' selected' : ''}>${esc(label)}</option>`;
const field = (label, html, note = '') => `<label class="dz-f"><span>${esc(label)}</span>${html}${note ? `<small>${esc(note)}</small>` : ''}</label>`;
const check = (act, on, label, extra = '') => `<label class="dz-check"><input type="checkbox" data-act="${esc(act)}"${on ? ' checked' : ''}${extra}><span>${esc(label)}</span></label>`;
const models = (act, cur, none) => `<select data-act="${act}">${none ? opt('', none, cur) : ''}${D.MODELS.filter((m) => !none || m !== 'inherit').map((m) => opt(m, MODEL_NAME[m], cur)).join('')}</select>`;
const sect = (title, html, note = '') => `<section class="dz-s"><h3>${esc(title)}</h3>${note ? `<p>${esc(note)}</p>` : ''}${html}</section>`;
const btn = (act, label, cls = '') => `<button type="button" class="btn ${cls}" data-act="${esc(act)}">${label}</button>`;

function teamPanel(t, s) {
  const own = !D.BUILTIN.includes(t.id); const others = draft.teams.filter((x) => x.id !== t.id); const free = [...agents().map((a) => a.id), ...(info.library || []).map((a) => a.id)].filter((a, i, l) => l.indexOf(a) === i && !t.members.some((m) => m.agent === a) && a !== t.leader.agent);
  const right = (o, r) => draft.links.some((l) => l.from === t.id && l.to === o && l.rights.includes(r));
  const acc = (f) => (f.write === '*' || f.write.includes(t.id) ? 'w' : f.read === '*' || f.read.includes(t.id) ? 'r' : '');
  return `${check('team-on', isOn(t, s), t.id === 'foreman' ? 'Working (off = the Builder pauses)' : 'This team is on')}
    ${field('Name', `<input data-act="team-name" value="${esc(t.name)}" maxlength="30">`)}
    ${field(own ? 'What is this team for?' : 'Extra instructions', `<textarea data-act="team-job" rows="3" placeholder="${esc(own ? 'Check every new page for spelling and tone.' : 'Anything this team should do differently')}">${esc(t.job)}</textarea>`, own ? '' : ABOUT[t.id] || '')}
    ${sect('Leader', `${own ? field('Agent', `<select data-act="leader-agent">${opt('', 'Choose an agent', t.leader.agent)}${agents().map((a) => opt(a.id, a.id, t.leader.agent)).join('')}</select>`) : ''}${field('Model', models('leader-model', t.leader.model, own ? 'The agent’s own model' : 'Default'))}${own && t.leader.agent ? btn(`open:agent:${t.leader.agent}`, 'Edit this agent', 'btn--ghost') : ''}`)}
    ${sect('Agents', `<ul class="dz-rows">${t.members.map((m, i) => `<li><button type="button" class="dz-link" data-pick="agent:${esc(m.agent)}">${esc(m.agent)}</button>${t.steps.length ? `<select data-act="m-step:${i}" aria-label="Step for ${esc(m.agent)}">${opt('', 'Any time', m.step)}${t.steps.map((x) => opt(x, x, m.step)).join('')}</select>` : ''}<button type="button" class="icon-btn" data-act="m-del:${i}" aria-label="Remove ${esc(m.agent)} from the team">${icon('x', 16)}</button></li>`).join('') || '<li class="dz-none">Nobody yet. The leader does the work.</li>'}</ul>
      <div class="dz-line2"><select data-act="m-add" aria-label="Add an agent">${opt('', 'Add an agent…', '')}${free.map((a) => opt(a, a, '')).join('')}${opt('+new', 'Make a new agent…', '')}</select></div>
      ${field('Steps, in order', `<input data-act="team-steps" value="${esc(t.steps.join(', '))}" placeholder="Plan, Build, Review">`, 'Work passes through the agents in this order.')}`, 'Only these agents can get work from the leader.')}
    ${sect('Contacts', `<table class="dz-t"><thead><tr><th></th><th>Message</th><th>Give work</th><th>Send back</th></tr></thead><tbody>${others.map((o) => `<tr><th>${esc(o.name)}</th>${D.LINK_RIGHTS.map((r) => `<td><input type="checkbox" data-act="link:${esc(o.id)}:${r}" aria-label="${esc(`${o.name}: ${r}`)}"${right(o.id, r) || t.id === 'janitor' ? ' checked' : ''}${t.id === 'janitor' ? ' disabled' : ''}></td>`).join('')}</tr>`).join('')}</tbody></table>`, t.id === 'janitor' ? 'The Janitor can always reach everyone, so it can fix things.' : '“Give work” is authority: the other team does what this one says.')}
    ${sect('Files', `<ul class="dz-rows">${draft.files.map((f) => `<li><button type="button" class="dz-link" data-pick="file:${esc(f.id)}">${esc(f.path)}</button><select data-act="facc:${esc(f.id)}:${esc(t.id)}" aria-label="${esc(f.path)}">${opt('', 'Closed', acc(f))}${opt('r', 'Reads', acc(f))}${opt('w', 'Reads + writes', acc(f))}</select></li>`).join('')}</ul>`)}
    ${sect('Board', D.BOARD_RIGHTS.map((r) => check(`board:${t.id}:${r}`, D.boardRight(draft, t.id, r), { add: 'Add cards', take: 'Take cards and build them', return: 'Send cards back', approve: 'Approve cards, so they go live' }[r], t.id === 'janitor' ? ' disabled' : '')).join(''))}
    ${sect('Wakes up', `<ul class="dz-rows">${t.triggers.map((g, i) => `<li><span>${esc(trigText(g))}</span><button type="button" class="icon-btn" data-act="t-del:${i}" aria-label="Remove">${icon('x', 16)}</button></li>`).join('') || `<li class="dz-none">${own ? 'When you write to it or another team contacts it' : 'As built in'}</li>`}</ul>
      <div class="dz-line2"><select data-act="t-add" aria-label="Also wake up">${opt('', 'Also wake up…', '')}${[[30, '30 minutes'], [60, 'hour'], [360, '6 hours'], [1440, 'day']].map(([m, l]) => opt(`schedule:${m}`, `Every ${l}`, '')).join('')}${draft.files.map((f) => opt(`file:${f.id}`, `When ${f.path} changes`, '')).join('')}${D.CARD_STATES.map((x) => opt(`card:${x}`, `When a card ${STATE_NAME[x]}`, '')).join('')}</select></div>
      ${t.triggers.length ? field('At most, per day', `<input type="number" min="1" max="200" data-act="team-perday" value="${esc(t.perDay || 24)}">`, 'Every wake-up uses your Claude plan.') : ''}`)}
    ${Object.keys(draft.mcp).length ? sect('Outside tools', Object.keys(draft.mcp).map((m) => check(`mcp:${t.id}:${m}`, t.mcp.includes(m), m)).join('')) : ''}
    <p class="dz-note">Works in ${esc(PLACE[t.id] || 'its own copy of the code')}.</p>
    ${own ? btn('team-del', 'Delete team', 'btn--danger') : ''}`;
}
function filePanel(f) {
  const acc = (id) => (f.write !== '*' && f.write.includes(id) ? 'w' : (f.read === '*' && teamOf(id)) || (f.read !== '*' && f.read.includes(id)) ? 'r' : ''); const row = (id, name) => `<li><span>${esc(name)}</span><select data-act="facc:${esc(f.id)}:${esc(id)}" aria-label="${esc(name)}">${opt('', 'Closed', acc(id))}${opt('r', 'Reads', acc(id))}${opt('w', 'Reads + writes', acc(id))}</select></li>`;
  const inTeams = [...new Set(draft.teams.flatMap((t) => t.members.map((m) => m.agent)))].sort(); const single = inTeams.filter((a) => acc(a));
  return `${field('File name', `<input data-act="file-path" value="${esc(f.path)}" spellcheck="false">`, f.path.includes('/') ? 'A file in the project.' : 'A shared file. All teams see the same one.')}
    ${field('What is in it?', `<textarea data-act="file-about" rows="2">${esc(f.about)}</textarea>`, 'The teams are told this too.')}
    ${sect('Access', `${check('file-readall', f.read === '*', 'Everyone may read it')}${check('file-writeall', f.write === '*', 'Everyone may write it')}
      ${f.write === '*' ? '' : `<ul class="dz-rows">${draft.teams.map((t) => row(t.id, t.name)).join('')}${single.map((a) => row(a, a)).join('')}</ul>
      <div class="dz-line2"><select data-act="file-agent" aria-label="Rule for a single agent">${opt('', 'Allow a single agent to write…', '')}${inTeams.filter((a) => !single.includes(a)).map((a) => opt(a, a, '')).join('')}</select></div>`}`, 'A team’s right counts for all its agents.')}
    ${btn('file-del', 'Remove from the design', 'btn--danger')}<p class="dz-note">The file itself is not deleted.</p>`;
}
function agentPanel(a) {
  const used = draft.teams.filter((t) => t.leader.agent === a.id || t.members.some((m) => m.agent === a.id)).map((t) => t.name); const saved = info.library?.some((x) => x.id === a.id);
  const extra = a.tools.filter((t) => !TOOLS.some(([k]) => k === t)); const sk = [...new Set([...(info.skills || []), ...a.skills])];
  return `${field('What is this agent good at?', `<textarea data-act="a-description" rows="3">${esc(a.description)}</textarea>`, 'The leader reads this to decide who gets the work.')}
    ${field('Model', models('a-model', a.model))}
    ${field('Instructions', `<textarea data-act="a-body" rows="12" class="dz-code">${esc(a.body)}</textarea>`)}
    ${sect('Allowed to', `${check('a-all', !a.tools.length, 'Everything its team may do')}${a.tools.length ? `<div class="dz-grid">${TOOLS.map(([k, l]) => check(`a-tool:${k}`, a.tools.includes(k), l)).join('')}</div>` : ''}${extra.length ? `<p class="dz-note">Also: ${esc(extra.join(', '))}</p>` : ''}`)}
    ${sect('Skills', sk.length ? `<div class="dz-grid">${sk.map((k) => check(`a-skill:${k}`, a.skills.includes(k), k)).join('')}</div>` : '<p class="dz-none">No skills installed yet.</p>')}
    <p class="dz-note">${used.length ? `In: ${esc(used.join(', '))}. A change counts in all of them.` : 'Not in a team yet.'}</p>
    <div class="dz-btns">${btn('a-lib', saved ? 'Update in my agents' : 'Keep for other factories')}${used.length ? '' : btn('a-del', 'Delete agent', 'btn--danger')}</div>`;
}
const newAgentPanel = () => `<p class="dz-note">${sel.team ? `Joins ${esc(nameOf(sel.team))}.` : ''}</p>${field('Name', `<input id="dzNewName" placeholder="copy-editor" maxlength="30">`)}${field('Start from', `<select id="dzNewFrom">${opt('', 'Empty', '')}${agents().map((a) => opt(a.id, a.id, '')).join('')}</select>`)}
  ${field('What is this agent good at?', `<textarea id="dzNewAbout" rows="3" placeholder="Checks texts for spelling, tone and clarity."></textarea>`)}${btn('a-create', 'Create agent', 'btn--primary')}`;
function listPanel() {
  const own = agents(); const lib = (info.library || []).filter((a) => !own.some((x) => x.id === a.id));
  const li = (a, act) => `<li><button type="button" class="dz-link" data-${act}="${act === 'pick' ? 'agent' : 'lib-add'}:${esc(a.id)}"><b>${esc(a.id)}</b><small>${esc(a.description.slice(0, 110))}</small></button></li>`;
  return `${btn('open:newagent', 'New agent', 'btn--primary')}<ul class="dz-rows dz-rows--big">${own.map((a) => li(a, 'pick')).join('')}</ul>${lib.length ? sect('My agents', `<ul class="dz-rows dz-rows--big">${lib.map((a) => li(a, 'act')).join('')}</ul>`, 'Kept from other factories. Click to use one here.') : ''}`;
}
const boardPanel = () => `<table class="dz-t"><thead><tr><th></th><th>Add</th><th>Build</th><th>Send back</th><th>Approve</th></tr></thead><tbody>${draft.teams.map((t) => `<tr><th>${esc(t.name)}</th>${D.BOARD_RIGHTS.map((r) => `<td><input type="checkbox" data-act="board:${esc(t.id)}:${r}" aria-label="${esc(`${t.name}: ${r}`)}"${D.boardRight(draft, t.id, r) ? ' checked' : ''}${t.id === 'janitor' ? ' disabled' : ''}></td>`).join('')}</tr>`).join('')}</tbody></table><p class="dz-note">You can always do everything. Approved cards go live.</p>`;
const rulesPanel = () => `${sect('Always on', '<p class="dz-lock">Safety guard: no force pushes, no secrets, no deleting data.</p><p class="dz-lock">Agents can’t switch off their own rules.</p>')}
  ${sect('Built in', `${check('chk:tests', draft.checks.tests, 'Tests must pass before a team is done')}${check('chk:briefs', draft.checks.briefs, 'Agents must get a proper briefing')}${check('chk:format', draft.checks.format, 'Tidy up code after every change')}`)}
  ${sect('Your own checks', `<ul class="dz-rows">${draft.checks.custom.map((c, i) => `<li><span><b>${esc(c.name)}</b><small>${esc(c.run)} · ${esc(who(c.teams))}</small></span><button type="button" class="icon-btn" data-act="chk-del:${i}" aria-label="Remove ${esc(c.name)}">${icon('x', 16)}</button></li>`).join('') || '<li class="dz-none">None yet.</li>'}</ul>
    ${field('Name', '<input id="dzChkName" placeholder="No leftover TODOs">')}${field('Command', '<input id="dzChkRun" class="dz-code" placeholder="! grep -rn TODO app resources">', 'Runs when a team finishes. If it fails, the team keeps working.')}
    ${field('For', `<select id="dzChkFor">${opt('*', 'All teams', '')}${draft.teams.map((t) => opt(t.id, t.name, '')).join('')}</select>`)}${btn('chk-add', 'Add check')}`)}`;
const mcpPanel = () => `<ul class="dz-rows">${Object.entries(draft.mcp).map(([n, m]) => `<li><span><b>${esc(n)}</b><small>${esc(m.url || [m.command, ...(m.args || [])].join(' '))}</small></span><button type="button" class="icon-btn" data-act="mcp-del:${esc(n)}" aria-label="Remove ${esc(n)}">${icon('x', 16)}</button></li>`).join('') || '<li class="dz-none">None yet.</li>'}</ul>
  ${sect('Add one', `${field('Name', '<input id="dzMcpName" placeholder="figma">')}${field('Web address or command', '<input id="dzMcpRun" class="dz-code" placeholder="https://… or npx some-server">')}${field('Key name (if it needs one)', '<input id="dzMcpKey" class="dz-code" placeholder="FIGMA_KEY">', 'Never the key itself. Put the line FIGMA_KEY=… into secrets/mcp.env in this factory’s folder.')}${btn('mcp-add', 'Add tool')}`)}<p class="dz-note">Then switch it on in each team that should use it. A tool runs with its own rights, so only add ones you trust.</p>`;
const savedPanel = () => `<ul class="dz-rows dz-rows--big">${(info.saved || []).map((d) => `<li><span><b>${esc(d.name)}</b><small>${esc(d.description || `${d.teams} teams`)}</small></span>${btn(`use:${d.id}`, 'Use')}</li>`).join('')}</ul><p class="dz-note">“Use” puts it on the map. Nothing changes until you save.</p>
  ${sect('Keep this factory', `${field('Name', '<input id="dzSaveName" placeholder="Shop factory" maxlength="30">')}${field('Good for', '<input id="dzSaveAbout" placeholder="Shops with payments">')}${btn('save-as', 'Save as')}`, 'You can then pick it for a new app.')}`;
const historyPanel = () => `<ol class="dz-hist">${(info.history || []).map((h) => `<li><div><b>${esc(h.lines[0] || h.subject)}</b>${h.lines.slice(1).map((l) => `<span>${esc(l)}</span>`).join('')}<small>${esc(h.by === 'you' ? 'You' : h.by === 'setup' ? 'Setup' : h.by)} · ${esc(new Date(h.ts).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}${h.by === 'Janitor' || h.by === 'Chief' ? ` · ${esc(h.subject.replace(/^\w+(\([\w-]+\))?:\s*/, ''))}` : ''}</small></div>${h.undo ? btn(`undo:${h.commit}`, 'Undo') : ''}</li>`).join('') || '<li class="dz-none">No changes yet.</li>'}</ol>`;
const homePanel = () => `<p>Click a card to change it. Drag its dot onto another card to connect them.</p><ul class="dz-key"><li class="dz-edge--talk">Messages</li><li class="dz-edge--work">Gives work or sends it back</li><li class="dz-edge--board">Uses the board</li><li class="dz-edge--write">Writes a file</li><li class="dz-edge--read">Reads a file</li></ul>
  <div class="dz-btns" role="group" aria-label="Arrows on the map">${[['talk', 'Messages'], ['board', 'Board'], ['files', 'Files']].map(([k, l]) => `<button type="button" class="btn" data-show="${k}" aria-pressed="${show[k]}">${l}</button>`).join('')}</div>
  ${field('Name of this factory', `<input data-act="d-name" value="${esc(draft.name)}" maxlength="40">`)}${info.custom ? '' : '<p class="dz-note">This is the standard factory. From your first save on, the rules on this map are enforced.</p>'}`;

/** Watch: the panel tells what is going on; changing something is one click away. */
function watchPanel() {
  const s = ctx.S; const m = shown(); const u = usage(arch, nodes().map((n) => n.id)); const line = (a, b, t) => `<li><span><b>${esc(nameOf(a))} → ${esc(nameOf(b))}</b><small>${esc(t)}</small></span></li>`;
  const said = (id) => [...u.pairs.values()].filter((p) => !id || p.from === id || p.to === id).sort((a, b) => b.lastTs - a.lastTs).slice(0, 8);
  const talk = (id) => `<ul class="dz-rows dz-rows--big">${said(id).map((p) => line(p.from, p.to, `${p.count}× · ${p.last}`)).join('') || `<li class="dz-none">${arch ? 'No messages.' : 'Loading…'}</li>`}</ul>`;
  if (sel.kind === 'team') {
    const t = D.team(m, sel.id); const w = teamNow(s, t.id); const a = u.agents[t.id] || []; const idle = t.members.filter((x) => !a.some((y) => y.id === x.agent));
    return `<p class="dz-state">${w.state === 'offline' ? 'Starting soon' : `<i class="dot dot--${w.state}"></i>${STATE_WORD[w.state]}`}</p>${w.card ? cardBtn(w.card) : ''}${w.line ? `<p>${esc(w.line)}</p>` : ''}
      <div class="dz-btns">${isLane(t.id) ? btn(`chat:${t.id}`, 'Open chat', 'btn--primary') : ''}${btn(`edit:team:${t.id}`, 'Change this team')}</div>
      ${sect('Messages, last 24 h', talk(t.id))}
      ${t.members.length ? sect('Agents, last 24 h', `<ul class="dz-rows">${a.map((x) => `<li><button type="button" class="dz-link" data-agent="${esc(x.id)}">${esc(x.id)}</button><b>${x.count}×</b></li>`).join('')}${idle.length ? `<li class="dz-none">Not used: ${esc(idle.map((x) => x.agent).join(', '))}</li>` : ''}</ul>`) : ''}`;
  }
  if (sel.kind === 'file') { const f = m.files.find((x) => x.id === sel.id); return `<p>${esc(f.about)}</p><p class="dz-rw"><b>Writes</b> ${esc(who(f.write))}</p><p class="dz-rw"><b>Reads</b> ${esc(who(f.read))}</p><div class="dz-btns">${btn(`edit:file:${f.id}`, 'Change who may use it')}</div>`; }
  if (sel.kind === 'board') return `<ul class="dz-rows">${boardNow(s?.board?.tasks).map(([l, n]) => `<li><span>${l}</span><b>${n}</b></li>`).join('')}</ul><div class="dz-btns">${btn('go:board', 'Open board', 'btn--primary')}${btn('edit:board', 'Change who may do what')}</div>`;
  if (sel.kind === 'live') { const l = liveNow(s); const url = s?.project?.prodUrl; return `<p>${l.now ? `Publishing ${esc(l.now)} now.` : 'Nothing is being published.'}${l.queue ? ` ${l.queue} more in line.` : ''}</p>${/^https?:/.test(url || '') ? `<div class="dz-btns"><a class="btn btn--primary" href="${esc(url)}" target="_blank" rel="noopener">Open your site</a></div>` : ''}${sect('Last published', `<ul class="dz-rows dz-rows--big">${l.last.map((c) => `<li><button type="button" class="dz-link" data-card="${esc(c.id)}"><b>${esc(c.title)}</b><small>${esc(c.id)} · ${esc(agoText(Date.now() - c.at))}</small></button></li>`).join('') || '<li class="dz-none">Nothing yet.</li>'}</ul>`)}`; }
  if (sel.kind === 'you') return '<p>Write to any team in its chat. Teams come to you for approvals and questions.</p>';
  const busy = m.teams.filter((t) => isOn(t, s)).map((t) => ({ t, w: teamNow(s, t.id) })).filter((x) => ['needs', 'working'].includes(x.w.state));
  return `${busy.length ? `<ul class="dz-rows dz-rows--big">${busy.map(({ t, w }) => `<li><button type="button" class="dz-link" data-pick="team:${esc(t.id)}"><b>${esc(t.name)}</b><small>${esc(w.line || STATE_WORD[w.state])}</small></button></li>`).join('')}</ul>` : '<p>Everyone is free. Tell Product what you want next, or add a card to the board.</p>'}
    ${past ? sect('Messages, last 24 h', talk(null), arch ? 'Thick arrows were used a lot. Faint ones are allowed, but nobody used them.' : '') : ''}`;
}

const plan = () => movePlan(JSON.parse(base), draft, ctx.S?.board?.tasks || [], (ctx.S?.design?.teams || []).filter((t) => t.on).map((t) => t.id));
const CARD_STATE = { building: 'being built', review: 'being checked', changes: 'being reworked' };
function movePanel() {
  const p = plan(); const names = (l) => esc(l.map((t) => t.name).join(', ')); const n = p.cards.length;
  if (!p.leaving.length) return '<p>No team leaves any more. You can simply save.</p>';
  return `<p>Teams leave with this change, so the old factory closes properly first. Your app, its data, the board and the Live site stay as they are.</p>
    ${sect('Teams', `<ul class="dz-rows"><li><span>Leaving</span><b>${names(p.leaving)}</b></li>${p.staying.length ? `<li><span>Staying</span><b>${names(p.staying)}</b></li>` : ''}${p.coming.length ? `<li><span>New</span><b>${names(p.coming)}</b></li>` : ''}</ul>`)}
    ${sect('Open cards', n ? `<ul class="dz-rows dz-rows--big">${p.cards.map((c) => { const cur = picks[c.id] || c.do; return `<li class="dz-mv"><span><b>${esc(c.id)} ${esc(c.title)}</b><small>${esc(`${nameOf2(c.from)}, ${CARD_STATE[c.status]}`)}</small></span><select data-act="mv:${esc(c.id)}" aria-label="${esc(`What happens with ${c.id}`)}">${opt('finish', 'Finish it first', cur)}${p.heirs.map((h) => opt(`hand:${h.id}`, `Give it to ${h.name}`, cur)).join('')}${opt('board', 'Back to the board', cur)}</select></li>`; }).join('')}</ul>` : '<p class="dz-none">Leaving teams have nothing open.</p>', n ? 'Unfinished code is kept on a branch.' : '')}
    ${p.follow.length && p.heirs.length ? `<p class="dz-note">${esc(p.follow.join(', '))}: already built. ${esc(p.heirs[0].name)} looks after ${p.follow.length > 1 ? 'them' : 'it'} from now on.</p>` : ''}
    ${sect('What happens', '<ol class="dz-ol"><li>No new cards are started.</li><li>The cards above are finished or passed on.</li><li>Leaving teams write down what they know. The Janitor checks it.</li><li>The new factory starts.</li></ol>')}
    <div class="dz-btns">${btn('mv-start', 'Start the move', 'btn--primary')}${btn('mv-now', 'Switch now')}</div><p class="dz-note">“Switch now” stops the leaving teams, doesn’t wait for cards and skips their notes. Code is still kept.</p>`;
}
const nameOf2 = (id) => D.team(JSON.parse(base), id)?.name || id;
function paintMove() {
  const m = ctx.S?.design?.move; const on = m && (m.phase !== 'done' || Date.now() - m.doneAt < 10 * 60_000); $('dzMove').hidden = !on; if (!on) return;
  const left = m.left.length; const text = { closing: left ? `Closing this factory: ${left} card${left > 1 ? 's' : ''} left (${m.left.join(', ')})` : 'Closing this factory', handover: 'The leaving teams hand over', check: 'The Janitor checks the handover', switching: `Starting “${m.name}” as soon as everyone is free`, held: `The Janitor found a problem: ${m.problem}`, failed: `The move stopped: ${m.problem}`, done: `Moved to “${m.name}”` }[m.phase];
  const html = `<span>${esc(text)}</span>${['closing', 'handover'].includes(m.phase) ? btn('mv-hurry', 'Switch now') : m.phase === 'held' ? btn('mv-hurry', 'Switch anyway') : ''}${['switching', 'done'].includes(m.phase) ? '' : btn('mv-cancel', 'Cancel move', 'btn--ghost')}`;
  if ($('dzMove').dataset.h !== html) { $('dzMove').dataset.h = html; $('dzMove').innerHTML = html; }
}
const moving = () => { const p = ctx.S?.design?.move?.phase; return !!p && p !== 'done'; };

const TITLE = { live: 'Live', move: 'Move to a new factory', home: 'How this factory works', board: 'Board', agents: 'Agents', rules: 'Checks', mcp: 'Outside tools', saved: 'Saved factories', history: 'History', newagent: 'New agent', you: 'You' };
function paintPanel(ctx) {
  if (watching()) {
    const m = shown(); if (!onMap.includes(sel.kind) || (sel.kind === 'team' && !nodes().some((n) => n.id === sel.id)) || (sel.kind === 'file' && !m.files.some((f) => f.id === sel.id))) sel = { kind: 'home' };
    $('dzSideTitle').textContent = sel.kind === 'home' ? 'Right now' : sel.kind === 'team' ? D.team(m, sel.id).name : sel.kind === 'file' ? m.files.find((f) => f.id === sel.id).path : TITLE[sel.kind];
    const html = watchPanel(); if (html !== sideHtml) { sideHtml = html; $('dzSideBody').innerHTML = html; } // live ticks must not steal focus or scroll
    $('dzSide').classList.toggle('is-open', sel.kind !== 'home'); $('dzClose').hidden = sel.kind === 'home'; return;
  }
  sideHtml = '';
  const t = sel.kind === 'team' && teamOf(sel.id); const f = sel.kind === 'file' && draft.files.find((x) => x.id === sel.id); const a = sel.kind === 'agent' && agent(sel.id);
  if ((sel.kind === 'team' && !t) || (sel.kind === 'file' && !f) || (sel.kind === 'agent' && !a)) sel = { kind: 'home' };
  $('dzSideTitle').textContent = t ? t.name : f ? f.path : a ? a.id : TITLE[sel.kind];
  $('dzSideBody').innerHTML = t ? teamPanel(t, ctx.S) : f ? filePanel(f) : a ? agentPanel(a) : { home: homePanel, board: boardPanel, agents: listPanel, rules: rulesPanel, mcp: mcpPanel, saved: savedPanel, history: historyPanel, newagent: newAgentPanel, move: movePanel, you: () => '<p>Write to any team in its chat. Teams come to you for approvals and questions.</p>', live: () => '<p>Your published site. Cards come here after your OK, or straight from a team that may approve cards itself.</p>' }[sel.kind]();
  $('dzSide').classList.toggle('is-open', sel.kind !== 'home'); $('dzClose').hidden = sel.kind === 'home';
  if (ctx.S?.readOnly) for (const el of $('dzSideBody').querySelectorAll('input,select,textarea,button[data-act]')) el.disabled = true;
}
function paintBar(ctx) {
  const d = dirty(); const bad = d ? problems() : []; const list = d ? changes() : []; const stale = d && info.latest && info.latest !== info.rev;
  $('dzBar').hidden = !d || watching(); $('dzEdit').classList.toggle('has-draft', d); $('dzEdit').title = d ? 'You have changes that are not saved' : '';
  $('dzBarText').innerHTML = bad.length ? `<b class="is-bad">${esc(bad[0])}</b>${bad.length > 1 ? `<span>and ${bad.length - 1} more</span>` : ''}` : stale ? '<b class="is-bad">The factory changed meanwhile.</b><span>Discard to load the new state, then make your change again.</span>' : `<b>${list.length || 1} change${list.length > 1 ? 's' : ''}</b><span>${esc(list.join(' · ') || 'Cards moved')}</span>`;
  $('dzSave').disabled = saving || moving() || bad.length > 0 || stale || !!ctx.S?.readOnly; $('dzSave').textContent = saving ? 'Saving…' : d && !bad.length && plan().leaving.length ? 'Move…' : 'Save';
  paintMove(); const news = moving() ? [] : seenNews(); $('dzNews').hidden = !news.length || sel.kind === 'history';
  if (news.length) $('dzNewsText').textContent = `${news[0].by} changed the factory: ${news[0].lines[0] || news[0].subject}${news.length > 1 ? ` (and ${news.length - 1} more)` : ''}`;
  const st = info.error ? `Last change failed: ${info.error}` : info.applying ? 'Saving your change…' : info.waiting ? 'Saved. Starts when your teams are free.' : info.broken ? 'The saved design can’t be read. Running Standard. Use History to undo.' : draft.name;
  $('designerStatus').textContent = st; $('designerStatus').classList.toggle('is-needs', !!info.error || !!info.broken);
}
function seenNews() {
  let seen = ''; try { seen = localStorage.getItem(SEEN) || ''; } catch { /* private mode */ }
  const h = info?.history || []; if (!seen) { markSeen(); return []; }
  const i = h.findIndex((x) => x.commit === seen); return (i < 0 ? [] : h.slice(0, i)).filter((x) => x.by === 'Janitor' || x.by === 'Chief');
}
function markSeen() { try { if (info?.history?.[0]) localStorage.setItem(SEEN, info.history[0].commit); } catch { /* private mode */ } }

let ctx = null;
function paint({ panel = true } = {}) {
  if (!inView()) return; const w = watching(); if (!w) tour = null;
  $('designerView').classList.toggle('is-watch', w); for (const b of $('dzMode').children) b.setAttribute('aria-pressed', String(b.dataset.go === ctx.view));
  $('dzMsg').hidden = !!draft; $('dzMsg').innerHTML = draft ? '' : failed ? `${esc(failed)} ${btn('reload', 'Try again')}` : 'Loading…'; $('dzWork').hidden = !draft;
  if (!draft) return;
  paintMap(ctx); if (panel || w) paintPanel(ctx); paintBar(ctx); paintTour();
}
function paintTour() {
  $('dzTour').hidden = !tour; if (!tour) return; const s = tour.steps[tour.i];
  $('dzTourText').innerHTML = `<b>${esc(s.title)}</b><span>${esc(s.text)}</span><small>${tour.i + 1} of ${tour.steps.length}</small>`;
  $('dzTourBack').disabled = tour.i === 0; $('dzTourNext').textContent = tour.i === tour.steps.length - 1 ? 'Done' : 'Next';
}
function goTour(step) {
  if (step === null || step >= (tour?.steps.length ?? Infinity)) { tour = null; paint(); $('dzTourStart').focus(); return; }
  const m = shown(); tour ??= { steps: tourSteps(m, m.teams.filter((t) => isOn(t, ctx.S)).map((t) => t.id)) }; tour.i = Math.max(0, step); sel = { kind: 'home' }; paint(); reveal(tour.steps[tour.i].ids.at(-1));
}
async function loadPast() { const a = await getArchitecture(24); if (a && a !== arch) { arch = a; if (watching() && !drag) paint(); } }
/** Text fields: keep the field (and its focus), redraw only what shows it. */
const soft = () => paint({ panel: false });
const pick = (kind, id = null, x = {}) => { sel = { kind, id, ...x }; if (watching() && kind !== 'home' && !onMap.includes(kind)) ctx.setView('designer'); if (tour) tour = null; if (kind === 'history') markSeen(); paint(); $('dzSideBody').scrollTop = 0; if (id) reveal(id); };

// ---------- actions ----------
function setLink(from, to, right, on) {
  let l = draft.links.find((x) => x.from === from && x.to === to); if (!l && on) { l = { from, to, rights: [] }; draft.links.push(l); }
  if (l) l.rights = D.LINK_RIGHTS.filter((r) => (r === right ? on : l.rights.includes(r))); draft.links = draft.links.filter((x) => x.rights.length);
}
const allIds = () => draft.teams.map((t) => t.id);
function setAccess(fid, id, mode) {
  const f = draft.files.find((x) => x.id === fid); if (!f) return;
  if (f.write === '*') { if (mode === 'w') return; f.write = allIds(); } if (f.read === '*' && mode === '') f.read = allIds();
  f.write = f.write.filter((x) => x !== id); if (f.read !== '*') f.read = f.read.filter((x) => x !== id);
  if (mode === 'w') f.write.push(id); if (mode && f.read !== '*') f.read.push(id);
}
const useLib = (id) => { if (!agent(id)) { const a = (info.library || []).find((x) => x.id === id); if (a) { const { id: _, ...rest } = a; edits[id] = rest; } } };
const setAgent = (id, patch) => { const { id: _, ...a } = agent(id); edits[id] = { ...a, ...patch }; const o = info.agents.find((x) => x.id === id); if (o && D.writeAgent(id, o) === D.writeAgent(id, edits[id])) delete edits[id]; };
function addTeam() {
  let n = 1; while (teamOf(`team-${n}`)) n++; const id = `team-${n}`;
  draft.teams.push({ id, name: 'New team', job: '', leader: {}, steps: [], members: [], triggers: [], mcp: [] }); draft.layout[id] = freeSpot(); pick('team', id);
}
function addFile() { let n = 1; while (draft.files.some((f) => f.id === `file-${n}` || f.path === `notes-${n}.md`)) n++; const id = `file-${n}`; draft.files.push({ id, path: `notes-${n}.md`, about: '', write: [], read: [] }); draft.layout[id] = freeSpot(); pick('file', id); }
/** The short name follows the first real name, until the team has been saved once (it is also its folder). */
function renameTeam(t, name) {
  t.name = name; const id = slug(name); const known = JSON.parse(base).teams.some((x) => x.id === t.id);
  if (known || !D.ID.test(id) || D.BUILTIN.includes(id) || teamOf(id) || draft.files.some((f) => f.id === id) || agent(id) || ['you', 'board', 'live'].includes(id)) return;
  const old = t.id; const sw = (x) => (x === old ? id : x); t.id = id;
  for (const l of draft.links) { l.from = sw(l.from); l.to = sw(l.to); }
  for (const f of draft.files) { if (f.write !== '*') f.write = f.write.map(sw); if (f.read !== '*') f.read = f.read.map(sw); }
  for (const r of D.BOARD_RIGHTS) draft.board[r] = draft.board[r].map(sw); for (const c of draft.checks.custom) if (c.teams !== '*') c.teams = c.teams.map(sw);
  draft.layout[id] = draft.layout[old]; delete draft.layout[old]; sel.id = id;
}
function removeTeam(id) {
  draft.teams = draft.teams.filter((t) => t.id !== id); draft.links = draft.links.filter((l) => l.from !== id && l.to !== id); delete draft.layout[id];
  for (const f of draft.files) { if (f.write !== '*') f.write = f.write.filter((x) => x !== id); if (f.read !== '*') f.read = f.read.filter((x) => x !== id); }
  for (const r of D.BOARD_RIGHTS) draft.board[r] = draft.board[r].filter((x) => x !== id);
  draft.checks.custom = draft.checks.custom.map((c) => (c.teams === '*' ? c : { ...c, teams: c.teams.filter((x) => x !== id) })).filter((c) => c.teams === '*' || c.teams.length);
}
function connect(from, to) {
  if (from === to || ['you', 'live'].includes(to) || ['you', 'live'].includes(from)) return; const isTeam = (x) => !!teamOf(x); const isFile = (x) => draft.files.some((f) => f.id === x);
  if (isTeam(from) && isTeam(to)) { setLink(from, to, 'talk', true); show.talk = true; ctx.toast(`${nameOf(from)} can now message ${nameOf(to)}`); pick('team', from); }
  else if (isTeam(from) && isFile(to)) { setAccess(to, from, 'w'); show.files = true; pick('file', to); }
  else if (isFile(from) && isTeam(to)) { if (!D.canRead(draft.files.find((f) => f.id === from), { team: to })) setAccess(from, to, 'r'); show.files = true; pick('file', from); }
  else if (isTeam(from) && to === 'board') { if (!draft.board.add.includes(from)) draft.board.add.push(from); show.board = true; pick('board', 'board'); }
  else if (from === 'board' && isTeam(to)) { if (!draft.board.take.includes(to)) draft.board.take.push(to); show.board = true; pick('board', 'board'); }
}
async function send(what, body) {
  try { const r = await fetch(`/api/design${what}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-factory-ui': '1' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (r.ok && !j.error) return j; ctx.toast(j.error || `Error ${r.status}`); } catch { ctx.toast('The console can’t be reached.'); }
  return null;
}
async function save() {
  if (saving || problems().length) return; if (plan().leaving.length) { pick('move'); return; } saving = true; paintBar(ctx);
  const r = await send('', { design: draft, agents: edits, rev: info.rev }); saving = false;
  if (r) { base = JSON.stringify(draft); edits = {}; ctx.toast(r.pending ? 'Saving takes a moment…' : 'Saved'); await load(); } else paintBar(ctx);
}
async function startMove(now) {
  const p = plan(); try { choose(p, picks); } catch (e) { ctx.toast(e.message); return; }
  if (await send('/move', { design: draft, agents: edits, cards: picks, now })) { picks = {}; sel = { kind: 'home' }; draft = null; edits = {}; ctx.toast(now ? 'Switching' : 'The factory is closing'); await load(); }
}
const val = (id) => $(id)?.value.trim() || '';
const ACT = {
  'mv-start': () => startMove(false), 'mv-now': () => startMove(true), 'mv-hurry': async () => { if (await send('/move-now', {})) ctx.toast('Switching'); }, 'mv-cancel': async () => { if (await send('/move-cancel', {})) ctx.toast('Cancelled. Everything goes on as before.'); },
  reload: () => load(), 'team-del': () => { removeTeam(sel.id); pick('home'); }, 'file-del': () => { draft.files = draft.files.filter((f) => f.id !== sel.id); for (const t of draft.teams) t.triggers = t.triggers.filter((g) => g.file !== sel.id); delete draft.layout[sel.id]; pick('home'); },
  'a-del': () => { if (info.agents.some((a) => a.id === sel.id)) edits[sel.id] = null; else delete edits[sel.id]; for (const f of draft.files) { if (f.write !== '*') f.write = f.write.filter((x) => x !== sel.id); if (f.read !== '*') f.read = f.read.filter((x) => x !== sel.id); } pick('agents'); },
  'a-lib': async () => { if (edits[sel.id]) { ctx.toast('Save the factory first, then keep the agent.'); return; } if (await send('/library', { id: sel.id })) { ctx.toast('Kept. You find it in every factory.'); await load({ keep: true }); } },
  'a-create': () => {
    const id = slug(val('dzNewName')); if (!D.ID.test(id)) { ctx.toast('Give the agent a name'); return; } if (agent(id) || teamOf(id)) { ctx.toast(`“${id}” is taken`); return; }
    const from = agent(val('dzNewFrom')); const about = val('dzNewAbout') || from?.description || ''; if (!about) { ctx.toast('Say what the agent is good at'); return; }
    edits[id] = { description: about, model: from?.model || 'inherit', tools: from?.tools || [], skills: from?.skills || [], body: from?.body || `You are ${id}. ${about}\n\nWork only on what you were asked. Report the result in a few lines.` };
    if (sel.team && teamOf(sel.team)) { const t = teamOf(sel.team); if (sel.lead) t.leader = { ...t.leader, agent: id }; else t.members.push({ agent: id }); } pick('agent', id);
  },
  'chk-add': () => { const name = val('dzChkName'); const run = val('dzChkRun'); if (!name || !run) { ctx.toast('A check needs a name and a command'); return; } const w = val('dzChkFor'); draft.checks.custom.push({ name, run, teams: w === '*' ? '*' : [w] }); paint(); },
  'mcp-add': () => {
    const n = slug(val('dzMcpName')); const run = val('dzMcpRun'); const key = val('dzMcpKey').toUpperCase().replace(/[^A-Z0-9_]/g, ''); if (!n || !run) { ctx.toast('A tool needs a name and an address or command'); return; }
    const [command, ...args] = run.split(/\s+/); draft.mcp[n] = /^https?:/.test(run) ? { url: run, ...(key ? { headers: { Authorization: `Bearer \${${key}}` } } : {}) } : { command, args, ...(key ? { env: { [key]: `\${${key}}` } } : {}) }; paint();
  },
  'save-as': async () => { if (dirty()) { ctx.toast('Save your changes first.'); return; } const r = await send('/save-as', { name: val('dzSaveName'), description: val('dzSaveAbout') }); if (r) { ctx.toast('Kept. You can pick it for a new app.'); await load({ keep: true }); } },
};
async function act(name, el) {
  const [k, a, b] = name.split(':'); const t = sel.kind === 'team' ? teamOf(sel.id) : null;
  if (ACT[k]) return ACT[k]();
  if (k === 'open') { pick(a, b || null); return; }
  if (k === 'edit') { sel = { kind: a, id: b || a }; ctx.setView('designer'); paint(); return; }
  if (k === 'go') { ctx.setView(a); return; }
  if (k === 'chat') { ctx.setLane(a, { focus: true }); return; }
  if (k === 'lib-add') { useLib(a); pick('agent', a); return; }
  if (k === 'm-del') t.members.splice(a, 1); else if (k === 't-del') t.triggers.splice(a, 1); else if (k === 'chk-del') draft.checks.custom.splice(a, 1);
  else if (k === 'mcp-del') { delete draft.mcp[a]; for (const x of draft.teams) x.mcp = x.mcp.filter((m) => m !== a); }
  else if (k === 'undo') { if (dirty()) { ctx.toast('Save or discard your own changes first.'); return; } el.disabled = true; el.textContent = 'Undoing…'; const r = await send('/undo', { commit: a }); if (r?.move) { draft = D.normalize(r.move.design); edits = r.move.agents; pick('move'); return; } if (r) ctx.toast('Undone'); await load(); return; }
  else if (k === 'use') {
    const r = await fetch(`/api/design/saved/${encodeURIComponent(a)}`); if (!r.ok) { ctx.toast('That design can’t be loaded'); return; } const d = await r.json();
    for (const [id, md] of Object.entries(d.agents || {})) { const { id: _, ...x } = D.parseAgent(md); const cur = agent(id); if (!cur || D.writeAgent(id, cur) !== D.writeAgent(id, x)) edits[id] = x; }
    draft = D.normalize({ ...d.design, name: d.design.name }); ctx.toast(`${draft.name} is on the map. Save to use it.`); pick('home'); return;
  } else return;
  paint();
}
/** A field changed. Returns 'soft' when the field must keep its focus. */
function change(name, el) {
  const [k, a, b] = name.split(':'); const v = el.type === 'checkbox' ? el.checked : el.value; const t = sel.kind === 'team' ? teamOf(sel.id) : null; const f = sel.kind === 'file' ? draft.files.find((x) => x.id === sel.id) : null; const list = (arr, x, on) => (on ? [...new Set([...arr, x])] : arr.filter((y) => y !== x));
  switch (k) {
    case 'mv': picks[a] = v; break;
    case 'd-name': draft.name = v; return 'soft';
    case 'team-name': t.name = v; $('dzSideTitle').textContent = v; return 'soft';
    case 'team-job': t.job = v; return 'soft';
    case 'team-steps': t.steps = [...new Set(v.split(',').map((x) => x.trim()).filter(Boolean))]; return 'soft';
    case 'team-perday': t.perDay = Math.max(1, Math.min(200, Number(v) || 24)); return 'soft';
    case 'team-on': if (v && isOn({ ...t, enabled: undefined }, ctx.S)) delete t.enabled; else t.enabled = v; break;
    case 'leader-agent': t.leader = { ...t.leader, agent: v || undefined }; break;
    case 'leader-model': t.leader = { ...t.leader, model: v || undefined }; break;
    case 'm-step': t.members[a].step = v || undefined; break;
    case 'm-add': if (v === '+new') { pick('newagent', null, { team: t.id }); return 'done'; } if (v) { useLib(v); t.members.push({ agent: v }); } break;
    case 't-add': { const [type, x] = v.split(':'); if (type) t.triggers.push(type === 'schedule' ? { type, everyMinutes: Number(x) } : type === 'file' ? { type, file: x } : { type, status: x }); break; }
    case 'link': setLink(t.id, a, b, v); break;
    case 'board': draft.board[b] = list(draft.board[b], a, v); break;
    case 'mcp': teamOf(a).mcp = list(teamOf(a).mcp, b, v); break;
    case 'facc': setAccess(a, b, v); break;
    case 'file-path': f.path = v.trim(); $('dzSideTitle').textContent = f.path; return 'soft';
    case 'file-about': f.about = v; return 'soft';
    case 'file-readall': f.read = v ? '*' : allIds(); break;
    case 'file-writeall': f.write = v ? '*' : []; if (v) f.read = '*'; break;
    case 'file-agent': if (v) setAccess(f.id, v, 'w'); break;
    case 'chk': draft.checks[a] = v; break;
    case 'a-description': setAgent(sel.id, { description: v }); return 'soft';
    case 'a-body': setAgent(sel.id, { body: v }); return 'soft';
    case 'a-model': setAgent(sel.id, { model: v }); break;
    case 'a-all': setAgent(sel.id, { tools: v ? [] : TOOLS.map(([x]) => x) }); break;
    case 'a-tool': { const now = list(agent(sel.id).tools, a, v); if (now.length) setAgent(sel.id, { tools: now }); break; }
    case 'a-skill': setAgent(sel.id, { skills: list(agent(sel.id).skills, name.slice(8), v) }); break;
    default: return 'none';
  }
  return 'full';
}
const SOFT = /^(d-name|team-(name|job|steps|perday)|file-(path|about)|a-(description|body))$/;

export function initDesigner(c) {
  ctx = c; const view = $('designerView'); hydrateIcons(view);
  view.addEventListener('input', (e) => { const n = e.target.dataset?.act; if (n && SOFT.test(n)) { change(n, e.target); soft(); } });
  view.addEventListener('change', (e) => {
    const n = e.target.dataset?.act; if (!n) return;
    if (SOFT.test(n)) { if (n === 'team-name') { renameTeam(teamOf(sel.id), e.target.value.trim() || 'Team'); soft(); } if (n === 'team-steps') paint(); return; }
    if (change(n, e.target) === 'full') { const top = $('dzSideBody').scrollTop; paint(); $('dzSideBody').scrollTop = top; $('dzSideBody').querySelector(`[data-act="${CSS.escape(n)}"]`)?.focus({ preventScroll: true }); }
  });
  view.addEventListener('click', (e) => {
    const cd = e.target.closest('[data-card]'); if (cd) { e.stopPropagation(); ctx.openCard(cd.dataset.card, cd); return; }
    const ag = e.target.closest('[data-agent]'); if (ag) { e.stopPropagation(); panelPush(ctx, { kind: 'agent', id: ag.dataset.agent }, ag); return; }
    const pa = e.target.closest('[data-past]'); if (pa) { past = pa.dataset.past === '1'; for (const x of view.querySelectorAll('[data-past]')) x.setAttribute('aria-pressed', String(x === pa)); if (past) loadPast(); paint(); return; }
    const p = e.target.closest('[data-pick]'); if (p) { e.stopPropagation(); const [k, id] = p.dataset.pick.split(':'); pick(k, id); return; }
    const b = e.target.closest('button[data-act]'); if (b && !b.disabled) act(b.dataset.act, b);
    const sh = e.target.closest('[data-show]'); if (sh) { show[sh.dataset.show] = !show[sh.dataset.show]; sh.setAttribute('aria-pressed', String(show[sh.dataset.show])); arrows(); }
  });
  view.addEventListener('keydown', (e) => {
    const n = e.target.closest?.('.dz-card'); if (n && e.target === n && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(n.dataset.kind, n.dataset.node); }
    if (n && e.target === n && e.key.startsWith('Arrow') && !watching()) { e.preventDefault(); const id = n.dataset.node; const [x, y] = [n.offsetLeft, n.offsetTop]; draft.layout[id] = [Math.max(0, x + ({ ArrowLeft: -20, ArrowRight: 20 }[e.key] || 0)), Math.max(0, y + ({ ArrowUp: -20, ArrowDown: 20 }[e.key] || 0))]; paint({ panel: false }); $('dzMap').querySelector(`[data-node="${CSS.escape(id)}"]`)?.focus(); }
    if (e.key === 'Escape' && tour) { e.preventDefault(); goTour(null); } else if (e.key === 'Escape' && sel.kind !== 'home') { e.preventDefault(); pick('home'); }
  });
  $('dzAddTeam').addEventListener('click', addTeam); $('dzAddFile').addEventListener('click', addFile); $('dzClose').addEventListener('click', () => pick('home'));
  $('dzDiscard').addEventListener('click', () => { sel = { kind: 'home' }; draft = null; load(); }); $('dzSave').addEventListener('click', save);
  $('dzTourStart').addEventListener('click', () => goTour(0)); $('dzTourBack').addEventListener('click', () => goTour(tour.i - 1)); $('dzTourNext').addEventListener('click', () => goTour(tour.i + 1)); $('dzTourEnd').addEventListener('click', () => goTour(null));
  $('dzNewsOpen').addEventListener('click', () => pick('history'));
  // drag a card, drag its plug onto another card, drag the empty map to move around (touch scrolls by itself)
  const canvas = $('dzCanvas'); const map = $('dzMap'); const at = (e) => { const r = map.getBoundingClientRect(); return [(e.clientX - r.left) / zoom, (e.clientY - r.top) / zoom]; };
  canvas.addEventListener('mousedown', (e) => { if (!e.target.closest('.dz-chip')) { e.preventDefault(); if (document.activeElement?.closest?.('#dzSide')) document.activeElement.blur(); } }); // no text selection while dragging
  for (const [id, f] of [['dzOut', () => zoom / 1.2], ['dzIn', () => zoom * 1.2], ['dzFit', () => 0]]) $(id).addEventListener('click', () => setZoom(f()));
  canvas.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(zoom * (e.deltaY > 0 ? 0.93 : 1.07)); } }, { passive: false });
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button || !draft) return; const c = e.target.closest('.dz-card'); if (c && watching()) return;
    if (!c) { if (e.pointerType === 'mouse') drag = { pan: [e.clientX, e.clientY, canvas.scrollLeft, canvas.scrollTop] }; return; }
    const plug = e.target.closest('[data-plug]'); if (!plug && e.pointerType !== 'mouse') return; if (e.target.closest('.dz-chip')) return;
    const [x, y] = at(e); drag = plug ? { plug: c.dataset.node, from: [c.offsetLeft + c.offsetWidth, c.offsetTop + 24] } : { card: c, id: c.dataset.node, dx: x - c.offsetLeft, dy: y - c.offsetTop, x0: x, y0: y };
    if (plug) { e.preventDefault(); plug.releasePointerCapture?.(e.pointerId); }
  });
  addEventListener('pointermove', (e) => {
    if (!drag) return; const [x, y] = at(e);
    if (drag.pan) { canvas.scrollLeft = drag.pan[2] - (e.clientX - drag.pan[0]); canvas.scrollTop = drag.pan[3] - (e.clientY - drag.pan[1]); return; }
    if (drag.plug) { line = [...drag.from, x, y]; const o = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.dz-card'); map.querySelectorAll('.is-target').forEach((c) => c.classList.remove('is-target')); if (o && o.dataset.node !== drag.plug && o.dataset.node !== 'you') o.classList.add('is-target'); arrows(drag.plug); return; }
    if (!drag.moved && Math.hypot(x - drag.x0, y - drag.y0) < 5) return; if (ctx.S?.readOnly) return;
    drag.moved = true; const p = [Math.max(0, Math.round((x - drag.dx) / 10) * 10), Math.max(0, Math.round((y - drag.dy) / 10) * 10)]; drag.card.style.left = `${p[0]}px`; drag.card.style.top = `${p[1]}px`; draft.layout[drag.id] = p; arrows();
  });
  addEventListener('pointerup', (e) => {
    const d = drag; drag = null; if (!d) return;
    if (d.plug) { line = null; const o = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.dz-card'); if (o) connect(d.plug, o.dataset.node); paint(); return; }
    if (d.card && d.moved) { spread(); size(); arrows(); paintBar(ctx); canvas.dataset.moved = '1'; setTimeout(() => delete canvas.dataset.moved, 0); }
  });
  addEventListener('pointercancel', () => { drag = null; if (line) { line = null; arrows(); } });
  canvas.addEventListener('click', (e) => { if (canvas.dataset.moved || e.target.closest('.dz-chip,[data-plug],[data-card],.btn')) return; const c = e.target.closest('.dz-card'); if (c) pick(c.dataset.kind, c.dataset.node); });
  map.addEventListener('pointerover', (e) => { const c = e.target.closest('.dz-card'); if (!drag) arrows(c?.dataset.node || null); });
  map.addEventListener('pointerleave', () => { if (!drag) arrows(); });
  addEventListener('beforeunload', (e) => { if (dirty()) e.preventDefault(); });
}
/** Per state push: load once, poll while something is being applied, refresh the live dots without touching the panel. */
export function renderDesigner(c) {
  ctx = c; $('designerView').classList.toggle('is-ro', !!c.S?.readOnly);
  if (watching()) loadPast(); // cached for a minute in api.js
  if (!info && !loading && !failed) { paint(); load(); return; }
  const w = watching(); const live = JSON.stringify([c.view, draft?.teams.map((t) => (w ? teamNow(c.S, t.id) : laneState(c.S, t.id))), c.S?.design, c.S?.readOnly, w && [boardNow(c.S?.board?.tasks), liveNow(c.S, 1), c.openItems().length]]);
  if (live !== lastLive && !drag) { const other = !lastLive.startsWith(`["${c.view}"`); lastLive = live; if (draft) paint({ panel: other }); }
  if (!timer) timer = setInterval(() => { if (inView() && !document.hidden && !drag && !saving && !document.activeElement?.closest?.('#dzSide')) load({ keep: true }); }, 15_000);
}
