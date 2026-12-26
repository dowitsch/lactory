// Scene geometry. Pure module (no DOM): stations, belts, walk paths, home stations.
// Coordinates are art pixels; a point {x, y} is a character's FEET (bottom centre).

export const LINE = ['intake', 'spec', 'plan', 'build', 'verify', 'review', 'approve', 'ship'];
export const STATION_KEYS = [...LINE, 'retro', 'booth', 'desk', 'bench', 'break', 'studio'];

const HOME = {
  'ux-critic': 'intake',
  'product-owner': 'spec',
  'requirements-engineer': 'spec',
  architect: 'plan',
  'laravel-engineer': 'build',
  'laravel-engineer-junior': 'build',
  'vue-engineer': 'build',
  'vue-engineer-junior': 'build',
  'ui-designer': 'build',
  'ux-qa': 'verify',
  'tv-engineer': 'build',
  'floorplan-engineer': 'build',
  'test-engineer': 'verify',
  'browser-qa': 'verify',
  'code-reviewer': 'review',
  'security-auditor': 'review',
  'quality-auditor': 'review',
  'release-manager': 'ship',
  'devops-engineer': 'ship',
  'homelab-engineer': 'ship',
  'retro-coach': 'retro',
  foreman: 'booth',
  'foreman-b': 'booth',
  product: 'desk',
  quick: 'bench',
  ux: 'studio',
  bob: 'desk',
  janitor: 'floor',
  you: 'approve',
};

/** Home station of an agent/lane; unknown names are visitors ('visitor'). */
export function homeStation(name) {
  return HOME[String(name || '').toLowerCase()] || 'visitor';
}

/** Station a visitor walks to for the current pipeline stage. */
export function stageStation(stage) {
  if (stage === 'approve') return 'review';
  if (stage === 'retro') return 'retro';
  return LINE.includes(stage) ? stage : 'build';
}

// Slot offsets around a station's work spot (front row, then second row).
const SLOTS = [[0, 0], [-17, 0], [17, 0], [-9, 15], [9, 15], [-26, 15]];

export const LAYOUTS = {
  wide: {
    name: 'wide', w: 480, h: 270,
    belts: [{ x: 40, y: 118, w: 392, h: 12 }],
    walls: { y: 0, h: 118 },
    stations: {
      intake: { x: 66, y: 158, machineY: 76, row: 0 },
      spec: { x: 112, y: 158, machineY: 76, row: 0 },
      plan: { x: 158, y: 158, machineY: 76, row: 0 },
      build: { x: 218, y: 158, machineY: 76, row: 0, wide: true },
      verify: { x: 278, y: 158, machineY: 76, row: 0 },
      review: { x: 326, y: 158, machineY: 76, row: 0 },
      approve: { x: 368, y: 158, machineY: 76, row: 0, booth: true },
      ship: { x: 414, y: 158, machineY: 76, row: 0 },
    },
    posts: { booth: [{ x: 226, y: 58 }, { x: 254, y: 58 }], desk: { x: 22, y: 172 }, bench: { x: 262, y: 236 }, retro: { x: 196, y: 226 } },
    booth: { x: 196, y: 8, w: 88, h: 54 },
    truck: { x: 436, y: 102 },
    deskArea: { x: 2, y: 132, w: 40, h: 44 },
    benchArea: { x: 236, y: 206, w: 52, h: 30 },
    breakRoom: { x: 4, y: 194, w: 212, h: 74, couch: { x: 14, y: 200, w: 70 } },
    dock: { x: 386, y: 194, w: 92, h: 74 },
    studio: { x: 292, y: 194, w: 90, h: 72 }, // 🎨 UX studio (UX lead + agents working for the UX lane)
    aisles: { A: 186 },
    region: () => 'A',
    breakRows: [{ y: 222, sit: true, x0: 22, n: 4 }, { y: 222, x0: 104, n: 4 }, { y: 244, x0: 22, n: 10 }, { y: 266, x0: 22, n: 10 }],
    floor: { x: 8, y: 136, w: 464, h: 130 },
    signs: 'top',
    // R8c three-zone floor (docs/ux/floor-storyboard.md §1); read through zones.js. Rects are art px {x, y, w, h}.
    zones: {
      minHit: 26, // 26 × 1.69 ≈ 44 screen px at 820 wide
      zones: { loops: { x: 4, y: 4, w: 328, h: 88 }, board: { x: 4, y: 100, w: 328, h: 166 }, road: { x: 336, y: 4, w: 140, h: 262 } },
      units: {
        janitor: { x: 8, y: 16, w: 104, h: 72 }, ux: { x: 116, y: 16, w: 104, h: 72 }, perf: { x: 224, y: 16, w: 104, h: 72 },
        product: { x: 8, y: 112, w: 60, h: 66 }, bob: { x: 8, y: 186, w: 60, h: 72 }, kanban: { x: 72, y: 112, w: 60, h: 146 },
        laneA: { x: 136, y: 112, w: 192, h: 66 }, laneB: { x: 136, y: 188, w: 192, h: 70 },
        prod: { x: 380, y: 16, w: 92, h: 72 }, ship: { x: 340, y: 196, w: 132, h: 66 },
      },
      pads: { x0: 142, step: 37, w: 34, h: 28 }, // 5 per lane; top = belt.y - 30
      belts: { laneA: { x: 136, y: 160, w: 192, h: 8 }, laneB: { x: 136, y: 238, w: 192, h: 8 } },
      pipe: [{ x: 332, y: 48, w: 20, h: 8 }, { x: 344, y: 48, w: 8, h: 148 }],
      road: { x: 448, y: 92, w: 24, h: 104 },
      truck: { dock: { x: 352, y: 236 }, prod: { x: 424, y: 70 }, faceLeft: false },
      dock: { crates: { x: 400, y: 248 }, crew: { x: 452, y: 259 } }, // queued crates + shipper beside the parked truck
    },
  },
  tall: {
    name: 'tall', w: 270, h: 480,
    belts: [{ x: 8, y: 118, w: 256, h: 10 }, { x: 254, y: 118, w: 10, h: 162 }, { x: 36, y: 270, w: 228, h: 10 }],
    walls: { y: 0, h: 118 },
    stations: {
      intake: { x: 36, y: 156, machineY: 76, row: 0 },
      spec: { x: 90, y: 156, machineY: 76, row: 0 },
      plan: { x: 144, y: 156, machineY: 76, row: 0 },
      build: { x: 204, y: 156, machineY: 76, row: 0, wide: true },
      verify: { x: 226, y: 306, machineY: 228, row: 1 },
      review: { x: 180, y: 306, machineY: 228, row: 1 },
      approve: { x: 134, y: 306, machineY: 228, row: 1, booth: true },
      ship: { x: 92, y: 306, machineY: 228, row: 1 },
    },
    posts: { booth: [{ x: 196, y: 62 }, { x: 226, y: 62 }], desk: { x: 40, y: 212 }, bench: { x: 196, y: 212 }, retro: { x: 244, y: 372 } },
    booth: { x: 160, y: 8, w: 102, h: 58 },
    truck: { x: 22, y: 286 },
    deskArea: { x: 14, y: 190, w: 54, h: 26 },
    benchArea: { x: 172, y: 190, w: 56, h: 26 },
    breakRoom: { x: 4, y: 344, w: 262, h: 96, couch: { x: 14, y: 350, w: 70 } },
    dock: { x: 4, y: 284, w: 70, h: 52 },
    studio: { x: 140, y: 442, w: 126, h: 36 }, // 🎨 UX studio
    aisles: { A: 186, B: 336 },
    connectorX: 14,
    region: (p) => (p.y < 270 ? 'A' : 'B'),
    breakRows: [{ y: 372, sit: true, x0: 22, n: 4 }, { y: 372, x0: 104, n: 6 }, { y: 394, x0: 22, n: 12 }, { y: 416, x0: 22, n: 12 }, { y: 438, x0: 22, n: 12 }],
    floor: { x: 4, y: 132, w: 262, h: 308 },
    signs: 'top',
    zones: {
      minHit: 34, // 34 × 1.33 ≈ 45 screen px at 375 wide
      zones: { loops: { x: 4, y: 4, w: 262, h: 96 }, board: { x: 4, y: 104, w: 262, h: 250 }, road: { x: 4, y: 358, w: 262, h: 118 } },
      units: {
        janitor: { x: 8, y: 18, w: 82, h: 78 }, ux: { x: 94, y: 18, w: 82, h: 78 }, perf: { x: 180, y: 18, w: 82, h: 78 },
        product: { x: 8, y: 116, w: 60, h: 44 }, bob: { x: 72, y: 116, w: 60, h: 44 }, kanban: { x: 136, y: 116, w: 126, h: 44 },
        laneA: { x: 8, y: 168, w: 254, h: 86 }, laneB: { x: 8, y: 262, w: 254, h: 88 },
        prod: { x: 8, y: 370, w: 96, h: 66 }, ship: { x: 140, y: 370, w: 122, h: 66 },
      },
      pads: { x0: 14, step: 50, w: 46, h: 28 },
      belts: { laneA: { x: 8, y: 228, w: 254, h: 8 }, laneB: { x: 8, y: 322, w: 254, h: 8 } },
      pipe: [{ x: 264, y: 96, w: 4, h: 274 }],
      road: { x: 8, y: 440, w: 254, h: 32 },
      truck: { dock: { x: 220, y: 416 }, prod: { x: 58, y: 418 }, faceLeft: true },
      dock: { crates: { x: 170, y: 422 }, crew: { x: 206, y: 433 } },
    },
  },
};

const resolve = (layout) => (typeof layout === 'string' ? LAYOUTS[layout] : layout);

/** 'tall' for portrait containers (phones), else 'wide'. */
export function pickLayout(w, h) {
  if (!w || !h) return 'wide';
  return h / w > 1.15 ? 'tall' : 'wide';
}

/**
 * Scale factor (screen px per art px) to fill a w×h box (T-092: bigger + crisp).
 * Prefers a whole number of DEVICE pixels per art pixel (dpr 2 → 0.5 steps, dpr 3 → 1/3 steps) so every art pixel
 * is an exact block of device pixels; falls back to 1/16 steps only when snapping would waste more than 6 %.
 */
export function fitScale(layout, w, h, dpr = 1) {
  const L = resolve(layout);
  const s = Math.min(w / L.w, h / L.h);
  const d = Math.max(1, Math.round(dpr || 1));
  const crisp = Math.floor(s * d) / d;
  if (crisp >= 1 && crisp >= s * 0.94) return crisp;
  return Math.max(0.5, Math.floor(s * 16) / 16);
}

/** Break-room spot #i (idle agents). Wraps when the room is full. */
export function breakSlot(layout, i) {
  const L = resolve(layout);
  const all = L.breakRows.flatMap((r) => Array.from({ length: r.n }, (_, k) => ({ x: r.x0 + k * 18, y: r.y, sit: !!r.sit })));
  return { ...all[i % all.length] };
}

/** Feet point for an agent at `station` in slot `slot` (0 = first worker). */
export function stationPoint(layout, station, slot = 0) {
  const L = resolve(layout);
  if (station === 'booth') return { ...L.posts.booth[Math.min(slot, 1)] };
  if (station === 'desk' || station === 'bench') return { ...L.posts[station] };
  if (station === 'retro') return { x: L.posts.retro.x - (slot % 3) * 16, y: L.posts.retro.y + Math.floor(slot / 3) * 16 };
  if (station === 'break') return breakSlot(L, slot);
  if (station === 'studio') { // lead at the easel (slot 0), the team in a row/grid in front of it
    const s = L.studio; const cols = Math.max(2, Math.floor((s.w - 30) / 16));
    if (slot === 0) return { x: s.x + 14, y: s.y + s.h - 6 };
    const k = slot - 1;
    return { x: s.x + 32 + (k % cols) * 16, y: s.y + s.h - 6 - Math.floor(k / cols) * 14 };
  }
  const st = L.stations[station] || L.stations.build;
  const [dx, dy] = SLOTS[slot % SLOTS.length];
  const ring = Math.floor(slot / SLOTS.length);
  return { x: st.x + dx + ring * 6, y: st.y + dy };
}

/** Orthogonal walk path from → to along the aisles; never crosses a belt. */
export function walkPath(layout, from, to) {
  const L = resolve(layout);
  const rf = L.region(from), rt = L.region(to);
  const af = L.aisles[rf], at = L.aisles[rt];
  const pts = [{ x: from.x, y: from.y }, { x: from.x, y: af }];
  if (rf !== rt) pts.push({ x: L.connectorX, y: af }, { x: L.connectorX, y: at });
  pts.push({ x: to.x, y: at }, { x: to.x, y: to.y });
  return pts.filter((p, i) => i === 0 || p.x !== pts[i - 1].x || p.y !== pts[i - 1].y);
}

export function pathLength(pts) {
  let n = 0;
  for (let i = 1; i < pts.length; i++) n += Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
  return n;
}

/** Point at distance d along a path (+ direction of travel). */
export function pointAt(pts, d) {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const seg = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (d <= seg || i === pts.length - 1) {
      const t = seg ? Math.min(1, d / seg) : 1;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, dx: Math.sign(b.x - a.x) };
    }
    d -= seg;
  }
  return { ...pts.at(-1), dx: 0 };
}

/** True when the axis-aligned segment a→b touches belt rectangle r. */
export function segmentHitsRect(a, b, r) {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  return x1 >= r.x && x0 <= r.x + r.w && y1 >= r.y && y0 <= r.y + r.h;
}

/** Crate position on the belt for a line station (+ stacking index). */
export function cratePoint(layout, at, i = 0) {
  const L = resolve(layout);
  const st = L.stations[at] || L.stations.intake;
  const belt = L.belts[st.row === 1 ? 2 : 0];
  const col = i % 3, tier = Math.floor(i / 3);
  const x = st.x - 12 + col * 12 + (tier % 2) * 6;
  return { x, y: belt.y + 6 - tier * 8, belt };
}
