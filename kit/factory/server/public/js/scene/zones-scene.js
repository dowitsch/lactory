// R8c Floor "Pixel" view: the Factory map's three zones (🔁 loops · 📋 board · 🚚 road to live) as a pixel scene.
// createZoneScene(root, { onUnit }) → { update(arch, now, flash), resize(), setPaused(b, hidden), destroy(), createdAt }.
// Backdrop = inline SVG rects at fitScale (crisp); one DOM <button data-unit> per unit (same ids as the map, so a tap
// opens the same panel) with DOM plates (16 px); characters, crates and the truck are aria-hidden decoration.
// Slice B: update() diffs the previous snapshot (beats.js) and plays the beats on the freshly rendered DOM — crates
// and the truck glide by WAAPI transforms from their old spot to the new one, sparks / beacons / flashes / pulse rings
// live in a persistent aria-hidden fx layer, and every flash shows a DOM status badge (word + shape, 4 s) that also
// shows when still. Still = setPaused, document.hidden or prefers-reduced-motion: snapped states, no animations,
// no fx timers (only the badge's own 4 s dismissal). No rAF loop at all.
import { LAYOUTS, pickLayout, fitScale } from './layout.js';
import { spriteGrid, gridPaths, characterFor, SPRITE_W, SPRITE_H } from './sprites.js';
import { textPath, textWidth } from './pixel-font.js';
import { STAGES, zoneRects, unitRect, hitRect, padRect, padPoint, beltRect, stageIndex, homePoint, truckPoint, dockCratePoint, unitView, modelUnits, ringFill, conveyorPath, roadPath, pipePath, crewVisible } from './zones.js';
import { diffBeats, resumeDecision } from './beats.js';
import { mapModel } from '../../v2/js/map-logic.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const n2 = (v) => Math.round(v * 100) / 100;

const C = {
  floor: '#141821', edge: '#0a0c12', loops: '#1b2130', board: '#1a1f2b', road: '#181b22',
  tile: '#1d2330', wall: '#232a3a', trim: '#3a4560', trimHi: '#56627f', steel: '#3a4560', steelDk: '#262d3d',
  belt: '#4b4f5c', beltDk: '#2a2e38', roller: '#8a93a6', hazY: '#e0b43a', hazK: '#1a1a1a', wood: '#8a5a2b', woodDk: '#5e3b1b',
  screen: '#0f1a2a', glass: '#2c5274', lamp: '#ffcf5a', ok: '#4ade80', info: '#60a5fa', bad: '#f87171', paper: '#f4f1ea',
  asphalt: '#2a2d35', canvas: '#efe3c8',
};

/** Who stands in each room (sprites.js character keys). Kanban and Production have no one. */
const CREW = { janitor: 'janitor', ux: 'ux', perf: 'quality-auditor', product: 'product', bob: 'bob', laneA: 'foreman', laneB: 'foreman-b', ship: 'release-manager' };
const SIGN = { loops: 'LOOPS', board: 'BOARD', road: 'ROAD TO LIVE' };
const ZONE_OF = { janitor: 'loops', ux: 'loops', perf: 'loops', product: 'board', bob: 'board', kanban: 'board', laneA: 'board', laneB: 'board', ship: 'road', prod: 'road' };

// ---------------------------------------------------------------- backdrop (pure string)
function backdropSVG(L) {
  const out = [];
  const R = (x, y, w, h, f) => { if (w > 0 && h > 0) out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${f}"/>`); };
  const box = (r, fill, edge = C.edge) => { R(r.x, r.y, r.w, r.h, edge); R(r.x + 1, r.y + 1, r.w - 2, r.h - 2, fill); };
  const z = L.zones;
  R(0, 0, L.w, L.h, C.floor);
  const zr = zoneRects(L);
  for (const [k, r] of Object.entries(zr)) {
    box(r, C[k]);
    R(r.x + 1, r.y + 1, r.w - 2, 1, C.trim);
    out.push(`<path fill="${C.lamp}" d="${textPath(SIGN[k], { x: r.x + 4, y: r.y + 3 })}"/>`);
  }
  // pipe (loops → dock) and the road strip (dock ↔ production)
  for (const p of z.pipe) { R(p.x, p.y, p.w, p.h, C.steel); R(p.x, p.y, Math.min(p.w, 2), p.h, C.trimHi); }
  const rd = z.road;
  R(rd.x, rd.y, rd.w, rd.h, C.asphalt);
  if (rd.h > rd.w) for (let y = rd.y + 2; y < rd.y + rd.h - 3; y += 8) R(rd.x + rd.w / 2 - 1, y, 2, 4, C.hazY);
  else for (let x = rd.x + 2; x < rd.x + rd.w - 3; x += 10) R(x, rd.y + rd.h / 2 - 1, 5, 2, C.hazY);
  // rooms
  for (const id of Object.keys(z.units)) {
    const r = z.units[id];
    box(r, C.tile);
    R(r.x + 1, r.y + 1, r.w - 2, 5, C.wall);
    R(r.x + 1, r.y + 6, r.w - 2, 1, C.trim);
    props(id, r, R, box, L);
  }
  return `<svg class="zs-bd" viewBox="0 0 ${L.w} ${L.h}" preserveAspectRatio="none" shape-rendering="crispEdges" aria-hidden="true" focusable="false">${out.join('')}</svg>`;
}

function props(id, r, R, box, L) {
  const bx = r.x + r.w, by = r.y + r.h;
  if (id === 'janitor') { box({ x: bx - 16, y: by - 12, w: 10, h: 9 }, '#7d8597'); R(bx - 15, by - 13, 8, 1, '#a7afc0'); }
  if (id === 'ux') { // easel: legs + canvas with strokes
    const x = bx - 26, y = by - 30;
    R(x + 3, y + 16, 2, 14, C.woodDk); R(x + 15, y + 16, 2, 14, C.woodDk); R(x + 9, y + 18, 2, 12, C.wood);
    box({ x, y, w: 20, h: 18 }, C.canvas, C.woodDk);
    R(x + 3, y + 4, 8, 2, '#e94f8a'); R(x + 6, y + 8, 10, 2, '#4aa3ff'); R(x + 3, y + 12, 6, 2, '#3ddc84');
  }
  if (id === 'perf') { box({ x: bx - 24, y: by - 26, w: 18, h: 22 }, C.steel); R(bx - 21, by - 22, 12, 6, C.screen); R(bx - 19, by - 20, 3, 2, C.ok); }
  if (id === 'product' || id === 'bob') { // desk + monitor
    const w = Math.min(30, r.w - 26);
    R(bx - w - 4, by - 12, w, 3, C.wood); R(bx - w - 2, by - 9, 2, 7, C.woodDk); R(bx - 8, by - 9, 2, 7, C.woodDk);
    box({ x: bx - w + 2, y: by - 22, w: 14, h: 10 }, C.screen, '#7d8597'); R(bx - w + 4, by - 20, 6, 1, id === 'bob' ? C.ok : C.info);
  }
  if (id === 'kanban') { // shelf rack against the back wall
    const tall = r.h > r.w;
    const rack = tall ? { x: r.x + 4, y: r.y + 20, w: r.w - 8, h: r.h - 24 } : { x: r.x + r.w - 50, y: r.y + 8, w: 46, h: r.h - 10 };
    box(rack, C.woodDk, C.edge);
    for (let y = rack.y + rack.h - 4; y > rack.y + 2; y -= 12) R(rack.x + 1, y, rack.w - 2, 2, C.wood);
  }
  if (id === 'prod') { // server house: racks with status lights
    const n = 3;
    for (let i = 0; i < n; i++) {
      const x = r.x + 6 + i * 12;
      box({ x, y: by - 40, w: 10, h: 36 }, '#1f2430', '#7d8597');
      for (let y = by - 36; y < by - 8; y += 6) { R(x + 2, y, 6, 1, C.steelDk); R(x + 2, y + 2, 1, 1, (y + i) % 12 ? C.ok : C.info); }
    }
  }
  if (id === 'ship') { // loading door + hazard edge
    box({ x: r.x + 4, y: r.y + 10, w: 24, h: r.h - 14 }, C.steelDk, C.edge);
    for (let y = r.y + 14; y < by - 6; y += 4) R(r.x + 6, y, 20, 1, C.steel);
    for (let x = r.x + 1; x < bx - 1; x++) R(x, by - 3, 1, 2, Math.floor(x / 3) % 2 ? C.hazY : C.hazK);
  }
  const belt = beltRect(L, id);
  if (belt) {
    for (let i = 0; i < STAGES.length; i++) {
      const p = padRect(L, id, i);
      box(p, C.steel); R(p.x + 1, p.y + 1, p.w - 2, 1, C.trimHi); R(p.x + 1, p.y + p.h - 4, p.w - 2, 3, C.steelDk);
    }
    box(belt, C.belt);
    R(belt.x + 1, belt.y + belt.h - 4, belt.w - 2, 3, C.beltDk);
    for (let x = belt.x + 3; x < belt.x + belt.w - 2; x += 6) R(x, belt.y + belt.h - 3, 1, 1, C.roller);
  }
}

// ---------------------------------------------------------------- decoration (DOM strings)
const spriteCache = new Map();
function sprite(name, frame) {
  const k = `${name}:${frame}`;
  if (!spriteCache.has(k)) spriteCache.set(k, `<svg viewBox="0 0 ${SPRITE_W} ${SPRITE_H}" shape-rendering="crispEdges" aria-hidden="true" focusable="false">${gridPaths(spriteGrid(characterFor(name), frame))}</svg>`);
  return spriteCache.get(k);
}

const CRATE = ['kkkkkkkkkkkk', 'kwwwwwwwwwwk', 'kwddddddddwk', 'kwdwwwwwwdwk', 'kwdwwwwwwdwk', 'kwdwwwwwwdwk', 'kwdwwwwwwdwk', 'kwddddddddwk', 'kwwwwwwwwwwk', 'kkkkkkkkkkkk'];
function crateSVG({ stripe = false, letter = '' } = {}) {
  const pal = { k: '#0c0f16', w: '#c08a4a', d: '#8a5a2b' };
  const g = CRATE.map((row, y) => [...row].map((ch, x) => (stripe && (x + y) % 4 < 2 && ch === 'w' ? C.bad : pal[ch])));
  const st = letter ? `<path fill="#191523" d="${textPath(letter, { font: '3x5', x: 6 - Math.ceil(textWidth(letter, '3x5') / 2), y: 3 })}"/>` : '';
  return `<svg viewBox="0 0 12 10" shape-rendering="crispEdges" aria-hidden="true" focusable="false">${gridPaths(g)}${st}</svg>`;
}

// delivery truck (faces right; .is-flip mirrors it in the tall layout). Moved here from the retired v1 scene.
const TRUCK = [
  '....kkkkkkkkkkkkkkkkkkkkkkkk.............',
  '....kbbbbbbbbbbbbbbbbbbbbbbk.............',
  '....kbbbbbbbbbbbbbbbbbbbbbbk.kkkkkkk.....',
  '....kbbbbbbbbbbbbbbbbbbbbbbk.kccccck.....',
  '....kbbbbbbbbbbbbbbbbbbbbbbkkkgggccck....',
  '....kbbbbbbbbbbbbbbbbbbbbbbkkcgggccck....',
  '....kbbbbbbbbbbbbbbbbbbbbbbkkcgggcccck...',
  '....kbbbbbbbbbbbbbbbbbbbbbbkkccccccccck..',
  '....kBBBBBBBBBBBBBBBBBBBBBBkkcccccccccck.',
  '....kkkkkkkkkkkkkkkkkkkkkkkkkccccccccccyk',
  '.kkkkddddddddddddddddddddddddddddddddddk.',
  '.kddddkkkddddddddddddddddddddkkkdddddddk.',
  '..kkkkwwwkkkkkkkkkkkkkkkkkkkkwwwkkkkkkk..',
  '.....kwhwk..................kwhwk........',
  '......kkk....................kkk.........',
];
const TRUCK_PAL = { k: '#0c0f16', b: '#3a6ea5', B: '#2c557f', c: '#e2483d', g: '#9fe3ff', d: '#2b2f3a', w: '#4b4f5c', h: '#a7afc0', y: C.lamp };
let truckCache = '';
export function truckSVG() {
  if (!truckCache) {
    const g = TRUCK.map((r) => [...r].map((ch) => (ch === '.' ? null : TRUCK_PAL[ch])));
    truckCache = `<svg class="zs-truck-art" viewBox="0 0 ${TRUCK[0].length} ${TRUCK.length}" shape-rendering="crispEdges" aria-hidden="true" focusable="false">${gridPaths(g)}</svg>`;
  }
  return truckCache;
}

// ---------------------------------------------------------------- the scene
export function createZoneScene(root, { onUnit = () => {} } = {}) {
  let L = null;
  let px = 1;
  let arch = null;
  let now = Date.now();
  let sig = '';
  let paused = false;
  let viewHidden = false; // host says the view is hidden (not just the user pause): only then can updates be missed
  let prevSnap = null; // last { arch, flash } diffed (beats.js)
  let lastFlashTs = null; // null until the first update: the first paint never replays old flashes
  let stale = false; // set while still (view/tab hidden, paused): the first update after resuming only re-syncs
  const createdAt = Date.now();
  const anims = new Set();
  const timers = new Set();
  let badgeTimer = null;
  root.classList.add('zs-host');
  // persistent layers: the scene (rebuilt on change), the fx overlay and the status badge survive rebuilds
  root.innerHTML = '<div class="zs-scene"></div><div class="zs-fx-layer" aria-hidden="true"></div><div class="zs-badge" role="status" aria-live="polite" aria-atomic="true"></div>';
  const sceneEl = root.querySelector('.zs-scene');
  const fxEl = root.querySelector('.zs-fx-layer');
  const badgeEl = root.querySelector('.zs-badge');
  const mqReduce = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const still = () => paused || document.hidden || !!mqReduce?.matches;

  const at = (x, y, w, h) => `left:${n2(x * px)}px;top:${n2(y * px)}px;width:${n2(w * px)}px;height:${n2(h * px)}px`;
  const atR = (r) => at(r.x, r.y, r.w, r.h);

  function measure() {
    const w = root.clientWidth, h = root.clientHeight;
    if (!w || !h) return false;
    L = LAYOUTS[pickLayout(w, h)];
    const dpr = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;
    px = fitScale(L, w, h, dpr);
    return true;
  }

  function charHTML(name, p, { frame = 'stand', dim = false, flip = false } = {}) {
    return `<span class="zs-char${dim ? ' is-dim' : ''}${flip ? ' is-flip' : ''}" style="${at(p.x - SPRITE_W / 2, p.y - SPRITE_H, SPRITE_W, SPRITE_H)}">${sprite(name, frame)}</span>`;
  }
  const crateHTML = (x, y, o, data = '') => `<span class="zs-crate"${data} style="${at(x, y, 12, 10)}">${crateSVG(o)}</span>`;

  /** Plates stack (name / word) in narrow rooms; the bottom sub plate shows only where the room is tall enough. */
  const isStack = (r) => r.w * px < 180;
  const hasSub = (v, r) => !!v.plate.sub && r.h * px >= (isStack(r) ? 96 : 72);
  /** Stacked plate height (2 rows × 20 px + padding): the character must stay ≥ 70 % visible below it, else it is not drawn. */
  const STACK_PLATE_H = 44;
  const crewFits = (r, footY) => !isStack(r) || crewVisible(r, px, STACK_PLATE_H, { footY, spriteH: SPRITE_H }) >= 0.7;

  function decoHTML(c, v, raw) {
    const out = [];
    const r = unitRect(L, c.id);
    const lift = c.id !== 'ship' && hasSub(v, r) ? Math.ceil(24 / px) : 0; // keep crew + piles above the sub plate
    // room light: lit (lamp glow), dim (40 % wash when idle/away), ghost (dashed, planned)
    out.push(`<span class="zs-room${v.ghost ? ' is-ghost' : v.lit ? ' is-lit' : ' is-dim'}${v.shape === 'bad' ? ' is-bad' : ''}${c.tone === 'ok' ? ' is-ok' : ''}${c.id === 'ux' && v.lit ? ' is-pulse' : ''}" style="${atR(r)}"></span>`);
    const crew = CREW[c.id];
    if (c.id === 'laneA' || c.id === 'laneB') {
      const i = stageIndex(c.stage);
      if (i >= 0) {
        const pad = padRect(L, c.id, i);
        out.push(`<span class="zs-padlit${v.lit ? ' is-lit' : ''}" style="${atR(pad)}"></span>`);
        if (c.card) out.push(crateHTML(pad.x + pad.w - 15, pad.y + pad.h - 11, {}, ` data-crate="${esc(c.id)}"`));
      }
      if (v.pose !== 'away') out.push(charHTML(crew, homePoint(L, c.id, v.pose === 'stand' ? c.stage : null), { frame: v.pose === 'sit' ? 'sit' : v.lit ? 'work' : 'stand', dim: !v.lit }));
    } else if (crew && v.pose !== 'away') {
      const hp = homePoint(L, c.id);
      // cramped rooms (Product/Bob at 390 wide): the plate would hide most of the character, so it is not drawn
      if (crewFits(r, hp.y - lift)) out.push(charHTML(crew, { x: hp.x, y: hp.y - lift }, { frame: v.pose === 'sit' ? 'sit' : v.lit ? 'work' : 'stand', dim: !v.lit && v.shape !== 'bad' }));
    }
    const fill = c.id === 'janitor' ? ringFill(raw?.lastRun, now) : null;
    if (fill !== null) { // hourly clock ring
      out.push(`<span class="zs-ring" style="${at(r.x + r.w - 20, r.y + r.h - 32, 14, 14)}"><svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="6" class="zs-ring__bg"/><circle cx="8" cy="8" r="6" pathLength="60" stroke-dasharray="${fill} 60" class="zs-ring__fill" transform="rotate(-90 8 8)"/></svg></span>`);
    }
    if (c.id === 'kanban') { // backlog pile (max 6) — 'changes' crates striped with "!"
      const counts = raw?.counts || {};
      const backlog = Math.max(0, Number(counts.backlog) || 0);
      const changes = Math.max(0, Number(counts.changes) || 0);
      const n = Math.min(6, backlog + changes);
      const tall = r.h > r.w;
      const baseX = tall ? r.x + 6 : r.x + r.w - 46, baseY = r.y + r.h - 3 - lift;
      for (let k = 0; k < n; k++) out.push(crateHTML(baseX + (k % 3) * 13, baseY - 10 - Math.floor(k / 3) * 10, k < changes ? { stripe: true, letter: '!' } : {}));
      if (backlog + changes > 6) out.push(`<span class="zs-tag" style="left:${n2(baseX * px)}px;top:${n2((baseY - 20) * px - 22)}px">+${backlog + changes - 6}</span>`);
    }
    if (c.id === 'ship') { // truck at Production while a card ships, else at the dock; queued crates on the dock
      const t = truckPoint(L, !!c.card);
      out.push(`<span class="zs-truck${t.faceLeft ? ' is-flip' : ''}" data-truck style="${at(t.x, t.y, 41, 15)}">${truckSVG()}</span>`);
      if (c.card) out.push(crateHTML(t.x + (t.faceLeft ? 20 : 9), t.y - 9, { letter: c.badge === 'from UX loop' ? 'L' : 'B' }, ' data-cargo'));
      for (let k = 0; k < Math.min(4, c.queue || 0); k++) { const q = dockCratePoint(L, k); out.push(crateHTML(q.x, q.y)); }
    }
    return out.join('');
  }

  function plateHTML(c, v, r, hit) {
    const off = (x, y) => `left:${n2((x - hit.x) * px)}px;top:${n2((y - hit.y) * px)}px`;
    const stack = isStack(r);
    const p = v.plate;
    const lamp = `<span class="zs-lamp zs-lamp--${v.shape}${c.tone === 'ok' ? ' is-ok' : ''}"></span>`;
    // the card id never truncates (Shipper at 1180 with a panel open): id first, then the rest ellipsizes
    const idm = /^(T-\d+)\s*(.*)$/.exec(p.detail || '');
    const detail = !p.detail ? ''
      : idm ? `<span class="zs-plate__id mono">${esc(idm[1])}</span>${idm[2] ? `<span class="zs-plate__detail">${esc(idm[2])}</span>` : ''}`
        : `<span class="zs-plate__detail mono">${esc(p.detail)}</span>`;
    let html = `<span class="zs-plate${stack ? ' zs-plate--stack' : ''}" style="${off(r.x + 1, r.y + 1)};max-width:${n2((r.w - 2) * px)}px">`
      + (stack ? '' : lamp)
      + `<span class="zs-plate__row zs-plate__row--name"><span class="zs-plate__name">${esc(p.name)}</span></span>`
      + `<span class="zs-plate__row">${stack ? lamp : ''}<span class="zs-plate__word">${esc(p.word)}</span>${detail}</span></span>`;
    if (hasSub(v, r)) html += `<span class="zs-plate zs-plate--sub" style="${off(r.x + 1, r.y + r.h - 1)};max-width:${n2((r.w - 2) * px)}px">${esc(p.sub)}</span>`;
    const belt = beltRect(L, c.id);
    if (belt) {
      const cur = stageIndex(c.stage);
      STAGES.forEach((s, i) => {
        const pad = padRect(L, c.id, i);
        html += `<span class="zs-pad${i === cur ? ' is-on' : ''}" style="${off(pad.x, belt.y + belt.h + 1)};width:${n2(pad.w * px)}px">${s}</span>`;
      });
    }
    return html;
  }

  function html(model) {
    if (!model) return '<p class="zs-msg" role="status">Pixel view needs a newer console — try Map</p>';
    const rawUnits = new Map((arch.layers || []).flatMap((l) => l.units || []).map((u) => [u.id, u]));
    const units = modelUnits(model).filter((c) => unitRect(L, c.id));
    const views = new Map(units.map((c) => [c.id, unitView(c)]));
    const deco = units.map((c) => decoHTML(c, views.get(c.id), rawUnits.get(c.id))).join('');
    const sections = model.zones.map((z) => {
      const mine = units.filter((c) => ZONE_OF[c.id] === z.kind);
      const btns = mine.map((c) => {
        const r = unitRect(L, c.id);
        const hit = hitRect(L, c.id, px);
        return `<button type="button" class="zs-unit" data-unit="${esc(c.id)}" aria-label="${esc(views.get(c.id).aria)}" style="${atR(hit)}">${plateHTML(c, views.get(c.id), r, hit)}</button>`;
      }).join('');
      return `<section class="zs-zone" aria-label="${esc(z.label)}"><h2 class="zs-sr">${esc(z.icon)} ${esc(z.label)}</h2>${btns}</section>`;
    }).join('');
    return `<div class="zs zs--${L.name}" style="width:${n2(L.w * px)}px;height:${n2(L.h * px)}px">${backdropSVG(L)}<div class="zs-deco" aria-hidden="true">${deco}</div>${sections}</div>`;
  }

  function render() {
    if (!arch) return;
    if (!L && !measure()) return;
    const model = arch ? mapModel(arch, now) : null;
    const jan = (arch?.layers || []).flatMap((l) => l.units || []).find((u) => u.id === 'janitor');
    const kan = (arch?.layers || []).flatMap((l) => l.units || []).find((u) => u.id === 'kanban');
    const ring = ringFill(jan?.lastRun, now);
    const next = JSON.stringify([L.name, px, model, ring, kan?.counts || null]);
    if (next === sig) return;
    sig = next;
    const a = document.activeElement;
    const keep = root.contains(a) && a.dataset?.unit ? `[data-unit="${CSS.escape(a.dataset.unit)}"]` : null;
    sceneEl.innerHTML = html(model);
    fxEl.style.width = `${n2(L.w * px)}px`;
    fxEl.style.height = `${n2(L.h * px)}px`;
    if (keep) sceneEl.querySelector(keep)?.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- beats (Slice B)
  const track = (a) => { anims.add(a); a.onfinish = a.oncancel = () => anims.delete(a); };
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); };

  /** Glide el (already at its final spot = `end`) along art-px points: transform offsets, segment-length timing. */
  function glide(el, pts, end, ms) {
    if (!el || typeof el.animate !== 'function' || !pts || pts.length < 2) return;
    const segs = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
    const total = segs.reduce((s, d) => s + d, 0);
    if (!total) return;
    let acc = 0;
    const frames = pts.map((p, i) => {
      if (i) acc += segs[i - 1];
      return { offset: Math.min(1, acc / total), transform: `translate(${n2((p.x - end.x) * px)}px, ${n2((p.y - end.y) * px)}px)` };
    });
    track(el.animate(frames, { duration: ms, easing: 'ease-in-out' }));
  }

  /** A short-lived aria-hidden fx element over art rect r, removed after ms (≤ 4 s). Returns it (or null). */
  function fx(cls, r, ms, inner = '') {
    if (!r) return null;
    const el = document.createElement('span');
    el.className = `zs-fx ${cls}`;
    el.style.cssText = atR(r);
    el.innerHTML = inner;
    fxEl.append(el);
    later(() => el.remove(), ms);
    return el;
  }

  /** Where a flash lands: a lane's verify pad, else the unit's room (kanban, prod). */
  const flashRect = (unit) => (beltRect(L, unit) ? padRect(L, unit, 3) : unitRect(L, unit));

  function showBadge(b) {
    clearTimeout(badgeTimer);
    badgeEl.className = `zs-badge is-${b.tone === 'bad' ? 'bad' : 'ok'}`;
    badgeEl.innerHTML = `<span class="zs-badge__shape" aria-hidden="true"></span><span>${esc(b.text)}</span>`;
    badgeTimer = setTimeout(() => { badgeEl.className = 'zs-badge'; badgeEl.textContent = ''; }, 4000);
  }

  function play(b) {
    if (b.kind === 'flash-badge') { showBadge(b); return; }
    if (!L || still()) return;
    const q = (sel) => sceneEl.querySelector(sel);
    if (b.kind === 'crate-ride') {
      const pts = conveyorPath(L, b.unit);
      const to = padPoint(L, b.unit, b.to);
      if (!pts) return;
      if (to && (to.x !== pts.at(-1).x || to.y !== pts.at(-1).y)) pts.push(to);
      glide(q(`[data-crate="${CSS.escape(b.unit)}"]`), pts, pts.at(-1), 1800);
    } else if (b.kind === 'crate-slide') {
      const from = padPoint(L, b.unit, b.from), to = padPoint(L, b.unit, b.to);
      if (from && to) glide(q(`[data-crate="${CSS.escape(b.unit)}"]`), [from, to], to, 900);
    } else if (b.kind === 'truck-out' || b.kind === 'truck-back') {
      const pts = b.kind === 'truck-out' ? roadPath(L) : roadPath(L).reverse();
      const end = pts.at(-1);
      glide(q('[data-truck]'), pts, end, 2400);
      if (b.kind === 'truck-out') glide(q('[data-cargo]'), pts, end, 2400);
    } else if (b.kind === 'sparks') {
      fx('zs-fx--sparks', flashRect(b.unit), 4000, `<b class="zs-fx__beacon"></b>${'<i></i>'.repeat(6)}`);
    } else if (b.kind === 'flash-ok') {
      fx('zs-fx--ok', flashRect(b.unit), 600);
    } else if (b.kind === 'pipe-drop') { // new loop release: a crate (stencil L) drops down the pipe to the dock, ~1.5 s
      const pts = pipePath(L, b.unit);
      if (!pts) return;
      const end = pts.at(-1);
      glide(fx('zs-fx--drop', { x: end.x - 6, y: end.y - 5, w: 12, h: 10 }, 1600, crateSVG({ letter: 'L' })), pts, end, 1500);
    } else if (b.kind === 'loop-pulse') {
      const r = unitRect(L, b.unit);
      if (r) fx('zs-fx--pulse', { x: r.x + r.w / 2 - 14, y: r.y + r.h / 2 - 10, w: 28, h: 28 }, 1200);
    }
  }

  /** Go still: every glide jumps to its end (the DOM already shows the final state), fx and their timers go. */
  function stopMotion() {
    for (const a of [...anims]) a.cancel();
    anims.clear();
    for (const t of timers) clearTimeout(t);
    timers.clear();
    fxEl.innerHTML = '';
  }
  function syncStill() {
    const s = still();
    root.classList.toggle('is-still', s);
    // Only a hidden view/tab can miss updates; a user pause or reduced motion keeps prevSnap current via update().
    if (s) { stopMotion(); if (viewHidden || document.hidden) stale = true; }
  }

  const onClick = (e) => {
    const b = e.target.closest('[data-unit]');
    if (b && root.contains(b)) onUnit(b.dataset.unit, b);
  };
  root.addEventListener('click', onClick);

  let ro = null;
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(() => api.resize()); // a hidden stage has no size: measure() skips it
    ro.observe(root);
  }
  const onVis = () => syncStill();
  document.addEventListener('visibilitychange', onVis);
  mqReduce?.addEventListener?.('change', onVis);
  syncStill();

  const api = {
    /** Scene creation time (ms): floor.js passes it to latestFlash as bootTs. */
    createdAt,
    /**
     * New /api/state.architecture (+ the state's clock + latest flash { ts, kind } | null). Rebuilds the DOM only
     * when what it shows changed, then plays the beats against the previous snapshot.
     */
    update(nextArch, nextNow = Date.now(), flash = null) {
      arch = nextArch || null;
      now = nextNow;
      const snap = { arch, flash: flash || null };
      // Coming back from still (e.g. Map → Pixel): re-sync silently, never replay what happened while away.
      // An update while still keeps prevSnap current, so only a gap without updates (view hidden) needs the re-sync.
      const s = still();
      const d = resumeDecision({ stale, still: s });
      stale = d.stale;
      const beats = d.resync ? [] : diffBeats(prevSnap, snap, { still: s, created: createdAt, lastFlashTs });
      prevSnap = snap;
      if (flash && Number.isFinite(flash.ts)) lastFlashTs = Math.max(lastFlashTs ?? 0, flash.ts);
      else if (lastFlashTs === null) lastFlashTs = 0;
      if (!arch) { sig = ''; sceneEl.innerHTML = '<p class="zs-msg" role="status">Pixel view needs a newer console — try Map</p>'; }
      else render();
      for (const b of beats) play(b);
    },
    resize() {
      const name = L?.name, old = px;
      if (!measure()) return;
      if (L.name !== name || px !== old) { stopMotion(); render(); }
    },
    /** Host pause (view/tab hidden or the toolbar's "Pause animations"): snap to still, no motion. */
    setPaused(b, hidden = false) { paused = !!b; viewHidden = !!hidden; syncStill(); },
    destroy() {
      stopMotion();
      clearTimeout(badgeTimer);
      root.removeEventListener('click', onClick);
      document.removeEventListener('visibilitychange', onVis);
      mqReduce?.removeEventListener?.('change', onVis);
      ro?.disconnect();
      root.classList.remove('zs-host', 'is-still');
      root.innerHTML = '';
    },
  };
  return api;
}
