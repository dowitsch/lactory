// node --test factory/test/v2.test.mjs — console v2 pure helpers (no DOM).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  duration, inboxItems, gateLane, gatePreview, capLines, receiptText, laneState, statusSentence, laneWord, reportParts,
  conversationRows, runLabel, parseHash, defaultLane, unread, lastReportLine, laneLine, canPitchIdea, withAnswered, writeHashFor,
  formatTokens, parseRunId, liveFacts, runView,
} from '../server/public/v2/js/logic.js';
import { clock } from '../server/public/js/model.js';

const NOW = new Date(2026, 11, 25, 14, 0, 0).getTime();
const MIN = 60_000;
const runner = (over = {}) => ({ status: 'idle', queued: 0, pending: [], background: [], steps: [], turnStarted: 0, resumeAt: 0, ...over });
const base = (over = {}) => ({
  now: NOW, stage: 'idle', stageTask: null, lanes: {}, agents: [], activity: [], timeline: [], board: { tasks: [] }, gates: [],
  runner: runner(), product: runner(), quick: null, bob: null, janitor: null, laneB: null, ux: null, readOnly: false, ...over,
});
const ask = (id, n = 1) => ({ id, tool: 'AskUserQuestion', ts: 1, input: { questions: Array.from({ length: n }, (_, i) => ({ question: `Q${i}?`, options: [{ label: 'A' }] })) } });
const bash = (id, command = 'git status') => ({ id, tool: 'Bash', ts: 1, input: { command } });

test('duration formats seconds, minutes and hours', () => {
  assert.equal(duration(40_000), '40 s');
  assert.equal(duration(3 * MIN), '3 min');
  assert.equal(duration(65 * MIN), '1 h 5 min');
  assert.equal(duration(120 * MIN), '2 h');
  assert.equal(duration(-5), '0 s');
  assert.equal(duration(300), '<1 s');
  assert.equal(duration(0), '0 s');
});

test('inboxItems orders gates → permissions → questions and tags lanes + keys', () => {
  const s = base({
    product: runner({ pending: [ask('q1')] }),
    runner: runner({ pending: [bash('p1')] }),
    gates: [{ id: 'G-12', question: 'Ship it?', task: 'T-9', kind: 'merge', by: 'foreman' }],
    board: { tasks: [{ id: 'T-9', lane: 'B', status: 'waiting', preview: 'https://t-9.preview.example.test' }] },
  });
  const items = inboxItems(s);
  assert.deepEqual(items.map((i) => i.key), ['g:G-12', 'p:p1', 'q:q1']);
  assert.deepEqual(items.map((i) => i.lane), ['foreman-b', 'foreman', 'product']);
  assert.equal(items[0].preview, 'https://t-9.preview.example.test');
});

test('gateLane falls back to the opener lane, then lane A; gatePreview reads URLs from the question', () => {
  const s = base();
  assert.equal(gateLane(s, { id: 'G-1', by: 'ux' }), 'ux');
  assert.equal(gateLane(s, { id: 'G-1', by: 'architect' }), 'foreman');
  assert.equal(gatePreview(s, { question: 'Switch to v2? See https://factory-next.preview.example.test/v2/.' }), 'https://factory-next.preview.example.test/v2/');
  assert.equal(gatePreview(s, { question: 'No link here' }), '');
  const bad = base({ board: { tasks: [{ id: 'T-1', preview: 'javascript:alert(1)' }] } });
  assert.equal(gatePreview(bad, { task: 'T-1', question: '' }), '');
});

test('capLines caps long command previews', () => {
  assert.deepEqual(capLines('a\nb'), { text: 'a\nb', more: 0 });
  const r = capLines(Array.from({ length: 9 }, (_, i) => `l${i}`).join('\n'), 6);
  assert.equal(r.more, 3);
  assert.equal(r.text.split('\n').length, 6);
});

test('receiptText per kind', () => {
  const ts = new Date(2026, 11, 25, 14, 2).getTime();
  assert.match(receiptText({ kind: 'gate', id: 'G-12' }, 'approved', ts), new RegExp(`^Approved G-12 · ${clock(ts)}$`));
  assert.match(receiptText({ kind: 'gate', id: 'G-12' }, 'rejected', ts), /^Rejected G-12/);
  assert.match(receiptText({ kind: 'permission', tool: 'Bash' }, 'deny', ts), /^Denied Bash/);
  assert.match(receiptText({ kind: 'permission', tool: 'Bash' }, 'allow', ts), /^Allowed Bash/);
  assert.match(receiptText({ kind: 'question', input: { questions: [{}] } }, 'Columns', ts), new RegExp(`^Answered “Columns” · ${clock(ts)}$`));
  assert.match(receiptText({ kind: 'question', input: { questions: [{}, {}, {}] } }, '', ts), /^Sent 3 answers/);
});

test('laneState: needs beats working, offline without a runner', () => {
  assert.equal(laneState(base(), 'foreman'), 'idle');
  assert.equal(laneState(base({ runner: runner({ status: 'busy' }) }), 'foreman'), 'working');
  assert.equal(laneState(base({ runner: runner({ status: 'busy', pending: [bash('p')] }) }), 'foreman'), 'needs');
  assert.equal(laneState(base({ gates: [{ id: 'G-1', question: '?', by: 'foreman' }] }), 'foreman'), 'needs');
  assert.equal(laneState(base(), 'ux'), 'offline');
});

test('statusSentence: card, pipeline step, elapsed, needs, idle, asleep, offline', () => {
  const s = base({
    lanes: { A: { stage: 'build', stageTask: 'T-280' } },
    board: { tasks: [{ id: 'T-280', title: 'Guest list', status: 'building', lane: 'A' }] },
    runner: runner({ status: 'busy', turnStarted: NOW - 12 * MIN }),
  });
  assert.equal(statusSentence(s, 'foreman', NOW), 'building T-280 Guest list · step build 3/6 · 12 min');
  assert.equal(laneWord(s, 'foreman'), 'building');
  assert.equal(statusSentence(base({ runner: runner({ status: 'busy', turnStarted: NOW - 40_000, live: { label: 'Running make ci' } }) }), 'foreman', NOW), 'running make ci · 40 s');
  assert.equal(statusSentence(base({ runner: runner({ pending: [bash('p'), ask('q')] }) }), 'foreman', NOW), 'needs you · allow Bash? · 2 open');
  assert.equal(statusSentence(base(), 'foreman', NOW), 'idle');
  assert.equal(statusSentence(base({ runner: runner({ status: 'stopped' }) }), 'foreman', NOW), 'asleep · your next message wakes it');
  assert.equal(statusSentence(base(), 'ux', NOW), 'not running on this host');
  assert.match(statusSentence(base({ runner: runner({ resumeAt: NOW + MIN }) }), 'foreman', NOW), /^usage limit · resumes/);
});

test('reportParts: first non-empty line without markdown markers, rest kept', () => {
  assert.deepEqual(reportParts('\n## **T-271 in review**, 1 finding\n\n- detail'), { head: 'T-271 in review, 1 finding', rest: '- detail' });
  assert.deepEqual(reportParts('one line'), { head: 'one line', rest: '' });
  assert.deepEqual(reportParts(''), { head: '', rest: '' });
  const long = `I built GET /api/janitor for the console v2 pages, and it's on main. It goes live the next time the console restarts, which happens automatically.\nMore`;
  assert.deepEqual(reportParts(long), { head: "I built GET /api/janitor for the console v2 pages, and it's on main.", rest: 'It goes live the next time the console restarts, which happens automatically.\n\nMore' });
});

test('conversationRows collapses consecutive tool steps into one run row with duration; live while busy', () => {
  const tl = [
    { ts: NOW - 10 * MIN, type: 'chat', role: 'human', text: 'go' },
    { ts: NOW - 9 * MIN, type: 'task', task: 'T-1', action: 'move', detail: 'building' },
    { ts: NOW - 8 * MIN, type: 'chat', role: 'assistant', text: 'Dispatching builder\nmore' },
    { ts: NOW - 6 * MIN, type: 'signal', signal: 'ci-pass' },
    { ts: NOW - 5 * MIN, type: 'turn', text: 'Done.\nDetails', durationMs: 300000 },
    { ts: NOW - 4 * MIN, type: 'learn', detail: 'x' },
  ];
  const rows = conversationRows(base({ timeline: tl }), 'foreman');
  assert.deepEqual(rows.map((r) => r.kind), ['human', 'run', 'report', 'run']);
  assert.equal(rows[1].count, 3);
  assert.equal(runLabel(rows[1]), '3 steps · 3 min');
  assert.equal(rows[1].last, 'make ci green');
  assert.equal(rows[3].live, undefined);
  const busy = conversationRows(base({ timeline: tl, runner: runner({ status: 'busy' }) }), 'foreman');
  assert.equal(busy.at(-1).live, true);
  assert.equal(runLabel({ count: 1, ms: 0 }), '1 step · 0 s');
});

test('parseHash + defaultLane: deep link → open need → stored → lane A', () => {
  assert.deepEqual(parseHash('#lane=ux'), { view: 'lane', lane: 'ux' });
  assert.deepEqual(parseHash('#inbox'), { view: 'inbox' });
  assert.deepEqual(parseHash('#lane=nope'), { view: 'lane', lane: null, fix: true });
  assert.equal(parseHash(''), null);
  const s = base({ product: runner({ pending: [ask('q')] }) });
  assert.equal(defaultLane(s, { hashLane: 'janitor', stored: 'foreman' }), 'janitor');
  assert.equal(defaultLane(s, { stored: 'foreman' }), 'product');
  assert.equal(defaultLane(base(), { stored: 'product' }), 'product');
  assert.equal(defaultLane(base(), { stored: 'ux' }), 'foreman'); // ux not running here → not visible
  assert.equal(defaultLane(base()), 'foreman');
});

test('unread + lastReportLine', () => {
  const s = base({ timeline: [{ ts: 5, type: 'turn', lane: 'product', text: '**Card added** T-300\nmore' }] });
  assert.equal(unread(s, 'product', {}), true);
  assert.equal(unread(s, 'product', { product: 5 }), false);
  assert.equal(lastReportLine(s, 'product'), 'Card added T-300');
  assert.equal(lastReportLine(s, 'foreman'), '');
});

test('parseHash: unknown lane falls back (lane null + fix) and keeps the card; known lanes untouched', () => {
  assert.deepEqual(parseHash('#lane=ghost&card=T-4'), { view: 'lane', lane: null, fix: true, card: 'T-4' });
  assert.equal(parseHash('#lane=foreman').fix, undefined);
  assert.equal(parseHash('#nonsense'), null);
  // the clean hash main.js writes for the fallback lane
  assert.equal(writeHashFor({ view: 'lane', lane: 'foreman', card: 'T-4' }), '#lane=foreman&card=T-4');
});

test('laneLine: switcher row says "needs you" once (the word), the line names what', () => {
  const s = base({ runner: runner({ pending: [bash('p1')] }) });
  assert.equal(laneWord(s, 'foreman'), 'needs you');
  assert.equal(laneLine(s, 'foreman', NOW), 'allow Bash?');
  const idle = base({ timeline: [{ ts: 5, type: 'turn', lane: 'product', text: 'Card added T-300' }] });
  assert.equal(laneLine(idle, 'product', NOW), 'Card added T-300');
  assert.equal(laneLine(idle, 'foreman', NOW), 'idle');
});

test('canPitchIdea: only when the Product lane runs here', () => {
  assert.equal(canPitchIdea(base()), true);
  assert.equal(canPitchIdea(base({ product: null })), false);
  assert.equal(canPitchIdea(base({ product: null, readOnly: true })), false);
});

test('withAnswered: answered keys vanish from needs + lane state at once, raw snapshot untouched', () => {
  const s = base({ runner: runner({ pending: [bash('p1')] }), gates: [{ id: 'G-1', question: 'Ship?', by: 'product' }] });
  assert.equal(withAnswered(s, []), s);
  const v = withAnswered(s, ['p:p1']);
  assert.deepEqual(inboxItems(v).map((i) => i.key), ['g:G-1']);
  assert.equal(laneState(v, 'foreman'), 'idle');
  assert.equal(laneWord(v, 'foreman'), 'idle');
  assert.equal(laneState(s, 'foreman'), 'needs');
  assert.equal(v.board, s.board);
});

// ---------- R3b run panel ----------
const RUN_TL = [
  { ts: NOW - 10 * MIN, type: 'chat', role: 'human', text: 'go' },
  { ts: NOW - 9 * MIN, type: 'task', task: 'T-1', action: 'move', detail: 'building' },
  { ts: NOW - 8 * MIN, type: 'chat', role: 'assistant', text: 'Dispatching builder\nmore' },
  { ts: NOW - 6 * MIN, type: 'gate', gate: 'G-1', action: 'rejected', detail: 'no' },
  { ts: NOW - 5 * MIN, type: 'turn', text: 'Done.', durationMs: 300000 },
];

test('formatTokens: plain under 1k, k under 1M, M above', () => {
  assert.equal(formatTokens(0), '0');
  assert.equal(formatTokens(850), '850');
  assert.equal(formatTokens(53_210), '53k');
  assert.equal(formatTokens(999_499), '999k');
  assert.equal(formatTokens(1_240_000), '1.2M');
  assert.equal(formatTokens(2_000_000), '2M');
  assert.equal(formatTokens(undefined), '0');
});

test('parseRunId splits at the first colon, keeps colons in the key, rejects unknown lanes', () => {
  assert.deepEqual(parseRunId('ux:live'), { lane: 'ux', key: 'live' });
  assert.deepEqual(parseRunId('foreman-b:s:task:123'), { lane: 'foreman-b', key: 's:task:123' });
  assert.equal(parseRunId('nope:live'), null);
  assert.equal(parseRunId('ux'), null);
  assert.equal(parseRunId('ux:<x>'), null);
});

test('liveFacts: model, "53k tokens", lane cost with 2 decimals; missing values left out', () => {
  assert.deepEqual(liveFacts({ model: 'opus', ctx: 53_210, cost: 12.345 }), [
    { label: 'Model', value: 'opus' }, { label: 'Context', value: '53k tokens' }, { label: 'Lane cost', value: '$12.35' },
  ]);
  assert.deepEqual(liveFacts({ model: '', ctx: 0, cost: 0 }), []);
  assert.deepEqual(liveFacts(null), []);
});

test('runView: past run by key → count/duration/range, no facts; unknown key → null', () => {
  const s = base({ timeline: RUN_TL });
  const key = conversationRows(s, 'foreman')[1].key;
  const v = runView(s, 'foreman', key, NOW);
  assert.equal(v.live, false);
  assert.equal(v.count, 3);
  assert.equal(runLabel(v), '3 steps · 3 min');
  assert.deepEqual([v.from, v.to], [NOW - 9 * MIN, NOW - 6 * MIN]);
  assert.deepEqual(v.facts, []);
  assert.deepEqual(v.steps.map((x) => [x.kind, x.state]), [['tool', 'plain'], ['assistant', 'plain'], ['tool', 'fail']]);
  assert.equal(runView(s, 'foreman', 's:nope:1', NOW), null);
  assert.equal(runView(s, 'nope', key, NOW), null);
  assert.equal(runView(s, 'foreman', 'live', NOW), null); // idle, no steps
});

test('runView live: snapshot steps + live-row assistant notes by time, facts, background agents', () => {
  const tl = [...RUN_TL.slice(0, 1), { ts: NOW - 2 * MIN, type: 'chat', role: 'assistant', text: 'Plan **ready**' }];
  const r = runner({
    status: 'busy', model: 'opus', ctx: 53_000, cost: 1.5, turnStarted: NOW - 3 * MIN,
    steps: [
      { id: 'a', ts: NOW - 3 * MIN, who: 'foreman', label: 'Read plan.md', state: 'done', ms: 2000 },
      { id: 'b', ts: NOW - MIN, who: 'vue-engineer', label: 'Agent: build', state: 'run' },
    ],
    background: [{ id: 'x', who: 'browser-qa', last: NOW - 2 * MIN }],
  });
  const v = runView(base({ timeline: tl, runner: r }), 'foreman', 'live', NOW);
  assert.equal(v.live, true);
  assert.equal(runLabel(v), '3 steps · 3 min');
  assert.deepEqual(v.steps.map((x) => [x.who, x.kind, x.state]), [['foreman', 'tool', 'done'], ['foreman', 'assistant', 'plain'], ['vue-engineer', 'tool', 'run']]);
  assert.equal(v.steps[0].ms, 2000);
  assert.deepEqual(v.facts.map((f) => f.value), ['opus', '53k tokens', '$1.50']);
  assert.deepEqual(v.background, [{ id: 'x', who: 'browser-qa', last: 'last output 2 min ago' }]);
  // turn ended but the snapshot still holds its steps: shown without live facts
  const done = runView(base({ runner: { ...r, status: 'idle', turnStarted: 0 } }), 'foreman', 'live', NOW);
  assert.equal(done.live, false);
  assert.deepEqual(done.facts, []);
  assert.equal(done.background.length, 1); // R7b: background agents stay visible on an idle lane
});

test('parseHash/writeHashFor: run panel rides along; "#run=" alone opens over its lane', () => {
  assert.deepEqual(parseHash('#lane=ux&run=ux:live'), { view: 'lane', lane: 'ux', run: 'ux:live' });
  assert.deepEqual(parseHash('#run=foreman-b:s:task:12'), { view: 'lane', lane: 'foreman-b', run: 'foreman-b:s:task:12' });
  assert.deepEqual(parseHash('#board&run=ux:live'), { view: 'board', run: 'ux:live' });
  assert.equal(parseHash('#run=nope:live'), null);
  assert.equal(writeHashFor({ view: 'lane', lane: 'ux', run: 'ux:live' }), '#lane=ux&run=ux:live');
  assert.equal(writeHashFor({ view: 'board', lane: 'ux', card: 'T-1', run: 'ux:live' }), '#board&card=T-1');
  const h = writeHashFor({ view: 'lane', lane: 'foreman', run: 'foreman:s:task:12' });
  assert.deepEqual(parseHash(h), { view: 'lane', lane: 'foreman', run: 'foreman:s:task:12' });
});

// ---------- R7b: shell signals ----------
import { titleText, fullSendState, boardBadge, laneAlert, STALE_TEXT } from '../server/public/v2/js/logic.js';

test('titleText: project name, count of open needs', () => {
  assert.equal(titleText({ ...base(), project: { title: 'acme' } }), 'acme · Factory');
  const gate = { id: 'G-1', status: 'open', kind: 'spec', question: 'ok?', task: null };
  const t = titleText({ ...base({ gates: [gate] }), project: { title: 'acme' } });
  assert.match(t, /^\(\d+\) acme · needs you$/);
});

test('fullSendState + boardBadge', () => {
  assert.deepEqual(fullSendState(base()), { on: false, since: 0 });
  assert.deepEqual(fullSendState(base({ fullSend: { on: true, since: 5 } })), { on: true, since: 5 });
  assert.deepEqual(boardBadge(base()), { count: null, label: 'Board' });
  const tasks = [{ id: 'T-1', status: 'waiting' }, { id: 'T-2', status: 'waiting' }, { id: 'T-3', status: 'building' }];
  assert.deepEqual(boardBadge(base({ board: { tasks } })), { count: 2, label: 'Board — 2 waiting for review' });
});

test('background agents show on an idle lane (runView + laneAlert)', () => {
  const s = base({ runner: runner({ background: [{ id: 'x', who: 'browser-qa', last: NOW - MIN }, { id: 'y', who: 'qa', last: NOW }] }) });
  const v = runView(s, 'foreman', 'live', NOW);
  assert.equal(v.live, false);
  assert.equal(v.background.length, 2);
  const a = laneAlert(s, 'foreman', NOW);
  assert.equal(a.background.text, '2 agents working in the background');
  assert.equal(a.stale, false);
  assert.equal(laneAlert(base(), 'foreman', NOW).background, null);
});

test('stale: busy lane without output > 90 s', () => {
  const mk = (since, phase = 'thinking') => base({ runner: runner({ status: 'busy', turnStarted: since, live: { phase, label: 'x', since, chars: 0 } }) });
  assert.equal(laneAlert(mk(NOW - 120_000), 'foreman', NOW).stale, true);
  assert.equal(runView(mk(NOW - 120_000), 'foreman', 'live', NOW).stale, true);
  assert.equal(laneAlert(mk(NOW - 30_000), 'foreman', NOW).stale, false);
  assert.equal(laneAlert(mk(NOW - 120_000, 'waiting'), 'foreman', NOW).stale, false);
  assert.match(STALE_TEXT, /No output for over 90 s/);
});
