// Console v2 R4a/R4b — Pulse: pure helpers over /api/janitor (schema 1) and the /api/state pipeline. No DOM; node:test imports this (factory/test/v2-pulse.test.mjs).
import {
  money, fmt, ago, laneSnap, visibleLanes, LANES, usageModel, crewModel, activityText, laneOf, shiftOf, toSceneModel,
} from '../../js/model.js';
import { duration, laneCard, laneWord, stageTimeline, LANE_NAME } from './logic.js';

/** The five KPI tiles: which kpis key, which way is good, how to print it. */
export const PULSE_KPIS = [
  { key: 'shipped', label: 'Shipped', better: 'up', kind: 'count' },
  { key: 'costPerCardUsd', label: 'Cost / card', better: 'down', kind: 'usd' },
  { key: 'leadMinMedian', label: 'Lead time', better: 'down', kind: 'min' },
  { key: 'shipFailRate', label: 'Ship fail rate', better: 'down', kind: 'rate' },
  { key: 'reviewFirstPassPct', label: 'Review first pass', better: 'up', kind: 'pct' },
];
export const PULSE_WINDOWS = [{ hours: 6, label: '6 h' }, { hours: 24, label: '24 h' }, { hours: 168, label: '7 d' }];
/** "last 6 h" · "last 24 h" · "last 7 days" */
export const winLabel = (h) => (h === 168 ? 'last 7 days' : `last ${PULSE_WINDOWS.find((w) => w.hours === h)?.label || `${h} h`}`);

const num = (x) => typeof x === 'number' && Number.isFinite(x);

/** Print a KPI value; null/undefined → em dash. */
export function formatKpi(kind, v) {
  if (!num(v)) return '—';
  if (kind === 'usd') return money(v);
  if (kind === 'min') return v < 1 ? '<1 min' : duration(v * 60_000);
  if (kind === 'rate') return `${Math.round(v * 100)}%`;
  if (kind === 'pct') return `${Math.round(v)}%`;
  return String(Math.round(v));
}

/**
 * Delta now vs prev. Relative % for counts/money/minutes; percentage points for rates/percentages
 * (0.13 → 0 is "13 pts better", not "-100 %"). Returns null when there is nothing to compare.
 * → { dir: 'up'|'down'|'flat', tone: 'good'|'bad'|'flat', text: '▲ 12%', word: 'better'|'worse'|'no change' }
 */
export function kpiDelta(now, prev, { better = 'up', kind = 'count' } = {}) {
  if (!num(now) || !num(prev)) return null;
  const points = kind === 'rate' || kind === 'pct';
  let size;
  if (points) size = Math.round((now - prev) * (kind === 'rate' ? 100 : 1));
  else if (prev === 0) { if (now === 0) size = 0; else return null; } // "+∞ %" says nothing
  else size = Math.round(((now - prev) / Math.abs(prev)) * 100);
  if (size === 0) return { dir: 'flat', tone: 'flat', text: '0', word: 'no change', size: 0 };
  const dir = size > 0 ? 'up' : 'down';
  const good = dir === better;
  return { dir, tone: good ? 'good' : 'bad', text: `${dir === 'up' ? '▲' : '▼'} ${Math.abs(size)}${points ? ' pts' : '%'}`, word: good ? 'better' : 'worse', size };
}

/**
 * Sparkline geometry: values (nulls = gaps) → polyline segments in a w×h box (y grows down, `pad` keeps the stroke inside).
 * A flat series sits mid-height. → { segments: ['x,y x,y …'], last: [x, y] | null, max, min }
 */
export function sparkPoints(values, { w = 100, h = 28, pad = 2 } = {}) {
  const v = (values || []).map((x) => (num(x) ? x : null));
  const vals = v.filter((x) => x !== null);
  if (!vals.length) return { segments: [], last: null, max: null, min: null };
  const max = Math.max(...vals), min = Math.min(0, ...vals);
  const span = max - min;
  const step = v.length > 1 ? (w - 2 * pad) / (v.length - 1) : 0;
  const r1 = (n) => Math.round(n * 10) / 10;
  const segments = [];
  let cur = [], last = null;
  v.forEach((x, i) => {
    if (x === null) { if (cur.length) segments.push(cur); cur = []; return; }
    const px = r1(v.length > 1 ? pad + i * step : w / 2);
    const py = r1(span ? h - pad - ((x - min) / span) * (h - 2 * pad) : h / 2);
    cur.push(`${px},${py}`);
    last = [px, py];
  });
  if (cur.length) segments.push(cur);
  return { segments: segments.map((s) => s.join(' ')), last, max, min };
}

/** Running ratio Σnum/Σden per bucket (null until den > 0) — the cost/card trend that ends at the window's value. */
export function cumulativeRatio(nums = [], dens = []) {
  let a = 0, b = 0;
  return nums.map((n, i) => { a += n || 0; b += dens[i] || 0; return b > 0 ? Math.round((a / b) * 100) / 100 : null; });
}

const bucketOf = (buckets, bucketMs, ts) => {
  if (!num(ts) || !buckets.length) return -1;
  const i = Math.floor((ts - buckets[0]) / bucketMs);
  return i >= 0 && i < buckets.length ? i : -1;
};
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

/** Median lead time (min) of the cards shipped in each bucket; null where nothing shipped. */
export function leadSeries(j) {
  const ms = (j.bucketMinutes || 60) * 60_000;
  const per = (j.buckets || []).map(() => []);
  for (const c of j.cards || []) { const i = bucketOf(j.buckets || [], ms, c.shippedAt); if (i >= 0 && num(c.leadMin)) per[i].push(c.leadMin); }
  return per.map((a) => (a.length ? median(a) : null));
}

/** Ship fail rate (0..1) per bucket from ships[] (by end time); null where nothing was attempted. */
export function failRateSeries(j) {
  const ms = (j.bucketMinutes || 60) * 60_000;
  const per = (j.buckets || []).map(() => [0, 0]);
  for (const s of j.ships || []) { const i = bucketOf(j.buckets || [], ms, s.endedAt); if (i >= 0) { per[i][1]++; if (!s.ok) per[i][0]++; } }
  return per.map(([f, n]) => (n ? Math.round((f / n) * 100) / 100 : null));
}

/** Series per KPI key (review first pass has no time data → null = no sparkline). */
export function kpiSeries(j, key) {
  const s = j?.series || {};
  if (key === 'shipped') return s.shipped || [];
  if (key === 'costPerCardUsd') return cumulativeRatio(s.spendUsd || [], s.shipped || []);
  if (key === 'leadMinMedian') return leadSeries(j);
  if (key === 'shipFailRate') return failRateSeries(j);
  return null;
}

/** KPI tiles ready to draw. */
export function pulseTiles(j) {
  return PULSE_KPIS.map((d) => {
    const k = j?.kpis?.[d.key] || {};
    return { ...d, now: num(k.now) ? k.now : null, prev: num(k.prev) ? k.prev : null, value: formatKpi(d.kind, k.now), prevText: formatKpi(d.kind, k.prev), delta: kpiDelta(k.now, k.prev, d), series: kpiSeries(j, d.key) };
  });
}

// ---------- R7d: vital signs (the four DX Core 4 pillars from /api/janitor dx4) ----------
/** Headlines with a trend line: dx4 key → kpiSeries key. Others get no sparkline (omitted, no placeholder text). */
export const VITAL_SPARK = { shippedPerDay: 'shipped', costPerCard: 'costPerCardUsd', changeFailRate: 'shipFailRate' };
/** dx4 keys whose list opens the old KPI panel (parity with the R4a tiles): dx4 key → kpiList key. */
export const VITAL_DRILL = { shippedPerDay: 'shipped', boardPerDay: 'shipped', costPerCard: 'costPerCardUsd', leadMin: 'leadMinMedian', changeFailRate: 'shipFailRate' };

const short = (v) => {
  const a = Math.abs(v);
  const r = a >= 10 ? Math.round(v) : Math.round(v * (a >= 1 ? 10 : 100)) / (a >= 1 ? 10 : 100);
  return String(r);
};

/** Print a dx4 value by unit → { value, suffix } (suffix = small unit after the number). null → '—'. */
export function formatVital(unit, v) {
  if (!num(v)) return { value: '—', suffix: '' };
  if (unit === '$') return { value: money(v), suffix: '' };
  if (unit === 'min') return { value: formatKpi('min', v), suffix: '' };
  if (unit === '%') return { value: `${Math.round(v)}%`, suffix: '' };
  if (unit === '/day') return { value: short(v), suffix: '/day' };
  return { value: short(v), suffix: unit ? String(unit) : '' };
}

/** Real numeric direction now vs prev (not "good/bad"): up · down · flat; null when one side is missing. */
export function vitalArrow(now, prev) {
  if (!num(now) || !num(prev)) return null;
  return now > prev ? 'up' : now < prev ? 'down' : 'flat';
}

/** Colour by verdict. Only 'bad' shouts (--needs); 'worse' stays neutral ink-2; flat/none/unknown are quiet. */
export function vitalTone(verdict) {
  if (verdict === 'bad') return 'bad';
  if (verdict === 'better') return 'good';
  if (verdict === 'worse') return 'worse';
  return 'quiet';
}

const ARROW = { up: '▲', down: '▼', flat: '–' };
const VERDICT_WORD = { better: 'better', worse: 'worse', bad: 'needs attention', flat: 'no change', none: '' };

/** One dx4 metric ready to draw. */
export function vitalMetric(m = {}) {
  const now = num(m.now) ? m.now : null;
  const prev = num(m.prev) ? m.prev : null;
  const f = formatVital(m.unit, now);
  const p = formatVital(m.unit, prev);
  const dir = vitalArrow(now, prev);
  const verdict = m.verdict || 'none';
  const text = `${f.value}${f.suffix && f.value !== '—' ? ` ${f.suffix}` : ''}`;
  const prevText = `${p.value}${p.suffix && p.value !== '—' ? ` ${p.suffix}` : ''}`;
  const move = dir === null ? '' : dir === 'flat' ? 'no change' : `${dir} from ${prevText}`;
  const word = VERDICT_WORD[verdict] ?? '';
  const change = dir === null ? '' : dir === 'flat' ? 'no change' : `was ${prevText}${word && word !== 'no change' ? ` · ${word}` : ''}`;
  const aria = [`${m.label || m.key}: ${now === null ? 'no data' : text}`, move, dir !== 'flat' && word && word !== 'no change' ? word : ''].filter(Boolean).join(', ');
  return {
    key: m.key, label: m.label || m.key || '', unit: m.unit || '', now, prev, value: f.value, suffix: f.suffix, text, prevText,
    dir, arrow: dir ? ARROW[dir] : '', change, verdict, tone: vitalTone(verdict), drill: VITAL_DRILL[m.key] || null, aria,
  };
}

/** Sparkline series for a headline (null = no sparkline: unmapped key or nothing in the window). */
export function vitalSeries(j, key) {
  const k = VITAL_SPARK[key];
  if (!k) return null;
  const s = kpiSeries(j, k);
  return Array.isArray(s) && s.some(num) ? s : null;
}

/**
 * The four vital-sign tiles. null when the janitor sends no dx4 (older server) → the Pulse falls back to the R4a strip.
 * → [{ id, label, question, headline, series, metrics, headDrill }] — headDrill: the headline's list when no metric row opens it already.
 */
export function pulseVitals(j) {
  const dx = j?.dx4;
  if (!Array.isArray(dx) || !dx.length) return null;
  return dx.filter((p) => p && p.id).map((p) => {
    const headline = vitalMetric(p.headline || {});
    const metrics = (Array.isArray(p.metrics) ? p.metrics : []).map(vitalMetric);
    const headDrill = headline.drill && !metrics.some((m) => m.drill === headline.drill) ? headline.drill : null;
    return { id: String(p.id), label: p.label || p.id, question: p.question || p.label || p.id, headline, series: vitalSeries(j, headline.key), metrics, headDrill };
  });
}

/** Spend per agent, $ desc, bar width in % of the biggest (zero-cost agents dropped). */
export function agentBars(agents = []) {
  const list = agents.filter((a) => num(a.costUsd) && a.costUsd > 0).sort((a, b) => b.costUsd - a.costUsd || String(a.agent).localeCompare(String(b.agent)));
  const max = list[0]?.costUsd || 0;
  return list.map((a) => ({ agent: a.agent, usd: a.costUsd, calls: a.calls || 0, pct: max ? Math.max(1, Math.round((a.costUsd / max) * 100)) : 0 }));
}

/** No ship attempt and nothing shipped in the window. */
export const pulseEmpty = (j) => !(j?.ships?.length) && !(j?.kpis?.shipped?.now > 0);

/** The list behind a tile (cards / failed ships), already sorted. */
export function kpiList(j, key) {
  const cards = j?.cards || [];
  const from = (j?.generatedAt || 0) - (j?.windowHours || 24) * 3600_000;
  if (key === 'costPerCardUsd') return cards.filter((c) => num(c.costUsd) && c.costUsd > 0 && num(c.shippedAt) && c.shippedAt > from).sort((a, b) => b.costUsd - a.costUsd).map((c) => ({ id: c.id, title: c.title, value: money(c.costUsd) }));
  if (key === 'shipped') return cards.filter((c) => num(c.shippedAt) && c.shippedAt > from).sort((a, b) => b.shippedAt - a.shippedAt).map((c) => ({ id: c.id, title: c.title, value: num(c.costUsd) && c.costUsd > 0 ? money(c.costUsd) : '' }));
  if (key === 'leadMinMedian') return cards.filter((c) => num(c.leadMin) && num(c.shippedAt) && c.shippedAt > from).sort((a, b) => b.leadMin - a.leadMin).map((c) => ({ id: c.id, title: c.title, value: formatKpi('min', c.leadMin) }));
  if (key === 'shipFailRate') return (j?.ships || []).filter((s) => !s.ok).map((s) => ({ id: s.task, title: [s.failedStep && `failed at ${s.failedStep}`, s.flake && 'flaky', fullReason(s.reason)].filter(Boolean).join(' · '), value: '', at: s.endedAt }));
  return [];
}

// ---------- R4b: pipeline strip (from /api/state) ----------
/** Lanes that always get a row (when the host runs them); other lanes only show up while they hold a card. */
const PIPE_LANES = ['foreman', 'foreman-b', 'ux'];

/** The card a lane holds: laneCard() for A/B/UX, a `card` field on the lane snapshot for the rest (product, quick…). */
function pipeCard(s, lane) {
  const c = laneCard(s, lane);
  if (c) return c;
  const id = laneSnap(s, lane)?.card;
  const t = id && (s?.board?.tasks || []).find((x) => x.id === id);
  return t ? { id: t.id, title: t.title || '', status: t.status, stage: null } : null;
}

/**
 * One row per lane: { lane, name, card: {id,title}|null, word, segments: [{key,label,state}], now: label|null, aria }.
 * Stage = the card panel's stageTimeline (live lane stage first, board status as fallback), so both views agree.
 * Segment states: done · now · wait (parked for the human's approval) · todo.
 */
export function pipelineRows(s) {
  if (!s) return [];
  const shown = visibleLanes(s);
  const lanes = [...PIPE_LANES.filter((l) => l === 'foreman' || shown.includes(l)), ...LANES.filter((l) => !PIPE_LANES.includes(l) && pipeCard(s, l))];
  return lanes.map((lane) => {
    const name = LANE_NAME[lane] || lane;
    const c = pipeCard(s, lane);
    const t = c && (s.board?.tasks || []).find((x) => x.id === c.id);
    if (!c || !t) {
      const word = laneWord(s, lane);
      return { lane, name, card: null, word, segments: [], now: null, aria: `${name}: ${word === 'working' ? 'working, no card' : word}` };
    }
    const segments = stageTimeline(s, t).map((r) => ({ key: r.key, label: r.key === 'ship' && r.state === 'wait' ? 'Waiting' : r.label, state: r.state }));
    const cur = segments.find((x) => x.state === 'now' || x.state === 'wait');
    const allDone = segments.every((x) => x.state === 'done');
    const now = cur ? cur.label : allDone ? 'Shipped' : null;
    const step = cur ? ` · step ${segments.indexOf(cur) + 1} of ${segments.length}` : '';
    const aria = `${name}: ${c.id} ${c.title} · ${now ? `${cur?.state === 'wait' ? 'waiting for approval' : `stage ${now.toLowerCase()}`}${step}` : 'not started'}`;
    return { lane, name, card: { id: c.id, title: c.title }, word: laneWord(s, lane), segments, now, aria };
  });
}

// ---------- R4b: ship timeline (from /api/janitor ships[]) ----------
export const SHIP_STEPS = [
  { key: 'merge', label: 'Merge' },
  { key: 'tests', label: 'Tests' },
  { key: 'deploy', label: 'Deploy' },
  { key: 'smoke', label: 'Smoke' },
];

/** ok · fail · flake (shipped, but a step needed a retry). */
export const shipTone = (x) => (!x?.ok ? 'fail' : x.flake ? 'flake' : 'ok');
/** Stable id of one ship attempt (a card can try several times). */
export const shipKey = (x) => `${x?.task || '?'}@${x?.startedAt ?? x?.endedAt ?? 0}`;
const shipMs = (x) => (num(x?.durationMs) ? x.durationMs : num(x?.endedAt) && num(x?.startedAt) ? x.endedAt - x.startedAt : null);

/** Slots per window: few enough that each column is ≥ 44 px wide (phone 390 → 6/7, desktop → 12/14). */
export function shipSlots(hours, phone) {
  if (hours >= 168) return phone ? 7 : 14; // 1 day / 12 h
  return phone ? 6 : 12; // 4 h / 2 h
}

/**
 * Group ships into equal time slots covering exactly the window (now − hours … now), so the chart and the summary
 * count the same ships. → { start, end, slotMs, max, slots: [{ i, from, to, ships (newest first), ok, flake, fail }] }
 */
export function shipTimeline(ships = [], { now = Date.now(), hours = 24, slots = 12 } = {}) {
  const slotMs = (hours * 3600_000) / slots;
  const end = now + 1; // a ship that ended exactly at `now` is in
  const start = end - slots * slotMs;
  const out = Array.from({ length: slots }, (_, i) => ({ i, from: start + i * slotMs, to: start + (i + 1) * slotMs, ships: [], ok: 0, flake: 0, fail: 0 }));
  for (const x of ships || []) {
    const ts = num(x?.endedAt) ? x.endedAt : x?.startedAt;
    if (!num(ts) || ts < start || ts >= end) continue;
    const g = out[Math.floor((ts - start) / slotMs)];
    g.ships.push(x);
    g[shipTone(x)]++;
  }
  for (const g of out) g.ships.sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0));
  return { start, end, slotMs, max: Math.max(0, ...out.map((g) => g.ships.length)), slots: out };
}

/**
 * Ticks for one slot column (one per ship, oldest at the bottom, fails on top so they stay visible):
 * [{ tone, y, h }] in a box of height `h`; tick height shrinks with the busiest slot, 1 px gaps while they fit.
 */
export function slotTicks(slot, max, { h = 64 } = {}) {
  const n = slot?.ships?.length || 0;
  if (!n || !max) return [];
  const per = h / max;
  const gap = per >= 4 ? 1 : 0;
  const order = [...Array(slot.ok).fill('ok'), ...Array(slot.flake).fill('flake'), ...Array(slot.fail).fill('fail')];
  const r1 = (v) => Math.round(v * 100) / 100;
  return order.map((tone, k) => ({ tone, y: r1(h - (k + 1) * per + gap / 2), h: r1(Math.max(0.5, per - gap)) }));
}

/** Words for a slot button: "14:00–16:00 · 3 ships · 1 failed". `fmt` prints a timestamp. */
export function slotLabel(slot, fmt = (t) => new Date(t).toISOString()) {
  const n = slot.ships.length;
  const bits = [`${n} ship${n === 1 ? '' : 's'}`];
  if (slot.fail) bits.push(`${slot.fail} failed`);
  if (slot.flake) bits.push(`${slot.flake} flaky`);
  return `${fmt(slot.from)}–${fmt(slot.to)} · ${bits.join(' · ')}`;
}

const medianOf = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };

/** Visible summary under the chart: { count, failed, flaky, medianMs, text: "12 ships · 1 failed · median 11 min" }. */
export function shipSummary(ships = []) {
  const list = ships || [];
  const failed = list.filter((x) => !x.ok).length;
  const flaky = list.filter((x) => x.ok && x.flake).length;
  const medianMs = medianOf(list.map(shipMs).filter(num));
  const bits = [`${list.length} ship${list.length === 1 ? '' : 's'}`, `${failed} failed`];
  if (flaky) bits.push(`${flaky} flaky`);
  if (medianMs !== null) bits.push(`median ${duration(medianMs)}`);
  return { count: list.length, failed, flaky, medianMs, text: bits.join(' · ') };
}

/**
 * The janitor cuts reasons at 200 chars without a mark (after cleanup they arrive at ~196–200, sometimes ending in a
 * half colour code): strip control remnants and show the cut.
 */
export const REASON_MAX = 200;
const REASON_CUT = REASON_MAX - 6;
export function fullReason(r) {
  if (!r) return null;
  const raw = String(r).trim();
  const t = raw.replace(/\x1b\[?[0-9;]*$/, '').replace(/[\x00-\x1f\x7f]/g, '').trimEnd();
  return raw.length >= REASON_CUT ? `${t.slice(0, REASON_MAX - 1).trimEnd()}…` : t;
}

/**
 * Waterfall for one ship: steps run one after another, so each bar starts where the previous ended.
 * → { total, rows: [{ key, label, ms|null, left, width (both % of total), state: ok|fail|skip }], failed, reason, tone }
 * A failed step is red; steps after it never ran (skip). Tiny steps keep a 0.5 % sliver so they stay visible.
 */
export function shipWaterfall(x) {
  const steps = x?.steps || {};
  const failAt = !x?.ok && x?.failedStep ? SHIP_STEPS.findIndex((s) => s.key === x.failedStep) : -1;
  const ran = SHIP_STEPS.map((s, i) => ({ ...s, ms: num(steps[s.key]) ? steps[s.key] : null, i }));
  const sum = ran.reduce((a, r) => a + (r.ms || 0), 0);
  const total = Math.max(sum, shipMs(x) || 0);
  let at = 0;
  const pct = (v) => (total ? Math.round((v / total) * 1000) / 10 : 0);
  const rows = ran.map((r) => {
    const state = failAt >= 0 && r.i > failAt ? 'skip' : r.i === failAt ? 'fail' : r.ms === null ? 'skip' : 'ok';
    const left = pct(at);
    const width = state === 'skip' && r.ms === null ? 0 : Math.max(0.5, pct(r.ms || 0));
    at += r.ms || 0;
    const l = Math.min(left, 99.5);
    return { key: r.key, label: r.label, ms: r.ms, left: l, width: Math.round(Math.min(width, 100 - l) * 10) / 10, state };
  });
  return { total, rows, failed: failAt >= 0 ? SHIP_STEPS[failAt].label : x?.ok ? null : x?.failedStep || 'unknown step', reason: fullReason(x?.reason), tone: shipTone(x) };
}

// ---------- R7b: Live now (session data from /api/state — v1 ⚙ stats sheet parity) ----------
export const SHIFT_WORD = { running: 'shift running', ready: 'ready', asleep: 'asleep', 'read-only': 'read-only preview' };

/** Session strip: usage cells + tok/min (current minute) with the last-hour series. null until the first state push. */
export function liveStrip(s) {
  if (!s) return null;
  const u = usageModel(s);
  const series = (s.tokenSpark || []).map((v) => (num(v) ? v : 0));
  const rate = series.at(-1) || 0;
  return {
    cells: [
      { key: 'out', value: fmt(u.output), label: 'output tok' },
      { key: 'in', value: fmt(u.input), label: `input tok · ${u.cachedPct}% cached` },
      { key: 'cost', value: u.cost ? money(u.cost) : '—', label: 'session cost' },
      { key: 'ci', value: u.ciTotal ? `${u.ciPass}/${u.ciTotal}` : '—', label: 'CI green' },
    ],
    rate: fmt(rate),
    series: series.some((v) => v > 0) ? series : null,
    peak: fmt(Math.max(0, ...series)),
  };
}

/** Crew card: shift word, on-the-job count, busy rows (with one meta line) and the idle bench. */
export function liveCrew(s) {
  if (!s) return null;
  const m = crewModel(s);
  const shift = shiftOf(s);
  return {
    shift: SHIFT_WORD[shift] || shift,
    active: m.active,
    busy: m.busy.map((a) => ({ ...a, meta: [a.status, a.since, a.tokens ? `${a.tokens} tok` : ''].filter(Boolean).join(' · ') })),
    idle: m.idle.map((a) => ({ name: a.name, role: a.role, status: a.status, meta: a.meta })),
  };
}

/** Machine activity: last n events newest first with their lane, plus "last event x ago" (null when nothing happened yet). */
export function liveActivity(s, n = 40) {
  if (!s) return null;
  const items = (s.activity || []).slice(-n).reverse().map((e) => {
    const lane = laneOf(e);
    return { ts: e.ts, lane: LANE_NAME[lane] || lane, agent: e.agent || '', text: activityText(e) };
  });
  return { items, last: s.lastEventTs ? ago(s.lastEventTs, s.now ?? Date.now()) : null };
}

/** Floor log: the PA lines the v1 floor shows (last 5 events, newest first). */
export const floorLog = (s) => (s ? toSceneModel(s).pa : []);
