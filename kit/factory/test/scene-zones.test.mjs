// node --test factory/test/scene-zones.test.mjs — R8c Floor "Pixel" three zones, Slice A (zones.js geometry + unit views).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LAYOUTS, fitScale } from '../server/public/js/scene/layout.js';
import { UNIT_IDS, STAGES, zoneRects, unitRect, hitRect, padRect, padPoint, stageIndex, truckPoint, dockCratePoint, homePoint, unitView, modelUnits, ringFill, crewVisible } from '../server/public/js/scene/zones.js';
import { mapModel } from '../server/public/v2/js/map-logic.js';

const NOW = Date.parse('2026-12-26T01:00:00.000Z');
const arch = () => ({
  layers: [
    { id: 'loops', units: [
      { id: 'janitor', label: 'Janitor', kind: 'loop', status: 'working', lastRun: NOW - 5 * 60_000 },
      { id: 'ux', label: 'UX team', kind: 'loop', status: 'paused', releases: [] },
      { id: 'perf', label: 'Perf team', kind: 'loop', status: 'planned', releases: [] },
    ] },
    { id: 'board', units: [
      { id: 'product', label: 'Product (you + PO)', kind: 'intake', status: 'off' },
      { id: 'bob', label: 'Bob (user support)', kind: 'intake', status: 'idle', open: 2 },
      { id: 'kanban', label: 'Kanban', kind: 'queue', status: 'queued', counts: { backlog: 3, building: 1 } },
      { id: 'laneA', label: 'Lane A (foreman)', kind: 'lane', status: 'working', stage: 'build', card: 'T-295' },
      { id: 'laneB', label: 'Lane B (foreman)', kind: 'lane', status: 'failed', stage: 'verify', card: 'T-296' },
    ] },
    { id: 'shared', units: [
      { id: 'ship', label: 'Shipper', kind: 'ship', status: 'working', card: 'T-301', from: 'board', queue: 1 },
      { id: 'prod', label: 'Production', kind: 'prod', status: 'live' },
    ] },
  ],
});
const units = () => Object.fromEntries(modelUnits(mapModel(arch(), NOW)).map((c) => [c.id, c]));
const inside = (r, o) => r.x >= o.x && r.y >= o.y && r.x + r.w <= o.x + o.w && r.y + r.h <= o.y + o.h;
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const ZONE_OF = { janitor: 'loops', ux: 'loops', perf: 'loops', product: 'board', bob: 'board', kanban: 'board', laneA: 'board', laneB: 'board', ship: 'road', prod: 'road' };

for (const name of ['wide', 'tall']) {
  const L = LAYOUTS[name];
  const all = { x: 0, y: 0, w: L.w, h: L.h };

  test(`${name}: zones and units stay inside the layout, each unit inside its zone, no two units overlap`, () => {
    const z = zoneRects(name);
    for (const r of Object.values(z)) assert.ok(inside(r, all), JSON.stringify(r));
    for (const id of UNIT_IDS) {
      const r = unitRect(name, id);
      assert.ok(r, id);
      assert.ok(inside(r, z[ZONE_OF[id]]), `${id} in ${ZONE_OF[id]}`);
    }
    for (let i = 0; i < UNIT_IDS.length; i++) for (let j = i + 1; j < UNIT_IDS.length; j++) {
      assert.ok(!overlap(unitRect(name, UNIT_IDS[i]), unitRect(name, UNIT_IDS[j])), `${UNIT_IDS[i]} × ${UNIT_IDS[j]}`);
    }
    assert.deepEqual(Object.keys(z).filter((a) => Object.keys(z).some((b) => a < b && overlap(z[a], z[b]))), []);
  });

  test(`${name}: 5 stage pads per lane, inside the lane, in order, not overlapping; truck spots inside dock / prod`, () => {
    for (const lane of ['laneA', 'laneB']) {
      const lr = unitRect(name, lane);
      const pads = STAGES.map((_, i) => padRect(name, lane, i));
      pads.forEach((p, i) => {
        assert.ok(inside(p, lr), `${lane} pad ${i}`);
        if (i) assert.ok(p.x >= pads[i - 1].x + pads[i - 1].w, `${lane} pad ${i} after ${i - 1}`);
      });
      assert.deepEqual(padPoint(name, lane, 'build'), { x: pads[2].x + pads[2].w / 2, y: pads[2].y + pads[2].h });
      assert.equal(padPoint(name, lane, 'idle'), null);
    }
    for (const shipping of [false, true]) {
      const t = truckPoint(name, shipping);
      assert.ok(inside({ x: t.x, y: t.y, w: 41, h: 15 }, unitRect(name, shipping ? 'prod' : 'ship')), `truck ${t.at}`);
    }
    const dock = truckPoint(name, false);
    for (let k = 0; k < 4; k++) {
      const c = { ...dockCratePoint(name, k), w: 12, h: 10 };
      assert.ok(inside(c, unitRect(name, 'ship')), `dock crate ${k}`);
      assert.ok(!overlap(c, { x: dock.x, y: dock.y, w: 41, h: 15 }), `dock crate ${k} clear of the truck`);
    }
    const crew = homePoint(name, 'ship');
    assert.ok(inside({ x: crew.x - 10, y: crew.y - 24, w: 20, h: 24 }, unitRect(name, 'ship')), 'shipper inside the dock');
  });
}

test('stageIndex: pipeline stages map to pads; approve/retro → review; idle/unknown → none', () => {
  assert.deepEqual(STAGES.map(stageIndex), [0, 1, 2, 3, 4]);
  assert.equal(stageIndex('approve'), 4);
  assert.equal(stageIndex('intake'), 0);
  assert.equal(stageIndex('idle'), -1);
  assert.equal(stageIndex(null), -1);
});

test('every architecture unit id from mapModel has a room in both layouts', () => {
  const ids = Object.keys(units());
  assert.deepEqual(ids.sort(), [...UNIT_IDS].sort());
  for (const name of ['wide', 'tall']) for (const id of ids) assert.ok(unitRect(name, id), `${name} ${id}`);
  assert.equal(unitRect('wide', 'nope'), null);
  assert.equal(hitRect('wide', 'nope', 2), null);
});

test('hit targets ≥ 44 screen px: tall at 375 wide, wide at 820 (and padded when the scale is tiny)', () => {
  const cases = [['tall', fitScale('tall', 375, 667)], ['wide', fitScale('wide', 820, 560)]];
  for (const [name, px] of cases) {
    for (const id of UNIT_IDS) {
      const h = hitRect(name, id, px);
      assert.ok(h.w * px >= 44 && h.h * px >= 44, `${name} ${id} ${h.w * px}×${h.h * px}`);
      assert.ok(h.w >= LAYOUTS[name].zones.minHit && h.h >= LAYOUTS[name].zones.minHit, `${name} ${id} minHit`);
      assert.deepEqual(h, unitRect(name, id), `${name} ${id}: rects already pass, no padding`);
    }
  }
  const tiny = hitRect('tall', 'product', 0.5); // 44 / 0.5 = 88 art px, centred, kept inside the layout
  assert.ok(tiny.w >= 88 && tiny.h >= 88);
  assert.ok(tiny.x >= 0 && tiny.y >= 0 && tiny.x + tiny.w <= 270 && tiny.y + tiny.h <= 480);
});

test('unitView: a word for every status (planned, off, paused, idle, working, failed) + a lamp shape', () => {
  const u = units();
  const seen = Object.fromEntries(Object.values(u).map((c) => [c.id, unitView(c)]));
  assert.deepEqual([seen.perf.plate.word, seen.perf.shape, seen.perf.pose, seen.perf.ghost], ['Planned', 'plan', 'away', true]);
  assert.deepEqual([seen.product.plate.word, seen.product.shape, seen.product.pose], ['Off', 'off', 'away']);
  assert.deepEqual([seen.ux.plate.word, seen.ux.shape, seen.ux.pose], ['Paused', 'off', 'away']);
  assert.deepEqual([seen.bob.plate.word, seen.bob.shape, seen.bob.pose, seen.bob.lit], ['Idle', 'off', 'sit', false]);
  assert.deepEqual([seen.laneA.plate.word, seen.laneA.shape, seen.laneA.pose, seen.laneA.lit], ['Working', 'on', 'stand', true]);
  assert.deepEqual([seen.laneB.plate.word, seen.laneB.shape, seen.laneB.pose, seen.laneB.lit], ['Failed', 'bad', 'stand', false]);
  assert.deepEqual([seen.prod.plate.word, seen.prod.shape], ['Live', 'on']);
});

test('unitView: aria-label = the map sentence; plates carry card · stage, tickets, counts', () => {
  const v = Object.fromEntries(Object.values(units()).map((c) => [c.id, unitView(c)]));
  assert.equal(v.laneA.aria, 'Lane A, Working, T-295 at build. Open details.');
  assert.equal(v.laneA.plate.detail, 'T-295 · build');
  assert.equal(v.ship.aria, 'Shipper, Shipping T-301, board card, 1 queued. Open details.');
  assert.deepEqual([v.ship.plate.word, v.ship.plate.detail, v.ship.lit], ['Shipping', 'T-301', true]);
  assert.equal(v.perf.aria, 'Perf team, Planned. Open details.');
  assert.equal(v.bob.aria, 'Bob, Idle, 2 open tickets. Open details.');
  assert.equal(v.kanban.aria, 'Kanban, Queued, 3 backlog, 1 building. Open details.');
  assert.equal(v.kanban.plate.sub, '3 backlog · 1 building');
  assert.equal(v.janitor.plate.sub, 'Last run 5 min ago');
  const idleShip = unitView(modelUnits(mapModel({ layers: [{ id: 'shared', units: [{ id: 'ship', label: 'Shipper', kind: 'ship', card: null, queue: 0 }] }] }, NOW))[0]);
  assert.deepEqual([idleShip.plate.word, idleShip.lit, idleShip.aria], ['Idle', false, 'Shipper, Idle. Open details.']);
});

test('floor.js Pixel mode loads the zones scene (not the v1 line) and shows mapStatus', () => {
  const src = readFileSync(new URL('../server/public/v2/js/floor.js', import.meta.url), 'utf8');
  assert.match(src, /js\/scene\/zones-scene\.js/);
  assert.doesNotMatch(src, /js\/scene\/scene\.js/);
  assert.match(src, /mapStatus\(s\.architecture\)/);
  assert.match(src, /panelPush\(ctx, \{ kind: 'unit', id \}, btn\)/);
  assert.doesNotMatch(src, /on the job/);
});

test('janitor ring fill: minutes since last run, clamped to the hourly cadence', () => {
  const NOW = Date.UTC(2026, 11, 26, 3, 0);
  assert.equal(ringFill(0, NOW), null);
  assert.equal(ringFill(undefined, NOW), null);
  assert.equal(ringFill(NOW, NOW), 0);
  assert.equal(ringFill(NOW - 30 * 60_000, NOW), 30);
  assert.equal(ringFill(NOW - 3 * 3600_000, NOW), 60);
  assert.equal(ringFill(NOW + 60_000, NOW), 0);
});

test('crewVisible: Product/Bob at 390 wide (tall) would be mostly hidden by the stacked plate → < 0.7 (not drawn); roomy rooms stay ≥ 0.7', () => {
  const px390 = fitScale('tall', 390, 700); // 1.4375
  for (const id of ['product', 'bob']) {
    const r = unitRect('tall', id);
    assert.ok(crewVisible(r, px390, 44, { footY: homePoint('tall', id).y }) < 0.7, `${id} at 390 is skipped, not covered`);
    assert.ok(crewVisible(r, 2.4375, 44, { footY: homePoint('tall', id).y }) >= 0.7, `${id} at a big scale is drawn`);
  }
  for (const id of ['janitor', 'ux', 'perf']) {
    assert.equal(crewVisible(unitRect('tall', id), px390, 44, { footY: homePoint('tall', id).y }), 1, `${id} fully visible`);
  }
  assert.equal(crewVisible({ x: 0, y: 0, w: 60, h: 20 }, 1, 44), 0, 'plate taller than the room → 0');
});

test('plates: the name never truncates first (Shipper at 1180 + panel): one-line plates wrap, the name row does not shrink', () => {
  const css = readFileSync(new URL('../server/public/css/zones.css', import.meta.url), 'utf8');
  assert.match(css, /\.zs-plate:not\(\.zs-plate--stack\):not\(\.zs-plate--sub\) \{ flex-wrap: wrap;/);
  assert.match(css, /\.zs-plate__row--name \{ flex: none; \}/);
  assert.match(css, /\.zs-plate__name \{[^}]*flex: none;/);
  const scene = readFileSync(new URL("../server/public/js/scene/zones-scene.js", import.meta.url), 'utf8');
  assert.match(scene, /zs-plate__row zs-plate__row--name/);
  assert.match(scene, /crewVisible\(r, px, STACK_PLATE_H/);
});
