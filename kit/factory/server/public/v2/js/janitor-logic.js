// Console v2 R5 — Janitor view: pure helpers over /api/janitor (schema 1): health, tunings, incidents, agents, changes.
// No DOM; node:test imports this (factory/test/v2-janitor.test.mjs). Every helper tolerates missing/empty input.
import { money } from '../../js/model.js';
import { agoText, formatTokens } from './logic.js';

const num = (x) => typeof x === 'number' && Number.isFinite(x);
const arr = (x) => (Array.isArray(x) ? x : []);
const str = (x) => (x === null || x === undefined ? '' : String(x));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const JANITOR_HOURS_KEY = 'factory-v2-janitor-hours';
/** Stored window → 6 | 24 | 168 (anything else falls back to 24). */
export const janitorHours = (v) => ([6, 24, 168].includes(Number(v)) ? Number(v) : 24);

/** 74380 → "74k" · 1.2e6 → "1.2M" · null → "—". */
export function kfmt(n) {
  return num(n) ? formatTokens(n) : '—';
}

/** Context sizes as one line: "74k / 104k / 147k" (p50 / p90 / max). */
export const contextLine = (a) => `${kfmt(a?.contextP50)} / ${kfmt(a?.contextP90)} / ${kfmt(a?.contextMax)}`;

/** $ with cents below 10, whole dollars above; null → "—". */
export const usd = (n) => (num(n) ? money(n) : '—');

// ---------- health ----------
const LEVEL_RANK = { bad: 0, warn: 1, ok: 2 };
const normLevel = (l) => (l === 'bad' || l === 'error' || l === 'fail' ? 'bad' : l === 'warn' || l === 'warning' ? 'warn' : 'ok');

/** "❌ text" / "⚠ text" / "✅ text" → { level, text } (the janitor prefixes history findings with a symbol). */
export function cleanFinding(raw) {
  const t = str(raw).trim();
  const m = t.match(/^(❌|⚠️?|✅|✔️?)\s*/u);
  if (!m) return { level: 'warn', text: t };
  return { level: m[1] === '❌' ? 'bad' : m[1].startsWith('⚠') ? 'warn' : 'ok', text: t.slice(m[0].length) };
}

/** Tone of one check: history entries carry counts, the last check carries lines. */
export function checkTone(c) {
  if (!c) return 'none';
  if (num(c.bad) || num(c.warn)) return c.bad > 0 ? 'bad' : c.warn > 0 ? 'warn' : 'ok';
  const lv = arr(c.lines).map((l) => normLevel(l?.level));
  return lv.includes('bad') ? 'bad' : lv.includes('warn') ? 'warn' : 'ok';
}

/** "All clear" · "2 warnings" · "1 problem" · "1 problem · 2 warnings". */
export function healthSentence(bad = 0, warn = 0) {
  if (!bad && !warn) return 'All clear';
  return [bad && plural(bad, 'problem'), warn && plural(warn, 'warning')].filter(Boolean).join(' · ');
}

/**
 * Health hero: { tone: ok|warn|bad|none, sentence, ago, at, lines (bad → warn → ok, original order inside), okCount }.
 * No check yet → tone 'none' and a quiet sentence.
 */
export function healthSummary(health, now = Date.now()) {
  const last = health?.last;
  if (!last || !num(last.at)) return { tone: 'none', sentence: 'No health check yet', ago: '', at: null, lines: [], okCount: 0 };
  const lines = arr(last.lines)
    .map((l, i) => ({ level: normLevel(l?.level), text: cleanFinding(l?.text).text, i }))
    .filter((l) => l.text)
    .sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || a.i - b.i)
    .map(({ level, text }) => ({ level, text }));
  const bad = lines.filter((l) => l.level === 'bad').length;
  const warn = lines.filter((l) => l.level === 'warn').length;
  return { tone: bad ? 'bad' : warn ? 'warn' : 'ok', sentence: healthSentence(bad, warn), ago: `checked ${agoText(now - last.at)}`, at: last.at, lines, okCount: lines.length - bad - warn };
}

/** How many 44 px history slots (4 px gaps) fit into `width` px; at least 1. */
export function historyFit(width, { min = 44, gap = 4 } = {}) {
  if (!num(width) || width <= 0) return 12;
  return Math.max(1, Math.floor((width + gap) / (min + gap)));
}

/**
 * History strip: oldest → newest (newest right), only the last `fit` checks.
 * → { total, shown: [{ at, tone, bad, warn, findings: [{level,text}] }] }
 */
export function healthHistory(history, fit = Infinity) {
  const all = arr(history).filter((h) => h && num(h.at)).sort((a, b) => a.at - b.at)
    .map((h) => {
      const findings = arr(h.findings).map(cleanFinding).filter((f) => f.text)
        .sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level]);
      const bad = num(h.bad) ? h.bad : findings.filter((f) => f.level === 'bad').length;
      const warn = num(h.warn) ? h.warn : findings.filter((f) => f.level === 'warn').length;
      return { at: h.at, tone: checkTone({ bad, warn }), bad, warn, findings };
    });
  return { total: all.length, shown: fit >= all.length ? all : all.slice(all.length - Math.max(0, fit)) };
}

/** Words for a history slot: "14:20 · 1 problem · 1 warning". */
export const checkLabel = (c, fmt = (t) => new Date(t).toISOString()) => `${fmt(c.at)} · ${healthSentence(c.bad, c.warn)}`;

// ---------- tunings ----------
/** hit → ok (green) · miss → bad (red) · anything else (pending, unknown) → neutral. */
export function verdictTone(v) {
  const k = str(v).toLowerCase();
  if (k === 'hit' || k === 'met' || k === 'pass') return 'ok';
  if (k === 'miss' || k === 'missed' || k === 'fail' || k === 'failed') return 'bad';
  return 'neutral';
}
export function verdictLabel(v) {
  const t = verdictTone(v);
  if (t === 'ok') return 'Hit';
  if (t === 'bad') return 'Missed';
  const k = str(v).trim();
  return k ? `${k[0].toUpperCase()}${k.slice(1)}` : 'Pending';
}

/** One before/target/after value with its unit ("$" → "$12.26", "count" → "25", other → "3 min"). */
export function tuningValue(v, unit) {
  if (v === null || v === undefined || v === '') return null;
  if (!num(v)) return str(v);
  if (unit === '$' || unit === 'usd' || unit === 'USD') return `$${Number.isInteger(v) ? v : v.toFixed(2)}`;
  if (!unit || unit === 'count') return String(v);
  if (unit === '%') return `${v}%`;
  return `${v} ${unit}`;
}

/** Tunings newest first → [{ id, at, title, metric, steps: [{label, text, missing}], tone, verdict }]. */
export function tuningRows(tunings) {
  return arr(tunings).filter(Boolean).slice().sort((a, b) => (num(b.at) ? b.at : 0) - (num(a.at) ? a.at : 0)).map((t) => {
    const step = (label, v, empty) => { const text = tuningValue(v, t.unit); return { label, text: text ?? empty, missing: text === null }; };
    return {
      id: str(t.id), at: num(t.at) ? t.at : null, title: str(t.title) || str(t.id) || 'Untitled tuning', metric: str(t.metric),
      steps: [step('Before', t.before, '—'), step('Target', t.target, '—'), step('After', t.after, 'not measured yet')],
      tone: verdictTone(t.verdict), verdict: verdictLabel(t.verdict),
    };
  });
}

// ---------- incidents ----------
/** open → bad (red) · resolved → ok · other states (watching, mitigated…) → warn (amber). */
export function incidentTone(status) {
  const k = str(status).toLowerCase();
  if (k === 'resolved' || k === 'closed' || k === 'fixed') return 'ok';
  if (k === 'open' || !k) return 'bad';
  return 'warn';
}

/** Open (and other unresolved) first, newest first; resolved separately, newest resolution first. */
export function sortIncidents(incidents) {
  const list = arr(incidents).filter(Boolean).map((x) => ({
    id: str(x.id), at: num(x.at) ? x.at : null, title: str(x.title) || str(x.id) || 'Incident', cause: str(x.cause), fix: str(x.fix),
    status: str(x.status) || 'open', tone: incidentTone(x.status), resolvedAt: num(x.resolvedAt) ? x.resolvedAt : null, commit: str(x.commit),
  }));
  const open = list.filter((x) => x.tone !== 'ok').sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'bad' ? -1 : 1) || (b.at || 0) - (a.at || 0));
  const resolved = list.filter((x) => x.tone === 'ok').sort((a, b) => (b.resolvedAt || b.at || 0) - (a.resolvedAt || a.at || 0));
  return { open, resolved };
}

// ---------- agents ----------
/**
 * Agents by cost (desc, then calls, then name) → [{ agent, model, calls, usd, cost, sharePct, context, contextP50/P90/Max, weighted, costSeries, tokens }].
 * sharePct = the janitor's share of the window's tokens (fallback: cost / total cost).
 */
export function agentRows(agents) {
  const list = arr(agents).filter((a) => a && a.agent);
  const total = list.reduce((s, a) => s + (num(a.costUsd) ? a.costUsd : 0), 0);
  return list.slice().sort((a, b) => (b.costUsd || 0) - (a.costUsd || 0) || (b.calls || 0) - (a.calls || 0) || str(a.agent).localeCompare(str(b.agent)))
    .map((a) => {
      const share = num(a.share) ? a.share : total ? (a.costUsd || 0) / total : 0;
      return {
        agent: str(a.agent), model: str(a.model), calls: num(a.calls) ? a.calls : 0, usd: num(a.costUsd) ? a.costUsd : 0, cost: usd(a.costUsd),
        sharePct: Math.max(0, Math.min(100, Math.round(share * 100))), context: contextLine(a),
        contextP50: num(a.contextP50) ? a.contextP50 : null, contextP90: num(a.contextP90) ? a.contextP90 : null, contextMax: num(a.contextMax) ? a.contextMax : null,
        weighted: arr(a.series?.weighted), costSeries: arr(a.series?.costUsd), tokens: a.tokens || {},
      };
    });
}

/** Token breakdown for the agent panel (biggest first, zero rows dropped): [{ key, label, value, text, pct }]. */
export function tokenBreakdown(tokens) {
  const t = tokens || {};
  const rows = [['cacheRead', 'Cache read'], ['cacheWrite', 'Cache write'], ['output', 'Output'], ['input', 'Input']]
    .map(([key, label]) => ({ key, label, value: num(t[key]) ? t[key] : 0 })).filter((r) => r.value > 0);
  const sum = rows.reduce((s, r) => s + r.value, 0);
  return rows.sort((a, b) => b.value - a.value).map((r) => ({ ...r, text: kfmt(r.value), pct: sum ? Math.max(1, Math.round((r.value / sum) * 100)) : 0 }));
}

/** Text equivalent of a series chart: "peak $6.85 at 11:00 · last $0.99". */
export function seriesSummary(values, buckets, { fmt = String, at = (t) => new Date(t).toISOString() } = {}) {
  const v = arr(values);
  let peak = -1;
  v.forEach((x, i) => { if (num(x) && (peak < 0 || x > v[peak])) peak = i; });
  if (peak < 0) return 'no data in this window';
  const lastI = v.map((x, i) => (num(x) ? i : -1)).filter((i) => i >= 0).at(-1);
  const when = num(arr(buckets)[peak]) ? ` at ${at(buckets[peak])}` : '';
  return `peak ${fmt(v[peak])}${when} · last ${fmt(v[lastI])}`;
}

// ---------- changes ----------
const LABEL_RE = / · ([A-Za-z][A-Za-z/ ]{0,22}?):\s*/g;
const CHANGE_CUT = 395; // the janitor cuts change text at 400 chars without a mark
const HEADLINE_MAX = 140;

/**
 * "REPORT: headline · why: … · change/effect: … · verify: …\nFiles: a,b" →
 * { headline, parts: [{ label, text }], files: string|null, cut }. Unlabelled " · " pieces after the headline stay
 * in the details as label ''. Text without labels: headline = first " · " piece. The cut mark lands on the last piece.
 */
export function parseChange(text) {
  const raw = str(text);
  const cut = raw.length >= CHANGE_CUT;
  const fi = raw.search(/\n\s*Files:/);
  const files = fi >= 0 ? raw.slice(fi).replace(/^\n\s*Files:\s*/, '').trim() || null : null;
  const body = (fi >= 0 ? raw.slice(0, fi) : raw).replace(/^\s*REPORT:\s*/i, '').replace(/\s+/g, ' ').trim();
  const parts = [];
  const marks = [...body.matchAll(LABEL_RE)];
  let headline;
  if (marks.length) {
    headline = body.slice(0, marks[0].index);
    marks.forEach((m, i) => {
      const end = i + 1 < marks.length ? marks[i + 1].index : body.length;
      parts.push({ label: m[1].trim().toLowerCase(), text: body.slice(m.index + m[0].length, end).trim() });
    });
  } else {
    headline = body;
  }
  // unlabelled " · " tails of the headline go to the details
  const bits = headline.split(' · ');
  headline = bits.shift().trim();
  if (bits.length) parts.unshift(...bits.map((b) => ({ label: '', text: b.trim() })).filter((p) => p.text));
  if (!headline && parts.length) headline = parts.shift().text;
  // a long free-text headline keeps its first sentence; the rest goes to the details
  if (headline.length > HEADLINE_MAX) {
    const dot = headline.slice(0, HEADLINE_MAX + 20).search(/\.\s/);
    const at = dot > 20 ? dot + 1 : -1;
    if (at > 0 && at < headline.length) { parts.unshift({ label: '', text: headline.slice(at).trim() }); headline = headline.slice(0, at).trim(); }
  }
  const tail = parts.filter((p) => p.text).at(-1);
  if (cut && !files) { // with a Files line the cut is inside it (marked below)
    if (tail) tail.text = `${tail.text.replace(/[\s,;·]+$/, '')}…`;
    else headline = `${headline.replace(/[\s,;·]+$/, '')}…`;
  }
  return { headline: headline || 'Janitor change', parts: parts.filter((p) => p.text), files: files && cut ? `${files.replace(/[\s,]+$/, '')}…` : files, cut };
}

/** Changes newest first, parsed: [{ at, key, headline, parts, files }]. */
export function changeRows(changes) {
  return arr(changes).filter((c) => c && str(c.text).trim()).slice()
    .sort((a, b) => (num(b.at) ? b.at : 0) - (num(a.at) ? a.at : 0))
    .map((c, i) => ({ at: num(c.at) ? c.at : null, key: `${num(c.at) ? c.at : 'x'}-${i}`, ...parseChange(c.text) }));
}

/** How many changes the feed shows before "Show all". */
export const CHANGES_FIRST = 6;
/** How many agents the table shows before "Show all". */
export const AGENTS_FIRST = 8;
