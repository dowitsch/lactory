// node --test factory/test/static.test.mjs — console static file resolution (/ and /v2 → /v2/ redirect, index.html, escapes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { staticTarget } from '../server/static.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-static-'));
fs.mkdirSync(path.join(root, 'v2', 'js'), { recursive: true });
fs.writeFileSync(path.join(root, 'v2', 'index.html'), 'v2');
fs.writeFileSync(path.join(root, 'v2', 'js', 'main.js'), '');
fs.mkdirSync(path.join(root, 'css'));

test('/ (and /index.html) redirects (302) to the v2 console, keeping the query string', () => {
  assert.deepEqual(staticTarget(root, '/'), { redirect: '/v2/', temporary: true });
  assert.deepEqual(staticTarget(root, '/', '?snapshot'), { redirect: '/v2/?snapshot', temporary: true });
  assert.deepEqual(staticTarget(root, '/index.html'), { redirect: '/v2/', temporary: true });
});

test('/v2 redirects to /v2/ and keeps the query string', () => {
  assert.deepEqual(staticTarget(root, '/v2'), { redirect: '/v2/' });
  assert.deepEqual(staticTarget(root, '/v2', '?snapshot'), { redirect: '/v2/?snapshot' });
});

test('/v2/ serves v2 index.html, files inside resolve', () => {
  assert.deepEqual(staticTarget(root, '/v2/'), { file: path.join(root, 'v2', 'index.html') });
  assert.deepEqual(staticTarget(root, '/v2/js/main.js'), { file: path.join(root, 'v2', 'js', 'main.js') });
});

test('directories without index.html, missing files and escapes are not found', () => {
  assert.deepEqual(staticTarget(root, '/css'), { notFound: true });
  assert.deepEqual(staticTarget(root, '/nope.js'), { notFound: true });
  assert.deepEqual(staticTarget(root, '/../../etc/passwd'), { notFound: true });
});
