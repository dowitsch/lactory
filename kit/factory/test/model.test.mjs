// node --test factory/test/model.test.mjs — pure console selectors (no DOM).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  needItems, shortToolLine, pickCurrent, foremanState, laneSnap, visibleLanes, timelineItems, kanbanColumns, trainFront, approveCheck, rankMove,
  toSceneModel, md, esc, safeHttpUrl, normalizeView, groupSteps, composerModel, workModel, janitorModel, boardSummary, usageModel, activityList, stageRows,
} from '../server/public/js/model.js';

const NOW = new Date(2026, 11, 20, 14, 0, 0).getTime();
const runner = (over = {}) => ({ status: 'idle', queued: 0, pending: [], background: [], steps: [], turnStarted: 0, resumeAt: 0, ...over });
const base = (over = {}) => ({
  now: NOW, stage: 'build', stageTask: null, lanes: {}, agents: [], activity: [], timeline: [], board: { tasks: [] },
  gates: [], metrics: { tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, cost: 0, ciPass: 0, ciFail: 0 },
  tokenSpark: [], runner: runner(), product: runner(), quick: runner(), bob: null, janitor: null, laneB: null,
  shipping: { now: null, queue: [] }, fullSend: { on: false, since: 0 }, night: { on: false }, team: { auto: true }, ...over,
});
const ask = (id, qs = [{ question: 'Which?', options: [{ label: 'A' }] }]) => ({ id, tool: 'AskUserQuestion', input: { questions: qs }, ts: 1 });

test('needItems collects questions, permissions and gates from every lane', () => {
  const s = base({
    runner: runner({ pending: [ask('q1')] }),
    product: runner({ pending: [{ id: 'p1', tool: 'Bash', input: { command: 'ls' } }] }),
    janitor: runner({ pending: [ask('q2')] }),
    quick: runner({ pending: [{ id: 'p2', tool: 'Edit', input: {} }] }),
    laneB: runner({ pending: [{ id: 'p3', tool: 'Write', input: {} }] }),
    gates: [{ id: 'G-1', task: 'T-1', kind: 'dependency', question: 'Add pkg?', status: 'open' }],
  });
  const items = needItems(s);
  assert.deepEqual(items.map((i) => [i.id, i.kind, i.lane ?? null]), [
    ['G-1', 'gate', null], ['p3', 'permission', 'foreman-b'], ['p1', 'permission', 'product'],
    ['p2', 'permission', 'quick'], ['q1', 'question', 'foreman'], ['q2', 'question', 'janitor'],
  ]);
  assert.equal(items[0].gateKind, 'dependency', 'gate kind survives next to kind=gate');
  assert.deepEqual(needItems(null), []);
});

test('pickCurrent: one open Needs card, kept while it exists, else first unanswered', () => {
  assert.equal(pickCurrent(['g:G-1', 'p1:0'], 'p1:0'), 'p1:0');
  assert.equal(pickCurrent(['g:G-1', 'p1:0'], 'gone:0'), 'g:G-1');
  assert.equal(pickCurrent(['q:0', 'q:1'], '', ['q:0']), 'q:1');
  assert.equal(pickCurrent(['q:0'], '', ['q:0']), 'q:0');
  assert.equal(pickCurrent([], 'x'), '');
});

test('shortToolLine: only one short line may be allowed from the alarm bar', () => {
  assert.equal(shortToolLine('Bash', { command: 'git status' }), 'git status');
  assert.equal(shortToolLine('Bash', { command: 'a'.repeat(81) }), '');
  assert.equal(shortToolLine('Bash', { command: 'ls\nrm -rf x' }), '');
  assert.equal(shortToolLine('Edit', { file_path: 'a.txt', old_string: 'x', new_string: 'y' }), '');
  assert.equal(shortToolLine('Bash', {}), '');
  assert.equal(shortToolLine('Foo', {}), '', 'unknown tools always go through the sheet');
});

test('foremanState labels', () => {
  const f = (status) => [{ name: 'foreman', status }];
  assert.equal(foremanState(base({ runner: runner({ pending: [ask('a'), ask('b')] }) })).label, 'needs you (2)');
  assert.equal(foremanState(base({ gates: [{ id: 'G', kind: 'spec', question: '?' }] })).state, 'waiting');
  assert.equal(foremanState(base({ runner: runner({ status: 'busy' }), agents: f('working') })).label, 'working');
  assert.equal(foremanState(base({ runner: runner({ status: 'busy' }), agents: f('thinking') })).label, 'thinking');
  assert.equal(foremanState(base({ runner: runner({ status: 'idle' }) })).label, 'ready');
  assert.equal(foremanState(base({ runner: runner({ status: 'stopped' }) })).label, 'asleep');
  assert.equal(foremanState(base({ runner: null, agents: f('offline') })).label, 'offline');
  assert.equal(foremanState(base({ runner: null })).label, 'offline');
  assert.equal(foremanState(base({ runner: runner({ status: 'busy', queued: 2 }) })).text, 'foreman · thinking · 2 queued');
});

test('laneSnap maps every lane incl. foreman-b, and visibleLanes', () => {
  const s = base({ laneB: runner({ status: 'busy' }), janitor: runner({ say: 'hi' }) });
  assert.equal(laneSnap(s, 'foreman'), s.runner);
  assert.equal(laneSnap(s, 'foreman-b'), s.laneB);
  assert.equal(laneSnap(s, 'product'), s.product);
  assert.equal(laneSnap(s, 'quick'), s.quick);
  assert.equal(laneSnap(s, 'janitor'), s.janitor);
  assert.equal(laneSnap(base({ product: null }), 'product'), null, 'no fallback to the foreman runner');
  assert.deepEqual(visibleLanes(s), ['foreman', 'foreman-b', 'product', 'quick', 'bob', 'janitor']);
  assert.deepEqual(visibleLanes(base({ product: null })), ['foreman'], 'lanes hidden without product (as before)');
  assert.deepEqual(visibleLanes(base({ product: null, runner: null, readOnly: true, timeline: [{ lane: 'foreman-b', type: 'turn', ts: 1 }] })), ['foreman', 'foreman-b', 'product', 'quick', 'bob', 'janitor']);
});

test('timelineItems dedupes chat == turn and maps every event type', () => {
  const tl = [
    { type: 'chat', role: 'human', text: 'hi', ts: 1 },
    { type: 'chat', role: 'system', text: `[Gate G-1] ok\nmore`, ts: 2 },
    { type: 'chat', role: 'assistant', text: 'same as report', ts: 3 },
    { type: 'chat', role: 'assistant', text: 'interim', ts: 4 },
    { type: 'turn', text: 'same as report', durationMs: 4200, turnCost: 0.5, ts: 5 },
    { type: 'turn', text: '', ok: false, ts: 6 },
    { type: 'gate', action: 'approved', gate: 'G-1', detail: 'x', ts: 7 },
    { type: 'gate', action: 'rejected', gate: 'G-2', detail: 'y', ts: 8 },
    { type: 'permission', action: 'deny', detail: 'Bash rm', ts: 9 },
    { type: 'permission', detail: 'requested', ts: 10 },
    { type: 'signal', signal: 'ci-pass', ts: 11 },
    { type: 'signal', signal: 'ci-fail', ts: 12 },
    { type: 'signal', signal: 'deploy-start', detail: 'T-1', ts: 13 },
    { type: 'signal', signal: 'deploy-ok', detail: 'T-1', ts: 14 },
    { type: 'signal', signal: 'deploy-fail', detail: 'boom', ts: 15 },
    { type: 'task', action: 'done', task: 'T-1', detail: 'done', ts: 16 },
    { type: 'learn', detail: 'rule', ts: 17 },
    { type: 'janitor', detail: 'mopped', ts: 18 },
    { type: 'night', loop: true, detail: 'team loop', ts: 19 },
    { type: 'night', detail: 'night on', ts: 20 },
    { type: 'cycle', detail: 'cycle 2', ts: 21 },
    { type: 'runner', action: 'exit', detail: 'exited 1', ts: 22 },
    { type: 'turn', lane: 'product', text: 'other lane', ts: 23 },
  ];
  const items = timelineItems(base({ timeline: tl }), 'foreman');
  assert.deepEqual(items.map((i) => i.kind), ['human', 'event', 'assistant', 'report', 'report', ...Array(15).fill('event')]);
  assert.equal(items[1].text, 'console → foreman: [Gate G-1] ok');
  assert.equal(items[2].text, 'interim');
  assert.deepEqual([items[3].durationS, items[3].cost, items[3].err], [4, 0.5, false]);
  assert.deepEqual([items[4].text, items[4].err], ['(no text)', true]);
  const ev = items.slice(5).map((i) => [i.tone, i.icon]);
  assert.deepEqual(ev, [['ok', '🚦'], ['bad', '🚦'], ['bad', '🔐'], ['ok', '✅'], ['bad', '🔴'], ['', '🚀'], ['ok', '🚀'], ['bad', '💥'],
    ['ok', '📋'], ['learn', '🧠'], ['janitor', '🧹'], ['night', '🔁'], ['night', '🌙'], ['', '🔁'], ['bad', '⚙︎']]);
  assert.equal(items.find((i) => i.text.startsWith('deployed')).text, 'deployed T-1 → production');
  assert.deepEqual(timelineItems(base({ timeline: tl }), 'product').map((i) => i.text), ['other lane']);
});

test('kanbanColumns: full-send rename, changes first, rank, done newest 12', () => {
  const tasks = [
    { id: 'T-1', status: 'backlog', rank: 10 }, { id: 'T-2', status: 'changes', rank: 30 }, { id: 'T-3', status: 'ready', rank: 5 },
    { id: 'T-4', status: 'waiting', rank: 1 }, { id: 'T-5', status: 'dropped' },
    ...Array.from({ length: 14 }, (_, i) => ({ id: `D-${i}`, status: 'done', updated: `2026-12-${String(i + 1).padStart(2, '0')}` })),
  ];
  const cols = kanbanColumns(tasks);
  assert.deepEqual(cols.map((c) => c.id), ['backlog', 'doing', 'waiting', 'approved', 'done']);
  assert.deepEqual(cols[0].tasks.map((t) => t.id), ['T-2', 'T-3', 'T-1']);
  assert.equal(cols[2].title, 'Your review');
  assert.equal(cols[4].tasks.length, 12);
  assert.equal(cols[4].tasks[0].id, 'D-13');
  assert.equal(cols[4].total, 14);
  assert.deepEqual(cols[4].older.map((t) => t.id), ['D-1', 'D-0']);
  assert.equal(kanbanColumns(tasks, { fullSend: true })[2].title, '🚀 Auto-approved');
});

test('trainFront, approve-blocked list and keyboard ranking', () => {
  const tasks = [
    { id: 'A', status: 'done' }, { id: 'B', status: 'building', after: 'A' }, { id: 'C', status: 'waiting', after: 'B' },
    { id: 'D', status: 'waiting', after: 'C' }, { id: 'L', status: 'waiting', after: 'L2' }, { id: 'L2', status: 'waiting', after: 'L' },
  ];
  assert.deepEqual(trainFront(tasks, 'D').map((t) => t.id), ['C', 'B', 'A']);
  assert.deepEqual(trainFront(tasks, 'L').map((t) => t.id), ['L2', 'L'], 'loops terminate');
  const chk = approveCheck(tasks, 'D');
  assert.deepEqual(chk.front.map((t) => t.id), ['C', 'B']);
  assert.deepEqual(chk.blocked.map((t) => t.id), ['B']);
  assert.deepEqual(approveCheck(tasks, 'C').blocked.map((t) => t.id), ['B']);

  const bl = [{ id: 'x', status: 'backlog', rank: 10 }, { id: 'y', status: 'spec', rank: 20 }, { id: 'z', status: 'changes', rank: 30 }, { id: 'w', status: 'building', rank: 1 }];
  assert.equal(rankMove(bl, 'z', 'top'), 'x');
  assert.equal(rankMove(bl, 'y', 'up'), 'x');
  assert.equal(rankMove(bl, 'x', 'down'), 'z');
  assert.equal(rankMove(bl, 'y', 'down'), null, 'null = to the end');
  assert.equal(rankMove(bl, 'x', 'up'), undefined);
  assert.equal(rankMove(bl, 'z', 'down'), undefined);
  assert.equal(rankMove(bl, 'w', 'up'), undefined, 'only backlog cards rank');
});

test('toSceneModel: crates, hot, needsYou, stages, lane characters, pa, flash', () => {
  const s = base({
    stage: 'verify', stageTask: 'T-1',
    lanes: { A: { stage: 'verify', stageTask: 'T-1' }, B: { stage: 'review', stageTask: 'T-2' } },
    board: { tasks: [
      { id: 'T-1', status: 'building', size: 'M' }, { id: 'T-2', status: 'building', train: 'x', after: 'T-1' },
      { id: 'T-3', status: 'backlog' }, { id: 'T-4', status: 'spec' }, { id: 'T-5', status: 'ready', size: 'XL' },
      { id: 'T-6', status: 'changes' }, { id: 'T-7', status: 'review' }, { id: 'T-8', status: 'waiting' },
      { id: 'T-9', status: 'approved' }, { id: 'T-10', status: 'done' }, { id: 'T-11', status: 'dropped' }, { id: 'T-12', status: 'backlog' },
    ] },
    gates: [{ id: 'G-1', task: 'T-12', kind: 'spec', question: '?' }],
    laneB: runner({ status: 'busy', live: { phase: 'tool', label: 'Bash' } }),
    activity: Array.from({ length: 7 }, (_, i) => ({ ts: i, agent: 'foreman', type: 'dispatch', target: `a${i}`, detail: 'go' })),
    timeline: [{ type: 'signal', signal: 'ci-fail', ts: 50 }, { type: 'signal', signal: 'deploy-start', ts: 60 }, { type: 'signal', signal: 'deploy-ok', ts: 70 }],
    tokenSpark: [1, 2, 300],
    fullSend: { on: true, since: 1 },
    shipping: { now: 'T-9', queue: ['T-8'] },
  });
  const m = toSceneModel(s, { bootTs: 10, speaking: 'foreman', listening: null });
  const at = Object.fromEntries(m.crates.map((c) => [c.id, c.at]));
  assert.deepEqual(at, { 'T-1': 'verify', 'T-2': 'review', 'T-3': 'intake', 'T-4': 'spec', 'T-5': 'plan', 'T-6': 'build', 'T-7': 'review', 'T-8': 'approve', 'T-9': 'ship', 'T-12': 'intake' });
  assert.deepEqual(m.crates.filter((c) => c.hot).map((c) => c.id), ['T-1', 'T-2']);
  assert.deepEqual(m.crates.filter((c) => c.needsYou).map((c) => c.id), ['T-8', 'T-12']);
  assert.deepEqual(m.crates.filter((c) => c.changes).map((c) => c.id), ['T-6']);
  assert.equal(m.crates.find((c) => c.id === 'T-5').size, null);
  assert.deepEqual([m.crates[1].train, m.crates[1].after], ['x', 'T-1']);
  assert.equal(m.doneCount, 1);
  assert.deepEqual(m.stages, [{ lane: 'A', stage: 'verify', task: 'T-1' }, { lane: 'B', stage: 'review', task: 'T-2' }]);
  assert.deepEqual(m.needs, 1);
  assert.equal(m.tokPerMin, 300);
  assert.equal(m.fullSend, true);
  assert.equal(m.night, false);
  assert.deepEqual(m.shipping, { now: 'T-9', queue: ['T-8'] });
  assert.equal(m.agents.find((a) => a.name === 'foreman-b').status, 'working', 'lane B foreman appears on the floor');
  assert.deepEqual(m.pa.map((p) => p.text), ['→ a6: go', '→ a5: go', '→ a4: go', '→ a3: go', '→ a2: go']);
  assert.deepEqual(m.flash, { ts: 70, kind: 'deploy-ok' }, 'latest ci/deploy signal, deploy-start ignored');
  assert.equal(toSceneModel(s, { bootTs: 70 }).flash, null, 'never flashes what was there at first paint');
  assert.deepEqual([m.speaking, m.listening], ['foreman', null]);
  assert.equal(toSceneModel(base({ now: new Date(2026, 11, 20, 23, 30).getTime() })).night, true);
  assert.equal(toSceneModel(base({ now: new Date(2026, 11, 20, 6, 59).getTime() })).night, true);
  assert.deepEqual(toSceneModel(base({ lanes: {}, stage: 'plan', stageTask: 'T-3' })).stages, [{ lane: 'A', stage: 'plan', task: 'T-3' }]);
  assert.equal(toSceneModel(base({ runner: null })).shift, 'read-only');
  assert.equal(toSceneModel(base({ readOnly: true })).shift, 'read-only');
  assert.equal(toSceneModel(base({ runner: runner({ status: 'busy' }) })).shift, 'running');
  assert.equal(toSceneModel(base()).shift, 'ready');
  assert.equal(toSceneModel(base({ runner: runner({ status: 'stopped' }) })).shift, 'asleep');
});

test('janitor say rules', () => {
  const j = (over) => janitorModel(base({ janitor: { status: 'idle', pending: [], say: '', report: null, ...over } }));
  assert.equal(j({ status: 'busy', live: { label: 'Reading logs' } }).say, '🧽 Reading logs…');
  assert.equal(j({ working: true }).say, '🧽 Inspecting the factory…');
  assert.equal(j({ report: { ts: NOW - 14 * 60_000, detail: 'Fixed X\nmore' } }).say, 'Fixed X');
  assert.equal(j({ report: { ts: NOW - 16 * 60_000, detail: 'old' }, say: 'hello' }).say, 'hello', 'reports older than 15 min are stale');
  assert.equal(j({}).say, 'Just mopping. Nothing to see here.');
  assert.match(janitorModel(base({ janitor: null })).say, /^Zzz… \(napping/);
  const night = janitorModel(base({ night: { on: true }, janitor: { status: 'idle', say: 'eh' } }));
  assert.deepEqual([night.asleep, night.say], [true, 'Zzz… one eye open. eh']);
  assert.equal(j({ say: 'x'.repeat(200) }).say.length, 139);
  assert.equal(toSceneModel(base({ janitor: { status: 'busy' } })).janitor.busy, true);
});

test('md() escapes HTML before formatting', () => {
  const html = md('**hi** <script>alert(1)</script> [x](javascript:alert(1)) `<b>` [ok](https://a.b/c?d="e")\n- one\n- two\n```\n<i>code</i>\n```');
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('<b>hi</b>'));
  assert.ok(!html.includes('href="javascript'));
  assert.ok(html.includes('<code>&lt;b&gt;</code>'));
  assert.ok(html.includes('<ul><li>one</li><li>two</li></ul>'));
  assert.ok(html.includes('<pre><code>&lt;i&gt;code&lt;/i&gt;\n</code></pre>'));
  assert.ok(html.includes('href="https://a.b/c?d=&quot;e&quot;"'), 'quotes stay escaped inside href');
  assert.equal(esc(`<a href="x">'&`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
});

test('views, composer, work panel, summaries', () => {
  assert.equal(normalizeView('console'), 'talk');
  assert.equal(normalizeView('kanban'), 'board');
  assert.equal(normalizeView('stats'), 'floor'); // T-092: stats live in the ⚙ sheet
  assert.equal(normalizeView('nope'), 'floor');

  const c = composerModel(base({ runner: runner({ status: 'busy', turnStarted: NOW - 65_000, queued: 1 }) }), 'foreman', NOW);
  assert.deepEqual([c.disabled, c.canStop, c.chips], [false, true, true]);
  assert.match(c.hint, /^Working for 1m · new messages are queued/);
  assert.equal(composerModel(base(), 'product', NOW).chips, false);
  assert.equal(composerModel(base({ readOnly: true }), 'foreman', NOW).disabled, true);
  assert.match(composerModel(base({ readOnly: true }), 'foreman', NOW).hint, /read-only/);
  assert.match(composerModel(base({ runner: runner({ resumeAt: NOW + 60_000 }) }), 'foreman', NOW).hint, /Usage limit/);
  assert.match(composerModel(base({ runner: runner({ status: 'stopped' }) }), 'foreman', NOW).hint, /asleep/);
  assert.equal(composerModel(base({ laneB: null }), 'foreman-b', NOW).disabled, true);

  assert.equal(workModel(runner(), NOW, true), null);
  assert.deepEqual(workModel(runner({ background: [{ who: 'architect' }, { who: 'qa' }] }), NOW, true), { kind: 'background', count: 2, names: 'architect, qa' });
  assert.deepEqual(workModel(runner({ status: 'busy' }), NOW, false), { kind: 'disconnected' });
  const w = workModel(runner({ status: 'busy', turnStarted: NOW - 200_000, live: { phase: 'tool', label: 'Bash', since: NOW - 100_000, chars: 2500 },
    steps: Array.from({ length: 10 }, (_, i) => ({ state: i === 9 ? 'run' : 'ok', who: i === 9 ? 'architect' : 'foreman', label: `s${i}`, ts: NOW - 3000, ms: 1000 })) }), NOW, true);
  assert.deepEqual([w.kind, w.stale, w.steps.length, w.steps.at(-1).who, w.steps.at(-1).dur, w.steps[0].dur, w.chars, w.elapsed], ['live', true, 8, 'architect', '3s', '1s', '3k', '1m 40s']);

  const b = boardSummary([{ id: '1', status: 'done' }, { id: '2', status: 'dropped' }, { id: '3', status: 'waiting' }, { id: '4', status: 'building' }, { id: '5', status: 'backlog' }]);
  assert.deepEqual([b.shipped, b.total, b.next, b.doing, b.you, b.done, b.open.length], [1, 4, 1, 1, 1, 1, 3]);
  const u = usageModel(base({ metrics: { tokens: { input: 10, cacheRead: 30, cacheWrite: 0, output: 5 }, cost: 2, ciPass: 3, ciFail: 1 }, tokenSpark: [0, 5, 10],
    agents: [{ name: 'a', tokens: { output: 10 } }, { name: 'b', tokens: { output: 20 } }, { name: 'c', tokens: {} }] }));
  assert.deepEqual([u.input, u.cachedPct, u.ciPass, u.ciTotal, u.spark.map((x) => x.pct), u.top.map((t) => t.name)], [40, 75, 3, 4, [0, 50, 100], ['b', 'a']]);
  assert.deepEqual(activityList(base({ activity: [{ ts: 1, agent: 'g', type: 'guard', decision: 'deny', detail: 'rm' }, { ts: 2, agent: 'f', type: 'returned', target: 'qa' }] })).map((a) => a.text), ['← qa done', 'guard deny: rm']);
  const rows = stageRows(base({ lanes: { B: { stage: 'plan' }, A: { stage: 'approve', stageTask: 'T-1' } } }));
  assert.deepEqual(rows.map((r) => r.lane), ['A', 'B']);
  assert.deepEqual(rows[0].steps.find((x) => x.state === 'now'), { stage: 'approve', state: 'now', gate: true, task: 'T-1' });
});

test('safeHttpUrl only lets http(s) links through', () => {
  assert.equal(safeHttpUrl('https://p.example/x'), 'https://p.example/x');
  assert.equal(safeHttpUrl('/preview/1'), '/preview/1');
  assert.equal(safeHttpUrl('javascript:alert(1)'), '');
  assert.equal(safeHttpUrl(' JaVaScRiPt:alert(1)'), '');
  assert.equal(safeHttpUrl('data:text/html,x'), '');
  assert.equal(safeHttpUrl(null), '');
});

test('groupSteps collapses event/assistant runs between messages and replies into one steps row', () => {
  const ev = (ts, tone = '') => ({ kind: 'event', key: `e:${ts}`, ts, tone, icon: '⚙︎', text: `step ${ts}` });
  const items = [
    { kind: 'human', key: 'h:1', ts: 1, text: 'go' },
    ev(2), { kind: 'assistant', key: 'a:3', ts: 3, text: 'checking\nmore' }, ev(4, 'bad'),
    { kind: 'report', key: 't:5', ts: 5, text: 'done' },
    ev(6, 'ok'),
  ];
  const g = groupSteps(items);
  assert.deepEqual(g.map((x) => x.kind), ['human', 'steps', 'report', 'steps']);
  assert.equal(g[1].count, 3);
  assert.equal(g[1].tone, 'bad');
  assert.equal(g[1].key, 's:e:2');
  assert.equal(g[1].last, '⚙︎ step 4');
  assert.equal(g[3].count, 1);
  assert.equal(g[3].tone, 'ok');
  assert.equal(groupSteps([{ kind: 'assistant', key: 'a:1', ts: 1, text: '\nfirst line\nsecond' }])[0].last, 'first line');
  assert.deepEqual(groupSteps([]), []);
});

test('timelineItems: lane-less bob ticket events land in the bob lane (T-122)', () => {
  const tl = [{ type: 'bob', agent: 'bob', ts: 1, detail: 'B-1 new from Anna' }, { type: 'bob', ts: 2, detail: 'quick is off', failed: true }];
  const items = timelineItems(base({ timeline: tl }), 'bob');
  assert.deepEqual(items.map((i) => [i.icon, i.tone, i.text]), [['🛟', '', 'B-1 new from Anna'], ['🛟', 'bad', 'quick is off']]);
  assert.equal(timelineItems(base({ timeline: tl }), 'foreman').length, 0);
});
