import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { teamNow, boardNow, liveNow, usage, tourSteps } from '../server/public/v2/js/watch-logic.js';
import { teamMessages } from '../lib/architecture.mjs';
import { normalize, validate } from '../lib/design.mjs';
const design = (n) => normalize(JSON.parse(fs.readFileSync(new URL(`../designs/${n}.json`, import.meta.url), 'utf8')));

test('teamNow: a busy team shows its card and sentence, a free one its last report', () => {
  const s = { board: { tasks: [{ id: 'T-2', title: 'Reminders', status: 'building' }, { id: 'T-1', title: 'Old', status: 'done' }] }, gates: [], lanes: { A: { stage: 'build', stageTask: 'T-2' } }, runner: { status: 'busy', working: true, background: [{ who: 'code-reviewer' }, { who: 'code-reviewer' }], pending: [] }, product: { status: 'idle', pending: [] }, timeline: [{ ts: 1, type: 'turn', lane: 'product', text: '**Two cards** are ready' }] };
  const a = teamNow(s, 'foreman'); assert.equal(a.state, 'working'); assert.deepEqual(a.card, { id: 'T-2', title: 'Reminders' }); assert.match(a.line, /T-2 Reminders/); assert.deepEqual(a.with, ['code-reviewer']);
  const p = teamNow(s, 'product'); assert.deepEqual([p.state, p.card], ['idle', null]); assert.match(p.line, /Two cards/); assert.ok(!p.line.includes('**'));
  const n = teamNow({ ...s, gates: [{ id: 'g1', status: 'open', task: 'T-2', lane: 'foreman', title: 'Which login?' }] }, 'foreman'); assert.equal(n.state, 'needs'); assert.ok(!/^needs you/i.test(n.line), n.line); // the card already says so
  s.lanes.A.stageTask = 'T-1'; assert.equal(teamNow(s, 'foreman').card, null); // a finished card is not "now"
});

test('boardNow and liveNow count what the map shows', () => {
  const t = (id, status, updated) => ({ id, title: id, status, updated });
  const tasks = [t('T-1', 'done', '2026-12-01T10:00:00Z'), t('T-2', 'done', '2026-12-02T10:00:00Z'), t('T-3', 'review'), t('T-4', 'waiting'), t('T-5', 'backlog'), t('T-6', 'dropped')];
  assert.deepEqual(boardNow(tasks).map(([, n]) => n), [1, 1, 1, 2]);
  const l = liveNow({ board: { tasks }, shipping: { now: { id: 'T-4' }, queue: [1] } }); assert.deepEqual([l.now, l.queue, l.last.map((x) => x.id)], ['T-4', 1, ['T-2', 'T-1']]);
});

test('messages between teams come from the chat log; only cards on this map count', () => {
  const chat = (lane, text, ts) => ({ type: 'chat', role: 'human', lane, text, ts });
  const m = teamMessages([chat('foreman', '[from janitor] hi', 1), chat('foreman', '[WORK from janitor: do this] fix it', 2), chat('product', 'a new idea', 3), chat('foreman', 'Console restarted by the janitor to load', 4), chat('foreman', '[SENT BACK by gone: fix this] x', 5)]);
  assert.deepEqual(m.find((x) => x.from === 'janitor'), { from: 'janitor', to: 'foreman', count: 2, last: 'fix it', lastTs: 2 });
  const u = usage({ messages: m, comms: [{ from: 'foreman', to: 'code-reviewer', count: 3 }] }, ['you', 'foreman', 'janitor', 'product']);
  assert.deepEqual([...u.pairs.keys()].sort(), ['janitor>foreman', 'you>product']); assert.equal(u.total, 3); assert.deepEqual(u.agents.foreman, [{ id: 'code-reviewer', count: 3 }]);
});

test('the tour tells the way through this factory, not a fixed one', () => {
  const all = design('standard'); const std = tourSteps(all, all.teams.map((t) => t.id)); assert.ok(std.some((s) => s.ids.includes('ux'))); assert.match(std[0].text, /Product/);
  const mini = design('mini'); const on = mini.teams.filter((t) => t.enabled !== false).map((t) => t.id); const m = tourSteps(mini, on);
  for (const s of m) for (const id of s.ids) assert.ok(['you', 'board', 'live', ...on].includes(id), `${id} is not in Mini`);
  assert.ok(tourSteps(mini, ['product']).some((s) => s.title === 'Nobody builds it'));
  assert.ok(!tourSteps({ ...mini, checks: { ...mini.checks, tests: false } }, on).some((s) => /tests must/.test(s.title)));
});

test('"live" is a card on the map, so no team can take the name', () => {
  const d = design('mini'); d.teams.push({ id: 'live', name: 'Live', job: '', leader: { agent: 'x' }, steps: [], members: [], triggers: [], mcp: [] });
  assert.ok(validate(d, ['x']).some((e) => /"live" is taken/.test(e)));
});
