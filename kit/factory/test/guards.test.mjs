// node --test factory/test/guards.test.mjs — read-only preview + access token .
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
// project identity for the guards (project.mjs reads env at import time → set it before the dynamic import)
Object.assign(process.env, { PROJECT: 'acme', PROD_URL: 'https://app.example.com', PREVIEW_DOMAIN: 'preview.example.com', CONSOLE_PORT: '4321' });
const { readOnlyBlocks, accessCheck, safeEqual, ACCESS_COOKIE, isBobApi, bobAuthorized, bobToolDecision, bobPermissionDecision } = await import('../server/guards.mjs');

const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const req = (url, headers = {}) => ({ url, headers });

test('read-only blocks every mutating POST', () => {
  for (const p of ['/api/task', '/api/gate', '/api/prompt', '/api/permission', '/api/permission/abc', '/api/permission-withdraw', '/api/fullsend', '/api/stop']) {
    assert.equal(readOnlyBlocks('POST', p, true), true, p);
  }
});

test('read-only lets voice POSTs and all GETs through', () => {
  assert.equal(readOnlyBlocks('POST', '/api/voice/tts', true), false);
  assert.equal(readOnlyBlocks('POST', '/api/voice/stt', true), false);
  assert.equal(readOnlyBlocks('GET', '/api/state', true), false);
  assert.equal(readOnlyBlocks('GET', '/', true), false);
});

test('not read-only → nothing is blocked', () => {
  assert.equal(readOnlyBlocks('POST', '/api/task', false), false);
});

test('no token configured → every request passes (live console unchanged)', () => {
  assert.equal(accessCheck(req('/api/state'), ''), null);
  assert.equal(accessCheck(req('/?access=whatever'), undefined), null);
});

test('right ?access= sets an HttpOnly cookie and redirects to the same URL without the param', () => {
  const r = accessCheck(req(`/stats?x=1&access=${TOKEN}`), TOKEN);
  assert.equal(r.code, 302);
  assert.equal(r.headers.Location, '/stats?x=1');
  assert.match(r.headers['Set-Cookie'], new RegExp(`^${ACCESS_COOKIE}=${TOKEN}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=2592000$`));
});

test('the redirect is never protocol-relative', () => {
  const r = accessCheck(req(`//evil.example/x?access=${TOKEN}`), TOKEN);
  assert.ok(!r.headers.Location.startsWith('//'));
  const r2 = accessCheck(req(`/\\evil.example?access=${TOKEN}`), TOKEN);
  assert.ok(!/^[/\\]{2}/.test(r2.headers.Location));
});

test('wrong ?access= → 401, no cookie', () => {
  const r = accessCheck(req('/?access=nope'), TOKEN);
  assert.equal(r.code, 401);
  assert.equal(r.headers['Set-Cookie'], undefined);
  assert.ok(!r.body.includes(TOKEN));
});

test('cookie: right → pass, wrong or missing → 401', () => {
  assert.equal(accessCheck(req('/api/state', { cookie: `other=1; ${ACCESS_COOKIE}=${TOKEN}` }), TOKEN), null);
  assert.equal(accessCheck(req('/api/state', { cookie: `${ACCESS_COOKIE}=${TOKEN}x` }), TOKEN).code, 401);
  assert.equal(accessCheck(req('/api/state'), TOKEN).code, 401);
});

test('token compare is timing-safe', () => {
  const spy = mock.method(crypto, 'timingSafeEqual');
  try {
    accessCheck(req('/', { cookie: `${ACCESS_COOKIE}=${TOKEN}` }), TOKEN);
    assert.ok(spy.mock.callCount() >= 1);
  } finally {
    spy.mock.restore();
  }
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
});

// ---------- 🛟 Bob (T-122) ----------
const CTX = { home: '/home/u', bobDir: '/home/u/acme/bob', teamDir: '/home/u/acme/app', cwd: '/home/u/acme/bob' };
const bash = (command) => bobToolDecision('Bash', { command }, CTX);

test('bob: only /api/bob/ paths are bob API', () => {
  assert.equal(isBobApi('/api/bob/tickets'), true);
  assert.equal(isBobApi('/api/bob'), true);
  assert.equal(isBobApi('/api/bobby'), false);
  assert.equal(isBobApi('/api/prompt'), false);
});

test('bob: bearer check is constant-time and refuses an empty token', () => {
  const spy = mock.method(crypto, 'timingSafeEqual');
  try {
    assert.equal(bobAuthorized({ authorization: `Bearer ${TOKEN}` }, TOKEN), true);
    assert.ok(spy.mock.callCount() >= 1);
  } finally {
    spy.mock.restore();
  }
  assert.equal(bobAuthorized({ authorization: `Bearer ${TOKEN}x` }, TOKEN), false);
  assert.equal(bobAuthorized({ authorization: TOKEN }, TOKEN), false);
  assert.equal(bobAuthorized({}, TOKEN), false);
  assert.equal(bobAuthorized({ authorization: 'Bearer ' }, ''), false);
  assert.equal(bobAuthorized({ authorization: 'Bearer x' }, ''), false);
});

test('bob: every permission request is denied', () => {
  assert.equal(bobPermissionDecision().behavior, 'deny');
});

test('bob cannot use write/agent/web/mcp tools', () => {
  for (const tool of ['Edit', 'Write', 'NotebookEdit', 'Agent', 'Task', 'WebFetch', 'WebSearch', 'mcp__laravel-boost__database-query', 'TodoWrite', 'Skill']) {
    assert.equal(bobToolDecision(tool, { file_path: '/home/u/acme/bob/x' }, CTX).allow, false, tool);
  }
});

const ENVF = '.' + 'env';
test('bob Bash: mutating or chained commands are denied', () => {
  for (const c of [
    'rm -rf /home/u/acme/bob/tmp', 'docker restart acme-app-1', 'docker rm acme-app-1', 'docker exec acme-app-1 ls', 'docker inspect acme-app-1',
    'docker logs -f acme-app-1', 'make deploy', 'make prod-logs', 'make tv-power', 'make prod-ps ARGS=x', 'make prod-ps', 'make tv-status', 'git checkout main', 'git -C /etc log',
    'git diff --no-index /home/u/.ssh/id_rsa /dev/null', 'curl -X POST http://127.0.0.1:4321/api/state', 'curl -d x=1 https://app.example.com/',
    'curl -sS https://evil.example/', 'curl -sS http://127.0.0.1:4321/api/prompt', 'curl -o /tmp/x https://app.example.com/', 'curl https://u:p@app.example.com/',
    'node factory/bin/factory.mjs bob reply B-1 done', 'node factory/bin/factory.mjs task move T-1 done', 'node factory/bin/factory.mjs tell foreman hi',
    'node factory/bin/factory.mjs next', 'docker ps; rm x', 'docker ps && rm x', 'docker ps || rm x', 'echo $(id)', 'docker ps `id`',
    'docker ps > /tmp/x', 'cat < /etc/passwd', 'docker ps\nrm x', 'docker ps | bash', 'docker ps | grep x /etc/passwd', 'docker ps | head | tail',
    'docker ps | jq env', 'ssh prod-host', `cat ${ENVF}`, 'ls /home/u/.ssh', 'ls ../..', 'ls ~/factories/acme/secrets/bob-token', 'FACTORY_AGENT=foreman docker ps',
    'docker ps "unbalanced', 'uptime -x', '',
  ]) {
    assert.equal(bash(c).allow, false, c);
  }
});

test('bob Bash: read-only diagnostics are allowed', () => {
  for (const c of [
    'docker ps', 'docker ps -a --format "{{.Names}} {{.Status}}"', 'docker logs --tail 100 acme-app-1', 'docker logs --since 1h acme-queue-1',
    'docker stats --no-stream', 'node factory/bin/factory.mjs status', 'FACTORY_AGENT=bob node factory/bin/factory.mjs board',
    'node factory/bin/factory.mjs task show T-105', 'node factory/bin/factory.mjs bob show B-7',
    'node factory/bin/factory.mjs bob handoff B-7 janitor "qbit stalled, restores T-094"',
    'node factory/bin/factory.mjs bob answer B-7 "Ich schaue nach, Anna." --status looking',
    'git log --oneline -5', 'git status', 'curl -s http://127.0.0.1:4321/api/state',
    'curl -sS -m 5 -o /dev/null -w "%{http_code}" https://app.example.com/up', 'curl -I https://t-1.preview.example.com/',
    'journalctl --user -u af-acme -n 50 --no-pager', 'systemctl --user status af-acme --no-pager', 'uptime', 'df -h', 'free -h',
    'ls', 'ls -la docs/specs', 'ls /home/u/acme/app/factory/state', 'docker logs --tail 200 acme-app-1 | grep -i error', 'docker ps | wc -l',
    'curl -s http://127.0.0.1:4321/api/state | jq .bob', 'docker logs --tail 50 acme-app-1 | tail -n 20',
  ]) {
    assert.equal(bash(c).allow, true, c);
  }
});

test('bob Read/Grep/Glob: only inside his roots, never secrets or escapes', () => {
  const read = (file_path) => bobToolDecision('Read', { file_path }, CTX).allow;
  assert.equal(read('/home/u/acme/bob/docs/specs/T-105.md'), true);
  assert.equal(read('/home/u/acme/app/factory/state/board.json'), true);
  assert.equal(read('/home/u/acme/app/docs/specs/x.md'), true);
  assert.equal(read('/tmp/ship-T-105.log'), true);
  assert.equal(read(`/home/u/acme/app/${ENVF}`), false);
  assert.equal(read(`/home/u/acme/bob/${ENVF}`), false);
  assert.equal(read('/home/u/.config/acme-factory/bob/token'), false);
  assert.equal(read('~/factories/acme/secrets/bob-token/token'), false);
  assert.equal(read('/home/u/acme-factory-bob/token'), false);
  assert.equal(read('~/acme-factory-bob/token'), false);
  assert.equal(read('/home/u/acme/bob/../.ssh/id_rsa'), false);
  assert.equal(read(`/home/u/acme/app/factory/state/../../${ENVF}.example`), false);
  assert.equal(read('../acme/app/app/x.php'), false);
  assert.equal(read('/home/u/acme/bob/storage/secrets.json'), false);
  assert.equal(read('/home/u/acme/app/factory/state/voice-token.json'), false);
  assert.equal(read('/etc/passwd'), false);
  assert.equal(read(''), false);
  assert.equal(bobToolDecision('Grep', { pattern: 'x' }, CTX).allow, false, 'Grep without path');
  assert.equal(bobToolDecision('Grep', { pattern: 'x', path: '/home/u/acme/bob/app' }, CTX).allow, true);
  assert.equal(bobToolDecision('Grep', { pattern: 'x', path: '/home/u' }, CTX).allow, false);
  assert.equal(bobToolDecision('Glob', { pattern: '**/*.md', path: 'docs' }, CTX).allow, true);
  assert.equal(bobToolDecision('Glob', { pattern: '/home/u/.ssh/*' }, CTX).allow, false);
  assert.equal(bobToolDecision('Glob', { pattern: '../**' }, CTX).allow, false);
  assert.equal(bobToolDecision('Glob', { pattern: '*', path: '/home/u' }, CTX).allow, false);
});

test('bob Grep/Glob: only secret-free code/docs dirs, never a repo, state or config root (T-122 audit)', () => {
  for (const p of ['/home/u/acme/bob', '.', '/home/u/acme/app', '/home/u/acme/app/factory', '/home/u/acme/app/factory/state', '/home/u/acme/bob/factory', '/home/u/acme/bob/storage', '/home/u/acme/bob/docker', '/home/u/acme/bob/app/../..']) {
    assert.equal(bobToolDecision('Grep', { pattern: 'APP_KEY', path: p }, CTX).allow, false, `Grep ${p}`);
    assert.equal(bobToolDecision('Glob', { pattern: '**/*', path: p }, CTX).allow, false, `Glob ${p}`);
  }
  assert.equal(bobToolDecision('Glob', { pattern: '**/*' }, CTX).allow, false, 'Glob defaults to the repo root');
  for (const p of ['/home/u/acme/bob/app', 'resources/js', '/home/u/acme/bob/factory/server', '/home/u/acme/app/docs', '/home/u/acme/app/factory/state/specs', 'tests/Feature']) {
    assert.equal(bobToolDecision('Grep', { pattern: 'x', path: p }, CTX).allow, true, `Grep ${p}`);
  }
});
