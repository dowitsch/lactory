// node --test factory/test/v2-arch.test.mjs — console v2 R8a factory map drill-downs: pure helpers (names, brains, now, comms, facts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  friendlyName, brainLabel, toolList, shortNow, talksTo, unitLead, findUnit, statusWord, unitWhat, unitFacts, cleanTitle, releaseRows,
  splitJob, lastMessages, learningRows,
} from '../server/public/v2/js/arch-logic.js';

const NOW = Date.UTC(2026, 11, 26, 12);

test('friendlyName: known ids get friendly names, others dashes → spaces with a capital', () => {
  assert.equal(friendlyName('ux-qa'), 'UX QA');
  assert.equal(friendlyName('vue-engineer'), 'Vue engineer (senior)');
  assert.equal(friendlyName('laravel-engineer-junior'), 'Laravel engineer (junior)');
  assert.equal(friendlyName('foreman-b'), 'Foreman · lane B');
  assert.equal(friendlyName('night-watch-bot'), 'Night watch bot');
  assert.equal(friendlyName(''), 'Agent');
});

test('brainLabel: opus/sonnet/haiku in plain words, inherit/null hidden, unknown passed through', () => {
  assert.equal(brainLabel('opus'), 'Big brain');
  assert.equal(brainLabel('claude-sonnet-4'), 'Fast brain');
  assert.equal(brainLabel('haiku'), 'Quick brain');
  assert.equal(brainLabel('inherit'), null);
  assert.equal(brainLabel(null), null);
  assert.equal(brainLabel('gpt-x'), 'gpt-x');
});

test('toolList: array, comma string, null and "all" forms', () => {
  assert.deepEqual(toolList(['Read', 'Bash']), ['Read', 'Bash']);
  assert.deepEqual(toolList('Read, Grep, Bash'), ['Read', 'Grep', 'Bash']);
  assert.deepEqual(toolList(null), ['All tools']);
  assert.deepEqual(toolList(['all']), ['All tools']);
});

test('shortNow: strips cd prefix, cuts at pipes/&&/;, caps at 80 chars', () => {
  assert.equal(shortNow('cd /home/x/acme && make test ARGS="--filter=Hub" | tail -5'), 'make test ARGS="--filter=Hub"');
  assert.equal(shortNow('node --test a.mjs; echo done'), 'node --test a.mjs');
  assert.equal(shortNow('npm run lint && npm run types'), 'npm run lint');
  assert.equal(shortNow('Thinking'), 'Thinking');
  assert.equal(shortNow(''), '');
  const long = shortNow(`grep ${'x'.repeat(120)}`);
  assert.equal(long.length, 80);
  assert.ok(long.endsWith('…'));
});

test('talksTo: only the lead\'s comms, most messages first (ties: most recent), top 6', () => {
  const comms = [
    { from: 'ux', to: 'code-reviewer', count: 29, last: 'review', lastTs: 5 },
    { from: 'ux', to: 'ux-qa', count: 36, last: 'gate  R7d\n', lastTs: 4 },
    { from: 'foreman', to: 'architect', count: 99, last: 'plan', lastTs: 9 },
    { from: 'ux', to: 'ui-designer', count: 2, lastTs: 1 },
    { from: 'ux', to: 'ux-critic', count: 2, lastTs: 3 },
    { from: 'ux', to: 'a', count: 1 }, { from: 'ux', to: 'b', count: 1 }, { from: 'ux', to: 'c', count: 1 },
  ];
  const rows = talksTo(comms, 'ux');
  assert.equal(rows.length, 6);
  assert.deepEqual(rows.slice(0, 4).map((r) => r.to), ['ux-qa', 'code-reviewer', 'ux-critic', 'ui-designer']);
  assert.equal(rows[0].name, 'UX QA');
  assert.equal(rows[0].last, 'gate R7d');
  assert.equal(talksTo(comms, 'ux', 2).length, 2);
  assert.deepEqual(talksTo(comms, null), []);
  assert.deepEqual(talksTo(null, 'ux'), []);
});

test('unitLead: map units to lead ids; units without a lead → null', () => {
  assert.equal(unitLead('laneA'), 'foreman');
  assert.equal(unitLead('laneB'), 'foreman-b');
  assert.equal(unitLead('ux'), 'ux');
  assert.equal(unitLead('janitor'), 'janitor');
  for (const id of ['perf', 'kanban', 'ship', 'prod']) assert.equal(unitLead(id), null);
});

test('findUnit + unitWhat: lead.what first, then improves, then layer purpose', () => {
  const arch = { layers: [{ id: 'loops', purpose: 'Always on.', units: [{ id: 'perf', kind: 'loop', improves: 'speed' }] }, { id: 'shared', purpose: 'Same road.', units: [{ id: 'prod' }] }] };
  const f = findUnit(arch, 'perf');
  assert.equal(f.layer.id, 'loops');
  assert.equal(findUnit(arch, 'nope'), null);
  assert.equal(unitWhat(f.unit, { what: 'Lead sentence.' }, f.layer), 'Lead sentence.');
  assert.equal(unitWhat(f.unit, null, f.layer), 'Improves speed.');
  const p = findUnit(arch, 'prod');
  assert.equal(unitWhat(p.unit, null, p.layer), 'Same road.');
});

test('statusWord: always a word next to the tone', () => {
  assert.deepEqual(statusWord('working'), { word: 'Working', tone: 'warn' });
  assert.deepEqual(statusWord('live'), { word: 'Live', tone: 'ok' });
  assert.equal(statusWord('sleepy').word, 'Sleepy');
  assert.equal(statusWord(undefined).word, 'Unknown');
});

test('unitFacts: lane, kanban, ship, loop, prod', () => {
  assert.deepEqual(unitFacts({ kind: 'lane', card: 'T-7', stage: 'build' }), [{ label: 'Card', value: 'T-7', card: true }, { label: 'Stage', value: 'build', card: false }]);
  assert.deepEqual(unitFacts({ kind: 'lane', card: null, stage: 'idle' })[0], { label: 'Card', value: 'None', card: false });
  const k = unitFacts({ kind: 'queue', counts: { backlog: 3, building: 1, review: 0 } });
  assert.deepEqual(k.map((f) => [f.label, f.value]), [['Backlog', '3'], ['Building', '1'], ['Review', '0'], ['Changes', '0'], ['Waiting', '0'], ['Approved', '0']]);
  assert.deepEqual(unitFacts({ kind: 'ship', card: 'T-9', from: 'laneA', queue: 2 }).map((f) => [f.label, f.value, f.card]), [['Shipping', 'T-9', true], ['From', 'laneA', false], ['In queue', '2', false]]);
  assert.deepEqual(unitFacts({ kind: 'ship', card: null, from: null, queue: 0 }).map((f) => f.value), ['Nothing', '0']);
  const loop = unitFacts({ kind: 'loop', cadence: 'every 60 min', release: 'T-294', lastRun: NOW - 5 * 60_000 }, NOW);
  assert.deepEqual(loop.map((f) => [f.label, f.value]), [['Rhythm', 'every 60 min'], ['Current release', 'T-294'], ['Last run', '5 min ago']]);
  assert.equal(loop[1].card, true);
  assert.deepEqual(unitFacts({ kind: 'prod', status: 'live' }), []);
  assert.deepEqual(unitFacts(null), []);
});

test('cleanTitle + releaseRows: emoji/UX prefix gone, newest first, ago text', () => {
  assert.equal(cleanTitle('🎨 UX: Console v2 R7c: v2 at /'), 'Console v2 R7c: v2 at /');
  assert.equal(cleanTitle('Plain title'), 'Plain title');
  const rows = releaseRows([
    { id: 'T-1', title: '🎨 UX: old', at: new Date(NOW - 3 * 3600_000).toISOString() },
    { id: 'T-2', title: 'new', at: new Date(NOW - 10 * 60_000).toISOString() },
  ], NOW);
  assert.deepEqual(rows, [{ id: 'T-2', title: 'new', ago: '10 min ago' }, { id: 'T-1', title: 'old', ago: '3 h ago' }]);
});

test('splitJob, lastMessages, learningRows', () => {
  assert.deepEqual(splitJob('Reviews the diff. Read-only. Use before merge.'), { first: 'Reviews the diff.', rest: 'Read-only. Use before merge.' });
  assert.deepEqual(splitJob('One line only'), { first: 'One line only', rest: '' });
  const msgs = Array.from({ length: 8 }, (_, i) => ({ ts: i, text: `m${i}` }));
  assert.deepEqual(lastMessages(msgs).map((m) => m.text), ['m7', 'm6', 'm5', 'm4', 'm3']);
  assert.deepEqual(learningRows(['- **architect** · first', '- 2026-12-24 · **architect** · second']), ['second', 'first']);
});

test('unitFacts: lastRun 0 → Not yet; map and panel share status words', async () => {
  const { statusWord: mw } = await import('../server/public/v2/js/map-logic.js');
  assert.equal(unitFacts({ kind: 'loop', lastRun: 0 }).find((f) => f.label === 'Last run').value, 'Not yet');
  for (const s of ['failed', 'error', 'working', 'planned', 'on-demand']) assert.equal(statusWord(s).word, mw(s));
});
