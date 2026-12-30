import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEnv } from '../lib/project.mjs';

test('parseEnv reads project.env like bash: a comment after an empty value is not the value', () => {
  assert.deepEqual(parseEnv('PROD_SSH=   # user@host\nA=x # note\nB="a # b" # note\nC=a#b\nD=\n# E=1\nF=\'q\''), { PROD_SSH: '', A: 'x', B: 'a # b', C: 'a#b', D: '', F: 'q' });
});
