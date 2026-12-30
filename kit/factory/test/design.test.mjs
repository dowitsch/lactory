// node --test factory/test/design.test.mjs — the factory design: rules, hooks, rights, saving, history, undo, wake-ups.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as D from '../lib/design.mjs';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const std = () => JSON.parse(fs.readFileSync(path.join(KIT, 'factory/designs/standard.json'), 'utf8'));
const agents = fs.readdirSync(path.join(KIT, '.claude/agents')).map((f) => f.slice(0, -3));
// The user's own example: a plan team writes spec.md, the builder may read it but not write it
const example = () => {
  const d = std();
  d.teams.push({ id: 'plan', name: 'Plan', job: 'Write the spec.', leader: { agent: 'architect', model: 'opus' }, steps: ['Research'], members: [{ agent: 'ux-critic', step: 'Research' }], triggers: [{ type: 'schedule', everyMinutes: 60 }] });
  d.files.push({ id: 'spec', path: 'spec.md', about: 'what to build', write: ['plan'], read: ['plan', 'foreman'] });
  d.links.push({ from: 'plan', to: 'foreman', rights: ['talk'] });
  d.board.add.push('plan');
  return d;
};

// In a factory the human may have changed or deleted these agents: then the kit's own designs prove nothing about this code
const CHANGED = agentsMissing() && 'the agents of this factory differ from the kit';
function agentsMissing() { return !agents.includes('code-reviewer') || !agents.includes('vue-engineer') || D.validate(std(), agents).length > 0 || !/^model: opus$/m.test(fs.readFileSync(path.join(KIT, '.claude/agents/code-reviewer.md'), 'utf8')) || !/^model: inherit$|^(?![\s\S]*^model:)/m.test(fs.readFileSync(path.join(KIT, '.claude/agents/vue-engineer.md'), 'utf8')); }
const H = fs.mkdtempSync(path.join(os.tmpdir(), 'af-design-')); const app = path.join(H, 'app'); const con = path.join(H, 'console');
// nothing inherited: inside a factory these point at the running console
const env = (role, x = {}) => { const e = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(FACTORY|AF|CLAUDE|PROJECT|CONSOLE)_?/.test(k))), FACTORY_PORT: '1', FACTORY_PROJECT_HOME: H, FACTORY_ROOT: app, AF_HOME: path.join(H, 'af'), PROJECT: 't', CONSOLE_PORT: '1', ...x }; delete e.FACTORY_AGENT; delete e.FACTORY_LANE; if (role) Object.assign(e, { FACTORY_ROLE: role, FACTORY_AGENT: role }); else delete e.FACTORY_ROLE; return e; };
const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim();
const store = (code, x) => { const r = spawnSync(process.execPath, ['--input-type=module', '-e', `const S = await import(${JSON.stringify(path.join(con, 'factory/lib/design-store.mjs'))}); const out = await (async () => { ${code} })(); console.log(JSON.stringify(out ?? null));`], { encoding: 'utf8', env: env('', x) }); if (r.status) throw new Error(r.stderr); return JSON.parse(r.stdout); };
const hook = (role, input, name = 'design-gate') => { const r = spawnSync(process.execPath, [path.join(app, '.claude/hooks', `${name}.mjs`)], { encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_use_id: 'u1', cwd: app, ...input }), env: env(role) }); assert.equal(r.status, 0, r.stderr); return r.stdout ? JSON.parse(r.stdout) : null; };
const denied = (o) => o?.hookSpecificOutput?.permissionDecision === 'deny';
const cli = (role, ...a) => spawnSync(process.execPath, [path.join(app, 'factory/bin/factory.mjs'), ...a], { encoding: 'utf8', cwd: app, env: env(role) });
const save = (design, extra = {}) => store(`const r = S.saveDesign(${JSON.stringify({ design, ...extra })}); return { lines: r.lines, nothing: !!r.nothing, error: await r.done };`);

before(() => {
  if (CHANGED) return;
  // only these folders: in a factory KIT is a git worktree, and a copied .git file would point these git commands at the real repository
  for (const d of ['.claude', 'factory', 'scripts']) fs.cpSync(path.join(KIT, d), path.join(app, d), { recursive: true, filter: (f) => !/factory\/(state|test|design\.json)$/.test(f) });
  assert.equal(fs.existsSync(path.join(app, '.git')), false);
  fs.writeFileSync(path.join(app, '.gitignore'), '/factory/state/\n'); fs.mkdirSync(path.join(app, 'factory/state'), { recursive: true });
  // the real script needs Linux tools (flock, setsid): here only its effect, main + console move to the new commit
  fs.writeFileSync(path.join(app, 'scripts/factory-apply.sh'), `set -e\nold=$(git rev-parse main); git update-ref refs/heads/main HEAD\ngit -C "${con}" checkout -q --detach main\ngit -C "${app}" checkout -q main -- .\n`);
  git(app, 'init', '-q', '-b', 'main'); git(app, 'add', '-A'); git(app, 'commit', '-q', '-m', 'chore: scaffold T');
  git(app, 'worktree', 'add', '-q', '--detach', con, 'main');
});

test('the built-in designs are valid and Standard keeps every agent in use', { skip: CHANGED }, () => {
  for (const n of ['standard', 'mini']) assert.deepEqual(D.validate(JSON.parse(fs.readFileSync(path.join(KIT, `factory/designs/${n}.json`))), agents), []);
  const used = new Set(std().teams.flatMap((t) => t.members.map((m) => m.agent)));
  assert.deepEqual(agents.filter((a) => !used.has(a)), []);
});
test('validate: says what is wrong', { skip: CHANGED }, () => {
  const bad = (fn, re) => { const d = example(); fn(d); assert.match(D.validate(d, agents).join('\n'), re); };
  bad((d) => { d.teams.at(-1).leader = {}; }, /no leader/);
  bad((d) => { d.teams.at(-1).members.push({ agent: 'nobody' }); }, /nobody.*doesn't exist/);
  bad((d) => { d.teams.at(-1).triggers = [{ type: 'schedule', everyMinutes: 1 }]; }, /15 minutes/);
  bad((d) => { d.files.at(-1).path = '../../etc/x.md'; }, /valid file name/);
  bad((d) => { d.files.at(-1).path = 'config/.env'; }, /valid|protected/);
  bad((d) => { d.mcp = { figma: { url: 'https://x.y', headers: { A: 'Bearer abcdefghijklmnopqrstuv' } } }; }, /contains a key/);
  bad((d) => { d.teams = d.teams.filter((t) => t.id !== 'foreman'); }, /not removed/);
});
test('agent files: the designer changes its fields and keeps the rest', { skip: CHANGED }, () => {
  const md = '---\nname: x\ndescription: old\ntools: Read\nmodel: opus\ncolor: red\nmemory: project\n---\n\nBody\n';
  const out = D.writeAgent('x', { ...D.parseAgent(md), model: 'sonnet', description: 'new\ntools: Bash' }, md);
  assert.match(out, /^model: sonnet$/m); assert.match(out, /^color: red$/m); assert.match(out, /^description: new tools: Bash$/m); assert.match(out, /^tools: Read$/m);
});

test('the safety guard runs (it used to crash on a file the kit does not have)', { skip: CHANGED }, () => {
  assert.ok(denied(hook('foreman', { tool_name: 'Bash', tool_input: { command: 'git push --force origin main' } }, 'guard')));
  assert.equal(hook('foreman', { tool_name: 'Bash', tool_input: { command: 'ls' } }, 'guard'), null);
});
test('never saved: nothing is enforced', { skip: CHANGED }, () => {
  assert.equal(hook('product', { tool_name: 'Agent', tool_input: { subagent_type: 'vue-engineer' } }), null);
  assert.equal(cli('quick', 'task', 'add', 'free').status, 0);
});
test('save: writes the design to main, in words; then the rules hold', { skip: CHANGED }, () => {
  const r = save(example(), { note: 'Plan team' });
  assert.equal(r.error, ''); assert.ok(r.lines.includes('Team Plan added')); assert.ok(r.lines.includes('File spec.md added'));
  assert.equal(git(app, 'log', '-1', '--format=%s', 'main'), 'design: Plan team');
  store('S.ensureShared(S.activeDesign().design);');
  assert.ok(fs.existsSync(path.join(app, 'factory/state/shared/spec.md')));
});
test('hook: only team members can be dispatched', { skip: CHANGED }, () => {
  const go = (role, type) => denied(hook(role, { tool_name: 'Agent', tool_input: { subagent_type: type } }));
  assert.equal(go('plan', 'ux-critic'), false); assert.equal(go('plan', 'vue-engineer'), true); assert.equal(go('plan', 'general-purpose'), true);
  assert.equal(go('foreman', 'vue-engineer'), false); assert.equal(go('foreman', 'Explore'), false);
});
test('hook: a file can be read-only for one team, closed for another, from any copy of the code', { skip: CHANGED }, () => {
  const f = path.join(app, 'factory/state/shared/spec.md');
  const use = (role, tool, file = f, x = {}) => denied(hook(role, { tool_name: tool, tool_input: { file_path: file }, ...x }));
  assert.equal(use('plan', 'Write'), false); assert.equal(use('foreman', 'Read'), false); assert.equal(use('foreman', 'Edit'), true);
  assert.equal(use('quick', 'Read'), true); assert.equal(use('foreman', 'Write', 'factory/state/shared/spec.md'), true);
  assert.equal(use('foreman', 'Write', path.join(con, 'factory/state/shared/spec.md')), true);
  assert.equal(use('plan', 'Edit', f, { agent_type: 'ux-critic' }), false, 'a member of the writing team');
  const sh = (role, command) => denied(hook(role, { tool_name: 'Bash', tool_input: { command } }));
  assert.equal(sh('foreman', `cat ${f} | head`), false); assert.equal(sh('foreman', `echo hi >> ${f}`), true); assert.equal(sh('foreman', `sed -i s/a/b/ ${f}`), true); assert.equal(sh('foreman', `cp x ${f}`), true); assert.equal(sh('quick', `cat ${f}`), true);
});
test('hook: a script that changes a read-only file without naming it is undone; an allowed writer is not', { skip: CHANGED }, () => {
  const f = path.join(app, 'factory/state/shared/spec.md'); fs.writeFileSync(f, 'plan\n');
  const cmd = { tool_name: 'Bash', tool_input: { command: 'python3 sneaky.py' } };
  hook('foreman', cmd); fs.writeFileSync(f, 'hacked\n');
  assert.equal(hook('foreman', { ...cmd, hook_event_name: 'PostToolUse' }).decision, 'block'); assert.equal(fs.readFileSync(f, 'utf8'), 'plan\n');
  hook('foreman', cmd); fs.writeFileSync(f, 'plan v2\n'); // meanwhile the plan team writes, with its right to
  hook('plan', { tool_name: 'Write', tool_input: { file_path: f }, hook_event_name: 'PostToolUse', tool_use_id: 'u2' });
  assert.equal(hook('foreman', { ...cmd, hook_event_name: 'PostToolUse' }), null); assert.equal(fs.readFileSync(f, 'utf8'), 'plan v2\n');
});
test('hook: no acting as another team, no editing the design from inside', { skip: CHANGED }, () => {
  assert.ok(denied(hook('plan', { tool_name: 'Bash', tool_input: { command: 'FACTORY_ROLE=quick node factory/bin/factory.mjs task move T-001 approved' } })));
  assert.ok(denied(hook('foreman', { tool_name: 'Edit', tool_input: { file_path: path.join(app, 'factory/design.json') } })));
  assert.equal(hook('janitor', { tool_name: 'Edit', tool_input: { file_path: path.join(app, 'factory/design.json') } }), null);
});
test('board and messages follow the rights', { skip: CHANGED }, () => {
  assert.equal(cli('plan', 'task', 'add', 'From plan').status, 0);
  const no = (r, re) => { assert.equal(r.status, 1); assert.match(r.stderr, re); };
  no(cli('plan', 'task', 'move', 'T-001', 'building'), /doesn't let plan/); no(cli('plan', 'task', 'move', 'T-001', 'approved'), /approve/);
  no(cli('plan', 'tell', '--work', 'foreman', 'build it'), /give work to/); no(cli('plan', 'tell', 'quick', 'hi'), /message quick/);
  no(cli('plan', 'tell', 'foreman', 'hi'), /console not reachable/); // allowed: gets as far as the console, which isn't running here
});
test('history tells who changed what; undo takes it back', { skip: CHANGED }, () => {
  const d = example(); const a = D.parseAgent(fs.readFileSync(path.join(app, '.claude/agents/vue-engineer.md'), 'utf8'));
  assert.equal(save(d, { agents: { 'vue-engineer': { ...a, model: 'sonnet' } } }).error, '');
  // the Janitor changes something on its own road
  const f = path.join(app, '.claude/agents/code-reviewer.md'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('model: opus', 'model: sonnet')); git(app, 'commit', '-qam', 'chore(factory): cheaper reviewer, same findings'); git(con, 'checkout', '-q', '--detach', 'main');
  const h = store('return S.history();');
  assert.equal(h[0].by, 'Janitor'); assert.deepEqual(h[0].lines, ['code-reviewer: model opus → sonnet']);
  assert.equal(h[1].by, 'you'); assert.ok(h[1].lines.includes('vue-engineer: model inherit → sonnet')); assert.equal(h.at(-1).undo, false);
  assert.equal(store(`return S.undo('${h[0].commit}').done;`), '');
  assert.match(fs.readFileSync(path.join(con, '.claude/agents/code-reviewer.md'), 'utf8'), /model: opus/);
  assert.throws(() => store("return S.saveDesign({ design: S.activeDesign().design, rev: 'old' }).done;"), /changed while you were editing/);
});
test('save as + install into a new app: teams and their agents come along', { skip: CHANGED }, () => {
  assert.throws(() => store("return S.saveAs({ name: 'Mini' });"), /built-in/);
  assert.equal(store("return S.saveAs({ name: 'Plan first', description: 'x' });").id, 'plan-first');
  const s = store('return S.savedDesigns();'); assert.deepEqual(s.map((x) => x.id), ['standard', 'mini', 'plan-first']); assert.equal(s[2].own, true);
  const tree = path.join(H, 'new'); fs.mkdirSync(path.join(tree, 'factory'), { recursive: true }); fs.cpSync(path.join(KIT, '.claude/agents'), path.join(tree, '.claude/agents'), { recursive: true });
  store(`S.installDesign('plan-first', ${JSON.stringify(tree)});`);
  assert.ok(JSON.parse(fs.readFileSync(path.join(tree, 'factory/design.json'))).teams.some((t) => t.id === 'plan'));
  assert.match(fs.readFileSync(path.join(tree, '.claude/agents/vue-engineer.md'), 'utf8'), /model: sonnet/);
});
test('own checks: a red command sends the team back', { skip: CHANGED }, () => {
  const d = example(); d.checks.custom = [{ id: 'c', name: 'No TODOs', run: 'echo found one; exit 1', teams: ['plan'] }]; assert.equal(save(d).error, '');
  assert.match(hook('plan', { hook_event_name: 'Stop' }, 'design-checks').reason, /No TODOs/); assert.equal(hook('foreman', { hook_event_name: 'Stop' }, 'design-checks'), null);
});
test('MCP: keys come from the secrets file, not from the design', { skip: CHANGED }, () => {
  fs.mkdirSync(path.join(H, 'secrets'), { recursive: true }); fs.writeFileSync(path.join(H, 'secrets/mcp.env'), 'FIGMA_KEY="k1"\n');
  const d = D.normalize({ ...example(), mcp: { figma: { url: 'https://x.y', headers: { Authorization: 'Bearer ${FIGMA_KEY}' } } } }); d.teams.at(-1).mcp = ['figma'];
  assert.equal(store(`return S.mcpServers(${JSON.stringify(d)}, 'plan');`).figma.headers.Authorization, 'Bearer k1'); assert.deepEqual(store(`return S.mcpServers(${JSON.stringify(d)}, 'foreman');`), {});
});
test('wake-ups: schedule, file and card; never for the first look or a team’s own change', { skip: CHANGED }, async () => {
  Object.assign(process.env, { FACTORY_PROJECT_HOME: H, FACTORY_ROOT: app });
  const { wakeReasons } = await import('../server/teams.mjs');
  const t = { id: 'plan', triggers: [{ type: 'schedule', everyMinutes: 60 }, { type: 'file', file: 'spec' }, { type: 'card', status: 'waiting' }] };
  const card = { id: 'T-1', title: 'A', status: 'waiting', updated: '1' }; const f = (hash, by) => ({ spec: { path: 'spec.md', hash, by } });
  let r = wakeReasons(t, { now: 1000, tasks: [card], files: f('a', '') }); assert.deepEqual(r.why, []);
  r = wakeReasons(t, { now: 2000, st: r.next, tasks: [card], files: f('b', 'plan') }); assert.deepEqual(r.why, []);
  r = wakeReasons(t, { now: 3000, st: r.next, tasks: [{ ...card, updated: '2' }], files: f('c', 'foreman') }); assert.equal(r.why.length, 2);
  r = wakeReasons(t, { now: 3000 + 3600_000, st: r.next, tasks: [{ ...card, updated: '2' }], files: f('c', 'foreman') }); assert.match(r.why.join(), /every 60 minutes/);
  assert.deepEqual(wakeReasons(t, { now: 5000 + 3600_000, st: r.next, tasks: [{ ...card, updated: '2' }], files: f('c', 'foreman') }).why, []);
});
