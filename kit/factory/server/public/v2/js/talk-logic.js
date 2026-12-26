// Console v2 R8b — Conversations graph ("Who briefed whom"): pure helpers. No DOM.
// Data: GET /api/architecture?hours=24 → { leads:[{id,label}], agents:[{id}], comms:[{from,to,count,last,lastTs}] }.
import { friendlyName } from './arch-logic.js';
import { agoText } from './logic.js';

/** Leads that run continuous loops (drawn in the loop tone); everyone else is board work. */
export const LOOP_LEADS = new Set(['ux', 'janitor']);

const EMPTY = Object.freeze({ leads: [], agents: [], links: [], max: 0, total: 0 });
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Line width in px for a link: 2 … 10, square-root scaled, rounded to .5. */
export function linkWidth(count, max) {
  if (!(max > 0) || !(count > 0)) return 2;
  return Math.round((2 + 8 * Math.sqrt(Math.min(count, max) / max)) * 2) / 2;
}

/** Short node label: trailing " junior" → " · jr", "engineer" → "eng." (full name stays in title / aria-label). */
export function shortName(name) {
  return clean(name).replace(/ junior$/i, ' · jr').replace(/\bengineer\b/gi, 'eng.');
}

/** Display name of a lead: its label from the data, else the friendly name. */
export function leadName(data, id) {
  const lead = (data?.leads || []).find((l) => l && l.id === id);
  return clean(lead?.label) || friendlyName(id);
}

const toneOf = (leadId) => (LOOP_LEADS.has(leadId) ? 'loop' : 'board');

/**
 * Graph model: lead column, agent column (each sorted by total briefs desc), links with line widths.
 * Leads that appear only in comms (not in data.leads) still get a node. Missing/empty data → empty model.
 */
export function talkModel(data, now = Date.now()) {
  const comms = (Array.isArray(data?.comms) ? data.comms : [])
    .filter((c) => c && c.from && c.to && Number(c.count) > 0);
  if (!comms.length) return { ...EMPTY, leads: [], agents: [], links: [] };
  const max = Math.max(...comms.map((c) => Number(c.count)));
  const leadTotals = new Map();
  const agentTotals = new Map();
  let total = 0;
  for (const c of comms) {
    const n = Number(c.count);
    total += n;
    leadTotals.set(c.from, (leadTotals.get(c.from) || 0) + n);
    agentTotals.set(c.to, (agentTotals.get(c.to) || 0) + n);
  }
  const byTotal = (a, b) => b.total - a.total || a.name.localeCompare(b.name);
  const leads = [...leadTotals].map(([id, t]) => ({ id, name: leadName(data, id), total: t, tone: toneOf(id) })).sort(byTotal);
  const agents = [...agentTotals].map(([id, t]) => ({ id, name: friendlyName(id), total: t })).sort(byTotal);
  const links = comms
    .map((c) => {
      const count = Number(c.count);
      const lastTs = Number(c.lastTs) || 0;
      return {
        from: c.from, to: c.to, count,
        fromName: leadName(data, c.from), toName: friendlyName(c.to),
        last: clean(c.last), lastTs, ago: lastTs ? agoText(now - lastTs) : '',
        width: linkWidth(count, max), tone: toneOf(c.from),
      };
    })
    .sort((a, b) => b.count - a.count || b.lastTs - a.lastTs);
  return { leads, agents, links, max, total };
}

/** Links touching nodeId (as sender or receiver); null/empty id → all links. */
export function filterLinks(links, nodeId) {
  const all = Array.isArray(links) ? links : [];
  if (!nodeId) return all;
  return all.filter((l) => l.from === nodeId || l.to === nodeId);
}

/** Ids of nodes linked to nodeId (including itself). */
export function linkedNodes(links, nodeId) {
  const s = new Set(nodeId ? [nodeId] : []);
  for (const l of filterLinks(links, nodeId)) { s.add(l.from); s.add(l.to); }
  return s;
}

/** Pair id `${from}→${to}` → its names and the current link (null when no briefs in the window). */
export function pairInfo(data, pairId, now = Date.now()) {
  const [from = '', to = ''] = String(pairId ?? '').split('→');
  const link = talkModel(data, now).links.find((l) => l.from === from && l.to === to) || null;
  return { from, to, fromName: leadName(data, from), toName: friendlyName(to), link };
}

/** Header sentence for the Talk view. */
export function talkStatus(model, hours = 24) {
  if (!model?.links?.length) return `Quiet · ${hours} h`;
  const n = model.links.length;
  return `${n} link${n === 1 ? '' : 's'} · ${model.total} brief${model.total === 1 ? '' : 's'} · ${hours} h`;
}
