// node --test factory/test/scene-beats.test.mjs — R8c Floor "Pixel" Slice B (beats.js diff + zones.js paths).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { diffBeats, freshFlash, ciLane, FLASH, resumeDecision } from '../server/public/js/scene/beats.js';
import { LAYOUTS } from '../server/public/js/scene/layout.js';
import { conveyorPath, roadPath, pipePath, padPoint, truckPoint, unitRect, dockCratePoint } from '../server/public/js/scene/zones.js';

const T0 = Date.parse('2026-12-26T10:00:00.000Z');
const arch = ({ laneA = {}, laneB = {}, ship = {}, ux = {}, janitor = {} } = {}) => ({
  layers: [
    { id: 'loops', units: [
      { id: 'janitor', kind: 'loop', status: 'idle', lastRun: T0 - 30 * 60_000, ...janitor },
      { id: 'ux', kind: 'loop', status: 'idle', releases: [{ id: 'T-290' }], ...ux },
      { id: 'perf', kind: 'loop', status: 'planned', releases: [] },
    ] },
    { id: 'board', units: [
      { id: 'kanban', kind: 'queue', status: 'idle', counts: { backlog: 2 } },
      { id: 'laneA', kind: 'lane', status: 'idle', stage: 'idle', card: null, ...laneA },
      { id: 'laneB', kind: 'lane', status: 'idle', stage: 'idle', card: null, ...laneB },
    ] },
    { id: 'shared', units: [
      { id: 'ship', kind: 'ship', status: 'idle', card: null, queue: 0, ...ship },
      { id: 'prod', kind: 'prod', status: 'live' },
    ] },
  ],
});
const snap = (a, flash = null) => ({ arch: a, flash });
const kinds = (beats) => beats.map((b) => b.kind);
const MOTION = new Set(['crate-ride', 'crate-slide', 'truck-out', 'truck-back', 'sparks', 'flash-ok', 'loop-pulse', 'pipe-drop']);

test('lane card null → T-x: crate rides from the Kanban to that lane (to its stage)', () => {
  const beats = diffBeats(snap(arch()), snap(arch({ laneB: { status: 'working', stage: 'spec', card: 'T-310' } })));
  assert.deepEqual(beats, [{ kind: 'crate-ride', unit: 'laneB', card: 'T-310', from: 'kanban', to: 'spec', cargo: null, text: '' }]);
  const noStage = diffBeats(snap(arch()), snap(arch({ laneA: { card: 'T-311', stage: 'idle' } })));
  assert.equal(noStage[0].to, 'spec', 'a card without a stage rides to the first pad');
});

test('lane stage change (same card) = crate-slide; new card on a busy lane = ride, not slide', () => {
  const a = arch({ laneA: { status: 'working', stage: 'build', card: 'T-300' } });
  const slide = diffBeats(snap(a), snap(arch({ laneA: { status: 'working', stage: 'verify', card: 'T-300' } })));
  assert.deepEqual(slide.map((b) => [b.kind, b.unit, b.from, b.to]), [['crate-slide', 'laneA', 'build', 'verify']]);
  const swap = diffBeats(snap(a), snap(arch({ laneA: { status: 'working', stage: 'spec', card: 'T-301' } })));
  assert.deepEqual(kinds(swap), ['crate-ride']);
  assert.deepEqual(diffBeats(snap(a), snap(a)), [], 'nothing changed → no beats');
});

test('shipping set / cleared = truck-out / truck-back with loop | board cargo', () => {
  const out = diffBeats(snap(arch()), snap(arch({ ship: { status: 'working', card: 'T-292', from: 'loop' } })));
  assert.deepEqual(out.map((b) => [b.kind, b.card, b.cargo, b.from, b.to]), [['truck-out', 'T-292', 'loop', 'dock', 'prod']]);
  const board = diffBeats(snap(arch()), snap(arch({ ship: { card: 'T-301', from: 'board' } })));
  assert.equal(board[0].cargo, 'board');
  const back = diffBeats(snap(arch({ ship: { card: 'T-301', from: 'board' } })), snap(arch({ ship: { card: null, queue: 1 } })));
  assert.deepEqual(back.map((b) => [b.kind, b.card, b.cargo]), [['truck-back', 'T-301', 'board']]);
});

test('loops: UX starting work / a janitor run = one pulse; planned perf never moves', () => {
  const p = snap(arch());
  assert.deepEqual(diffBeats(p, snap(arch({ ux: { status: 'working' } }))).map((b) => [b.kind, b.unit]), [['loop-pulse', 'ux']]);
  assert.deepEqual(diffBeats(p, snap(arch({ janitor: { lastRun: T0 } }))).map((b) => [b.kind, b.unit]), [['loop-pulse', 'janitor']]);
});

test('pipe-drop: a new releases[0].id drops a crate down the pipe; not on first paint, not when still, not for the same id', () => {
  const p = snap(arch());
  const rel = snap(arch({ ux: { releases: [{ id: 'T-295' }, { id: 'T-290' }] } }));
  assert.deepEqual(diffBeats(p, rel), [{ kind: 'pipe-drop', unit: 'ux', card: 'T-295', from: 'ux', to: 'dock', cargo: null, text: '' }]);
  const both = diffBeats(p, snap(arch({ ux: { status: 'working', releases: [{ id: 'T-296' }] } })));
  assert.deepEqual(both.map((b) => [b.kind, b.card]), [['loop-pulse', null], ['pipe-drop', 'T-296']], 'working still pulses, the release drops');
  assert.deepEqual(diffBeats(null, rel), [], 'first render: no drop');
  assert.deepEqual(diffBeats(p, rel, { still: true }), [], 'still: no drop');
  assert.deepEqual(diffBeats(rel, rel), [], 'same release: no drop');
  assert.ok(diffBeats(p, rel).every((b) => b.kind !== 'loop-pulse'), 'a release alone is no longer a pulse fallback');
});

test('resumeDecision: hidden → visible drops the beats once, then beats again; an update while paused keeps the next change', () => {
  // a tiny model of zones-scene update(): stale set on going still, then one decision per update
  const run = (steps) => {
    let stale = false;
    return steps.map((st) => {
      if (st === 'go-still') { stale = true; return null; }
      const d = resumeDecision({ stale, still: st === 'update-still' });
      stale = d.stale;
      return d.resync ? 'dropped' : 'diffed';
    }).filter(Boolean);
  };
  // view/tab hidden, no updates while away → the first update back re-syncs silently, the next one plays beats
  assert.deepEqual(run(['update', 'go-still', 'update', 'update']), ['diffed', 'dropped', 'diffed']);
  // toolbar pause: updates keep arriving while still → the first change after un-pausing is NOT dropped (past bug)
  assert.deepEqual(run(['update', 'go-still', 'update-still', 'update-still', 'update']), ['diffed', 'diffed', 'diffed', 'diffed']);
  assert.deepEqual(resumeDecision({ stale: true, still: true }), { resync: false, stale: false });
  assert.deepEqual(resumeDecision({ stale: true, still: false }), { resync: true, stale: false });
  assert.deepEqual(resumeDecision({ stale: false, still: false }), { resync: false, stale: false });
  assert.deepEqual(resumeDecision(), { resync: false, stale: false });
});

test('flash: fresh flash → badge (word + tone) + motion; stale flash (seen or older than the scene) → no beat', () => {
  const a = arch({ laneA: { status: 'working', stage: 'verify', card: 'T-300' } });
  const f = { ts: T0 + 5000, kind: 'ci-pass' };
  const beats = diffBeats(snap(a, { ts: T0, kind: 'ci-fail' }), snap(a, f), { created: T0 - 1 });
  assert.deepEqual(beats.map((b) => [b.kind, b.unit, b.text, b.tone]), [['flash-badge', 'laneA', 'CI green', 'ok'], ['flash-ok', 'laneA', 'CI green', 'ok']]);
  assert.deepEqual(diffBeats(snap(a, f), snap(a, f)), [], 'same flash again (ts ≤ last seen) → nothing');
  assert.deepEqual(diffBeats(snap(a, f), snap(a, f), { lastFlashTs: T0 + 9000 }), [], 'older than the last shown flash');
  // first paint: a flash from before the scene existed never replays; one after it does
  assert.deepEqual(diffBeats(null, snap(a, { ts: T0 - 60_000, kind: 'deploy-ok' }), { created: T0 }), []);
  assert.deepEqual(kinds(diffBeats(null, snap(a, { ts: T0 + 1, kind: 'deploy-ok' }), { created: T0 })), ['flash-badge', 'flash-ok']);
  assert.equal(freshFlash({ ts: T0, kind: 'nope' }, { lastFlashTs: 0 }), null, 'unknown kinds are ignored');
  assert.equal(freshFlash(null), null);
});

test('flash texts = the v1 banner words; deploy flashes land on Production', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(FLASH).map(([k, [, t]]) => [k, t])),
    { 'ci-pass': 'CI green', 'ci-fail': 'CI failed', 'deploy-ok': 'Shipped', 'deploy-fail': 'Deploy failed' });
  const bad = diffBeats(snap(arch()), snap(arch(), { ts: T0, kind: 'deploy-fail' }));
  assert.deepEqual(bad.map((b) => [b.kind, b.unit, b.tone]), [['flash-badge', 'prod', 'bad'], ['sparks', 'prod', 'bad']]);
});

test('ci-fail picks the lane at verify (else the previous state, else the Kanban)', () => {
  const a = arch({ laneA: { stage: 'build', card: 'T-1' }, laneB: { stage: 'verify', card: 'T-2' } });
  const fail = diffBeats(snap(a), snap(a, { ts: T0, kind: 'ci-fail' }));
  assert.deepEqual(fail.map((b) => [b.kind, b.unit, b.text]), [['flash-badge', 'laneB', 'CI failed'], ['sparks', 'laneB', 'CI failed']]);
  assert.equal(ciLane(arch({ laneA: { stage: 'review' } }), arch({ laneA: { stage: 'verify' } })), 'laneA');
  assert.equal(ciLane(arch()), 'kanban');
});

test('still: no motion beats at all, but the flash badge stays', () => {
  const next = snap(arch({ laneA: { card: 'T-9', stage: 'spec' }, ship: { card: 'T-8', from: 'loop' }, ux: { status: 'working' } }), { ts: T0, kind: 'ci-fail' });
  const moving = diffBeats(snap(arch()), next);
  assert.ok(kinds(moving).includes('crate-ride') && kinds(moving).includes('truck-out') && kinds(moving).includes('sparks'));
  const still = diffBeats(snap(arch()), next, { still: true });
  assert.deepEqual(still.map((b) => [b.kind, b.text]), [['flash-badge', 'CI failed']]);
  assert.ok(still.every((b) => !MOTION.has(b.kind)));
});

const inside = (p, r) => p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h;
for (const name of ['wide', 'tall']) {
  const L = LAYOUTS[name];
  test(`${name}: conveyorPath leaves the Kanban and ends on the lane's first pad; roadPath runs dock → prod inside the floor`, () => {
    for (const lane of ['laneA', 'laneB']) {
      const pts = conveyorPath(name, lane);
      assert.ok(pts.length >= 2, lane);
      assert.ok(inside(pts[0], unitRect(name, 'kanban')), `${lane} starts in the Kanban`);
      assert.deepEqual(pts.at(-1), padPoint(name, lane, 'spec'));
      for (const p of pts) assert.ok(inside(p, { x: 0, y: 0, w: L.w, h: L.h }), `${lane} ${JSON.stringify(p)}`);
    }
    assert.equal(conveyorPath(name, 'kanban'), null);
    const road = roadPath(name);
    const { x: dx, y: dy } = truckPoint(name, false), { x: px, y: py } = truckPoint(name, true);
    assert.deepEqual(road[0], { x: dx, y: dy });
    assert.deepEqual(road.at(-1), { x: px, y: py });
    for (const p of road) assert.ok(inside({ x: p.x + 41, y: p.y + 15 }, { x: 0, y: 0, w: L.w, h: L.h }) && p.x >= 0 && p.y >= 0, JSON.stringify(p));
    road.slice(1).forEach((p, i) => assert.ok(p.x === road[i].x || p.y === road[i].y, 'axis-aligned legs'));
  });

  test(`${name}: pipePath runs from the loop room through every pipe rect to the dock crate spot`, () => {
    const onSeg = (a, b, r) => { // does segment a→b (axis-aligned) pass through rect r?
      const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
      return x0 <= r.x + r.w && x1 >= r.x && y0 <= r.y + r.h && y1 >= r.y;
    };
    for (const loop of ['ux', 'perf']) {
      const pts = pipePath(name, loop);
      assert.ok(pts.length >= 3, loop);
      assert.ok(inside(pts[0], unitRect(name, loop)), `${loop} starts in its room`);
      const c = dockCratePoint(name, 0);
      assert.deepEqual(pts.at(-1), { x: c.x + 6, y: c.y + 5 }, 'ends on the first dock crate spot');
      assert.ok(inside(pts.at(-1), unitRect(name, 'ship')), 'inside the dock');
      for (const p of pts) assert.ok(inside(p, { x: 0, y: 0, w: L.w, h: L.h }), `${loop} ${JSON.stringify(p)}`);
      pts.slice(1).forEach((p, i) => assert.ok(p.x === pts[i].x || p.y === pts[i].y, 'axis-aligned legs'));
      for (const r of L.zones.pipe) assert.ok(pts.slice(1).some((p, i) => onSeg(pts[i], p, r)), `${loop} passes pipe ${JSON.stringify(r)}`);
    }
    assert.equal(pipePath(name, 'laneA'), null);
    assert.equal(pipePath(name, 'nope'), null);
  });
}

test('zones-scene + floor.js: flash wired, badge is a live status, still honours reduced motion, no rAF loop', () => {
  const scene = readFileSync(new URL('../server/public/js/scene/zones-scene.js', import.meta.url), 'utf8');
  assert.match(scene, /role="status"/);
  assert.match(scene, /prefers-reduced-motion: reduce/);
  assert.match(scene, /document\.hidden/);
  assert.doesNotMatch(scene, /requestAnimationFrame/);
  const css = readFileSync(new URL('../server/public/css/zones.css', import.meta.url), 'utf8');
  const motionBlock = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  assert.ok(motionBlock > 0);
  assert.equal(css.slice(0, motionBlock).match(/@keyframes|animation:/g), null, 'every keyframe/animation sits in the no-preference block');
  const floor = readFileSync(new URL('../server/public/v2/js/floor.js', import.meta.url), 'utf8');
  assert.match(floor, /latestFlash\(s, scene\.createdAt\)/);
  assert.match(floor, /'Pause animations'/);
  assert.match(floor, /aria-pressed/);
  assert.match(scene, /b\.kind === 'pipe-drop'/, 'the scene plays the pipe drop');
});

test('reduced motion hides the "Pause animations" toggle (floor.js media query + floor.css fallback)', () => {
  const floor = readFileSync(new URL('../server/public/v2/js/floor.js', import.meta.url), 'utf8');
  assert.match(floor, /matchMedia\('\(prefers-reduced-motion: reduce\)'\)/);
  assert.match(floor, /m\.hidden = mode !== 'pixel' \|\| !!mqReduce\?\.matches/);
  assert.match(floor, /mqReduce\?\.addEventListener\?\.\('change', applyMode\)/);
  const css = readFileSync(new URL('../server/public/v2/css/floor.css', import.meta.url), 'utf8');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*#floorView \.floor__motion \{ display: none; \}/);
});

test('v1 scene is gone: the zones scene owns the truck art', () => {
  const scene = readFileSync(new URL('../server/public/js/scene/zones-scene.js', import.meta.url), 'utf8');
  assert.doesNotMatch(scene, /from '\.\/scene\.js'/);
  assert.match(scene, /export function truckSVG\(\)/);
  assert.equal(existsSync(new URL('../server/public/js/scene/scene' + '.js', import.meta.url)), false);
});
