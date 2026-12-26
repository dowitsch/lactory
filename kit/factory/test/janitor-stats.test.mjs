// node --test factory/test/janitor-stats.test.mjs — 🧹 GET /api/janitor document (ships, flakes, cards, series, ledger, health).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { janitorStats, parseShips, parseHealth, recordHealth } from '../lib/janitor-stats.mjs';

const NOW = 1_800_000_000_000, M = 60e3;
const night = (ts, detail) => ({ ts, type: 'night', detail });

test('parseShips: step durations, failure step, flake = same sha passes later', () => {
  const ev = [
    night(NOW - 60 * M, '🚀 T-1: ▶ merge feat/T-1 into main (abcdef1234)'),
    night(NOW - 59 * M, '🚀 T-1: ▶ tests'),
    night(NOW - 49 * M, '🚀 T-1: ✖ tests fail after merging into main: \x1b[31mFAILED\x1b[0m'),
    night(NOW - 40 * M, '🚀 T-1: ✖ train not ready'),
    night(NOW - 30 * M, '🚀 T-1: ▶ merge feat/T-1 into main (abcdef1234)'),
    night(NOW - 29 * M, '🚀 T-1: ▶ tests'),
    night(NOW - 19 * M, '🚀 T-1: ▶ deploy'),
    night(NOW - 18 * M, '🚀 T-1: ▶ prod smoke'),
    night(NOW - 17.5 * M, '🚀 T-1: ✅ smoke: 182 requests, 0 × 5xx'),
    night(NOW - 17 * M, '🚀 T-1: ✅ T-1 shipped → https://x'),
  ];
  const [a, b] = parseShips(ev);
  assert.equal(a.ok, false);
  assert.equal(a.failedStep, 'tests');
  assert.equal(a.flake, true);
  assert.doesNotMatch(a.reason, /\x1b/);
  assert.equal(b.ok, true);
  assert.deepEqual(Object.keys(b.steps), ['merge', 'tests', 'deploy', 'smoke']);
  assert.equal(b.steps.tests, 10 * M);
  assert.equal(b.sha, 'abcdef12');
});

test('parseHealth + recordHealth', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-'));
  assert.deepEqual(parseHealth('❌ pihole down\n⚠ vite stale\n✅ healthy').map((l) => l.level), ['bad', 'warn', 'ok']);
  recordHealth(dir, '⚠ vite stale', NOW - M);
  const d = janitorStats({ state: dir, hours: 1, now: NOW });
  assert.equal(d.health.last.lines[0].level, 'warn');
  assert.equal(d.health.history[0].warn, 1);
});

test('janitorStats: kpis, card cost/lead/fix rounds, aligned series, ledger via CLI', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'js-'));
  const state = path.join(root, 'factory/state');
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(path.join(state, 'board.json'), JSON.stringify({ tasks: [{ id: 'T-1', title: 'One', status: 'done', lane: 'A', notes: [{ at: new Date(NOW - 50 * M).toISOString(), text: 'code-review PASS' }] }] }));
  const ev = [
    { ts: NOW - 120 * M, type: 'task', action: 'building', task: 'T-1' },
    { ts: NOW - 119 * M, type: 'stage', task: 'T-1', stage: 'build', agent: 'foreman' },
    { ts: NOW - 118 * M, type: 'tool', agent: 'foreman', session: 'sessaaaa1' },
    { ts: NOW - 117 * M, type: 'usage', agent: 'laravel-engineer', session: 'sessaaaa1', model: 'claude-opus-5-5', input: 0, output: 1000, cacheRead: 0, cacheWrite: 0, context: 50000 },
    { ts: NOW - 116 * M, type: 'turn', lane: 'foreman', cost: 1 },
    { ts: NOW - 115 * M, type: 'turn', lane: 'foreman', cost: 5 },
    { ts: NOW - 100 * M, type: 'task', action: 'changes', task: 'T-1' },
    night(NOW - 30 * M, '🚀 T-1: ▶ merge feat/T-1 into main (abcdef1234)'),
    night(NOW - 17 * M, '🚀 T-1: ✅ T-1 shipped → https://x'),
    { ts: NOW - 17 * M, type: 'task', action: 'done', task: 'T-1' },
    { ts: NOW - 10 * M, type: 'janitor', agent: 'janitor', change: true, detail: '📋 tuned X' },
  ];
  fs.writeFileSync(path.join(state, 'events.jsonl'), ev.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../bin/janitor-ledger.mjs');
  const env = { ...process.env, FACTORY_ROOT: root };
  execFileSync(process.execPath, [CLI, 'tuning', '{"id":"t1","title":"sonnet sweep","before":12,"target":4}'], { env });
  execFileSync(process.execPath, [CLI, 'tuning', '{"id":"t1","after":3.5,"verdict":"hit"}'], { env });
  execFileSync(process.execPath, [CLI, 'incident', '{"id":"i1","title":"wipe","status":"resolved"}'], { env });

  const d = janitorStats({ state, hours: 6, now: NOW });
  assert.equal(d.schema, 1);
  assert.equal(d.kpis.shipped.now, 1);
  assert.equal(d.kpis.spendUsd.now, 4.03); // $4 foreman turn delta + $0.025 laravel-engineer subagent usage (est)
  assert.equal(d.kpis.reviewFirstPassPct.now, 100);
  assert.deepEqual(d.dx4.map((x) => x.id), ['speed', 'effectiveness', 'quality', 'impact']);
  assert.equal(d.dx4[0].headline.now, 4); // 1 card in 6 h = 4/day
  assert.equal(d.dx4[1].metrics.find((m) => m.key === 'firstTryPct').now, 0); // T-1 had a fix round
  assert.ok(d.dx4.every((x) => x.headline.verdict && x.question));
  const c = d.cards.find((x) => x.id === 'T-1');
  assert.equal(c.leadMin, 103);
  assert.equal(c.fixRounds, 1);
  assert.equal(c.costUsd, 4.03); // the only usage → whole spend (turn delta + its own subagent estimate)
  assert.equal(d.series.shipped.length, d.buckets.length);
  assert.equal(d.series.shipped.reduce((a, b) => a + b, 0), 1);
  assert.equal(d.agents[0].contextMax, 50000);
  assert.equal(d.tunings[0].after, 3.5);
  assert.equal(d.tunings[0].verdict, 'hit');
  assert.ok(d.incidents[0].resolvedAt);
  assert.equal(d.changes[0].text, 'tuned X');
});
