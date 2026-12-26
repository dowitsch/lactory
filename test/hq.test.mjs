// node --test 'test/*.test.mjs' — the HQ / af layer (pure parts). The kit has its own selftests (kit/factory/test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.AF_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'af-test-'));
const { portsFor, nextSlot } = await import('../lib/ports.mjs');
const { slugify, SLUG, upsert, load, find, remove } = await import('../lib/registry.mjs');
const { summarize, light } = await import('../lib/summary.mjs');
const { setEnv, projectEnv, fixGitignore, fixViteConfig } = await import('../lib/scaffold.mjs');
const { consoleSpec, dockerRunArgs, containerName } = await import('../lib/runtime.mjs');
const { owned } = await import('../lib/sync.mjs');
const { decide, prodDirs, adoptedTrees } = await import('../hq/chief-guard.mjs');
const { md, esc, boardChips, route, ago } = await import('../hq/public/hq-logic.js');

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

const HOST = { slug: 'shop', uid: 1000, gid: 1000, dockerGid: 999, home: '/home/me', repo: '/home/me/agent-factory', image: 'agent-factory:latest', afHome: '/home/me/.agent-factory', tz: 'Europe/Zurich' };
const argv = (a) => a.join(' ');

test('runtime: managed factory console → container af-<slug> with same-path mounts, host network, docker socket', () => {
  const spec = consoleSpec({ slug: 'shop', kind: 'managed', home: '/home/me/factories/shop', consolePort: 4302 });
  assert.equal(spec.name, 'af-shop'); assert.equal(spec.cwd, '/home/me/factories/shop/console');
  assert.equal(spec.env.FACTORY_ROOT, '/home/me/factories/shop/app'); assert.equal(spec.env.FACTORY_PORT, '4302');
  const a = argv(dockerRunArgs(spec, HOST));
  assert.match(a, /--name af-shop /); assert.match(a, /--network host/); assert.match(a, /--restart unless-stopped/);
  assert.match(a, /--user 1000:1000 --group-add 999/); assert.match(a, /-v \/home\/me:\/home\/me /);
  assert.ok(!a.includes('-v /home/me/agent-factory:'), 'repo inside home is not mounted twice');
  assert.match(a, /-v \/var\/run\/docker.sock:\/var\/run\/docker.sock/); assert.match(a, /-w \/home\/me\/factories\/shop\/console /);
  assert.match(a, /-e AF_CONTAINER=af-shop /); assert.match(a, /-e AF_ENV_FILE=\/home\/me\/factories\/shop\/secrets\/voice.env /);
  assert.match(a, /-e PATH=\/home\/me\/agent-factory\/bin:\/home\/me\/.local\/bin:/);
  assert.match(a, /agent-factory:latest node factory\/server\/server.mjs$/);
});

test('runtime: adopted factory uses its own run spec; linked factories have no runtime', () => {
  const p = { slug: 'home', kind: 'adopted', consolePort: 4321, run: { cwd: '/home/me/home-console', env: { FACTORY_ROOT: '/home/me/home-dev', FACTORY_PORT: '4321' }, envFile: '/home/me/.config/voice.env' } };
  const a = argv(dockerRunArgs(consoleSpec(p), { ...HOST, slug: 'home', repo: '/opt/agent-factory' }));
  assert.match(a, /-w \/home\/me\/home-console /); assert.match(a, /-e FACTORY_ROOT=\/home\/me\/home-dev /);
  assert.match(a, /-v \/opt\/agent-factory:\/opt\/agent-factory /, 'repo outside home is mounted');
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
  const ctx = { prod: ['/h/factories/shop/prod'], afHome: '/h/.agent-factory', factories: '/h/factories' };
  const P = 'pu' + 'sh'; // keep the literal out of this file's own command scans
  const denied = [
    ['Bash', { command: 'ls /h/factories/shop/prod/src' }], ['Bash', { command: `git ${P} origin main` }], ['Bash', { command: `git -C x ${P}` }],
    ['Bash', { command: 'make deploy' }], ['Bash', { command: 'make -s prod-sql Q=1' }], ['Bash', { command: 'docker compose -f compose.prod.yaml up' }],
    ['Bash', { command: 'cat /h/factories/shop/app/.env' }], ['Edit', { file_path: '/h/factories/shop/app/.env' }], ['Write', { file_path: '/h/factories/shop/project.env' }],
    ['Bash', { command: 'rm -rf /h/factories/shop' }], ['Bash', { command: 'rm -r ~/.agent-factory' }], ['Bash', { command: 'docker volume rm shop_pgsql' }],
    ['Bash', { command: 'docker compose down -v' }], ['Edit', { file_path: '/h/factories/shop/app/app/Models/User.php' }],
    ['Edit', { file_path: '/h/factories/shop/janitor/.claude/hooks/guard.mjs' }],
  ];
  for (const [t, i] of denied) assert.ok(decide(t, i, ctx), `${t} ${JSON.stringify(i)}`);
  const allowed = [
    ['Bash', { command: 'af list --json' }], ['Bash', { command: 'git commit -qam "chore(chief): x"' }], ['Bash', { command: 'cat /h/factories/shop/app/.env.example' }],
    ['Edit', { file_path: '/h/.agent-factory/chief/kit-tree/kit/factory/rules/laravel.md' }], ['Read', { file_path: '/h/factories/shop/app/factory/state/janitor-notes.md' }],
    ['Bash', { command: 'node factory/bin/janitor-report.mjs --hours 6' }], ['Bash', { command: 'af sync --all' }],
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
  const ctx = { prod, trees, afHome: '/h/.agent-factory', factories: '/h/factories' };
  assert.ok(decide('Edit', { file_path: '/h/home-dev/factory/foreman.md' }, ctx));
  assert.ok(decide('Bash', { command: 'git -C /h/home-dev reset --hard' }, ctx));
  assert.ok(decide('Bash', { command: 'ls /h/home-prod' }, ctx));
  assert.equal(decide('Bash', { command: 'tail -5 /h/home-dev/factory/state/events.jsonl' }, ctx), null);
  assert.equal(decide('Read', { file_path: '/h/home-dev/factory/learnings.md' }, ctx), null);
});
