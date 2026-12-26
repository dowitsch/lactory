// node --test factory/test/scene-layout.test.mjs — pure scene geometry + sprite catalogue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAYOUTS, LINE, homeStation, pickLayout, stationPoint, walkPath, segmentHitsRect, breakSlot, stageStation, cratePoint, fitScale } from '../server/public/js/scene/layout.js';
import { CHARACTERS, characterFor, spriteGrid, SPRITE_W, SPRITE_H } from '../server/public/js/scene/sprites.js';
import { SCENE_FIXTURES } from '../server/public/js/scene/fixture.js';
import { textWidth, textRuns } from '../server/public/js/scene/pixel-font.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const agentNames = fs.readdirSync(path.join(root, '.claude/agents')).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, ''));
const LANES = ['foreman', 'foreman-b', 'product', 'quick', 'bob', 'janitor'];
const STATIONS = [...LINE, 'retro', 'booth', 'desk', 'bench', 'break'];

test('every .claude/agents/*.md has a home station and its own character', () => {
  assert.ok(agentNames.length >= 10);
  for (const n of agentNames) {
    assert.notEqual(homeStation(n), 'visitor', `${n} needs a home station in layout.js`);
    assert.equal(characterFor(n), n, `${n} needs a character in sprites.js`);
  }
});

test('lanes and visitors map to posts', () => {
  assert.equal(homeStation('foreman'), 'booth');
  assert.equal(homeStation('foreman-b'), 'booth');
  assert.equal(homeStation('product'), 'desk');
  assert.equal(homeStation('quick'), 'bench');
  assert.equal(homeStation('bob'), 'desk');
  assert.equal(homeStation('janitor'), 'floor');
  for (const l of LANES) assert.equal(characterFor(l), l);
  assert.equal(homeStation('Explore'), 'visitor');
  assert.equal(characterFor('general-purpose'), 'visitor');
  assert.equal(stageStation('approve'), 'review');
  assert.equal(stageStation('nonsense'), 'build');
});

test('pickLayout picks tall for portrait, wide otherwise', () => {
  assert.equal(pickLayout(360, 640), 'tall');
  assert.equal(pickLayout(1024, 768), 'wide');
  assert.equal(pickLayout(768, 820), 'wide');
  assert.equal(pickLayout(0, 0), 'wide');
  assert.ok(fitScale('wide', 960, 540) >= 2);
  assert.ok(fitScale('tall', 360, 640) > 1);
});

for (const L of Object.values(LAYOUTS)) {
  const inside = (p) => p.x - 8 >= 0 && p.x + 8 <= L.w && p.y - SPRITE_H >= 0 && p.y <= L.h;
  const onBelt = (p) => L.belts.some((b) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h);

  test(`${L.name}: station points are inside the stage and off the belt`, () => {
    for (const st of STATIONS) {
      for (let slot = 0; slot < 6; slot++) {
        const p = stationPoint(L, st, slot);
        assert.ok(inside(p), `${st}#${slot} ${JSON.stringify(p)} outside ${L.w}x${L.h}`);
        assert.ok(!onBelt(p), `${st}#${slot} stands on the belt`);
      }
    }
    for (let i = 0; i < 40; i++) assert.ok(inside(breakSlot(L, i)), `break slot ${i}`);
    for (const at of LINE) assert.ok(cratePoint(L, at, 0).x > 0);
  });

  test(`${L.name}: walk paths end at the target and never cross a belt`, () => {
    const walkers = STATIONS.filter((s) => s !== 'booth').flatMap((s) => [0, 3].map((slot) => stationPoint(L, s, slot)));
    for (const a of walkers) {
      for (const b of walkers) {
        const pts = walkPath(L, a, b);
        assert.deepEqual(pts.at(-1), { x: b.x, y: b.y });
        assert.deepEqual(pts[0], { x: a.x, y: a.y });
        for (let i = 1; i < pts.length; i++) {
          assert.ok(pts[i].x === pts[i - 1].x || pts[i].y === pts[i - 1].y, 'orthogonal');
          for (const belt of L.belts) assert.ok(!segmentHitsRect(pts[i - 1], pts[i], belt), `${JSON.stringify(a)}→${JSON.stringify(b)} crosses a belt`);
        }
      }
    }
  });
}

test('sprites: every character and pose is a 20x24 grid with no unknown colours', () => {
  for (const key of [...Object.keys(CHARACTERS), 'Explore']) {
    for (const pose of ['stand', 'walkA', 'walkB', 'work', 'sit']) {
      const g = spriteGrid(key, pose);
      assert.equal(g.length, SPRITE_H);
      for (const row of g) {
        assert.equal(row.length, SPRITE_W);
        for (const c of row) assert.ok(c === null || /^#[0-9a-f]{6}$/i.test(c), `${key}/${pose} colour ${c}`);
      }
    }
  }
});

test('pixel font measures and draws', () => {
  assert.equal(textWidth('SHIP'), 4 * 5 + 3);
  assert.equal(textWidth('090', '3x5'), 11);
  assert.ok(textRuns('A').length > 0);
});

test('fixtures are valid SceneModels', () => {
  const ats = new Set(LINE);
  assert.ok(Object.keys(SCENE_FIXTURES).length >= 6);
  for (const [name, m] of Object.entries(SCENE_FIXTURES)) {
    for (const k of ['now', 'shift', 'fullSend', 'night', 'needs', 'tokPerMin', 'stages', 'agents', 'crates', 'shipping', 'doneCount', 'janitor', 'pa', 'flash', 'speaking', 'listening']) assert.ok(k in m, `${name}.${k}`);
    for (const c of m.crates) assert.ok(ats.has(c.at), `${name} crate ${c.id} at ${c.at}`);
    for (const a of m.agents) assert.ok(['working', 'thinking', 'waiting', 'idle', 'offline'].includes(a.status));
  }
});

test('fitScale fills the pane with whole device pixels when that costs little (T-092)', () => {
  assert.equal(fitScale('wide', 960, 540), 2);
  assert.equal(fitScale('wide', 1500, 900), 3);
  assert.equal(fitScale('wide', 1000, 800, 2), 2); // 2.08 → 2.0 (whole device px, < 6 % lost)
  assert.equal(fitScale('wide', 800, 700, 2), 1.625); // 1.667: snapping to 1.5 would waste 10 % → 1/16 step
  assert.equal(fitScale('tall', 405, 720, 3), 1.5); // dpr 3: snapping 1.5 → 4/3 would waste 11 % → 1/16 step
  assert.ok(fitScale('tall', 390, 700, 3) * 270 <= 390);
});
