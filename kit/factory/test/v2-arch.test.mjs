// node --test factory/test/v2-arch.test.mjs: the agent panel's pure helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { friendlyName, brainLabel, toolList, splitJob, lastMessages, learningRows } from '../server/public/v2/js/arch-logic.js';

test('friendlyName: known ids get friendly names, others dashes → spaces with a capital', () => {
  assert.equal(friendlyName('ux-qa'), 'UX QA');
  assert.equal(friendlyName('vue-engineer'), 'Vue engineer (senior)');
  assert.equal(friendlyName('laravel-engineer-junior'), 'Laravel engineer (junior)');
  assert.equal(friendlyName('foreman-b'), 'Second builder');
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

test('splitJob, lastMessages, learningRows', () => {
  assert.deepEqual(splitJob('Reviews the diff. Read-only. Use before merge.'), { first: 'Reviews the diff.', rest: 'Read-only. Use before merge.' });
  assert.deepEqual(splitJob('One line only'), { first: 'One line only', rest: '' });
  const msgs = Array.from({ length: 8 }, (_, i) => ({ ts: i, text: `m${i}` }));
  assert.deepEqual(lastMessages(msgs).map((m) => m.text), ['m7', 'm6', 'm5', 'm4', 'm3']);
  assert.deepEqual(learningRows(['- **architect** · first', '- 2026-12-24 · **architect** · second']), ['second', 'first']);
});
