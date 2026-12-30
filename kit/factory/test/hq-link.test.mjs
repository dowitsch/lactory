// hq-link: the HQ's directives + host pressure reach every factory prompt (pure parts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { directivesFor, directiveBlock, isOptional } from '../lib/hq-link.mjs';

test('hq-link: only active directives for this factory, with its open cards', () => {
  const now = 1_000_000;
  const list = [
    { id: 'D-1', status: 'active', factories: ['*'], text: 'all backlog in 8 h', deadline: now + 60 * 60_000, progress: { done: 3, total: 22 }, openCards: [{ factory: 'shop', id: 'T-1' }, { factory: 'blog', id: 'T-9' }] },
    { id: 'D-2', status: 'achieved', factories: ['*'], text: 'old' },
    { id: 'D-3', status: 'active', factories: ['blog'], text: 'blog only' },
  ];
  assert.deepEqual(directivesFor(list, 'shop').map((d) => d.id), ['D-1']);
  const b = directiveBlock(list, 'shop', now);
  assert.match(b, /HQ DIRECTIVE/);
  assert.match(b, /D-1: "all backlog in 8 h" — 3\/22 done · 60 min left · open here: T-1$/m);
  assert.doesNotMatch(b, /T-9|D-2|D-3/);
  assert.equal(directiveBlock([], 'shop'), '');
});

test('hq-link: ⚡ PERF cards are optional work', () => {
  assert.ok(isOptional({ title: '⚡ PERF: ship test step ≤ 6 min' }));
  assert.ok(!isOptional({ title: 'Licht 7/10: trigger engine' }));
});
