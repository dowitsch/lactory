import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ownsStack } from '../lib/runtime.mjs';

test('lactory never runs docker compose for a mini factory or one that shares a host with its live app', () => {
  assert.equal(ownsStack({ kind: 'managed' }), true);
  assert.equal(ownsStack({ kind: 'managed', mini: true }), false);
  assert.equal(ownsStack({ kind: 'managed', prodDirs: ['/x'] }), false);
  assert.equal(ownsStack({ kind: 'adopted' }), false);
});
test('every compose up/stop in the CLI asks ownsStack first', () => {
  for (const l of fs.readFileSync(new URL('../bin/lactory', import.meta.url), 'utf8').split('\n')) if (/'compose', '(up|stop|down)'/.test(l)) assert.match(l, /ownsStack/);
});
