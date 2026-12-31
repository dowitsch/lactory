// Upgrades from the old name, unfinished setups, and the host scripts, run with a stub docker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stateDir } from '../lib/af-home.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'af-rev-'));
const stub = (dir, name, body) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 }); };

test('state folder: a stray ~/.lactory never hides an existing ~/.agent-factory', () => {
  const home = tmp();
  const sh = () => spawnSync('/bin/bash', ['-c', `. lib/host-env.sh; af_state_dir "${home}"`], { cwd: REPO, encoding: 'utf8' }).stdout.trim();
  fs.mkdirSync(path.join(home, '.agent-factory')); fs.writeFileSync(path.join(home, '.agent-factory/projects.json'), '{}');
  fs.mkdirSync(path.join(home, '.lactory')); fs.writeFileSync(path.join(home, '.lactory/chief.json'), '{}');
  assert.equal(sh(), `${home}/.agent-factory`); assert.equal(stateDir(home), `${home}/.agent-factory`);
  fs.writeFileSync(path.join(home, '.lactory/projects.json'), '{}');
  assert.equal(sh(), `${home}/.lactory`); assert.equal(stateDir(home), `${home}/.lactory`);
});

test('worker state: same rule, decided by its config.json', () => {
  const home = tmp(); const dir = () => stateDir(home, '.lactory-worker', '.agent-factory-worker', 'config.json');
  fs.mkdirSync(path.join(home, '.agent-factory-worker')); fs.mkdirSync(path.join(home, '.lactory-worker'));
  assert.equal(dir(), path.join(home, '.agent-factory-worker'));
  fs.writeFileSync(path.join(home, '.lactory-worker/config.json'), '{}');
  assert.equal(dir(), path.join(home, '.lactory-worker'));
});

test('start: an app whose setup did not finish is refused and stays unfinished', () => {
  const home = tmp(); const reg = path.join(home, 'projects.json');
  fs.writeFileSync(reg, JSON.stringify({ projects: [{ slug: 'shop', title: 'Shop', kind: 'managed', slot: 1, home, consolePort: 1, status: 'creating' }] }));
  stub(path.join(home, 'bin'), 'docker', 'exit 0');
  const r = spawnSync(process.execPath, [path.join(REPO, 'bin/lactory'), 'start', 'shop'], { encoding: 'utf8', env: { ...process.env, AF_HOME: home, PATH: `${home}/bin:${process.env.PATH}` } });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /setup/i);
  assert.equal(JSON.parse(fs.readFileSync(reg, 'utf8')).projects[0].status, 'creating');
});

test('try again: keeps the name and description of the first attempt', async () => {
  const { retryRequest } = await import('../lib/new-request.mjs');
  const saved = { name: 'Plant Diary', pitch: 'Track plants', prodUrl: '' };
  assert.deepEqual(retryRequest('plant-diary', { name: 'plant-diary' }, saved, null), saved);
  assert.deepEqual(retryRequest('plant-diary', { name: 'plant-diary' }, null, { title: 'Plant Diary' }), { name: 'Plant Diary', pitch: '', prodUrl: '' });
  assert.deepEqual(retryRequest('plant-diary', { name: 'Plant Diary', pitch: 'New' }, saved, null), { name: 'Plant Diary', pitch: 'New', prodUrl: '' });
  assert.deepEqual(retryRequest('shop', { name: 'Shop', pitch: 'x' }, null, null), { name: 'Shop', pitch: 'x', prodUrl: '' });
});

// stub docker for install.sh: logs its calls; inspect answers with the repo of the HQ that is already there
function installer({ hqRepo = '', xcode = 1 } = {}) {
  const home = tmp(); const bin = path.join(home, 'bin'); const dir = path.join(home, 'L');
  fs.mkdirSync(path.join(dir, 'repo/.git'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'repo/lib')); fs.copyFileSync(path.join(REPO, 'lib/host-env.sh'), path.join(dir, 'repo/lib/host-env.sh'));
  stub(path.join(dir, 'repo'), 'lactory', `echo "lactory $*" >> "${home}/calls"`);
  stub(bin, 'docker', `echo "docker $*" >> "${home}/calls"; case "$*" in inspect*af-hq*) [ -n "${hqRepo}" ] && echo "AF_REPO=${hqRepo}" || exit 1;; "exec af-hq claude"*) exit 1;; esac; exit 0`);
  stub(bin, 'git', `echo "HOSTGIT $*" >> "${home}/calls"`);
  stub(bin, 'uname', 'echo Darwin'); stub(bin, 'xcode-select', `exit ${xcode}`); stub(bin, 'open', 'exit 0');
  const run = () => spawnSync('/bin/bash', [path.join(REPO, 'install.sh')], { encoding: 'utf8', detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { HOME: home, AF_DIR: dir, PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin` } });
  return { home, dir, run, calls: () => { try { return fs.readFileSync(path.join(home, 'calls'), 'utf8'); } catch { return ''; } } };
}
test('installer: a Mac without developer tools updates with git from a container', () => {
  const i = installer(); i.run();
  assert.match(i.calls(), /docker run .*alpine\/git.* pull/); assert.doesNotMatch(i.calls(), /HOSTGIT/);
});
test('installer: never takes over an HQ that belongs to another folder', () => {
  const other = tmp(); const i = installer({ hqRepo: other }); const r = i.run();
  assert.notEqual(r.status, 0); assert.ok(r.stderr.includes(other)); assert.doesNotMatch(i.calls(), /lactory up/);
});
test('installer: a saved token counts as signed in', () => {
  const i = installer({ xcode: 0 }); fs.mkdirSync(path.join(i.dir, '.lactory')); fs.writeFileSync(path.join(i.dir, '.lactory/claude-token'), 'x');
  const r = i.run(); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Ready/);
});

// net_up alone, with a stub docker that reports a running af-net
function netUp({ sig, net = '2026-01-01T10:00:00.1Z', hq = '2026-01-01T10:00:05Z', port = 4300 }) {
  const d = tmp(); const src = fs.readFileSync(path.join(REPO, 'lactory'), 'utf8');
  const fns = src.slice(src.indexOf('net_sig()'), src.indexOf('logged_in()'));
  stub(d, 'docker', `echo "docker $*" >> "${d}/calls"; case "$*" in *State.Running*af-net) echo true;; *Labels*af-net) echo "${sig}";; *StartedAt*af-net) echo ${net};; *StartedAt*af-hq|*StartedAt*old1) echo ${hq};; *label=agent-factory.role=console*) echo old1;; esac; exit 0`);
  const r = spawnSync('/bin/bash', ['-c', `set -euo pipefail; AF_NETWORK=container:af-net AF_HQ_BIND=127.0.0.1 AF_HQ_PORT=${port} REPO=/r AF_HOME=/h AF_IMAGE=i\n${fns}\nnet_up`], { encoding: 'utf8', env: { PATH: `${d}:/usr/bin:/bin` } });
  assert.equal(r.status, 0, r.stderr);
  return fs.readFileSync(path.join(d, 'calls'), 'utf8');
}
const SIG = '127.0.0.1:4300 /r /h';
test('af-net: reused when nothing changed', () => assert.doesNotMatch(netUp({ sig: SIG }), /docker (run|rm)/));
test('af-net: recreated when port or address changed', () => assert.match(netUp({ sig: SIG, port: 4400 }), /docker run .*4400:4400/));
test('af-net: after it restarted, HQ is recreated on the new network', () => {
  const c = netUp({ sig: SIG, net: '2026-01-01T11:00:00Z' });
  assert.match(c, /docker rm -f af-hq/); assert.match(c, /docker rm -f old1/, 'a console from before the rename too'); assert.doesNotMatch(c, /docker run/);
});

test('own computer: git in the containers trusts the shared folders (Docker may show them as owned by root)', async () => {
  const { dockerRunArgs } = await import('../lib/runtime.mjs');
  const host = { slug: 's', uid: 1, gid: 1, dockerGid: 1, home: '/h', repo: '/h/r', image: 'i', afHome: '/h/a' };
  const spec = { name: 'af-s', cwd: '/h', env: {}, envFile: null };
  assert.ok(dockerRunArgs(spec, { ...host, local: true }).includes('GIT_CONFIG_VALUE_0=*'));
  assert.ok(!dockerRunArgs(spec, host).some((a) => a.startsWith('GIT_CONFIG')), 'servers unchanged');
});
test('setup: Laravel is created aside and moved into place only when complete', async () => {
  const { laravelNew } = await import('../lib/scaffold.mjs');
  const home = tmp(); const app = path.join(home, 'app'); const calls = [];
  fs.mkdirSync(path.join(home, '.setup/app'), { recursive: true }); fs.writeFileSync(path.join(home, '.setup/app/half'), '');
  assert.throws(() => laravelNew({ slug: 's', home, app, image: 'i' }, (c, a) => { calls.push(a.join(' ')); if (a[0] === 'run') { fs.mkdirSync(path.join(home, '.setup/app')); throw new Error('stopped'); } }));
  assert.ok(!fs.existsSync(app)); assert.match(calls[0], /^rm -f af-setup-s/);
  laravelNew({ slug: 's', home, app, image: 'i' }, (c, a) => { if (a[0] === 'run') { fs.mkdirSync(path.join(home, '.setup/app')); fs.writeFileSync(path.join(home, '.setup/app/artisan'), ''); } });
  assert.ok(fs.existsSync(path.join(app, 'artisan'))); assert.ok(!fs.existsSync(path.join(home, '.setup')));
});

test('a held factory is not synced without --force; its janitor tree is not touched', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'af-hold-'));
  const repo = new URL('..', import.meta.url).pathname;
  const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }).trim();
  const old = g(repo, 'rev-parse', `${g(repo, 'rev-list', '--max-count=1', 'HEAD', '--', 'kit')}~1`); // before the last kit change: there is always something to sync
  const app = path.join(tmp, 'team'); fs.mkdirSync(path.join(app, 'factory'), { recursive: true });
  fs.writeFileSync(path.join(app, 'factory/kit.json'), JSON.stringify({ commit: old }));
  g(app, 'init', '-q', '-b', 'main'); g(app, 'add', '-A'); g(app, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x');
  const home = path.join(tmp, 'home'); fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, 'projects.json'), JSON.stringify({ projects: [{ slug: 'f', kind: 'adopted', team: app, janitor: path.join(tmp, 'jan'), syncHold: 'by hand' }] }));
  const run = (force) => execFileSync('node', ['--input-type=module', '-e', `import { sync } from ${JSON.stringify(path.join(repo, 'lib/sync.mjs'))}; const r = sync('f', { force: ${force} }); console.log(r.status)`], { encoding: 'utf8', env: { ...process.env, AF_HOME: home } }).trim();
  assert.equal(run(false), 'held');
  assert.equal(fs.existsSync(path.join(tmp, 'jan')), false);
  fs.rmSync(tmp, { recursive: true, force: true });
});
