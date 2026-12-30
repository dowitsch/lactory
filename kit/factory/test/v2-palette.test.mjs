// node --test factory/test/v2-palette.test.mjs — console v2 R6b ⌘K palette options (pure logic).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { paletteItems, paletteScore, PALETTE_GROUPS, QUICK } from '../server/public/v2/js/logic.js';

const task = (id, title, status = 'backlog') => ({ id, title, status });
const base = {
  runner: { status: 'busy' }, readOnly: false, fullSend: { on: false }, product: { status: 'idle' }, timeline: [],
  board: { tasks: [task('T-1', 'Guest list'), task('T-2', 'Party lights', 'done'), task('T-3', 'Lights out', 'waiting')] },
};
const groups = (items) => [...new Set(items.map((i) => i.group))];
const labels = (items, g) => items.filter((i) => i.group === g).map((i) => i.label);

test('empty query: Go to (views + visible lanes) then Actions, no cards or commands', () => {
  const items = paletteItems(base, { lane: 'foreman' });
  assert.deepEqual(groups(items), ['Go to', 'Actions']);
  assert.deepEqual(labels(items, 'Go to'), ['Inbox', 'Board', 'Pulse', 'Janitor', 'Settings', 'Factory', 'Edit factory', 'Builder', 'Product', 'Quick dev', 'Bob', 'Janitor chat']);
  assert.deepEqual(labels(items, 'Actions'), ['Turn full send on', 'Notifications…', 'Stop Builder', 'New session for Builder']);
  assert.deepEqual(PALETTE_GROUPS, ['Go to', 'Cards', 'Commands', 'Actions']);
  assert.ok(items.length <= 30);
});

test('needs count shows on the Inbox row', () => {
  assert.equal(paletteItems(base, { needs: 3 })[0].hint, '3 need you');
  assert.equal(paletteItems(base, { needs: 1 })[0].hint, '1 needs you');
  assert.equal(paletteItems(base, { needs: 0 })[0].hint, '');
});

test('typing filters every group and keeps the group order', () => {
  const items = paletteItems(base, { query: 'light' });
  assert.deepEqual(groups(items), ['Cards']);
  assert.deepEqual(groups(paletteItems(base, { query: '/' })), ['Commands']);
  const mixed = paletteItems(base, { query: 'a' });
  const order = groups(mixed).map((g) => PALETTE_GROUPS.indexOf(g));
  assert.deepEqual(order, [...order].sort((x, y) => x - y));
  assert.deepEqual(paletteItems(base, { query: 'zzzz' }), []);
});

test('ranking: label prefix > word start > substring > keywords, case-insensitive', () => {
  assert.equal(paletteScore('Board', '', 'bo'), 3);
  assert.equal(paletteScore('Lane Board', '', 'bo'), 2);
  assert.equal(paletteScore('Keyboard', '', 'bo'), 1);
  assert.equal(paletteScore('Settings', 'kanban', 'kan'), 0.5);
  assert.equal(paletteScore('Settings', '', 'kan'), 0);
  const items = paletteItems({ ...base, board: { tasks: [task('T-7', 'A keyboard fix'), task('T-8', 'Fix the board'), task('T-9', 'Board polish')] } }, { query: 'BOARD' });
  assert.deepEqual(items.filter((i) => i.group === 'Cards').map((i) => i.arg), ['T-9', 'T-8', 'T-7']);
  assert.equal(items[0].label, 'Board'); // Go to first
  assert.ok(paletteItems(base, { query: 'kanban' }).some((i) => i.id === 'view:board')); // keyword match
});

test('cards: only with a query, matched by id or title, open before done, max 8', () => {
  assert.equal(paletteItems(base).filter((i) => i.group === 'Cards').length, 0);
  const lights = paletteItems(base, { query: 'lights' }).filter((i) => i.group === 'Cards');
  assert.deepEqual(lights.map((i) => [i.arg, i.hint]), [['T-3', 'waiting'], ['T-2', 'done']]);
  assert.equal(lights[0].tid, 'T-3');
  assert.deepEqual(paletteItems(base, { query: 't-1' }).filter((i) => i.group === 'Cards').map((i) => i.arg), ['T-1']);
  const many = { ...base, board: { tasks: Array.from({ length: 20 }, (_, n) => task(`T-${n + 10}`, `Card ${n}`, n % 2 ? 'done' : 'building')) } };
  const cards = paletteItems(many, { query: 'card' }).filter((i) => i.group === 'Cards');
  assert.equal(cards.length, 8);
  assert.ok(cards.every((c) => c.hint !== 'done'));
});

test('read-only / no runner: actions disabled with a why; notifications stay usable', () => {
  const ro = paletteItems({ ...base, readOnly: true }, { lane: 'foreman' }).filter((i) => i.group === 'Actions');
  for (const a of ro.filter((x) => x.kind !== 'notify')) { assert.equal(a.disabled, true); assert.match(a.why, /Read-only/); }
  assert.equal(ro.find((x) => x.kind === 'notify').disabled, false);
  const cmd = paletteItems({ ...base, readOnly: true }, { query: '/fe' });
  assert.equal(cmd[0].disabled, true);
  const nr = paletteItems({ ...base, runner: null }).filter((i) => i.group === 'Actions' && i.kind !== 'notify');
  assert.ok(nr.every((a) => a.disabled && a.why === 'Only on the live console'));
  const live = paletteItems(base).filter((i) => i.group === 'Actions');
  assert.ok(live.every((a) => !a.disabled && a.why === ''));
});

test('stop / new session follow the current lane state', () => {
  const idle = paletteItems({ ...base, runner: { status: 'idle' } }, { lane: 'foreman' });
  assert.match(idle.find((i) => i.kind === 'stop').why, /isn’t working/);
  assert.equal(idle.find((i) => i.kind === 'new-session').disabled, false);
  const b = paletteItems({ ...base, laneB: null }, { lane: 'foreman-b' });
  assert.equal(b.find((i) => i.kind === 'new-session').label, 'New session for Second builder');
  assert.equal(b.find((i) => i.kind === 'new-session').arg, 'foreman-b');
});

test('Full send label follows the state', () => {
  const on = paletteItems({ ...base, fullSend: { on: true } }).find((i) => i.kind === 'fullsend');
  assert.deepEqual([on.label, on.arg, on.hint], ['Turn full send off', false, 'on now']);
  const off = paletteItems(base).find((i) => i.kind === 'fullsend');
  assert.deepEqual([off.label, off.arg], ['Turn full send on', true]);
});

test('QUICK lives in logic.js and the composer + palette use it', () => {
  assert.deepEqual(QUICK.map((q) => q.label), ['/feature', '/iterate', '/audit', '/retro', '/factory']);
  const cmds = paletteItems(base, { query: '/' }).filter((i) => i.group === 'Commands');
  assert.deepEqual(cmds.map((c) => c.arg), QUICK.map((q) => q.cmd));
  const composer = readFileSync(new URL('../server/public/v2/js/composer.js', import.meta.url), 'utf8');
  assert.match(composer, /import \{[^}]*\bQUICK\b[^}]*\} from '\.\/logic\.js'/);
  assert.doesNotMatch(composer, /const QUICK\s*=/);
});
