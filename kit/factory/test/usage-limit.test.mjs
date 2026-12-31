import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sampleOf, noteLimit, readSamples, limitPlan, limitAllows, limitLine, savingLimit } from '../lib/usage-limit.mjs';
import { allowedModel, withModelWall, ALLOWED_MODELS } from '../lib/models.mjs';
import { normalize } from '../lib/design.mjs';

const H = 3600_000; const T = Date.UTC(2026, 11, 31, 16); const wkReset = T + 6 * 24 * H; // 1 of 7 days gone: even pace 14 %
const s = (minAgo, h5, wk = 0.1, reset = T + 2 * H) => ({ ts: T - minAgo * 60_000, h5, h5Reset: reset, wk, wkReset });

test('the real event becomes a sample, is appended and read back', () => {
  const info = { unifiedWindows: { five_hour: { utilization: 0.23, resetsAt: 1798746000 }, seven_day: { utilization: 0.09, resetsAt: 1799323200 } } };
  assert.deepEqual(sampleOf(info, 'x', 5), { ts: 5, h5: 0.23, h5Reset: 1798746000000, wk: 0.09, wkReset: 1799323200000, by: 'x' });
  assert.equal(sampleOf({ status: 'allowed' }), null);
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lim-')), 'u.jsonl');
  noteLimit(info, 'x', f); noteLimit(info, 'x', f); // unchanged within a minute: one line
  assert.equal(readSamples(f).length, 1);
  assert.deepEqual(readSamples(`${f}.none`), []);
});
test('5-hour window: calm pace ok, on course to hit = slow, close = brake, at the wall = stop', () => {
  assert.equal(limitPlan([s(40, 0.4), s(0, 0.45)], T).level, 'ok');
  assert.equal(limitPlan([s(40, 0.3), s(0, 0.6)], T).level, 'slow');
  assert.equal(limitPlan([s(40, 0.6), s(0, 0.8)], T).level, 'brake');
  assert.equal(limitPlan([s(40, 0.79), s(0, 0.8)], T).level, 'ok', 'high but it lasts until the reset');
  assert.equal(limitPlan([s(40, 0.9), s(0, 0.96)], T).level, 'stop');
});
test('a window that has reset no longer holds anyone; no data = no limits', () => {
  assert.equal(limitPlan([s(90, 1, 0.1, T - 60_000)], T).level, 'ok');
  assert.equal(limitPlan([], T), null);
  assert.equal(limitAllows('build', 'B', null), true); assert.equal(savingLimit(null), false); assert.equal(limitLine(null, true), '');
});
test('week: ahead of the even pace = slow, far ahead = brake, almost empty = stop', () => {
  for (const [wk, level] of [[0.2, 'ok'], [0.27, 'slow'], [0.4, 'brake'], [0.98, 'stop']]) assert.equal(limitPlan([s(0, 0.1, wk)], T).level, level, String(wk));
});
test('what waits: brake holds new cards on extra lanes only, running cards go on until stop', () => {
  const p = (level) => ({ level });
  assert.equal(limitAllows('build', 'A', p('brake')), true); assert.equal(limitAllows('build', 'B', p('brake')), false);
  assert.equal(limitAllows('continue', 'B', p('brake')), true); assert.equal(limitAllows('fix', 'A', p('stop')), false);
  assert.equal(limitAllows('build', 'B', p('slow')), true); assert.equal(limitAllows('plan', 'B', p('slow')), false);
  assert.equal(savingLimit(p('ok')), false); assert.equal(savingLimit(p('slow')), true);
});
test('model wall: Fable never starts, a guard that came with --settings survives', () => {
  assert.equal(allowedModel('fable'), 'opus'); assert.equal(allowedModel('claude-fable-5-2'), 'opus'); assert.equal(allowedModel('sonnet'), 'sonnet'); assert.equal(allowedModel(null), null);
  const a = withModelWall(['-p', '--model', 'fable']);
  assert.equal(a[2], 'opus'); assert.deepEqual(JSON.parse(a.at(-1)).availableModels, ALLOWED_MODELS);
  const b = withModelWall(['--settings', '{"hooks":{"PreToolUse":[1]}}', '--resume', 'x']);
  assert.equal(b.filter((x) => x === '--settings').length, 1);
  assert.deepEqual(JSON.parse(b[1]), { hooks: { PreToolUse: [1] }, availableModels: ALLOWED_MODELS }); assert.equal(b.at(-1), 'x');
  assert.throws(() => withModelWall(['--settings', '/no/such/file']));
  assert.equal(normalize({ teams: [{ id: 'a', leader: { model: 'fable' } }] }).teams[0].leader.model, 'opus');
});
