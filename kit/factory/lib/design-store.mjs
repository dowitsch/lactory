// 🧩 Factory design on disk. Active design = factory/design.json on main (read from the console tree, so a feature branch in the
// team tree can't change it). No such file = the kit's Standard design, shown but not enforced: that factory was never customised.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { project } from './project.mjs';
import { AF_HOME } from './af-home.mjs';
import { normalize, validate, describeChanges, describeAgent, parseAgent, writeAgent, filePath, FILE_DIR, ID } from './design.mjs';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CODE = () => (fs.existsSync(path.join(project.dirs.console, 'factory')) ? project.dirs.console : HERE);
const read = (f, d = '') => { try { return fs.readFileSync(f, 'utf8'); } catch { return d; } };
const json = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
export const STANDARD = path.join(HERE, 'factory/designs/standard.json');

export function activeDesign() {
  const f = path.join(CODE(), 'factory/design.json');
  if (!fs.existsSync(f)) return { custom: false, design: normalize(json(STANDARD, {})) };
  const d = json(f);
  // unreadable = say so and keep the rules of nobody rather than guessing: the console shows it, the last good version is in git
  return d ? { custom: true, design: normalize(d) } : { custom: false, broken: true, design: normalize(json(STANDARD, {})) };
}
// What the console runs right now. Hooks and commands follow THIS, not the newest save: a saved right starts together with the
// teams it was made for, never in the middle of a card. Written by the console at boot.
const stateFile = (n) => path.join(project.dirs.team, 'factory/state', n);
const put = (f, x) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(`${f}.${process.pid}`, JSON.stringify(x)); fs.renameSync(`${f}.${process.pid}`, f); };
export const markRunning = (a) => put(stateFile('design-active.json'), { custom: a.custom, design: a.design });
export function runningDesign() { const a = json(stateFile('design-active.json')); return a?.design ? { custom: !!a.custom, design: normalize(a.design) } : activeDesign(); }
export const readMove = () => json(stateFile('design-move.json'));
export const writeMove = (m) => put(stateFile('design-move.json'), m);
export const handovers = () => { try { const d = stateFile('shared'); return fs.readdirSync(d).filter((f) => /^handover-(?!check)[\w-]+\.md$/.test(f) && Date.now() - fs.statSync(path.join(d, f)).mtimeMs < 14 * 86400_000).map((f) => path.join(d, f)); } catch { return []; } };
export const agentIds = (root = CODE()) => { try { return fs.readdirSync(path.join(root, '.claude/agents')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort(); } catch { return []; } };
/** Every tree of this project: each has its own copy of the code. */
export const trees = () => { try { return [project.dirs.team, ...fs.readdirSync(project.home).map((d) => path.join(project.home, d))]; } catch { return [project.dirs.team]; } };
export const sharedPath = (f) => path.join(project.dirs.team, filePath(f));

const agentFiles = (root) => Object.fromEntries(agentIds(root).map((id) => [id, read(path.join(root, '.claude/agents', `${id}.md`))]));
const LIB = () => path.join(AF_HOME, 'library/agents');
const SAVED = () => path.join(AF_HOME, 'designs');
const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 32 << 20, stdio: ['ignore', 'pipe', 'pipe'] });

/** Designs to start from: the kit's own plus the ones saved on this computer. */
export function savedDesigns(kit = path.join(HERE, 'factory/designs')) {
  const list = (dir, own) => { try { return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => { const d = json(path.join(dir, f)) || {}; return { id: f.slice(0, -5), own, name: d.name || f.slice(0, -5), description: d.description || '', teams: (d.design || d).teams?.filter((t) => t.enabled !== false).length || 0 }; }); } catch { return []; } };
  const order = ['standard', 'mini'];
  return [...list(kit, false).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)), ...list(SAVED(), true)];
}
/** → { design, agents: { id: md } } (agents only for designs saved on this computer: the kit's use the kit's agents). */
export function savedDesign(id, kit = path.join(HERE, 'factory/designs')) {
  if (!ID.test(id)) return null;
  const own = json(path.join(SAVED(), `${id}.json`));
  if (own) return { design: normalize({ ...own.design, name: own.name, description: own.description }), agents: own.agents || {} };
  const d = json(path.join(kit, `${id}.json`));
  return d ? { design: normalize(d), agents: {} } : null;
}
export function saveAs({ name, description = '' }) {
  const id = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
  if (!ID.test(id)) throw new Error('Give it a name with at least two letters');
  if (fs.existsSync(path.join(HERE, 'factory/designs', `${id}.json`))) throw new Error('That name belongs to a built-in design. Choose another one.');
  const { design } = activeDesign(); const used = new Set(design.teams.flatMap((t) => [t.leader.agent, ...t.members.map((m) => m.agent)]).filter(Boolean));
  const agents = Object.fromEntries(Object.entries(agentFiles(CODE())).filter(([a]) => used.has(a)));
  fs.mkdirSync(SAVED(), { recursive: true });
  fs.writeFileSync(path.join(SAVED(), `${id}.json`), JSON.stringify({ name: String(name).trim(), description: String(description).trim(), saved: new Date().toISOString(), from: project.slug, design, agents }, null, 1));
  return { id };
}
/** Write a saved design into a fresh app tree (lactory new --design). */
export function installDesign(id, tree) {
  const s = savedDesign(id); if (!s) throw new Error(`no design "${id}"`);
  fs.mkdirSync(path.join(tree, '.claude/agents'), { recursive: true });
  for (const [a, md] of Object.entries(s.agents)) if (ID.test(a)) fs.writeFileSync(path.join(tree, '.claude/agents', `${a}.md`), md);
  const bad = validate(s.design, agentIds(tree)); if (bad.length) throw new Error(`design "${id}": ${bad[0]}`);
  fs.writeFileSync(path.join(tree, 'factory/design.json'), JSON.stringify(s.design, null, 1) + '\n');
}

export function library() {
  try { return fs.readdirSync(LIB()).filter((f) => f.endsWith('.md')).map((f) => ({ ...parseAgent(read(path.join(LIB(), f))), id: f.slice(0, -3) })); } catch { return []; }
}
export function saveToLibrary(id) {
  const md = ID.test(id) && read(path.join(CODE(), '.claude/agents', `${id}.md`)); if (!md) throw new Error('Save the agent in this factory first');
  fs.mkdirSync(LIB(), { recursive: true }); fs.writeFileSync(path.join(LIB(), `${id}.md`), md);
}
export function skills() {
  const out = new Set();
  for (const d of [path.join(CODE(), '.claude/skills'), path.join(process.env.HOME || '', '.claude/skills')]) try { for (const s of fs.readdirSync(d)) if (fs.existsSync(path.join(d, s, 'SKILL.md'))) out.add(s); } catch {}
  return [...out].sort();
}

// ---------- history: everything that changed how the factory works, whoever did it ----------
const PATHS = ['factory/design.json', '.claude/agents', '.claude/hooks', '.claude/settings.json', 'factory/prompts', 'factory/foreman.md', 'factory/rules', 'factory/config.json'];
export const revision = () => { try { return git(CODE(), ['log', '-1', '--format=%h', 'main', '--', ...PATHS]).trim(); } catch { return ''; } };
const at = (rev, f) => { try { return git(CODE(), ['show', `${rev}:${f}`]); } catch { return ''; } };
const histCache = { rev: '', limit: 0, list: [] };
export function history(limit = 30) {
  const rev = revision(); if (rev && histCache.rev === rev && histCache.limit === limit) return histCache.list;
  return Object.assign(histCache, { rev, limit, list: readHistory(limit) }).list;
}
function readHistory(limit) {
  let log = ''; try { log = git(CODE(), ['log', `-${limit}`, '--name-only', '--format=%x01%h%x02%ct%x02%s', 'main', '--', ...PATHS]); } catch { return []; }
  return log.split('\x01').filter(Boolean).map((block) => {
    const [head, ...files] = block.split('\n').filter(Boolean); const [commit, ts, subject] = head.split('\x02');
    const first = /^chore: scaffold/.test(subject);
    const lines = first ? ['Factory created'] : files.flatMap((f) => {
      const a = f.match(/^\.claude\/agents\/([\w-]+)\.md$/);
      if (a) return describeAgent(a[1], at(`${commit}^`, f), at(commit, f));
      if (f === 'factory/design.json') { const old = at(`${commit}^`, f); try { return describeChanges(old ? JSON.parse(old) : json(STANDARD, {}), JSON.parse(at(commit, f) || JSON.stringify(json(STANDARD, {})))); } catch { return ['Design changed']; } }
      return [({ 'factory/foreman.md': "Builder's playbook changed", 'factory/config.json': 'Factory settings changed', '.claude/settings.json': 'Hooks changed' })[f] || (f.startsWith('.claude/hooks') ? `Hook ${path.basename(f, '.mjs')} changed` : f.startsWith('factory/prompts') ? `${path.basename(f, '.md')}: instructions changed` : `Rules for ${path.basename(f, '.md')} changed`)];
    });
    return { commit, ts: Number(ts) * 1000, by: /^design:/.test(subject) ? 'you' : /^(chore\(chief\)|chore\(kit\))/.test(subject) ? 'Chief' : first ? 'setup' : 'Janitor', subject: subject.replace(/^design: /, ''), lines: [...new Set(lines)].slice(0, 12), undo: !first };
  });
}

// ---------- saving: an own worktree → commit → scripts/factory-apply.sh (the same road the Janitor's changes take) ----------
const TREE = () => path.join(project.home, 'designer');
function freshTree() {
  const t = TREE();
  if (!fs.existsSync(path.join(t, '.git'))) { git(project.dirs.team, ['worktree', 'prune']); git(project.dirs.team, ['worktree', 'add', '-q', '--detach', t, 'main']); }
  try { git(t, ['revert', '--abort']); } catch { /* none running */ }
  git(t, ['checkout', '-q', '-f', '--detach', 'main']); git(t, ['clean', '-fdq']);
  return t;
}
const id2 = ['-c', 'user.name=Factory designer', '-c', 'user.email=designer@localhost'];
export const applying = { busy: false, error: '', at: 0 };
function publish(t, note) {
  Object.assign(applying, { busy: true, error: '', at: Date.now() });
  return new Promise((resolve) => {
    execFile('bash', [path.join(t, 'scripts/factory-apply.sh'), note], { cwd: t, env: { ...process.env, FACTORY_ROOT: project.dirs.team, FACTORY_PROJECT_HOME: project.home }, timeout: 35 * 60_000 }, (e, out, err) => {
      const why = e ? (String(out + err).split('\n').find((l) => l.startsWith('✖')) || e.message).slice(0, 300) : '';
      Object.assign(applying, { busy: false, error: why, at: Date.now() }); resolve(why);
    });
  });
}
/** Would this save work? Throws with words for the human, changes nothing. */
export function checkDesign(design, agents = {}) {
  for (const [id, a] of Object.entries(agents)) { if (!ID.test(id)) throw new Error(`"${id}" isn't a valid agent name (a–z, 0–9 and -)`); if (a && (!a.body?.trim() || !a.description?.trim())) throw new Error(`Agent "${id}" needs a description and instructions`); }
  const known = new Set(agentIds()); for (const [id, a] of Object.entries(agents)) if (a) known.add(id); else known.delete(id);
  const bad = validate(design, [...known]); if (bad.length) throw new Error(bad.join(' · '));
}
/** Save a design and/or agents. `agents`: { id: { description, model, tools, skills, body } | null (delete) }. Throws with words for the human. */
export function saveDesign({ design, agents = {}, note = '', rev }) {
  if (applying.busy) throw new Error('The last change is still being applied. Try again in a moment.');
  if (rev !== undefined && rev !== revision()) throw new Error('The factory changed while you were editing. Reload to see the change, then save again.');
  const t = freshTree(); const before = json(path.join(t, 'factory/design.json')) || json(STANDARD, {}); const lines = [];
  for (const [id, a] of Object.entries(agents)) {
    if (!ID.test(id)) throw new Error(`"${id}" isn't a valid agent name (a–z, 0–9 and -)`);
    const f = path.join(t, '.claude/agents', `${id}.md`); const old = read(f);
    if (a === null) { fs.rmSync(f, { force: true }); lines.push(...describeAgent(id, old, '')); continue; }
    const lib = old || read(path.join(LIB(), `${id}.md`)); const md = writeAgent(id, a, lib);
    if (!a.body?.trim() || !a.description?.trim()) throw new Error(`Agent "${id}" needs a description and instructions`);
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, md); lines.push(...describeAgent(id, old, md));
  }
  const d = normalize(design); const bad = validate(d, agentIds(t)); if (bad.length) throw new Error(bad.join(' · '));
  lines.unshift(...describeChanges(before, d));
  fs.writeFileSync(path.join(t, 'factory/design.json'), JSON.stringify(d, null, 1) + '\n');
  git(t, ['add', '-A', 'factory/design.json', '.claude/agents']);
  if (!git(t, ['status', '--porcelain']).trim()) return { nothing: true, done: Promise.resolve('') };
  const title = String(note || lines[0] || 'Layout changed').replace(/\s+/g, ' ').slice(0, 90);
  git(t, [...id2, 'commit', '-q', '-m', `design: ${title}\n\n${lines.join('\n')}`]);
  return { lines, done: publish(t, `🧩 Factory design: ${lines.slice(0, 5).join('; ') || title}`) };
}
/** `stop(design)` → true: don't publish, return what the undo would lead to (it makes teams leave, so it needs a move). */
export function undo(commit, stop = () => false) {
  if (!/^[0-9a-f]{6,40}$/.test(commit || '')) throw new Error('unknown change');
  if (applying.busy) throw new Error('The last change is still being applied. Try again in a moment.');
  if (!history(60).some((h) => h.commit === commit && h.undo)) throw new Error("This change can't be undone here");
  const t = freshTree(); const subject = git(t, ['log', '-1', '--format=%s', commit]).trim().replace(/^design: /, '');
  try { git(t, [...id2, 'revert', '--no-commit', commit]); } catch { freshTree(); throw new Error('Something newer builds on this change, so it can’t be undone on its own.'); }
  const now = json(path.join(t, 'factory/design.json'));
  const bad = now ? validate(now, agentIds(t)) : []; if (bad.length) { freshTree(); throw new Error(`Undoing this would break the design: ${bad[0]}`); }
  const goal = normalize(now || json(STANDARD, {}));
  if (stop(goal)) {
    const agents = {}; for (const f of git(t, ['diff', '--name-only', 'main', '--', '.claude/agents']).split('\n').filter(Boolean)) { const md = read(path.join(t, f)); const { id: _, ...a } = parseAgent(md); agents[path.basename(f, '.md')] = md ? a : null; }
    freshTree(); return { move: { design: goal, agents } };
  }
  git(t, [...id2, 'commit', '-q', '-m', `design: Undo "${subject.slice(0, 80)}"`]);
  return { done: publish(t, `🧩 Undone: ${subject}`) };
}

export const catalog = () => { const own = agentFiles(CODE()); return Object.entries(own).map(([id, md]) => ({ ...parseAgent(md), id })); };

// ---------- shared files: who wrote last (keeps a team from waking itself, and lets the hook restore a forbidden write) ----------
const LOG = () => path.join(project.dirs.team, 'factory/state/design-files.json');
export const hash = (f) => { try { return crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex'); } catch { return ''; } };
export const fileLog = () => json(LOG(), {});
export function recordWrites(d, by) {
  const log = fileLog(); let changed = false;
  for (const f of d.files) { const h = hash(sharedPath(f)); if (h && log[f.id]?.hash !== h) { log[f.id] = { hash: h, by, at: Date.now() }; changed = true; } }
  if (changed) { fs.mkdirSync(path.dirname(LOG()), { recursive: true }); fs.writeFileSync(`${LOG()}.${process.pid}`, JSON.stringify(log)); fs.renameSync(`${LOG()}.${process.pid}`, LOG()); }
}
/** Shared files must exist before somebody is told to read them. */
export function ensureShared(d) {
  fs.mkdirSync(path.join(project.dirs.team, FILE_DIR), { recursive: true });
  for (const f of d.files) { const p = sharedPath(f); if (filePath(f).startsWith(FILE_DIR) && !fs.existsSync(p)) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, ''); } }
}
/** Secrets for MCP tools: PROJECT_HOME/secrets/mcp.env, filled into ${NAME}. They never enter the design (it is saved in git). */
export function mcpServers(d, id) {
  const env = {}; for (const l of read(path.join(project.dirs.secrets, 'mcp.env')).split('\n')) { const m = l.match(/^\s*([A-Z_][A-Z0-9_]*)=(.*)$/); if (m) env[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, '$2'); }
  const fill = (x) => JSON.parse(JSON.stringify(x), (k, v) => (typeof v === 'string' ? v.replace(/\$\{([A-Z_][A-Z0-9_]*)\}/g, (m, n) => env[n] ?? m) : v));
  const t = d.teams.find((x) => x.id === id); const out = {};
  for (const n of t?.mcp || []) { const m = d.mcp[n]; if (m) out[n] = fill(m.command ? { command: m.command, args: m.args || [], env: m.env || {} } : { type: 'http', url: m.url, ...(m.headers ? { headers: m.headers } : {}) }); }
  return out;
}
