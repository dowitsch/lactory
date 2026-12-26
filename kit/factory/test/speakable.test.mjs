// node --test factory/test/speakable.test.mjs — markdown → speakable text (T-090 §2.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speakable } from '../server/public/js/lib/speakable.js';

test('short plain text stays unchanged', () => {
  assert.equal(speakable('T-012 is ready for review.'), 'T-012 is ready for review.');
});

test('fenced code is replaced by "code omitted", inline code keeps its words', () => {
  const out = speakable('Run this:\n```bash\nmake ci\nrm -rf x\n```\nThen `make test` again.');
  assert.equal(out, 'Run this: code omitted. Then make test again.');
  assert.ok(!out.includes('rm -rf'));
});

test('links become their text, bare URLs become "link"', () => {
  assert.equal(speakable('See [the preview](https://t-1.preview.example.test) or https://app.example.test/x?y=1 now.'), 'See the preview or link now.');
});

test('emoji are dropped', () => {
  assert.equal(speakable('✅ Done 🚀 shipped 👍🏽 ok'), 'Done shipped ok.');
});

test('markdown marks: headings, bold, italics, bullets become sentence breaks', () => {
  const out = speakable('# Result\n**T-1** is *done*\n- tests green\n- preview up\n1. next step');
  assert.equal(out, 'Result. T-1 is done. tests green. preview up. next step.');
});

test('caps at 400 chars, cutting at the last sentence end when it keeps >= 200 chars', () => {
  const first = `${'a'.repeat(250)}.`;
  const out = speakable(`${first} ${'b '.repeat(200)}`);
  assert.equal(out, first);
});

test('a sentence end before 200 chars is too early: cut at the last space instead', () => {
  const out = speakable(`Ja. ${'word '.repeat(120)}`);
  assert.ok(Array.from(out).length <= 400);
  assert.ok(out.length > 300);
  assert.match(out, /word$/);
});

test('max is configurable', () => {
  assert.ok(speakable('one two three four five six', 12).length <= 12);
});
