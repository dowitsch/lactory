// node --test 'test/*.test.mjs' — the HQ / af layer (pure parts). The kit has its own selftests (kit/factory/test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

process.env.AF_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'af-test-'));
const { portsFor, nextSlot } = await import('../lib/ports.mjs');
const { slugify, SLUG, upsert, load, find, remove } = await import('../lib/registry.mjs');
const { summarize, light } = await import('../lib/summary.mjs');
const { setEnv, projectEnv, fixGitignore, fixViteConfig, ensureGitIdentity, localDefaults } = await import('../lib/scaffold.mjs');
const { consoleSpec, dockerRunArgs, containerName } = await import('../lib/runtime.mjs');
const { hostPorts } = await import('../lib/net-forward.mjs');
const { owned } = await import('../lib/sync.mjs');
const { decide, prodDirs, adoptedTrees } = await import('../hq/chief-guard.mjs');
const { md, calm, esc, boardChips, route, ago, creationSteps } = await import('../hq/public/hq-logic.js');

test('ports: one fixed block per slot, no overlap between slots', () => {
  const a = portsFor(1); const b = portsFor(2);
  assert.equal(a.CONSOLE_PORT, 4301); assert.equal(b.APP_PORT, 8102);
  const all = [1, 2, 3, 50, 99].flatMap((n) => Object.entries(portsFor(n)).filter(([k]) => k !== 'PREVIEW_PORT_BASE').map(([, v]) => v));
  assert.equal(new Set(all).size, all.length);
  assert.ok(portsFor(1).PREVIEW_PORT_BASE + 199 < portsFor(2).PREVIEW_PORT_BASE);
  assert.throws(() => portsFor(0));
});

test('nextSlot: lowest free, linked (no slot) ignored', () => {
  assert.equal(nextSlot([]), 1);
  assert.equal(nextSlot([{ slot: 1 }, { slot: 3 }, { kind: 'linked' }]), 2);
});

test('slugify + SLUG', () => {
  assert.equal(slugify('My Cool App!'), 'my-cool-app');
  assert.equal(slugify('Ünïcode  Café'), 'unicode-cafe');
  assert.ok(SLUG.test('shop')); assert.ok(!SLUG.test('1shop')); assert.ok(!SLUG.test('a')); assert.ok(!SLUG.test('bad_name'));
});

test('registry: upsert merges, find, remove', () => {
  upsert({ slug: 'shop', title: 'Shop', kind: 'managed', slot: 1 });
  upsert({ slug: 'shop', status: 'running' });
  assert.deepEqual(find('shop'), { slug: 'shop', title: 'Shop', kind: 'managed', slot: 1, status: 'running' });
  remove('shop');
  assert.equal(load().projects.length, 0);
});

test('summarize: board counts, working lanes, needs, shipped 24h, last line', () => {
  const now = Date.parse('2026-12-26T12:00:00Z');
  const s = summarize({
    board: { tasks: [{ status: 'backlog' }, { status: 'waiting' }, { status: 'done', updated: '2026-12-26T10:00:00Z' }, { status: 'done', updated: '2026-12-20T10:00:00Z' }, { status: 'dropped' }] },
    runner: { working: true, cost: 1.5 }, janitor: { working: false, pending: [{ id: 'p' }], cost: 0.25 },
    gates: [{ status: 'open' }, { status: 'closed' }], shipping: { now: 'T-3' }, fullSend: { on: true },
    timeline: [{ ts: 1, text: 'first' }, { ts: 2, detail: 'second   line' }],
  }, now);
  assert.deepEqual(s.board, { backlog: 1, waiting: 1, done: 2 });
  assert.deepEqual(s.working, ['foreman']);
  assert.equal(s.needs, 3); // 1 gate + 1 permission + 1 waiting card
  assert.equal(s.shippedToday, 1);
  assert.equal(s.cost, 1.75);
  assert.equal(s.last, 'second line');
  assert.equal(light(s), 'needs');
  assert.equal(light(summarize(null)), 'down');
  assert.equal(light(summarize({ board: { tasks: [] } })), 'idle');
});

test('setEnv: replaces, uncomments, appends, quotes', () => {
  assert.equal(setEnv('A=1\n# B=2\n', 'B', 3), 'A=1\nB=3\n');
  assert.equal(setEnv('A=1', 'C', 'x y'), 'A=1\nC="x y"\n');
  assert.equal(setEnv('APP_NAME=Laravel\n', 'APP_NAME', 'Shop'), 'APP_NAME=Shop\n');
});

test('projectEnv carries the slot ports and paths', () => {
  const env = projectEnv({ slug: 'shop', title: 'Shop "X"', home: '/h/factories/shop', slot: 2 });
  assert.match(env, /^PROJECT=shop$/m); assert.match(env, /^CONSOLE_PORT=4302$/m); assert.match(env, /^PROD_URL=$/m);
  assert.match(env, /^PROD_DIR=\/h\/factories\/shop\/prod$/m); assert.match(env, /^PROJECT_TITLE="Shop X"$/m);
});

const HOST = { slug: 'shop', uid: 1000, gid: 1000, dockerGid: 999, home: '/home/me', repo: '/home/me/lactory', image: 'lactory:latest', afHome: '/home/me/.lactory', tz: 'Europe/Zurich' };
const argv = (a) => a.join(' ');

test('runtime: managed factory console → container af-<slug> with same-path mounts, host network, docker socket', () => {
  const spec = consoleSpec({ slug: 'shop', kind: 'managed', home: '/home/me/factories/shop', consolePort: 4302 });
  assert.equal(spec.name, 'af-shop'); assert.equal(spec.cwd, '/home/me/factories/shop/console');
  assert.equal(spec.env.FACTORY_ROOT, '/home/me/factories/shop/app'); assert.equal(spec.env.FACTORY_PORT, '4302');
  const a = argv(dockerRunArgs(spec, HOST));
  assert.match(a, /--name af-shop /); assert.match(a, /--network host/); assert.match(a, /--restart unless-stopped/);
  assert.match(a, /--user 1000:1000 --group-add 999/); assert.match(a, /-v \/home\/me:\/home\/me /);
  assert.ok(!a.includes('-v /home/me/lactory:'), 'repo inside home is not mounted twice');
  assert.match(a, /-v \/var\/run\/docker.sock:\/var\/run\/docker.sock/); assert.match(a, /-w \/home\/me\/factories\/shop\/console /);
  assert.match(a, /-e AF_CONTAINER=af-shop /); assert.match(a, /-e AF_ENV_FILE=\/home\/me\/factories\/shop\/secrets\/voice.env /);
  assert.match(a, /-e PATH=\/home\/me\/lactory\/bin:\/home\/me\/.local\/bin:/);
  assert.match(a, /lactory:latest node factory\/server\/server.mjs$/);
});

test('runtime: adopted factory uses its own run spec; linked factories have no runtime', () => {
  const p = { slug: 'home', kind: 'adopted', consolePort: 4321, run: { cwd: '/home/me/home-console', env: { FACTORY_ROOT: '/home/me/home-dev', FACTORY_PORT: '4321' }, envFile: '/home/me/.config/voice.env' } };
  const a = argv(dockerRunArgs(consoleSpec(p), { ...HOST, slug: 'home', repo: '/opt/lactory' }));
  assert.match(a, /-w \/home\/me\/home-console /); assert.match(a, /-e FACTORY_ROOT=\/home\/me\/home-dev /);
  assert.match(a, /-v \/opt\/lactory:\/opt\/lactory /, 'repo outside home is mounted');
  assert.throws(() => consoleSpec({ slug: 'x', kind: 'linked', url: 'http://h' }));
  assert.equal(containerName('home'), 'af-home');
});

test('fixGitignore: un-ignores the factory AI files, ignores runtime state', () => {
  const g = fixGitignore('/vendor\n/.claude\n/CLAUDE.md\n/AGENTS.md\n/.mcp.json\n/boost.json\n.env\n');
  assert.ok(!/^\/\.claude$|^\/CLAUDE\.md$|^\/AGENTS\.md$|^\/\.mcp\.json$|^\/boost\.json$/m.test(g));
  assert.match(g, /^\/factory\/state\/$/m); assert.match(g, /^\.env$/m); assert.match(g, /^\/vendor$/m);
});

test('sync never patches project-owned files', () => {
  for (const f of ['CLAUDE.md', 'factory/vision.md', 'factory/kit.json', 'tests/TestCase.php', 'database/seeders/DatabaseSeeder.php']) assert.ok(owned(f), f);
  for (const f of ['factory/rules/laravel.md', '.claude/agents/architect.md', 'factory/server/server.mjs', 'Makefile', 'factory/learnings.md']) assert.ok(!owned(f), f);
});

test('chief guard: hard limits deny, normal work allowed', () => {
  const ctx = { prod: ['/h/factories/shop/prod'], afHome: '/h/.lactory', factories: '/h/factories' };
  const P = 'pu' + 'sh'; // keep the literal out of this file's own command scans
  const denied = [
    ['Bash', { command: 'ls /h/factories/shop/prod/src' }], ['Bash', { command: `git ${P} origin main` }], ['Bash', { command: `git -C x ${P}` }],
    ['Bash', { command: 'make deploy' }], ['Bash', { command: 'make -s prod-sql Q=1' }], ['Bash', { command: 'docker compose -f compose.prod.yaml up' }],
    ['Bash', { command: 'cat /h/factories/shop/app/.env' }], ['Edit', { file_path: '/h/factories/shop/app/.env' }], ['Write', { file_path: '/h/factories/shop/project.env' }],
    ['Bash', { command: 'rm -rf /h/factories/shop' }], ['Bash', { command: 'rm -r ~/.lactory' }], ['Bash', { command: 'docker volume rm shop_pgsql' }],
    ['Bash', { command: 'docker compose down -v' }], ['Edit', { file_path: '/h/factories/shop/app/app/Models/User.php' }],
    ['Edit', { file_path: '/h/factories/shop/janitor/.claude/hooks/guard.mjs' }],
  ];
  for (const [t, i] of denied) assert.ok(decide(t, i, ctx), `${t} ${JSON.stringify(i)}`);
  const allowed = [
    ['Bash', { command: 'lactory list --json' }], ['Bash', { command: 'git commit -qam "chore(chief): x"' }], ['Bash', { command: 'cat /h/factories/shop/app/.env.example' }],
    ['Edit', { file_path: '/h/.lactory/chief/kit-tree/kit/factory/rules/laravel.md' }], ['Read', { file_path: '/h/factories/shop/app/factory/state/janitor-notes.md' }],
    ['Bash', { command: 'node factory/bin/janitor-report.mjs --hours 6' }], ['Bash', { command: 'lactory sync --all' }],
  ];
  for (const [t, i] of allowed) assert.equal(decide(t, i, ctx), null, `${t} ${JSON.stringify(i)}`);
});

test('chief guard: prod dirs from project.env (local prod only)', () => {
  const envs = { '/a/project.env': 'PROD_DIR=/a/prod\nPROD_SSH=\n', '/b/project.env': 'PROD_DIR=/b/prod\nPROD_SSH=me@host\n' };
  assert.deepEqual(prodDirs([{ home: '/a' }, { home: '/b' }, { slug: 'linked' }], (f) => envs[f]), ['/a/prod']);
});

test('hq-logic: esc, md, chips, route, ago', () => {
  assert.equal(esc('<a href="x">'), '&lt;a href=&quot;x&quot;&gt;');
  assert.equal(md('**hi** `x` <b>\n```\n<raw>\n```'), '<strong>hi</strong> <code>x</code> &lt;b&gt;\n<pre>&lt;raw&gt;</pre>');
  assert.deepEqual(boardChips({ backlog: 2, waiting: 1 }), ['2 backlog', '1 waiting for you', '0 done']);
  assert.deepEqual(route('#/f/shop'), { view: 'factory', slug: 'shop' });
  assert.deepEqual(route('#/chief'), { view: 'chief', slug: null });
  assert.deepEqual(route('#/evil/../x'), { view: 'overview', slug: null });
  assert.equal(ago(1000, 1000 + 125_000), '2 min ago');
});

test('fixViteConfig: factory tooling out of lint + fmt + watcher, idempotent', () => {
  const src = "    server: {\n        watch: {\n            ignored: [\n                '**/vendor/**',\n            ],\n        },\n    },\n    lint: {\n        ignorePatterns: [\n            'vendor/**',\n        ],\n    },\n    fmt: {\n        ignorePatterns: [\n            '.github/**',\n        ],\n    },\n";
  const out = fixViteConfig(src);
  assert.equal(out.match(/'factory\/\*\*',/g).length, 2);
  assert.match(out, /ignored: \[\n {16}'\*\*\/factory\/state\/\*\*',\n {16}'\*\*\/vendor/);
  assert.equal(fixViteConfig(out), out);
});

test('summarize: a factory on the framework counts for itself (stations, inbox), old lane keys are ignored', () => {
  const s = summarize({ line: 1, summary: { working: ['Build', 'Review'], needs: 2, shipping: 'T-9' }, board: { tasks: [{ status: 'building' }, { status: 'waiting' }] }, runner: { working: true }, gates: [{ status: 'open' }] });
  assert.deepEqual(s.working, ['Build', 'Review']); assert.equal(s.needs, 2); assert.equal(s.shipping, 'T-9'); assert.equal(light(s), 'needs');
  assert.equal(light(summarize({ line: 1, summary: { working: [], needs: 0 }, board: { tasks: [] } })), 'idle');
  const d = summarize({ line: 1, fullSend: { on: true }, board: { tasks: [{ status: 'done', title: 'Old', updated: '2027-01-01T08:00:00Z' }, { status: 'done', title: 'New', updated: '2027-01-01T09:00:00Z' }] } }); assert.deepEqual([d.last, d.fullSend, d.line], ['New is done', false, true]);
});

test('summarize: last line is cut on code points (no lone surrogates → valid JSON)', () => {
  const s = summarize({ timeline: [{ ts: 1, text: 'x'.repeat(139) + '🚀🚀' }] });
  assert.equal(s.last, 'x'.repeat(139) + '🚀');
});

test('chief guard: adopted factories are read-only for the Chief, their prod dirs are off limits', () => {
  const projects = [{ slug: 'home', kind: 'adopted', team: '/h/home-dev', run: { cwd: '/h/home-console' }, prodDirs: ['/h/home-prod'] }, { slug: 'x', kind: 'managed', home: '/h/factories/x' }];
  const trees = adoptedTrees(projects);
  assert.deepEqual(trees, ['/h/home-dev', '/h/home-console']);
  const prod = prodDirs(projects, () => { throw new Error('no env'); });
  assert.deepEqual(prod, ['/h/home-prod']);
  const ctx = { prod, trees, afHome: '/h/.lactory', factories: '/h/factories' };
  assert.ok(decide('Edit', { file_path: '/h/home-dev/factory/foreman.md' }, ctx));
  assert.ok(decide('Bash', { command: 'git -C /h/home-dev reset --hard' }, ctx));
  assert.ok(decide('Bash', { command: 'ls /h/home-prod' }, ctx));
  assert.equal(decide('Bash', { command: 'tail -5 /h/home-dev/factory/state/events.jsonl' }, ctx), null);
  assert.equal(decide('Read', { file_path: '/h/home-dev/factory/learnings.md' }, ctx), null);
});

test('directives: deadline parse, auto-scope, progress, pace, brief', async () => {
  const D = await import('../hq/directives.mjs');
  const now = Date.parse('2026-12-30T10:00:00Z');
  assert.equal(D.parseDeadline('do all backlog in the next 8 hours', now), now + 8 * 3600_000);
  assert.equal(D.parseDeadline('fix it in 90 min', now), now + 90 * 60_000);
  assert.equal(D.parseDeadline('no time given', now), null);
  assert.ok(D.wantsAllOpen('Do all backlog tasks'));
  assert.ok(!D.wantsAllOpen('make the 3D house nicer'));
  const boards = { foli: [{ id: 'T-1', status: 'backlog' }, { id: 'T-2', status: 'building' }, { id: 'T-3', status: 'done' }] };
  const d = D.create({ text: 'Do all backlog tasks in 8 hours', boards, now });
  assert.equal(d.status, 'active');
  assert.deepEqual(d.scope.cards.map((c) => c.id), ['T-1', 'T-2']);
  assert.equal(d.deadline, now + 8 * 3600_000);
  const later = { foli: [{ id: 'T-1', status: 'done' }, { id: 'T-2', status: 'dropped' }] };
  const p = D.progressOf(d, later);
  assert.deepEqual([p.done, p.total, p.dropped], [1, 1, 1]);
  assert.equal(D.progressOf(d, {}).open.length, 2, 'unreachable factory: still open, never dropped');
  const half = D.pace(d, { done: 0, total: 20 }, now + 4 * 3600_000);
  assert.equal(half.expected, 10); assert.equal(half.state, 'behind');
  assert.equal(D.pace(d, { done: 9, total: 20 }, now + 4 * 3600_000).state, 'on track');
  assert.equal(D.pace(d, { done: 5, total: 20 }, now + 9 * 3600_000).state, 'overdue');
  const scoping = D.create({ text: 'make the house nicer', boards, now });
  assert.equal(scoping.status, 'scoping');
  assert.match(D.brief(D.all(), now, 'foli'), /D-1 \[active\].*D-2 \[scoping\]/s);
  assert.equal(D.brief(D.all().map((x) => ({ ...x, factories: ['shop'] })), now, 'foli'), '');
  D.step(d.id, 'enforce', 'told foli janitor: hold UX');
  assert.equal(D.steps(d.id).at(-1).kind, 'enforce');
});

test('host: parsing, groups, pressure, governor', async () => {
  const H = await import('../lib/host.mjs');
  assert.equal(H.pct('93.22%'), 93.22);
  assert.equal(H.bytes('184.8MiB / 15.4GiB'), Math.round(184.8 * 1024 ** 2));
  assert.equal(H.groupOf('af-foli', 'lactory', ['foli']), 'factory');
  assert.equal(H.groupOf('funny_mclean', 'foli-dev', ['foli']), 'factory');
  assert.equal(H.groupOf('foli-pv-ux-app-1', 'foli-pv-ux', ['foli']), 'factory');
  assert.equal(H.groupOf('foli-app-1', 'foli', ['foli']), 'production');
  assert.equal(H.groupOf('photo-sync', 'homelab', ['shop']), 'homelab');
  assert.equal(H.pressure({ load1: 4, cpus: 4, swap: 0.1 }), 'ok');
  assert.equal(H.pressure({ load1: 8, cpus: 4, swap: 0.1 }), 'high');
  assert.equal(H.pressure({ load1: 2, cpus: 4, swap: 0.95, memAvail: 5, memTotal: 100 }), 'critical');
  assert.equal(H.pressure({ load1: 2, cpus: 4, swap: 0.99, memAvail: 48, memTotal: 100 }), 'ok', 'stale swap with free RAM is not pressure');
  const c = { ...H.DEFAULT_CFG, background: { g: 0.5, absent: 1 } };
  assert.deepEqual(H.govern({ busy: true, level: 'ok', current: { g: 0 } }, c).map((a) => [a.name, a.cpus]), [['g', 0.5]], 'busy → cap; absent container ignored');
  assert.deepEqual(H.govern({ busy: true, level: 'ok', current: { g: 0.5 } }, c), [], 'already capped');
  const now = Date.now();
  assert.deepEqual(H.govern({ busy: false, level: 'ok', current: { g: 0.5 }, idleSince: now - 5 * 60_000, now }, c), [], 'idle but not long enough');
  assert.deepEqual(H.govern({ busy: false, level: 'ok', current: { g: 0.5 }, idleSince: now - 30 * 60_000, now }, c).map((a) => a.cpus), [0], 'release after calm');
  assert.deepEqual(H.govern({ busy: false, level: 'high', current: { g: 0 } }, c).map((a) => a.cpus), [0.5], 'pressure alone caps');
  assert.deepEqual(H.govern({ busy: true, level: 'ok', current: { g: 0 } }, { ...c, governor: false }), []);
});

test('hq-logic: chat items track a human message from sent to answered', async () => {
  const { chatItems, route, dur, paceLabel } = await import('../hq/public/hq-logic.js');
  const ev = [
    { ts: 1, type: 'chat', role: 'human', text: 'hi', msgId: 'a' },
    { ts: 2, type: 'run', phase: 'start', reason: 'human', label: 'your message', msgId: 'a' },
    { ts: 3, type: 'tool', name: 'Bash', detail: 'ls' },
    { ts: 4, type: 'chat', role: 'chief', text: 'partial', partial: true },
  ];
  let it = chatItems(ev);
  assert.equal(it[0].state, 'reading');
  assert.equal(it[1].tools.length, 1);
  it = chatItems([...ev, { ts: 5, type: 'report', text: 'done' }, { ts: 6, type: 'run', phase: 'end', msgId: 'a', code: 0, ms: 4, tools: 1 }]);
  assert.equal(it[0].state, 'answered'); assert.equal(it[1].report.text, 'done');
  assert.deepEqual(route('#/d/D-12'), { view: 'chief', slug: null, directive: 'D-12' });
  assert.equal(dur(59_000), '59s');
  assert.equal(paceLabel({ status: 'active', pace: { state: 'behind' } }).cls, 'bad');
});

test('ensureGitIdentity: a repo without one can merge; an existing identity is kept', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'af-ident-'));
  const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: path.join(dir, 'global'), GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', env }).trim();
  git('init', '-q');
  ensureGitIdentity(dir, env);
  assert.equal(git('config', 'user.name'), 'lactory');
  assert.equal(git('config', 'user.email'), 'lactory@localhost');
  git('config', '--local', '--unset', 'user.name'); git('config', '--local', '--unset', 'user.email');
  git('config', '--global', 'user.name', 'Ada'); git('config', '--global', 'user.email', 'ada@example.com');
  ensureGitIdentity(dir, env);
  assert.equal(git('config', 'user.name'), 'Ada');
  assert.equal(git('config', 'user.email'), 'ada@example.com');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('net-forward: app, live and preview ports of every slot, never the console', () => {
  const p = hostPorts([{ slot: 1 }, { slot: 2 }, { kind: 'linked' }]);
  for (const x of [8101, 8301, 5201, 10200, 10399, 8102, 10400]) assert.ok(p.includes(x), String(x));
  assert.ok(!p.includes(4301) && !p.includes(4302));
});

test('runtime: consoles join the shared network when the host uses one', () => {
  const spec = consoleSpec({ slug: 'shop', kind: 'managed', home: '/home/me/factories/shop', consolePort: 4302 }, 'container:af-net');
  assert.equal(spec.env.FACTORY_BIND, '127.0.0.1');
  const a = argv(dockerRunArgs(spec, { ...HOST, network: 'container:af-net', local: true }));
  assert.match(a, /--network container:af-net/); assert.match(a, /-e AF_NETWORK=container:af-net/); assert.match(a, /-e AF_LOCAL=1/);
});

test('local install: localhost links, a Live version on this computer, nothing open to the network', () => {
  assert.deepEqual(localDefaults({}, portsFor(1), true), { hostName: 'localhost', prodUrl: 'http://localhost:8301', bind: '127.0.0.1' });
  assert.equal(localDefaults({ prodUrl: 'https://x.ch' }, portsFor(1), true).prodUrl, 'https://x.ch');
  assert.deepEqual(localDefaults({}, portsFor(1), false), {});
  assert.match(projectEnv({ slug: 'a-b', title: 'A', home: '/h', slot: 1, bind: '127.0.0.1' }), /^PREVIEW_BIND=127\.0\.0\.1$/m);
  assert.doesNotMatch(projectEnv({ slug: 'a-b', title: 'A', home: '/h', slot: 1 }), /PREVIEW_BIND/);
});

test('hq-logic: creation log → four plain steps', () => {
  const st = (t, r) => creationSteps(t, r).map((s) => s.state).join(' ');
  assert.equal(st('', true), 'now todo todo todo');
  assert.equal(st('▶ 3/10 Laravel', true), 'now todo todo todo');
  assert.equal(st('▶ 3/10 x\n▶ 8/10 console', true), 'done now todo todo');
  assert.equal(st('▶ 7/10 dev stack', false), 'done failed todo todo');
  assert.equal(st('▶ 10/10 live\n✅ Shop is running.', false), 'done done done done');
  assert.equal(st('▶ 9/9 baseline', true), 'done done now');
});

test('hq-logic: one status word per factory, plain last line, lists', async () => {
  const { factoryStatus, plainLine, md } = await import('../hq/public/hq-logic.js');
  const f = (o, s) => factoryStatus({ kind: 'managed', status: 'running', ...o, summary: { up: true, working: [], needs: 0, ...s } });
  assert.deepEqual(f({}, { working: ['foreman', 'quick'] }), { key: 'working', word: 'Builder, Quick dev working' });
  assert.deepEqual(f({}, { needs: 2, working: ['foreman'] }), { key: 'needs', word: '2 need you' });
  assert.deepEqual([f({}, {}).word, f({}, { up: false }).word, f({ status: 'creating' }, { up: false }).word, f({ kind: 'linked' }, { up: false }).word], ['Free', 'Stopped', 'Setup not finished', 'Not reachable']);
  assert.equal(plainLine('**T-001 is live** - **Shipped:** done in `main`'), 'T-001 is live · Shipped: done in main');
  assert.equal(md('- one\n- <b>'), '• one\n• &lt;b&gt;');
});

test('HQ and the factory console share one theme and one icon set', () => {
  const css = fs.readFileSync(new URL('../kit/factory/server/public/v2/css/theme.css', import.meta.url), 'utf8');
  for (const f of ['../hq/public/hq.css', '../kit/factory/server/public/v2/css/v2.css']) for (const [, v] of fs.readFileSync(new URL(f, import.meta.url), 'utf8').matchAll(/var\((--(?:bg|surface|raised|overlay|line|ink|go|needs|working|ok|info)[a-z0-9-]*)\)/g)) assert.ok(css.includes(`${v}:`), `${f} uses ${v}, theme.css has no such colour`);
});

test('texts from agents show without picture signs, code and your own words stay', () => {
  assert.equal(calm('🚀 Shipped ✅, ❌ one, ⚠️ late 👩‍💻 ok ✓ → 3 × 2'), 'Shipped ✓, ✗ one, late ok ✓ → 3 × 2'); assert.ok(md('🧹 a `b`\n```\n🧹\n```').includes('🧹')); assert.ok(md('🎉 hi', true).startsWith('🎉'));
});
