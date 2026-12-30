// node --test factory/test/move.test.mjs — closing one factory and starting the next: cards, code, handover, switch.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const H = fs.mkdtempSync(path.join(os.tmpdir(), 'af-move-')); const app = path.join(H, 'app'); const con = path.join(H, 'console'); const laneB = path.join(H, 'lane-b');
// nothing inherited: inside a factory these point at the running console
for (const k of Object.keys(process.env)) if (/^(FACTORY|AF|CLAUDE|PROJECT|CONSOLE)_?/.test(k)) delete process.env[k];
Object.assign(process.env, { FACTORY_PROJECT_HOME: H, FACTORY_ROOT: app, AF_HOME: path.join(H, 'af'), PROJECT: 't', CONSOLE_PORT: '1', FACTORY_PORT: '1' });
const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim();
const S = path.join(app, 'factory/state'); const boardFile = path.join(S, 'board.json');
let lib; let clock = 1e12; const now = () => clock;
const std = () => { const d = JSON.parse(fs.readFileSync(path.join(KIT, 'factory/designs/standard.json'), 'utf8')); const agents = fs.readdirSync(path.join(con, '.claude/agents')).map((f) => f.slice(0, -3)); for (const t of d.teams) { t.members = t.members.filter((m) => agents.includes(m.agent)); t.enabled = !['bob', 'ux'].includes(t.id); } for (const f of d.files) if (f.write !== '*') f.write = f.write.filter((w) => d.teams.some((t) => t.id === w)); return d; };
const card = (id, status, lane, x = {}) => ({ id, title: `Card ${id}`, status, lane, rank: Number(id.slice(2)), notes: [], feedback: [], updated: '2026-01-01T00:00:00Z', created: '2026-01-01T00:00:00Z', ...x });
const tasks = () => Object.fromEntries(JSON.parse(fs.readFileSync(boardFile, 'utf8')).tasks.map((t) => [t.id, t]));
const setBoard = (list) => fs.writeFileSync(boardFile, JSON.stringify({ seq: 9, tasks: list }));
const patch = (id, x) => setBoard(Object.values(tasks()).map((t) => (t.id === id ? { ...t, ...x } : t)));
/** A team's session: `say(text)` is what the "agent" does with a prompt. */
const runner = (say = () => {}) => { const r = { busy: false, stopped: 0, said: [], prompt(t) { r.said.push(t); say(t); }, stop() { r.stopped++; r.busy = false; }, snapshot: () => ({ working: r.busy, queued: 0, pending: [], sessionId: 's' }) }; return r; };
const settle = async (mv, n = 12) => { for (let i = 0; i < n; i++) { mv.tick(); clock += 9000; await new Promise((r) => setTimeout(r, lib.st.applying.busy ? 150 : 5)); } };

before(async () => {
  for (const d of ['.claude', 'factory', 'scripts']) fs.cpSync(path.join(KIT, d), path.join(app, d), { recursive: true, filter: (f) => !/factory\/(state|test|design\.json)$/.test(f) }); // never .git: KIT can be a worktree of a real factory
  fs.writeFileSync(path.join(app, '.gitignore'), '/factory/state/\n'); fs.mkdirSync(S, { recursive: true });
  fs.writeFileSync(path.join(app, 'scripts/factory-apply.sh'), `set -e\ngit update-ref refs/heads/main HEAD\ngit -C "${con}" checkout -q --detach main\n`);
  git(app, 'init', '-q', '-b', 'main'); git(app, 'add', '-A'); git(app, 'commit', '-q', '-m', 'chore: scaffold T'); git(app, 'worktree', 'add', '-q', '--detach', con, 'main'); git(app, 'worktree', 'add', '-q', '--detach', laneB, 'main');
  lib = { mv: await import('../server/move.mjs'), pure: await import('../lib/move.mjs'), D: await import('../lib/design.mjs'), st: await import('../lib/design-store.mjs'), store: await import('../lib/store.mjs') };
});
const start = (d, over = {}, x = {}) => { const design = lib.D.normalize(d); const runners = { foreman: runner(), 'foreman-b': runner(), product: runner(), quick: runner(), janitor: runner(), ux: null, bob: null, ...over }; for (const k of Object.keys(runners)) if (design.teams.find((t) => t.id === k)?.enabled === false) runners[k] = null; return { runners, mv: lib.mv.createMove({ design, custom: true, runners, dirs: { foreman: app, 'foreman-b': laneB }, now, ...x }) }; };
const without = (id) => { const d = std(); d.name = 'Next'; d.teams.find((t) => t.id === id).enabled = false; return d; };

test('plan: who leaves, which cards need a decision, who can take over', () => {
  const p = lib.pure.movePlan(std(), without('foreman-b'), [card('T-1', 'building', 'B'), card('T-2', 'building', 'A'), card('T-3', 'waiting', 'B'), card('T-4', 'backlog', null)], ['foreman', 'foreman-b', 'product']);
  assert.deepEqual(p.leaving.map((t) => t.id), ['foreman-b']); assert.deepEqual(p.cards.map((c) => [c.id, c.from, c.do]), [['T-1', 'foreman-b', 'finish']]); assert.deepEqual(p.follow, ['T-3']); assert.equal(p.heirs[0].id, 'foreman');
  assert.throws(() => lib.pure.choose(p, { 'T-1': 'hand:quick' }), /T-1/); assert.equal(lib.pure.choose(p, { 'T-1': 'hand:foreman' })[0].to, 'foreman');
});

test('a whole move: finish one card, hand one over, keep the code, switch, new team takes over', async () => {
  setBoard([card('T-1', 'building', 'B'), card('T-2', 'building', 'B'), card('T-3', 'backlog', null), card('T-4', 'waiting', 'B')]);
  fs.writeFileSync(path.join(laneB, 'half.php'), 'half done'); // unfinished, on no branch
  const check = (t) => { const f = t.match(/write (\S+handover-check\.md)/)?.[1]; if (f) fs.writeFileSync(f, 'OK\n'); };
  const b = runner((t) => { const f = t.match(/of (\S+handover-foreman-b\.md)/)[1]; fs.appendFileSync(f, 'The queue needs a restart.\n'); });
  const { mv, runners } = start(std(), { 'foreman-b': b, janitor: runner(check) }); mv.boot();
  mv.start({ design: without('foreman-b'), cards: { 'T-2': 'hand:foreman' } });
  assert.throws(() => mv.start({ design: without('foreman-b') }), /already running/);
  await settle(mv, 3); assert.equal(mv.info().phase, 'closing'); assert.deepEqual(mv.info().left, ['T-1']); assert.equal(b.said.length, 0);
  assert.equal(lib.store.nextWork(undefined, { lane: 'B' }).task.id, 'T-1'); assert.equal(lib.store.nextWork(undefined, { lane: 'A' }), null, 'no new card starts while closing');
  const cli = spawnSync(process.execPath, [path.join(app, 'factory/bin/factory.mjs'), 'task', 'move', 'T-3', 'building'], { cwd: app, encoding: 'utf8', env: { ...process.env, FACTORY_ROLE: 'foreman', FACTORY_AGENT: 'foreman' } }); assert.match(cli.stderr, /closing for a move/);
  patch('T-1', { status: 'waiting' }); await settle(mv, 25);
  assert.equal(lib.st.activeDesign().design.name, 'Next', JSON.stringify(mv.info())); assert.equal(mv.info().phase, 'switching');
  assert.equal(tasks()['T-2'].lane, 'B', 'cards move only when the new factory runs');
  const note = fs.readFileSync(path.join(S, 'shared/handover-foreman-b.md'), 'utf8'); assert.match(note, /T-2/); assert.match(note, /queue needs a restart/); const branch = note.match(/branch (handover\/\S+)\./)[1];
  assert.equal(git(app, 'show', `${branch}:half.php`), 'half done'); assert.equal(git(laneB, 'status', '--porcelain'), ''); assert.equal(runners.janitor.said.length, 1);
  const next = start(lib.st.activeDesign().design); next.mv.boot(); // the console restarted
  assert.equal(next.mv.info().phase, 'done'); const t = tasks(); assert.equal(t['T-2'].lane, 'A'); assert.equal(t['T-2'].status, 'building'); assert.equal(t['T-4'].lane, 'A'); assert.equal(t['T-1'].lane, 'A'); assert.ok(t['T-2'].notes.at(-1).text.includes(branch));
  assert.equal(lib.store.nextWork(undefined, { lane: 'A' }).task.id, 'T-2');
});

test('the rules in force are those of the running factory, not of the newest save', () => {
  lib.st.markRunning({ custom: true, design: std() }); assert.equal(lib.st.runningDesign().design.name, 'Standard'); assert.equal(lib.st.activeDesign().design.name, 'Next');
  const hook = (cmd) => spawnSync(process.execPath, [path.join(app, '.claude/hooks/design-gate.mjs')], { encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: app, tool_input: { command: cmd } }), env: { ...process.env, FACTORY_ROLE: 'foreman' } }).stdout;
  assert.match(hook('echo {} > factory/state/design-active.json'), /deny/); assert.match(hook('rm factory/state/design-move.json'), /deny/); assert.match(hook('cd factory && echo {} > design.json'), /deny/); assert.equal(hook('cat factory/design.json'), '');
});

test('a problem found by the Janitor holds the move; cancel goes back to normal', async () => {
  setBoard([card('T-1', 'building', 'A')]); const cur = lib.st.activeDesign().design;
  const jan = runner((t) => fs.writeFileSync(t.match(/write (\S+handover-check\.md)/)[1], 'PROBLEM: branch feat/T-1 is missing\n')); const { mv } = start(cur, { janitor: jan });
  const to = structuredClone(cur); to.teams.find((t) => t.id === 'foreman').enabled = false; mv.start({ design: to, cards: { 'T-1': 'board' } }); await settle(mv);
  assert.equal(mv.info().phase, 'held'); assert.match(mv.info().problem, /is missing/); assert.equal(lib.store.nextWork(undefined, { lane: 'A' }), null);
  mv.cancel(); assert.equal(mv.info(), null); assert.equal(lib.store.nextWork(undefined, { lane: 'A' }).task.id, 'T-1'); assert.throws(() => mv.cancel(), /No move/);
});

test('switch now stops the team, skips the questions and puts cards back on the board', async () => {
  setBoard([card('T-1', 'building', 'A')]); const cur = lib.st.activeDesign().design; const { mv, runners } = start(cur); runners.foreman.busy = true;
  const to = structuredClone(cur); to.name = 'Paused'; to.teams.find((t) => t.id === 'foreman').enabled = false; mv.start({ design: to, now: true }); await settle(mv, 15);
  assert.ok(runners.foreman.stopped); assert.equal(runners.foreman.said.length, 0); assert.equal(runners.janitor.said.length, 0); assert.equal(lib.st.activeDesign().design.name, 'Paused');
  assert.throws(() => mv.cancel(), /Too late/); start(lib.st.activeDesign().design).mv.boot(); assert.equal(tasks()['T-1'].status, 'backlog'); assert.equal(tasks()['T-1'].lane, null);
});

test('silent or stuck teams cannot block a move', async () => {
  setBoard([]); const cur = lib.st.activeDesign().design; const q = runner(() => { q.busy = true; }); const { mv } = start(cur, { quick: q });
  const to = structuredClone(cur); to.name = 'No quick'; to.teams.find((t) => t.id === 'quick').enabled = false; mv.start({ design: to }); await settle(mv, 6); assert.equal(mv.info().phase, 'handover'); clock += 6 * 60_000; await settle(mv, 8);
  assert.ok(q.stopped); assert.equal(lib.st.activeDesign().design.name, 'No quick');
});

test('undo of a change that added a team leads to a move instead of cutting the team off', () => {
  const cur = lib.st.activeDesign().design; const h = lib.st.history()[0]; const r = lib.st.undo(h.commit, (d) => d.teams.find((t) => t.id === 'quick').enabled !== cur.teams.find((t) => t.id === 'quick').enabled);
  assert.equal(r.move.design.name, 'Paused'); assert.equal(lib.st.activeDesign().design.name, 'No quick', 'nothing was published');
});
