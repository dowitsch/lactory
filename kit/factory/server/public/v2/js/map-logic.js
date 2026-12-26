// Console v2 R8a — Factory map: pure helpers over /api/state.architecture (factory/lib/layers.mjs). No DOM;
// node:test imports this (factory/test/v2-map.test.mjs). map.js renders the model built here.
import { agoText } from './logic.js';

/** Status → visible word (status is never colour-only) and tone (CSS class suffix). */
const STATUS = {
  working: ['Working', 'work'],
  idle: ['Idle', 'quiet'],
  paused: ['Paused', 'quiet'],
  queued: ['Queued', 'info'],
  planned: ['Planned', 'quiet'],
  off: ['Off', 'quiet'],
  live: ['Live', 'ok'],
  'on-demand': ['On demand', 'info'],
  failed: ['Failed', 'bad'],
  error: ['Error', 'bad'],
  down: ['Down', 'bad'],
};

export function statusWord(status) {
  if (STATUS[status]) return STATUS[status][0];
  const s = String(status ?? '').trim();
  return s ? s[0].toUpperCase() + s.slice(1).replace(/-/g, ' ') : 'Unknown';
}
export function statusTone(status) {
  return STATUS[status]?.[1] || 'quiet';
}

const CMDS = new Set(['make', 'git', 'node', 'npm', 'curl', 'cat', 'grep', 'sed', 'ls', 'jq', 'docker', 'php', 'bash', 'cd']);
const NOW_MAX = 48;

/**
 * A unit's raw "now" (may be a shell command) → { text, cmd } for one calm line, or null when empty.
 * Strips leading `cd <path> &&`, cuts at the first |, && or ;, truncates to 48 chars; cmd = first word is a known command.
 */
export function nowText(raw) {
  let s = String(raw ?? '').trim();
  while (/^cd\s+\S+\s*&&/.test(s)) s = s.replace(/^cd\s+\S+\s*&&\s*/, '');
  const cut = ['|', '&&', ';'].map((t) => s.indexOf(t)).filter((i) => i >= 0);
  if (cut.length) s = s.slice(0, Math.min(...cut));
  s = s.trim();
  if (!s) return null;
  if (s.length > NOW_MAX) s = `${s.slice(0, NOW_MAX - 1).trimEnd()}…`;
  return { text: s, cmd: CMDS.has(s.split(/\s+/)[0]) };
}

/** Release title without its leading emoji and "UX:" prefix. */
export function cleanTitle(title) {
  return String(title ?? '').replace(/^[^\p{L}\p{N}]+/u, '').replace(/^UX:\s*/i, '').trim();
}

/** Latest release of a loop → "T-292 Console v2 R7c · 2 h ago" (null when it has none). */
export function releaseText(releases, now = Date.now()) {
  const list = (releases || []).filter((r) => r && r.id);
  if (!list.length) return null;
  const t = (r) => { const v = Date.parse(r.at); return Number.isFinite(v) ? v : -Infinity; };
  const r = list.reduce((a, b) => (t(b) > t(a) ? b : a));
  const title = cleanTitle(r.title);
  const at = t(r);
  return `${r.id}${title ? ` ${title}` : ''}${Number.isFinite(at) ? ` · ${agoText(now - at)}` : ''}`;
}

/** "Lane A (foreman)" → { name: 'Lane A', role: 'foreman' } */
function splitLabel(label, fallback) {
  const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(String(label ?? ''));
  return m ? { name: m[1] || fallback, role: m[2] } : { name: String(label || fallback), role: '' };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const KANBAN_KEYS = ['backlog', 'building', 'review', 'changes', 'waiting', 'approved'];
const CORE_CHIPS = new Set(['backlog', 'building', 'review', 'waiting']);

function base(u, status = u.status) {
  const { name, role } = splitLabel(u.label, u.id);
  return { id: u.id, name, role, status, word: statusWord(status), tone: statusTone(status) };
}

function loopCard(u, now) {
  const c = base(u);
  c.cadence = u.cadence || '';
  c.now = u.status === 'planned' ? null : nowText(u.now);
  c.ghost = u.status === 'planned';
  c.release = releaseText(u.releases, now);
  c.lastRun = c.release || !Number.isFinite(u.lastRun) ? null : u.lastRun > 0 ? agoText(now - u.lastRun) : 'not yet';
  return c;
}

function kanbanCard(u) {
  const c = base(u);
  const counts = u.counts || {};
  c.chips = KANBAN_KEYS.map((k) => ({ key: k, n: Number(counts[k]) || 0 })).filter((x) => CORE_CHIPS.has(x.key) || x.n > 0);
  c.empty = c.chips.every((x) => x.n === 0);
  return c;
}

function laneCard(u) {
  const c = base(u);
  c.card = u.card || null;
  c.stage = u.stage && u.stage !== 'idle' ? u.stage : '';
  c.now = nowText(u.now);
  return c;
}

function intakeCard(u) {
  const c = base(u);
  if (u.id === 'bob' || 'open' in u) {
    const n = Number(u.open) || 0;
    c.line = n ? plural(n, 'open ticket', 'open tickets') : 'No open tickets';
  }
  c.now = nowText(u.now);
  return c;
}

function shipCard(u) {
  const queue = Number(u.queue) || 0;
  // the shipper process can report "working" while it waits: without a card the map says what it does (idle/queued)
  const status = u.card ? (u.status || 'working') : queue ? 'queued' : 'idle';
  const c = base(u, status);
  c.card = u.card || null;
  c.line = u.card ? `Shipping ${u.card}` : 'Idle — nothing to ship';
  c.badge = u.card ? (u.from === 'loop' ? 'from UX loop' : u.from === 'board' ? 'board card' : null) : null;
  c.queue = queue;
  return c;
}

/** Header sentence: "2 working · 1 shipping · 1 queued" (or "All quiet"). Queued ships count (the shipper plate shows them). */
export function mapStatus(arch) {
  const units = (arch?.layers || []).flatMap((l) => l.units || []);
  const working = units.filter((u) => u.status === 'working' && u.kind !== 'ship').length;
  const shipping = units.filter((u) => u.kind === 'ship' && u.card).length;
  const queued = units.filter((u) => u.kind === 'ship').reduce((n, u) => n + Math.max(0, Number(u.queue) || 0), 0);
  const parts = [];
  if (working) parts.push(`${working} working`);
  if (shipping) parts.push(`${shipping} shipping`);
  if (queued) parts.push(`${queued} queued`);
  return parts.length ? parts.join(' · ') : 'All quiet';
}

/**
 * architecture → { status, zones: [loops, board, road] } for map.js, or null when the console is too old to send it.
 * loops.cards · board.intake/kanban/lanes · road.ship/prod — every card carries id, name, role, status, word, tone.
 */
export function mapModel(arch, now = Date.now()) {
  if (!arch || !Array.isArray(arch.layers) || !arch.layers.length) return null;
  const layer = (id) => arch.layers.find((l) => l.id === id) || { id, units: [] };
  const head = (l, icon, label) => ({ id: l.id, icon: l.icon || icon, label: l.label || label, purpose: l.purpose || '' });
  const units = (l) => l.units || [];

  const L = layer('loops');
  const B = layer('board');
  const R = layer('shared');
  const bu = units(B);
  const ru = units(R);
  const kan = bu.find((u) => u.kind === 'queue' || u.id === 'kanban');
  const ship = ru.find((u) => u.kind === 'ship' || u.id === 'ship');
  const prod = ru.find((u) => u.kind === 'prod' || u.id === 'prod');

  return {
    status: mapStatus(arch),
    zones: [
      { ...head(L, '🔁', 'Continuous loops'), kind: 'loops', cards: units(L).map((u) => loopCard(u, now)) },
      {
        ...head(B, '📋', 'Board work'), kind: 'board',
        intake: bu.filter((u) => u.kind === 'intake').map(intakeCard),
        kanban: kan ? kanbanCard(kan) : null,
        lanes: bu.filter((u) => u.kind === 'lane').map(laneCard),
      },
      {
        ...head(R, '🚚', 'Road to live'), kind: 'road',
        ship: ship ? shipCard(ship) : null,
        prod: prod ? base(prod) : null,
      },
    ],
  };
}
