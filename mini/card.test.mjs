import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const lib = fs.existsSync(new URL('./card.mjs', import.meta.url)) ? './card.mjs' : '../lib/card.mjs'; // kit repo | factory
const { prepareCard, cardMessage } = await import(lib);

function repo() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'card-'));
  const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim();
  g('init', '-q', '-b', 'main'); g('config', 'user.name', 't'); g('config', 'user.email', 't@t');
  fs.writeFileSync(path.join(d, 'a'), '1'); g('add', '-A'); g('commit', '-qm', 'one');
  return { d, g };
}

test('a new card starts on its own branch from the base', () => {
  const { d, g } = repo();
  assert.equal(prepareCard({ lane: 'A', dir: d, task: { id: 'T-1' } }), '');
  assert.equal(g('branch', '--show-current'), 'feat/T-1');
});

test('leftover edits are committed where they belong, never lost', () => {
  const { d, g } = repo();
  prepareCard({ lane: 'A', dir: d, task: { id: 'T-1' } });
  fs.writeFileSync(path.join(d, 'b'), 'half done');
  prepareCard({ lane: 'A', dir: d, task: { id: 'T-2' } });
  assert.equal(g('branch', '--show-current'), 'feat/T-2');
  assert.ok(!fs.existsSync(path.join(d, 'b')));
  assert.equal(g('show', 'feat/T-1:b'), 'half done');
});

test('a detached tree with edits keeps them on a wip branch', () => {
  const { d, g } = repo();
  g('checkout', '-q', '--detach'); fs.writeFileSync(path.join(d, 'c'), 'x');
  prepareCard({ lane: 'B', dir: d, task: { id: 'T-3' } });
  assert.match(g('branch', '--list', 'wip/*'), /wip\/B-/);
});

test('an existing branch is continued on the newest base', () => {
  const { d, g } = repo();
  g('switch', '-qc', 'feat/T-4'); fs.writeFileSync(path.join(d, 'w'), 'w'); g('add', '-A'); g('commit', '-qm', 'wip');
  g('switch', '-q', 'main'); fs.writeFileSync(path.join(d, 'n'), 'n'); g('add', '-A'); g('commit', '-qm', 'two');
  assert.match(prepareCard({ lane: 'A', dir: d, task: { id: 'T-4' } }), /already has work/);
  assert.ok(fs.existsSync(path.join(d, 'w')) && fs.existsSync(path.join(d, 'n')));
});

test('the message carries the card, open feedback only, and no old notes on a fresh card', () => {
  const t = { id: 'T-5', title: 'Lamp', why: 'dark', size: 'S', feedback: [{ text: 'old', done: 'x' }, { text: 'too dim' }], notes: [{ text: 'n1' }] };
  const build = cardMessage('build', t); const fix = cardMessage('fix', t);
  assert.match(build, /T-5 · size S/); assert.ok(!build.includes('n1'));
  assert.match(fix, /too dim/); assert.ok(!fix.includes('- old')); assert.match(fix, /n1/);
});
