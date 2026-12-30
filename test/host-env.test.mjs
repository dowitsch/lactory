// lib/host-env.sh — what `lactory` learns about the host, run under /bin/bash (3.2 on macOS) with fake system tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { stateDir } from '../lib/af-home.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function run(fn, { env = {}, tools = {} } = {}) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'af-tools-'));
  try {
    for (const [name, body] of Object.entries(tools)) fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    return execFileSync('/bin/bash', ['-c', `set -euo pipefail; . lib/host-env.sh; ${fn}`], {
      cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { HOME: '/fallback', PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`, ...env },
    }).trim();
  } finally { fs.rmSync(bin, { recursive: true, force: true }); }
}

const mac = { uname: 'echo Darwin' };
const linux = { uname: 'echo Linux' };

test('home: explicit value wins and keeps spaces', () =>
  assert.equal(run('af_home_dir', { env: { AF_USER_HOME: '/tmp/My Home' }, tools: mac }), '/tmp/My Home'));
test('home: no getent falls back to HOME', () =>
  assert.equal(run('af_home_dir', { env: { HOME: '/Users/x' }, tools: { ...mac, getent: 'exit 127' } }), '/Users/x'));
test('home: Linux passwd entry beats a rewritten HOME (snap)', () =>
  assert.equal(run('af_home_dir', { env: { HOME: '/home/x/snap/docker/1' }, tools: { ...linux, getent: 'echo x:x:1:1::/home/x:/bin/bash' } }), '/home/x'));
test('docker gid: Mac is 0 even with GNU stat', () =>
  assert.equal(run('af_docker_gid /s', { tools: { ...mac, stat: 'echo 20' } }), '0'));
test('docker gid: Linux uses the socket group', () =>
  assert.equal(run('af_docker_gid /s', { tools: { ...linux, stat: 'echo 998' } }), '998'));
test('timezone: Mac reads the localtime link', () =>
  assert.equal(run('af_timezone', { tools: { ...mac, readlink: 'echo /var/db/timezone/zoneinfo/Europe/Zurich' } }), 'Europe/Zurich'));
test('timezone: unreadable falls back to UTC', () =>
  assert.equal(run('af_timezone', { tools: { ...mac, readlink: 'exit 1' } }), 'UTC'));
test('lactory has no bare empty-array expansion', () =>
  assert.doesNotMatch(fs.readFileSync(path.join(REPO, 'lactory'), 'utf8'), /docker exec "\$\{t\[@\]\}"/));

test('state folder: new name, but a machine set up before the rename keeps its old one', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'af-state-'));
  const both = (want) => { assert.equal(run(`af_state_dir ${home}`), `${home}/${want}`); assert.equal(stateDir(home), `${home}/${want}`); };
  both('.lactory');
  fs.mkdirSync(path.join(home, '.agent-factory')); both('.agent-factory');
  fs.mkdirSync(path.join(home, '.lactory')); both('.agent-factory');
  fs.writeFileSync(path.join(home, '.lactory/projects.json'), '{}'); both('.lactory');
  fs.rmSync(home, { recursive: true, force: true });
});
test('the old command name still works', () => {
  const env = { ...process.env, AF_CONTAINER: 'x', AF_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'af-old-')) };
  for (const c of [['bash', 'af'], [process.execPath, 'bin/af']]) assert.match(execFileSync(c[0], [path.join(REPO, c[1]), 'help'], { encoding: 'utf8', env }), /lactory new/);
});
test('both copies of the state folder rule are the same', () =>
  assert.equal(fs.readFileSync(path.join(REPO, 'lib/af-home.mjs'), 'utf8'), fs.readFileSync(path.join(REPO, 'kit/factory/lib/af-home.mjs'), 'utf8')));
