// R8c Floor "Pixel" view, three zones (docs/ux/floor-storyboard.md). Pure module (no DOM): unit rects, hit
// rects, stage pads, truck spots and the per-unit view (lamp, pose, plate words, aria sentence) built from a
// mapModel card (v2/js/map-logic.js). zones-scene.js draws it; factory/test/scene-zones.test.mjs pins it.
import { LAYOUTS } from './layout.js';

export const STAGES = ['spec', 'plan', 'build', 'verify', 'review'];
export const UNIT_IDS = ['janitor', 'ux', 'perf', 'product', 'bob', 'kanban', 'laneA', 'laneB', 'ship', 'prod'];
export const MIN_TAP = 44; // screen px

const resolve = (layout) => (typeof layout === 'string' ? LAYOUTS[layout] : layout);
const Z = (layout) => resolve(layout).zones;
const copy = (r) => (r ? { x: r.x, y: r.y, w: r.w, h: r.h } : null);

/** { loops, board, road } zone rects (art px). */
export function zoneRects(layout) {
  const z = Z(layout).zones;
  return { loops: copy(z.loops), board: copy(z.board), road: copy(z.road) };
}

/** A unit's room rect, or null for an id the floor has no room for. */
export function unitRect(layout, id) {
  return copy(Z(layout).units[id]);
}

/**
 * Tap rect for a unit at scale px (screen px per art px): the room rect, grown around its centre until it is at
 * least 44 screen px and the layout's minHit art px on each side, kept inside the layout.
 */
export function hitRect(layout, id, px = 1) {
  const L = resolve(layout);
  const r = unitRect(L, id);
  if (!r) return null;
  const min = Math.max(L.zones.minHit, Math.ceil(MIN_TAP / Math.max(px, 0.01)));
  const grow = (pos, size, max) => {
    if (size >= min) return [pos, size];
    const s = Math.min(min, max);
    const p = Math.min(Math.max(0, pos - (s - size) / 2), max - s);
    return [p, s];
  };
  const [x, w] = grow(r.x, r.w, L.w);
  const [y, h] = grow(r.y, r.h, L.h);
  return { x, y, w, h };
}

/** Pad index for a pipeline stage (approve/retro → review, intake → spec); -1 when idle/unknown. */
export function stageIndex(stage) {
  const s = String(stage || '').toLowerCase();
  if (STAGES.includes(s)) return STAGES.indexOf(s);
  if (s === 'intake') return 0;
  if (s === 'approve' || s === 'retro' || s === 'ship') return 4;
  return -1;
}

/** Belt rect of a lane. */
export function beltRect(layout, lane) {
  return copy(Z(layout).belts[lane]);
}

/** Stage pad i (0–4) of a lane: it sits on the belt. */
export function padRect(layout, lane, i) {
  const z = Z(layout);
  const belt = z.belts[lane];
  if (!belt || i < 0 || i >= STAGES.length) return null;
  return { x: z.pads.x0 + z.pads.step * i, y: belt.y - z.pads.h - 2, w: z.pads.w, h: z.pads.h };
}

/** Bottom centre of the pad for a lane's stage (where its crate sits), or null when the stage has no pad. */
export function padPoint(layout, lane, stage) {
  const r = padRect(layout, lane, stageIndex(stage));
  return r ? { x: r.x + r.w / 2, y: r.y + r.h } : null;
}

/** Feet point of a unit's character: in front of its room's bottom-left. Lanes: at the current pad (or pad 1). */
export function homePoint(layout, id, stage = null) {
  const z = Z(layout);
  if (z.belts[id]) {
    const r = padRect(layout, id, Math.max(0, stageIndex(stage)));
    return { x: r.x + 8, y: r.y + r.h };
  }
  if (id === 'ship') return { ...z.dock.crew };
  const r = z.units[id];
  return r ? { x: r.x + 14, y: r.y + r.h - 3 } : null;
}

/** Top-left of the queued-crate stack on the dock (2 columns, up to 4 crates). */
export function dockCratePoint(layout, k) {
  const c = Z(layout).dock.crates;
  return { x: c.x + (k % 2) * 13, y: c.y - Math.floor(k / 2) * 10 };
}

/** Truck top-left: at Production while a card ships, else at the dock. */
export function truckPoint(layout, shipping) {
  const t = Z(layout).truck;
  return { ...(shipping ? t.prod : t.dock), faceLeft: !!t.faceLeft, at: shipping ? 'prod' : 'dock' };
}

/**
 * Slice B crate ride: points (crate bottom-centre, art px) from the Kanban shelf to the lane's first pad (spec).
 * Leaves the shelf at belt height (clamped inside the Kanban room), turns onto the belt when the shelf sits
 * above/below it, then runs along the belt. null for a lane without a belt.
 */
export function conveyorPath(layout, lane) {
  const z = Z(layout);
  const belt = z.belts[lane];
  const k = z.units.kanban;
  const end = padPoint(layout, lane, 'spec');
  if (!belt || !k || !end) return null;
  const y = end.y;
  const start = { x: k.x + k.w / 2, y: Math.min(Math.max(y, k.y + 12), k.y + k.h - 2) };
  const pts = [start];
  if (start.y !== y) pts.push({ x: start.x, y });
  pts.push(end);
  return pts;
}

/**
 * Slice B truck run: truck top-left points (art px) from the dock spot to the Production spot, along the road:
 * a vertical road → across, then up/down the road; a horizontal road → onto the road, along it, off it.
 */
export function roadPath(layout) {
  const z = Z(layout);
  const a = truckPoint(layout, false), b = truckPoint(layout, true);
  const p = (q) => ({ x: q.x, y: q.y });
  const rd = z.road;
  if (rd.h > rd.w) return [p(a), { x: b.x, y: a.y }, p(b)];
  const y = rd.y + rd.h / 2 - 8; // truck is 15 art px tall: ride the middle of the road
  return [p(a), { x: a.x, y }, { x: b.x, y }, p(b)];
}

/**
 * Slice B pipe drop: crate centre points (art px) from a loop's room down the loop pipe to the dock's first crate
 * spot. Room centre → elbow onto the pipe's entrance → along each pipe rect's centre line (turning where it meets
 * the next rect) → across, then down onto the dock. Axis-aligned legs only. null for a unit outside the loops zone.
 */
export function pipePath(layout, loopId) {
  const z = Z(layout);
  const r = z.units[loopId];
  const loops = z.zones.loops;
  const pipe = z.pipe || [];
  if (!r || !pipe.length || !(r.x >= loops.x && r.y >= loops.y && r.x + r.w <= loops.x + loops.w && r.y + r.h <= loops.y + loops.h)) return null;
  const horiz = (p) => p.w >= p.h;
  const cx = (p) => p.x + p.w / 2, cy = (p) => p.y + p.h / 2;
  const pts = [{ x: r.x + r.w / 2, y: r.y + r.h / 2 }];
  const push = (q) => { const l = pts.at(-1); if (l.x !== q.x || l.y !== q.y) pts.push(q); };
  const p0 = pipe[0];
  const entry = horiz(p0) ? { x: p0.x, y: cy(p0) } : { x: cx(p0), y: p0.y };
  push({ x: pts[0].x, y: entry.y }); // down (or up) to the pipe's level first, then across into it
  push(entry);
  pipe.forEach((p, i) => {
    const n = pipe[i + 1];
    if (n) push(horiz(p) ? { x: cx(n), y: cy(p) } : { x: cx(p), y: cy(n) });
    else push(horiz(p) ? { x: p.x + p.w, y: cy(p) } : { x: cx(p), y: p.y + p.h });
  });
  const c = dockCratePoint(layout, 0);
  const end = { x: c.x + 6, y: c.y + 5 }; // crate is 12 × 10 art px
  push({ x: end.x, y: pts.at(-1).y }); // across the top of the dock, then drop onto the crate spot
  push(end);
  return pts;
}

/**
 * Share (0–1) of a room's character not hidden behind its top plate: feet at footY (art px), sprite spriteH art px
 * tall, plate from the room's top inner edge, plateH screen px tall, at scale px. The scene skips the character
 * below 0.7 (Product/Bob at 390 wide), so it is either clearly visible or intentionally not drawn.
 */
export function crewVisible(r, px, plateH, { footY = r.y + r.h - 3, spriteH = 24 } = {}) {
  const top = (footY - spriteH) * px, foot = footY * px;
  const plateBottom = (r.y + 1) * px + plateH;
  return Math.max(0, Math.min(1, (foot - Math.max(top, plateBottom)) / (spriteH * px)));
}

const LIT = new Set(['working', 'live', 'on-demand']);
const AWAY = new Set(['off', 'paused', 'planned']);
const BAD = new Set(['failed', 'error', 'down']);

function details(c) {
  if (c.id === 'laneA' || c.id === 'laneB' || 'stage' in c) {
    const t = c.card && c.stage ? `${c.card} at ${c.stage}` : c.card || (c.stage ? `at ${c.stage}` : '');
    return { aria: t ? [t] : [], detail: c.card || c.stage ? [c.card, c.stage].filter(Boolean).join(' · ') : '', sub: '' };
  }
  if (c.id === 'ship' || 'queue' in c) {
    const queued = c.queue > 0 ? `${c.queue} queued` : '';
    return { aria: [c.badge, queued].filter(Boolean), detail: c.card || '', sub: [c.badge, queued && `+${queued}`].filter(Boolean).join(' · ') };
  }
  if (Array.isArray(c.chips)) {
    const on = c.chips.filter((x) => x.n > 0).map((x) => `${x.n} ${x.key}`);
    return { aria: on.length ? on : ['board empty'], detail: '', sub: on.length ? on.slice(0, 2).join(' · ') : 'Board empty' };
  }
  if (c.line) return { aria: [c.line], detail: '', sub: c.line };
  if (c.ghost) return { aria: [], detail: '', sub: '' };
  const last = c.release ? `last release ${c.release}` : c.lastRun ? `last run ${c.lastRun}` : '';
  return { aria: last ? [last] : [], detail: '', sub: last ? last[0].toUpperCase() + last.slice(1) : '' };
}

/**
 * mapModel card → what the Pixel floor shows for it. Status is never colour-only: word + lamp shape
 * (on = filled, off = hollow, plan = dashed, bad = diamond beacon).
 * { id, lit, pose: stand|sit|away, shape, ghost, plate: { name, word, detail, sub }, aria }
 */
/** Janitor clock ring: minutes since the last run, clamped 0–60 (hourly cadence); null when it never ran. */
export function ringFill(lastRun, now) {
  if (!Number.isFinite(lastRun) || lastRun <= 0) return null;
  return Math.max(0, Math.min(60, Math.round((now - lastRun) / 60_000)));
}

export function unitView(c) {
  const status = c.status;
  const shipping = c.id === 'ship' && !!c.card;
  const lit = shipping || LIT.has(status);
  const bad = BAD.has(status);
  const pose = lit || bad ? 'stand' : AWAY.has(status) ? 'away' : 'sit';
  const shape = bad ? 'bad' : status === 'planned' ? 'plan' : lit ? 'on' : 'off';
  const word = shipping ? 'Shipping' : c.word;
  const d = details(c);
  const head = shipping ? `${word} ${c.card}` : word;
  const aria = `${[c.name, head, ...d.aria].join(', ')}. Open details.`;
  return { id: c.id, lit, pose, shape, ghost: status === 'planned', plate: { name: c.name, word, detail: d.detail, sub: d.sub }, aria };
}

/** mapModel → flat list of its unit cards (loops, intake, kanban, lanes, ship, prod). */
export function modelUnits(model) {
  if (!model) return [];
  const [loops, board, road] = model.zones;
  return [...loops.cards, ...board.intake, board.kanban, ...board.lanes, road.ship, road.prod].filter(Boolean);
}
