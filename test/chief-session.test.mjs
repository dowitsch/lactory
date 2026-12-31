import test from 'node:test';
import assert from 'node:assert/strict';
import { lastTalk } from '../hq/chief.mjs';

test('a fresh Chief session gets the last talk, not the tool noise', () => {
  const t = lastTalk([{ ts: 1, type: 'tool', text: 'noise' }, { ts: 2, type: 'chat', role: 'human', text: 'no fable' }, { ts: 3, type: 'chat', role: 'chief', text: 'partial' }, { ts: 4, type: 'report', text: 'done' }]);
  assert.match(t, /HUMAN\] no fable[\s\S]*YOUR REPORT\] done/); assert.doesNotMatch(t, /noise|partial/);
  assert.equal(lastTalk([]), '');
});
