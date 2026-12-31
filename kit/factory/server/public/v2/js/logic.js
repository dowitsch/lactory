// Console v2 — pure helpers (no DOM, no globals): node:test imports this file (factory/test/v2.test.mjs).
// Builds on v1's model.js selectors; everything here takes the /api/state snapshot and returns plain data.
import { needItems, laneSnap, visibleLanes, timelineItems, groupSteps, lastReplyTs, laneOf, safeHttpUrl, clock, LANES, isBacklog, approveCheck, usageText, VOICE_LANES, workModel, reviewCount, LANE_NAMES } from '../../js/model.js';

/** v2 lane names (the rail/top bar show these; v1 LANE_INFO keeps the long labels). */
export const LANE_NAME = LANE_NAMES; // own teams from the designer join it (model.js syncTeams)
/** Board lane key (task.lane, s.lanes) → console lane. */
export const BOARD_LANE = { A: 'foreman', B: 'foreman-b', UX: 'ux', avengers: 'avengers' };
const LANE_KEY = { foreman: 'A', 'foreman-b': 'B', ux: 'UX', avengers: 'avengers' };
/** Card pipeline used for "step build 3/6". */
export const PIPELINE = ['spec', 'plan', 'build', 'verify', 'review', 'ship'];
const VERB = { intake: 'picking up', spec: 'specifying', plan: 'planning', build: 'building', verify: 'verifying', review: 'reviewing', approve: 'waiting on approval for', ship: 'shipping', retro: 'wrapping up' };

export const isLane = (l) => LANES.includes(l);

/** "40 s", "3 min", "1 h 5 min". */
export function duration(ms) {
  if (ms > 0 && ms < 500) return '<1 s';
  const s = Math.max(0, Math.round((ms || 0) / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

// ---------- needs ----------
/** Lane a gate belongs to: its card's lane, else the agent that opened it when that is a lane, else lane A. */
export function gateLane(s, g) {
  const t = (s?.board?.tasks || []).find((x) => x.id === g.task);
  if (t?.lane && BOARD_LANE[t.lane]) return BOARD_LANE[t.lane];
  if (g.by && isLane(g.by)) return g.by;
  return 'foreman';
}

/** Preview link of a gate: its card's preview, else the first http(s) URL in the question. '' when none. */
export function gatePreview(s, g) {
  const t = (s?.board?.tasks || []).find((x) => x.id === g.task);
  const fromCard = safeHttpUrl(t?.preview);
  if (fromCard) return fromCard;
  const m = String(g.question || '').match(/https?:\/\/[^\s)<>"']+/);
  return m ? safeHttpUrl(m[0].replace(/[.,;:]+$/, '')) : '';
}

/**
 * Inbox: every open item of every lane, gates → permissions → questions (v1 needItems order, stable).
 * Each item gets `lane` (gates too) and a stable `key`.
 */
export function inboxItems(s) {
  const answered = new Set(s?.[ANSWERED] || []);
  return needItems(s).map((i) => (i.kind === 'gate'
    ? { ...i, lane: gateLane(s, i), key: `g:${i.id}`, preview: gatePreview(s, i) }
    : { ...i, key: `${i.kind === 'question' ? 'q' : 'p'}:${i.id}` })).filter((i) => !answered.has(i.key));
}

const ANSWERED = Symbol('v2-answered');
/**
 * Optimistic view of a snapshot: items answered here (keys) count as gone everywhere (inbox, lane dots, top bar)
 * until the next state push drops them for real. Same object when nothing is pending.
 */
export function withAnswered(s, keys = []) {
  if (!s || !keys.length) return s;
  return { ...s, [ANSWERED]: [...keys] };
}

export const laneNeeds = (s, lane) => inboxItems(s).filter((i) => i.lane === lane);

/** Long command previews are capped: { text, more } where more = hidden line count. */
export function capLines(text, max = 6) {
  const lines = String(text ?? '').replace(/\s+$/, '').split('\n');
  if (lines.length <= max) return { text: lines.join('\n'), more: 0 };
  return { text: lines.slice(0, max).join('\n'), more: lines.length - max };
}

/** One-line receipt after answering: "✓ Approved G-12 · 14:02". */
export function receiptText(item, verdict, ts) {
  const at = clock(ts);
  if (item.kind === 'gate') return `${verdict === 'rejected' ? 'Rejected' : 'Approved'} ${item.id} · ${at}`;
  if (item.kind === 'permission') return `${verdict === 'deny' ? 'Denied' : 'Allowed'} ${item.tool} · ${at}`;
  const n = item.input?.questions?.length || 1;
  return `${n > 1 ? `Sent ${n} answers` : `Answered “${String(verdict || '').slice(0, 40)}”`} · ${at}`;
}

// ---------- lane status ----------
/** Rail dot: needs (open item) · working · idle · offline (lane not running on this host). */
export function laneState(s, lane) {
  if (laneNeeds(s, lane).length) return 'needs';
  const r = laneSnap(s, lane);
  if (!r) return 'offline';
  if (r.status === 'busy' || r.working) return 'working';
  return 'idle';
}

export const laneSnapOf = (s, lane) => laneSnap(s, lane);
/** The card a lane works on right now (or null). */
export function laneCard(s, lane) {
  const tasks = s?.board?.tasks || [];
  const key = LANE_KEY[lane];
  let id = key && s?.lanes?.[key]?.stageTask;
  if (!id && lane === 'foreman' && !Object.keys(s?.lanes || {}).length) id = s?.stageTask;
  if (!id && lane === 'ux') id = s?.ux?.card;
  if (!id && lane === 'foreman-b') id = s?.laneB?.cards?.[0];
  const t = id && tasks.find((x) => x.id === id);
  if (!t) return null;
  const stage = (key && s?.lanes?.[key]?.stage) || (lane === 'foreman' ? s?.stage : null) || null;
  return { id: t.id, title: t.title || '', status: t.status, stage };
}

/** Short word for the top bar: "building" / "needs you" / "idle"… */
export function laneWord(s, lane) {
  const st = laneState(s, lane);
  if (st === 'needs') return 'needs you';
  if (st === 'offline') return 'offline';
  const c = laneCard(s, lane);
  if (st === 'working') return c?.stage && VERB[c.stage] ? VERB[c.stage].split(' ')[0] : 'working';
  const r = laneSnap(s, lane);
  if (r?.held) return 'paused'; // 🦸 Avenger mode holds every lane but the Avengers
  return r?.status === 'stopped' ? 'asleep' : 'idle';
}

/** Header sentence: "building T-280 Guest list · step build 3/6 · 12 min". */
export function statusSentence(s, lane, now = Date.now()) {
  const needs = laneNeeds(s, lane);
  const r = laneSnap(s, lane);
  const c = laneCard(s, lane);
  const cardTxt = c ? `${c.id}${c.title ? ` ${c.title}` : ''}` : '';
  if (needs.length) {
    const first = needs[0];
    const what = first.kind === 'gate' ? 'your OK' : first.kind === 'permission' ? `allow ${first.tool}?` : 'a question';
    return `needs you · ${what}${needs.length > 1 ? ` · ${needs.length} open` : ''}`;
  }
  if (!r) return 'not running on this host';
  if (r.resumeAt > now) return `usage limit · resumes ${clock(r.resumeAt)}`;
  if (r.status === 'busy' || r.working) {
    const parts = [];
    if (c && c.stage && VERB[c.stage]) parts.push(`${VERB[c.stage]} ${cardTxt}`);
    else if (cardTxt) parts.push(`working on ${cardTxt}`);
    else parts.push(r.live?.label ? String(r.live.label).toLowerCase() : 'working');
    const idx = c?.stage ? PIPELINE.indexOf(c.stage) : -1;
    if (idx >= 0) parts.push(`step ${c.stage} ${idx + 1}/${PIPELINE.length}`);
    if (r.status === 'busy' && r.turnStarted) parts.push(duration(now - r.turnStarted));
    if (r.queued) parts.push(`${r.queued} queued`);
    return parts.join(' · ');
  }
  if (r.status === 'stopped') return 'asleep · your next message wakes it';
  return cardTxt ? `idle · ${cardTxt} ${c.status}` : 'idle';
}

// ---------- conversation ----------
/** Report card text → first line (20 px headline) + the rest (collapsed). Markdown markers are stripped from the head. */
export function reportParts(text) {
  const lines = String(text ?? '').split('\n');
  const i = lines.findIndex((l) => l.trim());
  if (i < 0) return { head: '', rest: '' };
  const head = lines[i].trim().replace(/^#{1,4}\s+/, '').replace(/^[-*•]\s+/, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
  let rest = lines.slice(i + 1).join('\n').trim();
  // A long first paragraph keeps only its first sentence as the headline; the remainder opens with "more".
  const cut = head.length > 140 ? head.search(/[.!?](\s|$)/) : -1;
  if (cut > 20 && cut < head.length - 1) {
    rest = `${head.slice(cut + 1).trim()}${rest ? `\n\n${rest}` : ''}`;
    return { head: head.slice(0, cut + 1), rest };
  }
  return { head, rest };
}

/**
 * Conversation rows of a lane: human / report / run. Consecutive tool steps (v1 groupSteps) become ONE run row
 * with count, wall-clock duration and the last step's text. `live` marks the trailing run while the lane works.
 */
export function conversationRows(s, lane) {
  const rows = groupSteps(timelineItems(s, lane)).map((i) => {
    if (i.kind !== 'steps') return i;
    const first = i.items[0]?.ts || i.ts;
    const lastLine = i.items.at(-1);
    const last = lastLine?.kind === 'assistant' ? String(lastLine.text || '').split('\n').find((l) => l.trim()) || '' : lastLine?.text || '';
    return {
      kind: 'run', key: i.key, ts: first, lastTs: i.lastTs, count: i.count, ms: Math.max(0, (i.lastTs || first) - first), last, tone: i.tone,
      steps: i.items.map((x) => ({ ts: x.ts, kind: x.kind, tone: x.tone || '', text: x.kind === 'assistant' ? x.text : x.text })),
    };
  });
  const r = laneSnap(s, lane);
  const tail = rows.at(-1);
  if (r?.status === 'busy' && tail?.kind === 'run') tail.live = true;
  return rows;
}

export function runLabel(row) {
  return `${row.count} step${row.count === 1 ? '' : 's'} · ${duration(row.ms)}`;
}

// ---------- run panel (R3b) ----------
/** Context size: 850 → "850", 53_210 → "53k", 1_240_000 → "1.2M". */
export function formatTokens(n) {
  const v = Math.max(0, Math.round(Number(n) || 0));
  if (v < 1000) return String(v);
  if (v < 1_000_000) return `${Math.round(v / 1000)}k`;
  const m = v / 1_000_000;
  return `${m < 10 ? m.toFixed(1).replace(/\.0$/, '') : Math.round(m)}M`;
}

/** Run deep-link id "<lane>:<key>" → { lane, key } (key may contain ':'), null when malformed / unknown lane. */
export function parseRunId(id) {
  const m = String(id || '').match(/^([\w-]+):([\w:.-]+)$/);
  return m && isLane(m[1]) ? { lane: m[1], key: m[2] } : null;
}

/** Facts row of the live run: model, context ("53k tokens"), lane cost so far ($ with 2 decimals). Missing values are left out. */
export function liveFacts(r) {
  if (!r) return [];
  const out = [];
  if (r.model) out.push({ label: 'Model', value: String(r.model) });
  if (r.ctx) out.push({ label: 'Context', value: `${formatTokens(r.ctx)} tokens` });
  if (Number.isFinite(r.cost) && r.cost > 0) out.push({ label: 'Lane cost', value: `$${r.cost.toFixed(2)}` });
  return out;
}

const STEP_STATE = { run: 'run', done: 'done', fail: 'fail' };
/**
 * Everything the run panel shows for "<lane>:<key>" — null when the run is no longer in the log.
 * key "live" = the lane's current turn from the runner snapshot (tool steps + the live row's assistant notes, by time);
 * any other key = a conversation run row (past). Past runs carry no facts (only count / duration / time range).
 */
export function runView(s, lane, key, now = s?.now || Date.now()) {
  if (!s || !isLane(lane) || !key) return null;
  if (key === 'live') {
    const r = laneSnap(s, lane);
    const tools = r?.steps || [];
    const busy = r?.status === 'busy';
    const bgAll = r?.background || [];
    if (!r || (!busy && !tools.length && !bgAll.length)) return null;
    const since = busy && r.turnStarted ? r.turnStarted : tools[0]?.ts || now;
    const tail = conversationRows(s, lane).at(-1);
    const notes = tail?.kind === 'run' && tail.live
      ? tail.steps.filter((x) => x.kind === 'assistant' && x.ts >= since).map((x) => ({ ts: x.ts, kind: 'assistant', who: 'foreman', text: x.text, state: 'plain', ms: 0 }))
      : [];
    const steps = [...tools.map((x) => ({ ts: x.ts, kind: 'tool', who: x.who || 'foreman', text: x.label || '', state: STEP_STATE[x.state] || 'plain', ms: x.ms || 0 })), ...notes]
      .sort((a, b) => a.ts - b.ts);
    const end = busy ? now : Math.max(...steps.map((x) => x.ts + (x.ms || 0)), since);
    const bg = bgAll.map((b) => ({ id: b.id, who: b.who || 'agent', last: `last output ${agoText(now - (b.last || now))}` }));
    return {
      lane, key, live: busy, count: steps.length, ms: Math.max(0, end - since), from: since, to: busy ? 0 : end,
      facts: busy ? liveFacts(r) : [], steps, background: bg, stale: !!workModel(r, now, true)?.stale,
    };
  }
  const row = conversationRows(s, lane).find((x) => x.kind === 'run' && x.key === key);
  if (!row) return null;
  const state = (tone) => (tone === 'bad' ? 'fail' : tone === 'ok' ? 'done' : 'plain');
  return {
    lane, key, live: false, count: row.count, ms: row.ms, from: row.ts, to: row.lastTs || row.ts, facts: [], background: [], stale: false,
    steps: row.steps.map((x) => ({ ts: x.ts, kind: x.kind === 'assistant' ? 'assistant' : 'tool', who: null, text: x.text || '', state: x.kind === 'assistant' ? 'plain' : state(x.tone), ms: 0 })),
  };
}

/** Lane switcher row line: the status sentence without the "needs you" the row's word already says. */
export function laneLine(s, lane, now = Date.now()) {
  const st = laneState(s, lane);
  if (st === 'needs') return statusSentence(s, lane, now).replace(/^needs you · /, '');
  if (st === 'working') return statusSentence(s, lane, now);
  return lastReportLine(s, lane) || statusSentence(s, lane, now);
}

/** Board "New idea" goes to the Product lane: only offered when Product runs on this host. */
export const canPitchIdea = (s) => !!laneSnap(s, 'product');

// ---------- lanes / routing ----------
export const unread = (s, lane, readMap = {}) => lastReplyTs(s, lane) > (readMap[lane] || 0);

/** First line of the newest report of a lane (lane switcher preview). */
export function lastReportLine(s, lane) {
  const t = (s?.timeline || []).filter((e) => e.type === 'turn' && laneOf(e) === lane).at(-1);
  return t ? reportParts(t.text).head : '';
}

/** Non-lane views (each has its own hash and section). */
export const VIEWS = ['inbox', 'board', 'pulse', 'janitor', 'settings', 'factory', 'designer'];

/**
 * "#lane=ux" → { view: 'lane', lane: 'ux' } · "#inbox" / "#board" / "#pulse" / "#janitor" / "#settings" / "#factory" (Watch) / "#designer" (Edit); the old "#floor" → { view } · else null.
 * "#lane=<unknown>" → { view: 'lane', lane: null, fix: true } (fall back + clean the hash).
 * A card panel rides along as "&card=T-12" ("#board&card=T-12"); "#card=T-12" alone opens it over the board.
 * A run panel rides along as "&run=<lane>:<key>"; "#run=ux:live" alone opens it over that lane.
 */
export function parseHash(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  const cm = raw.match(/(?:^|&)(?:card=(T-\d+)|run=([\w-]+:[\w:.-]+))$/);
  const h = cm ? raw.slice(0, cm.index) : raw;
  const run = cm?.[2] ? parseRunId(cm[2]) : null;
  const extra = cm?.[1] ? { card: cm[1] } : run ? { run: `${run.lane}:${run.key}` } : {};
  if (!h && cm) return cm[1] ? { view: 'board', ...extra } : run ? { view: 'lane', lane: run.lane, ...extra } : null;
  if (h === 'floor') return { view: 'factory', ...extra }; // old links
  if (VIEWS.includes(h)) return { view: h, ...extra };
  const m = h.match(/^lane=([\w-]+)$/);
  if (!m) return null;
  // unknown lane ("#lane=nope"): lane view with lane null → the caller falls back to a valid lane and rewrites the hash
  return isLane(m[1]) ? { view: 'lane', lane: m[1], ...extra } : { view: 'lane', lane: null, fix: true, ...extra };
}

/** Inverse of parseHash. */
export function writeHashFor({ view, lane, card = null, run = null }) {
  const base = VIEWS.includes(view) ? `#${view}` : `#lane=${lane}`;
  return card ? `${base}&card=${card}` : run ? `${base}&run=${run}` : base;
}

/** Start lane: deep link → lane with an open need → last used (if visible) → lane A. */
export function defaultLane(s, { hashLane = null, stored = null } = {}) {
  const lanes = visibleLanes(s);
  if (hashLane && isLane(hashLane)) return hashLane;
  const need = inboxItems(s).find((i) => i.lane);
  if (need) return need.lane;
  if (stored && lanes.includes(stored)) return stored;
  return 'foreman';
}

// ---------- board (R3) ----------
const DAY = 24 * 3600_000;
/** v2 board columns. Approved cards (shipping) stay in Waiting with a "shipping" word; done = last 24 h. */
export const BOARD_COLS = [
  { id: 'backlog', title: 'Backlog' },
  { id: 'building', title: 'Building' },
  { id: 'review', title: 'Review' },
  { id: 'waiting', title: 'Waiting' },
  { id: 'done', title: 'Done', hint: 'last 24 h' },
];
const COL_OF = { building: 'building', review: 'review', waiting: 'waiting', approved: 'waiting', done: 'done' };
export const boardCol = (t) => (isBacklog(t) ? 'backlog' : COL_OF[t.status] || null);
const ts = (v) => (typeof v === 'number' ? v : Date.parse(v || '') || 0);

/** Cars of one train in ride order (front car first): follows `after` links, unknown/cyclic links start a new head. */
export function trainCars(tasks, train) {
  const cars = (tasks || []).filter((t) => t.train === train && t.status !== 'dropped');
  const ids = new Set(cars.map((t) => t.id));
  const heads = cars.filter((t) => !t.after || !ids.has(t.after)).sort((a, b) => ts(a.created) - ts(b.created) || String(a.id).localeCompare(String(b.id)));
  const out = [];
  const seen = new Set();
  const walk = (t) => {
    if (!t || seen.has(t.id)) return;
    seen.add(t.id);
    out.push(t);
    for (const n of cars.filter((x) => x.after === t.id)) walk(n);
  };
  heads.forEach(walk);
  for (const t of cars) if (!seen.has(t.id)) walk(t); // a cycle: keep every car reachable
  return out;
}

/**
 * Position of a card in its train: { train, index (1-based), total, front: [ids nearest first], behind: [ids] } or null.
 * Shipped cars drop out of an open card's train (v1 approveCheck does the same).
 */
export function trainPosition(tasks, id) {
  const t = (tasks || []).find((x) => x.id === id);
  if (!t?.train) return null;
  const cars = trainCars(tasks, t.train).filter((c) => c.id === id || t.status === 'done' || c.status !== 'done');
  const i = cars.findIndex((x) => x.id === id);
  if (i < 0) return null;
  return { train: t.train, index: i + 1, total: cars.length, front: cars.slice(0, i).reverse().map((x) => x.id), behind: cars.slice(i + 1).map((x) => x.id) };
}

/** Order inside a column: by rank (changes first like v1), then every train pulled together at its first car, in ride order. */
function orderColumn(list, tasks) {
  const sorted = list.slice().sort((a, b) => ((b.status === 'changes') - (a.status === 'changes')) || (a.rank ?? 0) - (b.rank ?? 0) || String(a.id).localeCompare(String(b.id)));
  const out = [];
  const done = new Set();
  for (const t of sorted) {
    if (done.has(t.id)) continue;
    if (!t.train) { out.push(t); done.add(t.id); continue; }
    const inCol = trainCars(tasks, t.train).filter((c) => list.includes(c));
    for (const c of inCol.length ? inCol : [t]) if (!done.has(c.id)) { out.push(c); done.add(c.id); }
  }
  return out;
}

/**
 * Board columns: [{ id, title, hint, cards: [{ ...task, link: 'first'|'mid'|'last'|null }], older: [], total }] + dropped.
 * `link` marks consecutive cars of one train inside a column (drawn as a connected group).
 */
export function boardColumns(s, now = s?.now || Date.now()) {
  const tasks = s?.board?.tasks || [];
  const cols = BOARD_COLS.map((c) => {
    let list = tasks.filter((t) => boardCol(t) === c.id);
    let older = [];
    if (c.id === 'done') {
      list.sort((a, b) => ts(b.updated) - ts(a.updated));
      older = list.filter((t) => now - ts(t.updated) > DAY);
      list = list.filter((t) => now - ts(t.updated) <= DAY);
    } else list = orderColumn(list, tasks);
    const cards = list.map((t, i) => {
      const prev = list[i - 1];
      const next = list[i + 1];
      const withPrev = !!t.train && prev?.train === t.train;
      const withNext = !!t.train && next?.train === t.train;
      return { ...t, link: withPrev && withNext ? 'mid' : withNext ? 'first' : withPrev ? 'last' : null };
    });
    return { ...c, cards, older, total: cards.length };
  });
  const dropped = tasks.filter((t) => t.status === 'dropped').sort((a, b) => ts(b.updated) - ts(a.updated));
  return { cols, dropped };
}

/** Phone: the column to open on — first non-empty (Waiting first when something waits for you), else Backlog. */
export function firstColumn(cols) {
  const w = cols.find((c) => c.id === 'waiting' && c.cards.some((t) => t.status === 'waiting'));
  if (w) return w.id;
  return (cols.find((c) => c.cards.length) || cols[0])?.id || 'backlog';
}

/** Lane working on a card right now: { lane (console lane), stage } or null. 'approve' = parked for the human, not work. */
const NOT_LIVE = new Set(['idle', 'approve']);
export function cardLive(s, id) {
  for (const [key, l] of Object.entries(s?.lanes || {})) {
    if (l?.stageTask === id && l.stage && !NOT_LIVE.has(l.stage)) return { lane: BOARD_LANE[key] || 'foreman', stage: l.stage };
  }
  if (!Object.keys(s?.lanes || {}).length && s?.stageTask === id && s?.stage && !NOT_LIVE.has(s.stage)) return { lane: 'foreman', stage: s.stage };
  return null;
}

/** Word + tone for a card's state: { word, tone: needs|working|ok|info|muted }. */
export function cardState(s, t) {
  const fullSend = !!s?.fullSend?.on;
  switch (t.status) {
    case 'changes': return { word: 'your feedback', tone: 'needs' };
    case 'building': return { word: 'building', tone: 'working' };
    case 'review': return { word: 'in review', tone: 'working' };
    case 'waiting': return fullSend ? { word: 'auto-approved', tone: 'working' } : { word: 'ready for you', tone: 'needs' };
    case 'approved': return { word: 'shipping', tone: 'working' };
    case 'done': return { word: 'shipped', tone: 'ok' };
    case 'dropped': return { word: 'dropped', tone: 'muted' };
    default: return { word: t.status || 'backlog', tone: 'muted' };
  }
}

/** "2 h ago" style for card sentences. */
export function agoText(ms) {
  const m = Math.round(Math.max(0, ms) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

/** One sentence for the card panel: what is happening with this card and what (if anything) it needs. */
export function cardSentence(s, t, now = s?.now || Date.now()) {
  const tasks = s?.board?.tasks || [];
  const live = cardLive(s, t.id);
  const lane = live ? LANE_NAME[live.lane] : t.lane && BOARD_LANE[t.lane] ? LANE_NAME[BOARD_LANE[t.lane]] : '';
  switch (t.status) {
    case 'changes': return `Back with your feedback${lane ? ` · ${lane} picks it up next` : ' · the team picks it up next'}`;
    case 'building':
    case 'review': {
      const verb = live?.stage && VERB[live.stage] ? VERB[live.stage] : t.status === 'review' ? 'reviewing' : 'building';
      return `${lane || 'The team'} is ${verb === 'waiting on approval for' ? 'waiting on approval' : verb}${live?.stage ? ` · stage ${live.stage}` : ''}`;
    }
    case 'waiting': {
      if (s?.fullSend?.on) return 'Auto-approved (full send) · ships automatically';
      const { blocked } = approveCheck(tasks, t.id);
      if (blocked.length) return `Ready for your review · rides behind ${blocked.map((x) => x.id).join(', ')} (not ready yet)`;
      return t.preview ? 'Ready for your review · open the preview, then approve or send feedback' : 'Ready for your review';
    }
    case 'approved': {
      const sh = s?.shipping;
      if (sh?.now === t.id || sh?.now?.task === t.id) return 'Shipping now · merge → tests → deploy';
      const q = (sh?.queue || []).findIndex((x) => x === t.id || x?.task === t.id);
      return q >= 0 ? `Approved · ${q + 1} in the ship queue` : 'Approved · shipping next';
    }
    case 'done': return `Shipped ${agoText(now - ts(t.updated))}`;
    case 'dropped': return 'Dropped · restore it to bring it back';
    default: {
      const list = tasks.filter(isBacklog).sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
      const i = list.findIndex((x) => x.id === t.id);
      return i >= 0 ? `In the backlog · ${i === 0 ? 'next up' : `#${i + 1} in line`}` : 'In the backlog';
    }
  }
}

/** Card pipeline for the stage timeline; janitor / board stage names fold into these six. */
export const TIMELINE_STAGES = [
  { key: 'spec', label: 'Spec', from: ['intake', 'spec'] },
  { key: 'plan', label: 'Plan', from: ['plan'] },
  { key: 'build', label: 'Build', from: ['build'] },
  { key: 'ci', label: 'CI', from: ['verify', 'ci'] },
  { key: 'review', label: 'Review', from: ['review', 'approve'] },
  { key: 'ship', label: 'Ship', from: ['ship', 'retro'] },
];
const STAGE_IDX = Object.fromEntries(TIMELINE_STAGES.flatMap((st, i) => st.from.map((f) => [f, i])));
/** Where a card stands when no lane reports a live stage. -1 = not started, 6 = all done. */
const STATUS_AT = { changes: 2, building: 2, review: 4, waiting: 5, approved: 5, done: 6 };

/**
 * Stage timeline rows: [{ key, label, state: done|now|todo, usd|null, ms|null }].
 * `jcard` = the janitor's cards[] entry (stages = { stage: usd }) and `ships` its ships[] — both optional.
 */
export function stageTimeline(s, t, jcard = null, ships = []) {
  const live = cardLive(s, t.id);
  let at = live && STAGE_IDX[live.stage] !== undefined ? STAGE_IDX[live.stage] : STATUS_AT[t.status] ?? -1;
  if (t.status === 'waiting' && !live) at = 5; // approval pending = ship next
  const usd = {};
  for (const [k, v] of Object.entries(jcard?.stages || {})) {
    const i = STAGE_IDX[k];
    if (i !== undefined && Number.isFinite(v)) usd[i] = Math.round(((usd[i] || 0) + v) * 100) / 100;
  }
  const mine = (ships || []).filter((x) => x.task === t.id);
  const lastShip = mine.at(-1);
  return TIMELINE_STAGES.map((st, i) => {
    const state = i < at ? 'done' : i === at ? (t.status === 'waiting' && i === 5 && !s?.fullSend?.on ? 'wait' : 'now') : 'todo';
    const ms = i === 5 && lastShip?.durationMs ? lastShip.durationMs : null;
    return { key: st.key, label: st.label, state, usd: usd[i] ?? null, ms };
  });
}

/** Notes newest first; the first `keep` are visible, the rest folded. */
export function cardNotes(t, keep = 3) {
  const all = (t?.notes || []).slice().reverse();
  return { shown: all.slice(0, keep), folded: all.slice(keep) };
}

/** Which card actions v1 shows for a status (parity): primary review actions, rank, restore, model. */
export function cardActions(t, { readOnly = false } = {}) {
  const st = t.status;
  return {
    review: st === 'waiting', // preview link + Approve + Feedback (+ Drop)
    rank: isBacklog(t) && !readOnly,
    restore: st === 'dropped',
    model: !['done', 'dropped'].includes(st),
    drop: st === 'waiting' || (isBacklog(t) && !readOnly),
  };
}

// ---------- context panel back stack ----------
/** Entries are { kind, id }. Pushing the top again is a no-op; pushing an entry already deeper in the stack pops back to it. */
export function stackPush(stack, entry, max = 8) {
  const same = (e) => e.kind === entry.kind && e.id === entry.id;
  if (stack.length && same(stack.at(-1))) return stack;
  const i = stack.findIndex(same);
  if (i >= 0) return stack.slice(0, i + 1);
  const next = [...stack, entry];
  return next.length > max ? next.slice(next.length - max) : next;
}
export const stackPop = (stack) => stack.slice(0, -1);
export const stackTop = (stack) => stack.at(-1) || null;

/** T-ids worth linking in free text: only ids that exist on the board. */
export function cardIdsIn(text, s) {
  const known = new Set((s?.board?.tasks || []).map((t) => t.id));
  return [...new Set(String(text || '').match(/\bT-\d{1,4}\b/g) || [])].filter((id) => known.has(id));
}

// ---------- settings (R6a) ----------
export const FULL_SEND_CONFIRM = 'No human in the loop: the team decides everything, installs packages, skips previews and ships every finished card straight to production. Max parallel builders.\n\nSend it?';
export const AVENGER_CONFIRM = 'Only the Avengers keep working: one senior per role, all on Fable. Every other lane, the UX loop, the Janitor and the HQ Chief pause right now (a running turn stops and resumes later).\n\nThe Avengers take cards from the board and keep an avenger report. When you switch back, the Janitor reads it and tells every lane what it missed.\n\nGo Avengers?';
export const NO_NOTIFICATIONS = 'This browser has no notifications (needs HTTPS / home-screen app on iOS).';
const NOTIFY_NOTE = {
  granted: 'Pings you when a lane needs you, replies, a card is ready or a deploy lands.',
  default: 'Off — turn on to get pinged when a lane needs you.',
  denied: 'Blocked in the browser settings — allow notifications for this site there.',
  unsupported: NO_NOTIFICATIONS,
};
/** 'granted' | 'denied' | 'default' | 'unsupported' — whatever the browser reports, normalised. */
export const notifyPermission = (p) => (p === 'granted' || p === 'denied' || p === 'default' ? p : 'unsupported');

/**
 * Settings view model: full send (switch), notifications (switch), auto pick-up + usage (read-only).
 * `notif` = Notification.permission (or 'unsupported'). Plain data, so it doubles as the render signature.
 */
export function settingsModel(s, { notif = 'unsupported', now = Date.now(), voice = null } = {}) {
  const on = !!s?.fullSend?.on;
  const runner = !!s?.runner;
  const perm = notifyPermission(notif);
  return {
    fullSend: {
      on,
      disabled: !runner || !!s?.readOnly,
      note: on ? `${s.fullSend.since ? `On since ${clock(s.fullSend.since)}` : 'On'}: nobody reviews, every finished card ships.`
        : !runner ? 'Only on the live console.' : s?.readOnly ? 'Read-only console: switch it on the live console.' : 'No human in the loop: the team decides, installs, ships.',
    },
    avenger: avengerModel(s),
    notify: { on: perm === 'granted', perm, note: NOTIFY_NOTE[perm] },
    auto: s?.team?.auto ? 'On — the team picks up cards automatically.' : 'Off — cards wait until you start them.',
    usage: (s && usageText(s)) || '—',
    voice: voiceModel(voice),
  };
}

/** 🦸 Avenger mode row: on = only the Avengers (Fable seniors) work; everyone else and the Chief pause. */
export function avengerModel(s) {
  const a = s?.avenger || {};
  const on = !!a.on;
  const team = (a.team || []).length ? ` (${a.team.length} seniors: ${a.team.join(', ')})` : '';
  return {
    on,
    disabled: !s?.runner || !!s?.readOnly || (!on && a.available === false),
    note: on ? `On since ${clock(a.since)}: only the Avengers work on ${a.model || 'fable'}${team}. Everyone else and the Chief are paused.`
      : a.available === false ? 'The Avengers are switched off in the designer.'
        : `Budget mode: pause every lane and the Chief; only the senior team works, on ${a.model || 'fable'}${team}.${a.report ? ' An avenger report is still waiting for the Janitor.' : ''}`,
  };
}
export const avengerState = (s) => ({ on: !!s?.avenger?.on, since: s?.avenger?.since || 0 });

// ---------- voice (R6c, v1 S1 parity) ----------
export { VOICE_LANES };
export const isVoiceLane = (l) => VOICE_LANES.includes(l);
/**
 * Settings "Voice replies" row: null when the voice client did not load (row hidden). `v` = { on, muted: [lane] }.
 * Lane chips only while voice is on.
 */
export function voiceModel(v) {
  if (!v) return null;
  const on = !!v.on;
  const muted = new Set(v.muted || []);
  return {
    on,
    note: on ? 'Replies from the Builder, Product and Janitor are read aloud.' : 'Read replies from the Builder, Product and Janitor aloud.',
    lanes: on ? VOICE_LANES.map((lane) => ({ lane, label: LANE_NAME[lane], muted: muted.has(lane) })) : [],
  };
}
/**
 * Turns to read aloud for a state push (v1 autoSpeak): turn events of a voice lane newer than boot, not yet in `seen`
 * (keys "<lane>:<ts>"). Pure: the caller marks the returned keys seen. → [{ key, lane, turn }]
 */
export function voiceTurns(s, bootTs, seen = new Set()) {
  const out = [];
  for (const e of s?.timeline || []) {
    if (e.type !== 'turn' || !(e.ts > bootTs)) continue;
    const lane = laneOf(e);
    const key = `${lane}:${e.ts}`;
    if (!isVoiceLane(lane) || seen.has(key) || out.some((o) => o.key === key)) continue;
    out.push({ key, lane, turn: e });
  }
  return out;
}
/** The turn behind a report card (replay 🔊): same lane + ts. */
export function findTurn(s, lane, ts) {
  return (s?.timeline || []).find((x) => x.type === 'turn' && laneOf(x) === lane && x.ts === ts) || null;
}

// ---------- ⌘K palette (R6b) ----------
/** Quick commands: the composer's "/" menu and the palette's Commands group (foreman lane, like v1's chips). */
export const QUICK = [
  { cmd: '/feature ', label: '/feature', hint: 'build a feature end-to-end' },
  { cmd: '/iterate', label: '/iterate', hint: 'improvement loop' },
  { cmd: '/audit', label: '/audit', hint: 'full quality audit' },
  { cmd: '/retro', label: '/retro', hint: 'retrospective now' },
  { cmd: '/factory', label: '/factory', hint: 'status' },
];
export const PALETTE_GROUPS = ['Go to', 'Cards', 'Commands', 'Actions'];
const PAL_VIEWS = [
  ['inbox', 'Inbox', 'needs gates questions permissions bell'],
  ['board', 'Board', 'kanban cards backlog trains'],
  ['pulse', 'Pulse', 'metrics activity runs tokens cost'],
  ['janitor', 'Janitor', 'health tunings incidents agents changes'],
  ['settings', 'Settings', 'preferences full send notifications voice usage'],
  ['factory', 'Factory', 'watch map teams crew floor live who works'],
  ['designer', 'Edit factory', 'designer design teams agents files rights hooks mcp models'],
];
const PAL_MAX = 30;
const PAL_CARDS = 8;
const CARD_RANK = { waiting: 0, approved: 0, building: 1, review: 1 };
const reEsc = (q) => q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 3 = label starts with q · 2 = a label word starts with q · 1 = label contains q · .5 = keywords match · 0 = no match. */
export function paletteScore(label, keywords, q) {
  if (!q) return 1;
  const l = String(label || '').toLowerCase();
  const k = String(keywords || '').toLowerCase();
  if (l.startsWith(q)) return 3;
  const word = new RegExp(`(^|[\\s\\-_/·:(),.])${reEsc(q)}`);
  if (word.test(l)) return 2;
  if (l.includes(q)) return 1;
  return word.test(k) || k.includes(q) ? 0.5 : 0;
}

/**
 * ⌘K palette options, grouped Go to · Cards · Commands · Actions (pure: the palette renders this list).
 * Empty query: Go to + Actions only. Typing filters every group, ranks label prefix > word start > substring > keywords,
 * Cards appear only for a query (max 8, open cards before done). Actions are disabled with a `why` on a read-only
 * console or without a runner. → [{ group, id, label, hint, kind, arg, disabled, why, tid? }] (max 30).
 */
export function paletteItems(s, { lane = 'foreman', query = '', notif = 'unsupported', needs = 0, voice = null } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const off = s?.readOnly ? 'Read-only console — use the live console' : !s?.runner ? 'Only on the live console' : '';
  const it = (group, id, label, kind, arg, { hint = '', keywords = '', why = '', tid = null, match = null } = {}) => ({
    group, id, label, hint, kind, arg, disabled: !!why, why, ...(tid ? { tid } : {}), keywords, match,
  });
  const go = [
    ...PAL_VIEWS.map(([v, label, kw]) => it('Go to', `view:${v}`, label, 'view', v, { keywords: kw, hint: v === 'inbox' && needs ? `${needs} need${needs === 1 ? 's' : ''} you` : '' })),
    ...visibleLanes(s).map((l) => it('Go to', `lane:${l}`, l === 'janitor' ? 'Janitor chat' : LANE_NAME[l], 'lane', l, { hint: s ? laneWord(s, l) : '', keywords: `lane chat conversation ${l.replace('-', ' ')}` })),
  ];
  const cards = !q ? [] : (s?.board?.tasks || []).map((t) => it('Cards', `card:${t.id}`, String(t.title || t.id), 'card', t.id, {
    tid: t.id, hint: boardCol(t) || t.status || '', match: `${t.id} ${t.title || ''}`, keywords: t.id,
  }));
  const ro = s?.readOnly ? 'Read-only console — use the live console' : '';
  const cmds = !q ? [] : QUICK.map((c) => it('Commands', `cmd:${c.label}`, c.label, 'command', c.cmd, { hint: c.hint, keywords: `${c.hint} command slash lane a`, why: ro }));
  const fs = !!s?.fullSend?.on;
  const r = laneSnap(s, lane);
  const name = LANE_NAME[lane] || lane;
  const actions = [
    ...(s?.avenger?.available ? [it('Actions', 'act:avenger', s?.avenger?.on ? 'Turn Avenger mode off' : 'Turn Avenger mode on', 'avenger', !s?.avenger?.on, { hint: s?.avenger?.on ? 'on now' : 'off now', keywords: 'avenger avengers fable senior budget limit pause', why: off })] : []),
    it('Actions', 'act:fullsend', fs ? 'Turn full send off' : 'Turn full send on', 'fullsend', !fs, { hint: fs ? 'on now' : 'off now', keywords: 'full send fullsend ship switch autopilot', why: off }),
    it('Actions', 'act:notify', 'Notifications…', 'notify', 'settings', { hint: { granted: 'on', denied: 'blocked', default: 'off' }[notif] || 'unsupported', keywords: 'notifications alerts ping switch settings' }),
    ...(voice ? [it('Actions', 'act:voice', voice.on ? 'Turn voice replies off' : 'Turn voice replies on', 'voice', !voice.on, { hint: voice.on ? 'on now' : 'off now', keywords: 'voice replies speak read aloud audio sound tts mute' })] : []),
    it('Actions', `act:stop:${lane}`, `Stop ${name}`, 'stop', lane, { keywords: 'stop halt cancel lane', why: off || (r?.status !== 'busy' ? `${name} isn’t working right now` : '') }),
    it('Actions', `act:new-session:${lane}`, `New session for ${name}`, 'new-session', lane, { keywords: 'new session reset fresh context forget', why: off || (!r ? `${name} isn’t running` : '') }),
  ];
  const strip = ({ keywords, match, score, rank, ...o }) => o;
  const scored = (list) => list.map((o) => ({ ...o, score: paletteScore(o.match ?? o.label, o.keywords, q) })).filter((o) => o.score > 0);
  const byScore = (a, b) => b.score - a.score;
  const num = (id) => Number(String(id).replace(/\D/g, '')) || 0;
  const cardList = scored(cards).map((o) => ({ ...o, rank: CARD_RANK[(s.board.tasks.find((t) => t.id === o.arg) || {}).status] ?? 2 }))
    .sort((a, b) => (a.hint === 'done') - (b.hint === 'done') || b.score - a.score || a.rank - b.rank || num(b.arg) - num(a.arg))
    .slice(0, PAL_CARDS);
  return [...scored(go).sort(byScore), ...cardList, ...scored(cmds).sort(byScore), ...scored(actions).sort(byScore)].slice(0, PAL_MAX).map(strip);
}

// ---------- attach (R7a, v1 📎 parity) ----------
/** Upload name: keep a real file name, name pasted screenshots (no name / image.png) pasted-<ms>.<ext>. */
export function pastedName(file, now = Date.now()) {
  if (file?.name && file.name !== 'image.png') return file.name;
  const ext = String(file?.type || '').split('/')[1] || 'png';
  return `pasted-${now}.${ext.replace('jpeg', 'jpg')}`;
}
/** Composer text after attaching: one "📎 <path>" line per file, appended below what is typed (v1 insert). */
export function attachLines(paths, existing = '') {
  const lines = (paths || []).map((p) => `📎 ${p}`).join('\n');
  if (!lines) return existing;
  return existing.trim() ? `${existing.trimEnd()}\n${lines}` : `${lines}\n`;
}

export { visibleLanes };

// ---------- shell signals (R7b): full-send chip, tab title, board badge, background agents, stale warning ----------
export const STALE_TEXT = 'No output for over 90 s — long thinking or a stuck tool. Stop is in the ⋯ menu.';
export const FULL_SEND_LABEL = 'Full send';
/** Full send on? since = ms timestamp (or 0). */
export const fullSendState = (s) => ({ on: !!s?.fullSend?.on, since: s?.fullSend?.since || 0 });
/** Browser tab title: "(n) <Project> · needs you" while something needs the human. */
export const titleText = (s) => { const name = s?.project?.title || 'Agent'; const n = s ? needItems(s).length : 0; return n ? `(${n}) ${name} · needs you` : `${name} · Factory`; };
/** Board nav badge: cards waiting for review (null = no badge) + its aria-label. */
export function boardBadge(s) {
  const n = s ? reviewCount(s) : 0;
  return { count: n || null, label: n ? `Board — ${n} waiting for review` : 'Board' };
}
/** Idle lane with background agents, or a busy lane with no output > 90 s. */
export function laneAlert(s, lane, now = Date.now()) {
  const w = workModel(laneSnap(s, lane), now, true);
  return {
    stale: w?.kind === 'live' && !!w.stale,
    background: w?.kind === 'background' ? { count: w.count, text: `${w.count} agent${w.count > 1 ? 's' : ''} working in the background`, names: w.names } : null,
  };
}
