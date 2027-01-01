// Pure helpers for the HQ client (unit-tested in test/hq-logic.test.mjs).
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Tiny safe markdown: ``` blocks, `code`, **bold**, lists. Everything else is escaped text (newlines kept by CSS). */
/** What agents and scripts write, without the picture signs: ✅ and ❌ carry meaning and become plain marks, decoration goes. Text in code stays. */
export const calm = (t) => String(t ?? '').replace(/✅\uFE0F?|✔\uFE0F/g, '✓').replace(/❌|✖\uFE0F?/g, '✗').replace(/⚠\uFE0F? ?/g, '').replace(/[\u{1F000}-\u{1FAFF}\u2600-\u2712\u2728-\u27BF\u2B00-\u2BFF]\uFE0F?(\u200D[\u{1F000}-\u{1FAFF}\u2600-\u27BF]\uFE0F?)* ?/gu, '');
export function md(text, own = false) {
  const parts = String(text ?? '').split(/```[a-z]*\n?/);
  return parts.map((p, i) => (i % 2 ? `<pre>${esc(p.replace(/\n$/, ''))}</pre>` : esc(own ? p : calm(p)).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/^( *)[-*] /gm, '$1• '))).join('');
}

export function ago(ts, now = Date.now()) {
  if (!ts) return '';
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

const ORDER = [['backlog', 'backlog'], ['building', 'building'], ['review', 'in review'], ['changes', 'fixing'], ['waiting', 'waiting for you'], ['approved', 'shipping'], ['done', 'done']];
/** Board counts → chip labels in pipeline order, zeros left out (done always shown). */
export function boardChips(board = {}) {
  return ORDER.filter(([k]) => board[k] || k === 'done').map(([k, label]) => `${board[k] || 0} ${label}`);
}

const TEAM = { foreman: 'Builder', 'foreman-b': 'Second builder', product: 'Product', quick: 'Quick dev', ux: 'UX', janitor: 'Janitor', bob: 'Support' };
export const teamName = (id) => TEAM[id] || String(id);

/** Project row → one status for its card and the list: { key, word }. The word always goes with the dot (never colour alone). Pure. */
export function factoryStatus(p) {
  const s = p.summary || {};
  if (!s.up) return p.status === 'creating' ? { key: 'down', word: 'Setup not finished' } : { key: 'down', word: p.kind === 'linked' ? 'Not reachable' : 'Stopped' };
  if (s.needs) return { key: 'needs', word: s.needs === 1 ? '1 needs you' : `${s.needs} need you` };
  if (s.working?.length) return { key: 'working', word: `${s.working.map(teamName).join(', ')} working` };
  return { key: 'idle', word: 'Free' };
}

/** The last report as one plain line: no markdown, no list marks. Pure. */
export const plainLine = (t) => calm(t).replace(/\*\*|`/g, '').replace(/\s*(^|\s)- /g, ' · ').replace(/^ · /, '').replace(/\s+/g, ' ').trim();

/** '#/f/shop' → { view: 'factory', slug: 'shop' } · '#/d/D-3' → { view: 'chief', slug: null, directive: 'D-3' }. */
export function route(hash) {
  const d = String(hash || '').match(/^#\/d\/(D-\d+)\/?$/);
  if (d) return { view: 'chief', slug: null, directive: d[1] };
  const m = String(hash || '').match(/^#\/(overview|chief|workers|f\/([a-z0-9-]+))\/?$/);
  if (!m) return { view: 'overview', slug: null };
  if (m[2]) return { view: 'factory', slug: m[2] };
  return { view: m[1], slug: null };
}

/** 135000 → '2m 15s' · 7_500_000 → '2h 5m'. Pure. */
export function dur(ms) {
  const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60);
  return h >= 48 ? `${Math.round(h / 24)}d` : `${h}h ${m}m`;
}

/**
 * Chief events → chat items: human messages (with delivery state), runs (tools collapsed, partial texts, final report), system lines.
 * state of a human message: queued (waiting for a busy Chief) → reading (its run started) → answered (its run ended). Pure.
 */
export function chatItems(events = [], live = null) {
  const items = []; const runs = new Map(); const humans = new Map();
  let cur = null;
  for (const e of events) {
    if (e.type === 'chat' && e.role === 'human') { const it = { kind: 'human', ts: e.ts, text: e.text, msgId: e.msgId, state: 'sent' }; items.push(it); if (e.msgId) humans.set(e.msgId, it); continue; }
    if (e.type === 'system' && e.kind === 'queued') { const h = humans.get(e.msgId); if (h) { h.state = 'queued'; continue; } }
    if (e.type === 'run' && e.phase === 'start') {
      cur = { kind: 'run', ts: e.ts, reason: e.reason, label: e.label, msgId: e.msgId, tools: [], texts: [], report: null, end: null };
      items.push(cur); runs.set(e.msgId, cur);
      const h = humans.get(e.msgId); if (h) h.state = 'reading';
      continue;
    }
    if (e.type === 'run' && e.phase === 'end') {
      const r = runs.get(e.msgId) || cur; if (r) { r.end = e; }
      const h = humans.get(e.msgId); if (h) h.state = e.code ? 'failed' : 'answered';
      if (r === cur) cur = null;
      continue;
    }
    if (e.type === 'tool') { if (cur) cur.tools.push(e); else items.push({ kind: 'tool', ts: e.ts, name: e.name, detail: e.detail }); continue; }
    if (e.type === 'chat' && e.role === 'chief') { if (cur) cur.texts.push(e); else items.push({ kind: 'chief', ts: e.ts, text: e.text, partial: e.partial }); continue; }
    if (e.type === 'report') { if (cur) cur.report = e; else items.push({ kind: 'report', ts: e.ts, text: e.text, cost: e.cost, reason: e.reason }); continue; }
    items.push({ kind: 'system', ts: e.ts, text: e.text || '', sub: e.kind || e.type });
  }
  // old runs (before run events existed): drop partials that a later report repeats
  if (live && cur) cur.live = true;
  return items;
}

/** Tiny SVG sparkline path for values in [0, max]. Pure. */
export function spark(values = [], w = 120, h = 28, max = Math.max(1, ...values)) {
  if (!values.length) return '';
  const step = values.length > 1 ? w / (values.length - 1) : 0;
  return values.map((v, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)},${(h - (Math.min(v, max) / max) * h).toFixed(1)}`).join(' ');
}

/** UI words for a directive's pace. Pure. */
export function paceLabel(d) {
  if (d.status === 'achieved') return { text: 'achieved', cls: 'ok' };
  if (d.status === 'missed') return { text: 'missed', cls: 'bad' };
  if (d.status === 'cancelled') return { text: 'cancelled', cls: 'muted' };
  if (d.status === 'scoping') return { text: 'Chief is scoping', cls: 'warn' };
  const st = d.pace?.state;
  return { text: st || 'active', cls: st === 'behind' || st === 'overdue' ? 'bad' : st === 'on track' ? 'ok' : 'warn' };
}

/** Worker row → { cls, text } for its status pill. Pure. */
export function workerState(w) {
  if (w.revoked) return { cls: '', text: 'revoked' };
  if (!w.online) return { cls: 'off', text: 'offline' };
  if (w.running?.length) return { cls: 'ok', text: `working (${w.running.length})` };
  if (w.reason) return { cls: 'warn', text: w.reason };
  return { cls: 'ok', text: 'ready' };
}

/** Job outcome → pill class. Pure. */
export const jobCls = (status) => ({ passed: 'ok', failed: 'bad', infra: 'warn', lost: 'warn', nowork: '', cancelled: '' }[status] ?? '');

const CREATE = [['Creating your app', 1], ['Starting it on this computer', 7], ['Checking that everything works', 9], ['Publishing your first Live version', 10]];
/** `lactory new` log ("▶ n/total …") → plain steps [{ label, state: done|now|todo|failed }]. Pure. */
export function creationSteps(text, running) {
  const marks = [...String(text || '').matchAll(/▶ (\d+)\/(9|10) /g)];
  const at = marks.length ? Number(marks.at(-1)[1]) : 1;
  const total = marks.length ? Number(marks.at(-1)[2]) : 10;
  const ok = !running && /✅ .* is running/.test(text);
  const steps = CREATE.filter(([, from]) => from <= total);
  const cur = steps.findLastIndex(([, from]) => from <= at);
  return steps.map(([label], i) => ({ label, state: ok || i < cur ? 'done' : i > cur ? 'todo' : running ? 'now' : 'failed' }));
}
