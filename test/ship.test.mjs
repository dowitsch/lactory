// kit/scripts/ship.sh against a real git repo (docker + flock faked): a card may only be "done" if its change is in main.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost' };

/** A factory with one approved card T-001 on feat/T-001. No git identity anywhere, as on a fresh install. */
function factory(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'af-ship-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const app = path.join(home, 'app'); const bin = path.join(home, 'bin');
  for (const d of ['scripts', 'factory']) fs.cpSync(path.join(REPO, 'kit', d), path.join(app, d), { recursive: true });
  fs.mkdirSync(bin);
  for (const [n, b] of Object.entries({ docker: 'echo "Tests: 1 passed"', flock: 'exit 0' })) fs.writeFileSync(path.join(bin, n), `#!/bin/bash\n${b}\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(home, 'project.env'), `PROJECT=shiptest${process.pid}\nPROD_URL=\n`);
  fs.writeFileSync(path.join(app, '.gitignore'), '/factory/state/\n.env\n');
  fs.writeFileSync(path.join(app, '.env'), '');
  fs.writeFileSync(path.join(app, 'page.txt'), 'old\n');
  const env = { PATH: `${bin}:${path.dirname(process.execPath)}:${process.env.PATH}`, HOME: home, FACTORY_ROOT: app, FACTORY_PROJECT_HOME: home,
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.useConfigOnly', GIT_CONFIG_VALUE_0: 'true' };
  const git = (...a) => execFileSync('git', a, { cwd: app, encoding: 'utf8', env: { ...env, ...ID }, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const cli = (...a) => execFileSync(process.execPath, ['factory/bin/factory.mjs', ...a], { cwd: app, encoding: 'utf8', env });
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'feat/T-001'); fs.writeFileSync(path.join(app, 'page.txt'), 'new\n'); git('commit', '-qam', 'feat(T-001): page');
  git('checkout', '-q', '--detach', 'main'); // the team moved on: ship.sh deletes the branch of a finished card
  cli('task', 'add', 'Page', '--why', 'test'); cli('task', 'move', 'T-001', 'approved');
  const ship = (extra = {}) => { const r = spawnSync('bash', [path.join(app, 'scripts/ship.sh'), 'T-001'], { cwd: app, encoding: 'utf8', env: { ...env, ...extra } }); return { code: r.status, out: r.stdout + r.stderr }; };
  const status = () => JSON.parse(fs.readFileSync(path.join(app, 'factory/state/board.json'), 'utf8')).tasks[0].status;
  return { git, ship, status };
}

test('ship: a merge that fails without a conflict never counts as shipped', (t) => {
  const f = factory(t);
  const before = f.git('rev-parse', 'main');
  const r = f.ship();
  assert.notEqual(r.code, 0, r.out);
  assert.equal(f.status(), 'approved');
  assert.equal(f.git('rev-parse', 'main'), before);
  assert.equal(f.git('show', 'feat/T-001:page.txt'), 'new'); // the work is still there
  assert.match(r.out, /merge failed/);
});

test('ship: an approved card ends in main and is done', (t) => {
  const f = factory(t);
  const r = f.ship(ID);
  assert.equal(r.code, 0, r.out);
  assert.equal(f.status(), 'done');
  assert.equal(f.git('show', 'main:page.txt'), 'new');
});
