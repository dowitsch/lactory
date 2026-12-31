// make lint / types / test / test-js by hand: worker first, here only without a verdict, never from a worker or a fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '../..');
const envOf = (env = {}) => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(AF_|MAKE|MFLAGS|ARGS$|PROJECT$|CI_)/.test(k))), ...env });
function make(args, code, env = {}) {
  const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'remote-first-')), 'demo');
  try {
    for (const x of ['scripts', 'factory/bin', 'bin', 'tests']) fs.mkdirSync(path.join(d, x), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'Makefile'), path.join(d, 'Makefile'));
    fs.cpSync(path.join(ROOT, 'scripts'), path.join(d, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(d, 'package.json'), '{"scripts":{"test:js":"x"}}');
    for (const s of ['heavy-lock.sh', 'pest-lock.sh']) fs.writeFileSync(path.join(d, 'scripts', s), '#!/bin/sh\nexec "$@"\n', { mode: 0o755 });
    fs.writeFileSync(path.join(d, 'factory/bin/remote-run.mjs'), `import fs from 'node:fs'; fs.appendFileSync('remote.log', process.argv[2] + '|' + process.argv.slice(4).join('|') + '\\n'); process.exit(${code});`);
    fs.writeFileSync(path.join(d, 'bin/docker'), '#!/bin/sh\necho "$*" >> docker.log\nexit 0\n', { mode: 0o755 });
    const r = spawnSync('make', args, { cwd: d, encoding: 'utf8', env: envOf({ ...env, PATH: `${path.join(d, 'bin')}:${process.env.PATH}` }) });
    const read = (f) => { try { return fs.readFileSync(path.join(d, f), 'utf8').trim().split('\n'); } catch { return []; } };
    return { code: r.status, remote: read('remote.log'), here: read('docker.log').filter((l) => /vue-tsc|artisan test|test:js|run check|pint|phpstan/.test(l)) };
  } finally { fs.rmSync(path.dirname(d), { recursive: true, force: true }); }
}

test('passed or failed on the worker: that is the result, nothing runs here', () => {
  for (const step of ['lint', 'types', 'test', 'test-js']) {
    const ok = make([step], 0); assert.deepEqual([ok.code, ok.remote, ok.here], [0, [`${step}|`], []], step);
    const red = make([step], 1); assert.notEqual(red.code, 0, step); assert.deepEqual(red.here, [], step);
  }
});
test('no verdict: runs here, one remote attempt, ARGS kept', () => {
  const r = make(['test', 'ARGS=--filter="two words" tests/Feature/ATest.php'], 75);
  assert.equal(r.code, 0);
  assert.deepEqual(r.remote, ['test|--env|ARGS=--filter="two words" tests/Feature/ATest.php']);
  assert.equal(r.here.length, 1); assert.match(r.here[0], /--filter=two words tests\/Feature\/ATest\.php/);
});
test('never from a worker, with AF_REMOTE=0 or in a fallback', () => {
  for (const env of [{ AF_WORKER: '1' }, { AF_REMOTE: '0' }, { AF_LOCAL: '1' }]) {
    const r = make(['test-js'], 0, env); assert.deepEqual(r.remote, [], JSON.stringify(env)); assert.equal(r.here.length, 1, JSON.stringify(env));
  }
});
test('make ci: a step without a verdict is not sent a second time', () => {
  const r = make(['ci', 'CI_STEPS=test-js', 'FACTORY=true'], 75, { CI_NOCACHE: '1' });
  assert.equal(r.remote.length, 1); assert.equal(r.here.length, 1);
});
test('make -n prints the real recipe', () => {
  const r = spawnSync('make', ['-n', 'test'], { cwd: ROOT, encoding: 'utf8', env: envOf() });
  assert.match(r.stdout, /artisan test/); assert.doesNotMatch(r.stdout, /remote-first/);
});
