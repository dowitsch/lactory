// node --test factory/test/v2-tour.test.mjs — console v2 R8b "How a card travels" walkthrough pure helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STEPS, stepAt, stepLabel, presentUnits, visibleSteps } from '../server/public/v2/js/tour-logic.js';

const ALL = ['product', 'bob', 'kanban', 'laneA', 'laneB', 'ship', 'prod', 'janitor', 'ux', 'perf'];

test('STEPS: seven steps, each with units, title and text', () => {
  assert.equal(STEPS.length, 7);
  for (const s of STEPS) {
    assert.ok(s.units.length > 0 && s.title && s.text);
  }
});

test('stepAt: clamps below 0 and above the last step, tolerates NaN', () => {
  assert.equal(stepAt(-3), STEPS[0]);
  assert.equal(stepAt(99), STEPS[6]);
  assert.equal(stepAt(2), STEPS[2]);
  assert.equal(stepAt(NaN), STEPS[0]);
});

test('stepLabel: 1-based and clamped', () => {
  assert.equal(stepLabel(2, 7), 'Step 3 of 7');
  assert.equal(stepLabel(0, 7), 'Step 1 of 7');
  assert.equal(stepLabel(50, 7), 'Step 7 of 7');
  assert.equal(stepLabel(-1, 7), 'Step 1 of 7');
});

test('presentUnits: drops ids that are not on the map', () => {
  assert.deepEqual(presentUnits(STEPS[0], ['bob', 'kanban']), ['bob']);
  assert.deepEqual(presentUnits(STEPS[0], []), []);
});

test('visibleSteps: all present keeps 7; missing units shrink or drop steps', () => {
  assert.equal(visibleSteps(ALL).length, 7);
  const v = visibleSteps(['product', 'kanban', 'ship']);
  assert.deepEqual(v.map((s) => s.units), [['product'], ['kanban'], ['ship']]);
  assert.deepEqual(visibleSteps([]), []);
});
