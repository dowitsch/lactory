// Factory map drill-downs (R8a): pure helpers for the 'unit' (L1) and 'agent' (L2) panels. No DOM.
// Data: S.architecture.layers[].units[] (live state) + GET /api/architecture (leads, agents, comms) + /api/architecture/agent/<id>.
import { agoText } from './logic.js';
import { statusWord as mapWord, statusTone as mapTone, cleanTitle } from './map-logic.js';

/** Friendly names for known agents and leads; anything else falls back to "id with spaces". */
export const FRIENDLY = {
  'ux-qa': 'UX QA',
  'code-reviewer': 'Code reviewer',
  'vue-engineer': 'Vue engineer (senior)',
  'vue-engineer-junior': 'Vue engineer (junior)',
  'laravel-engineer': 'Laravel engineer (senior)',
  'laravel-engineer-junior': 'Laravel engineer (junior)',
  'ui-designer': 'UI designer',
  'ux-critic': 'UX critic',
  'security-auditor': 'Security auditor',
  'test-engineer': 'Test engineer',
  architect: 'Architect',
  'product-owner': 'Product owner',
  'release-manager': 'Release manager',
  'retro-coach': 'Retro coach',
  'browser-qa': 'Browser QA',
  'quality-auditor': 'Quality auditor',
  'devops-engineer': 'DevOps engineer',
  'homelab-engineer': 'Homelab engineer',
  'tv-engineer': 'TV engineer',
  'floorplan-engineer': 'Floor-plan engineer',
  'requirements-engineer': 'Requirements engineer',
  foreman: 'Foreman · lane A',
  'foreman-b': 'Foreman · lane B',
  product: 'Product',
  bob: 'Bob',
  janitor: 'Janitor',
  ux: 'UX lead',
};

export function friendlyName(id) {
  const s = String(id ?? '').trim();
  if (!s) return 'Agent';
  if (FRIENDLY[s]) return FRIENDLY[s];
  const t = s.replace(/[-_]+/g, ' ');
  return `${t[0].toUpperCase()}${t.slice(1)}`;
}

/** Model → plain words (never the raw model id unless unknown). */
export function brainLabel(model) {
  const m = String(model ?? '').toLowerCase();
  if (!m || m === 'inherit') return null;
  if (m.includes('opus')) return 'Big brain';
  if (m.includes('sonnet')) return 'Fast brain';
  if (m.includes('haiku')) return 'Quick brain';
  return String(model);
}

/** Tools field (array | "A, B" | null | ["all"]) → chip texts. */
export function toolList(tools) {
  const list = Array.isArray(tools) ? tools : typeof tools === 'string' ? tools.split(',') : [];
  const clean = list.map((t) => String(t).trim()).filter(Boolean);
  if (!clean.length || clean.some((t) => t === '*' || t.toLowerCase() === 'all')) return ['All tools'];
  return clean;
}

/** "cd /x && npm test | tail" → "npm test" — first command only, ≤ max chars. */
export function shortNow(now, max = 80) {
  let s = String(now ?? '').replace(/\s+/g, ' ').trim();
  s = s.replace(/^cd\s+\S+\s*&&\s*/, '');
  s = s.split(/\s*(?:\|\||&&|\||;)\s*/)[0].trim();
  if (s.length > max) s = `${s.slice(0, max - 1).trimEnd()}…`;
  return s;
}

/** Map unit → lead id in /api/architecture.leads (units without a lead → null). */
const UNIT_LEAD = { laneA: 'foreman', laneB: 'foreman-b', product: 'product', bob: 'bob', janitor: 'janitor', ux: 'ux' };
export const unitLead = (unitId) => UNIT_LEAD[unitId] || null;

/** { unit, layer } for a unit id in S.architecture, or null. */
export function findUnit(arch, id) {
  for (const layer of arch?.layers || []) {
    const unit = (layer.units || []).find((u) => u.id === id);
    if (unit) return { unit, layer };
  }
  return null;
}

const PANEL_TONE = { work: 'warn', quiet: 'idle', info: 'idle', ok: 'ok', bad: 'bad' };
/** Status → a word (always shown next to the dot) + tone — same words as the map (map-logic STATUS). */
export function statusWord(status) {
  const s = String(status ?? '').toLowerCase();
  const key = s === 'busy' ? 'working' : s;
  return { word: mapWord(key), tone: PANEL_TONE[mapTone(key)] || 'idle' };
}

/** One sentence: lead.what, else unit.improves, else the layer purpose. */
export function unitWhat(unit, lead, layer) {
  if (lead?.what) return lead.what;
  if (unit?.improves) return `Improves ${unit.improves}.`;
  return layer?.purpose || '';
}

const COUNT_LABELS = [['backlog', 'Backlog'], ['building', 'Building'], ['review', 'Review'], ['changes', 'Changes'], ['waiting', 'Waiting'], ['approved', 'Approved']];

/**
 * Facts for the unit kind: [{ label, value, card? }] (card = value is a T-id → linkified).
 * loop: cadence, current release, last run · lane: card + stage · queue: counts · ship: card, from, queue · intake: open tickets.
 */
export function unitFacts(unit, now = Date.now()) {
  if (!unit) return [];
  const out = [];
  const add = (label, value, card = false) => { if (value !== null && value !== undefined && value !== '') out.push({ label, value: String(value), card }); };
  switch (unit.kind) {
    case 'loop':
      add('Rhythm', unit.cadence);
      add('Current release', unit.release, true);
      if (Number.isFinite(unit.lastRun)) add('Last run', unit.lastRun > 0 ? agoText(now - unit.lastRun) : 'Not yet');
      break;
    case 'lane':
      add('Card', unit.card || 'None', !!unit.card);
      add('Stage', unit.stage);
      break;
    case 'queue':
      for (const [k, label] of COUNT_LABELS) add(label, unit.counts?.[k] ?? 0);
      break;
    case 'ship':
      add('Shipping', unit.card || 'Nothing', !!unit.card);
      add('From', unit.from);
      add('In queue', unit.queue ?? 0);
      break;
    case 'intake':
      if (Number.isFinite(unit.open)) add('Open tickets', unit.open);
      break;
    default:
      break;
  }
  return out;
}

export { cleanTitle };

/** Loop releases → [{ id, title, ago }] newest first, ≤ limit. */
export function releaseRows(releases, now = Date.now(), limit = 5) {
  return (releases || [])
    .map((r) => ({ id: r.id, title: cleanTitle(r.title), ts: Date.parse(r.at) || 0 }))
    .sort((a, b) => b.ts - a.ts)
    .slice(0, limit)
    .map((r) => ({ id: r.id, title: r.title, ago: r.ts ? agoText(now - r.ts) : '' }));
}

/** Who a lead talks to: comms from leadId, most messages first (ties: most recent), top `limit`. */
export function talksTo(comms, leadId, limit = 6) {
  if (!leadId) return [];
  return (comms || [])
    .filter((c) => c && c.from === leadId && c.to)
    .sort((a, b) => (b.count || 0) - (a.count || 0) || (b.lastTs || 0) - (a.lastTs || 0))
    .slice(0, limit)
    .map((c) => ({ to: c.to, name: friendlyName(c.to), count: c.count || 0, last: String(c.last ?? '').replace(/\s+/g, ' ').trim(), lastTs: c.lastTs || 0 }));
}

/** Job description → first sentence (big) + the rest (under "More"). */
export function splitJob(text) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  const m = s.match(/^(.+?[.!?])\s+(.+)$/);
  return m ? { first: m[1], rest: m[2] } : { first: s, rest: '' };
}

/** Last ≤ limit messages, newest first. */
export function lastMessages(messages, limit = 5) {
  return (messages || [])
    .filter((m) => m && m.text)
    .slice()
    .sort((a, b) => (b.ts || 0) - (a.ts || 0))
    .slice(0, limit);
}

/** Learnings (markdown bullets "- **agent** · text") → plain texts, newest (last written) first, ≤ limit. */
export function learningRows(learnings, limit = 5) {
  return (learnings || [])
    .map((l) => String(typeof l === 'string' ? l : l?.text ?? '')
      .replace(/^\s*-\s*/, '')
      .replace(/^\d{4}-\d{2}-\d{2}\s*·\s*/, '')
      .replace(/^\*\*[^*]+\*\*\s*·\s*/, '')
      .trim())
    .filter(Boolean)
    .reverse()
    .slice(0, limit);
}
