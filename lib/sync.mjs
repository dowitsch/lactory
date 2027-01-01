// 🔄 lactory sync — bring a factory up to the current kit (3-way per file, through the factory's own janitor flow).
// The project records the kit commit it was last synced to in factory/kit.json. sync = every kit file changed since then,
// merged file by file with `git merge-file` (base = kit@recorded, ours = the factory's file, theirs = kit@now), so a
// factory's own edits (names, paths, local rules) survive and only real overlaps conflict. Committed in the factory's
// janitor tree and published with its scripts/factory-apply.sh (selftests, ship lock, idle restart, report).
// Works for managed factories (PROJECT_HOME layout) and adopted ones that declare their trees in the registry
// (team + janitor; e.g. Foli: ~/foli-dev + ~/foli-janitor). Linked factories run elsewhere: never synced.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { find } from './registry.mjs';
import { REPO } from './scaffold.mjs';

// Files the project owns after scaffolding (templated or app code): never patched by a sync.
export const PROJECT_OWNED = ['CLAUDE.md', 'factory/vision.md', 'factory/kit.json', 'factory/design.json', 'tests/', 'database/'];
export const owned = (f, extra = []) => [...PROJECT_OWNED, ...extra].some((o) => (o.endsWith('/') ? f.startsWith(o) : f === o));

const git = (cwd, args, opts = {}) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 << 20, ...opts });
const show = (rev, f) => { try { return execFileSync('git', ['-C', REPO, 'show', `${rev}:kit/${f}`], { maxBuffer: 64 << 20, stdio: ['pipe', 'pipe', 'ignore'] }); } catch { return null; } };
const home = (p) => p.replace(/^~(?=\/|$)/, os.homedir());

/** Where a factory's trees are. null = not syncable. */
export function trees(p) {
  if (p.kind === 'managed') return { app: path.join(p.home, 'app'), jan: path.join(p.home, 'janitor'), env: { FACTORY_ROOT: path.join(p.home, 'app'), FACTORY_PROJECT_HOME: p.home } };
  if (p.kind === 'adopted' && p.team && p.janitor) return { app: home(p.team), jan: home(p.janitor), env: { ...(p.run?.env || {}), FACTORY_ROOT: home(p.team) } };
  return null;
}

export function syncPlan(slug) {
  const p = find(slug);
  if (!p) throw new Error(`no factory "${slug}" (lactory list)`);
  const t = trees(p);
  if (!t) throw new Error(`"${slug}" (${p.kind}) has no team+janitor trees in the registry — the Chief passes learnings to its janitor instead (lactory tell ${slug} janitor "…")`);
  let kit;
  try { kit = JSON.parse(git(t.app, ['show', 'main:factory/kit.json'])); } catch { throw new Error(`"${slug}" has no factory/kit.json on main (the kit commit it is in sync with) — create it first`); }
  if (kit.kind === 'line') throw new Error(`"${slug}" runs on the framework (one design, one engine): the old kit is never merged into it. Change it through its janitor (lactory tell ${slug} janitor "…")`);
  const to = git(REPO, ['rev-parse', 'HEAD']).trim();
  const files = kit.commit === to ? [] : git(REPO, ['diff', '--name-only', '--relative=kit', kit.commit, to]).split('\n').filter(Boolean);
  const extra = kit.owned || [];
  return { p, ...t, from: kit.commit, to, files: files.filter((f) => !owned(f, extra)), skipped: files.filter((f) => owned(f, extra)) };
}

/** 3-way merge of one file into the janitor tree. → 'merged' | 'added' | 'deleted' | 'kept' (factory dropped it) | 'conflict'. */
export function mergeFile(jan, f, from, to) {
  const base = show(from, f), theirs = show(to, f), dest = path.join(jan, f);
  const ours = fs.existsSync(dest) ? fs.readFileSync(dest) : null;
  if (theirs === null) { // deleted in the kit
    if (ours === null) return 'kept';
    if (base && ours.equals(base)) { fs.rmSync(dest); return 'deleted'; }
    return 'conflict';
  }
  if (ours === null) {
    if (base !== null) return 'kept'; // the factory removed a kit file on purpose
    fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, theirs); return 'added';
  }
  if (ours.equals(theirs)) return 'merged';
  if (base && ours.equals(base)) { fs.writeFileSync(dest, theirs); return 'merged'; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'af-sync-'));
  try {
    fs.writeFileSync(path.join(tmp, 'base'), base || ''); fs.writeFileSync(path.join(tmp, 'theirs'), theirs);
    fs.copyFileSync(dest, path.join(tmp, 'ours'));
    try {
      const out = execFileSync('git', ['merge-file', '-p', '-L', 'factory', '-L', 'kit@before', '-L', 'kit@now', path.join(tmp, 'ours'), path.join(tmp, 'base'), path.join(tmp, 'theirs')], { maxBuffer: 64 << 20 });
      fs.writeFileSync(dest, out); return 'merged';
    } catch { return 'conflict'; } // exit code > 0 = conflicts (or binary)
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

export function sync(slug, { dryRun = false, report = '', force = false } = {}) {
  const plan = syncPlan(slug);
  const { app, jan, env, from, to, files, skipped } = plan;
  if (!files.length) return { ...plan, status: 'up-to-date' };
  if (dryRun) return { ...plan, status: 'dry-run' };
  // The human can hold a factory's sync (registry entry "syncHold": "why"): a kit rebuild that a 3-way merge would apply
  // half-way (2026-12-31, mac-foundation: foli's old main.js imports floor.js, which the kit deletes). Only --force passes.
  if (plan.p.syncHold && !force) return { ...plan, status: 'held', error: `sync held by the human: ${plan.p.syncHold} — lactory sync ${slug} --force once it is done by hand` };
  if (!fs.existsSync(jan)) git(app, ['worktree', 'add', '-q', '--detach', jan, 'main']);
  // Never reset a janitor tree with unpublished work (a commit waiting for factory-apply / the ship lock, or edits in
  // progress): 2026-12-27 the Chief's first sync reset ~/foli-janitor while the janitor's apply waited behind a ship.
  const busy = git(jan, ['status', '--porcelain']).trim() ? 'uncommitted edits' : git(jan, ['rev-list', '--count', 'main..HEAD']).trim() !== '0' ? 'a commit not on main yet (apply pending)' : '';
  if (busy) return { ...plan, status: 'janitor-busy', error: `janitor tree ${jan} has ${busy} — retry after its apply (or tell its janitor)` };
  git(jan, ['checkout', '-q', '--detach', 'main']);
  git(jan, ['reset', '-q', '--hard', 'main']);
  git(jan, ['clean', '-qfd']);
  const result = {};
  for (const f of files) result[f] = mergeFile(jan, f, from, to);
  // A conflict never blocks the rest: clean files land, conflicting ones stay as they are and are recorded in
  // kit.json "conflicts" (file + kit range) for the Chief to merge by hand (git -C <repo> diff <from> <to> -- kit/<file>).
  const conflicts = files.filter((f) => result[f] === 'conflict');
  const kitFile = path.join(jan, 'factory/kit.json');
  const kit = JSON.parse(fs.readFileSync(kitFile, 'utf8'));
  const open = (kit.conflicts || []).filter((c) => !files.includes(c.file) || conflicts.includes(c.file));
  for (const f of conflicts) if (!open.some((c) => c.file === f)) open.push({ file: f, from, to });
  fs.writeFileSync(kitFile, JSON.stringify({ ...kit, commit: to, synced: new Date().toISOString(), conflicts: open.length ? open : undefined }, null, 2) + '\n');
  git(jan, ['add', '-A']);
  if (!git(jan, ['diff', '--cached', '--name-only']).trim()) return { ...plan, status: 'up-to-date', result, conflicts };
  const changed = git(jan, ['diff', '--cached', '--name-only']).split('\n').filter((f) => f && f !== 'factory/kit.json');
  const subject = `chore(chief): kit sync ${from.slice(0, 8)}..${to.slice(0, 8)} (${changed.length} files)`;
  git(jan, ['-c', 'user.name=chief-janitor', '-c', 'user.email=chief@lactory.local', 'commit', '-q', '-m', `${subject}\n\n${changed.join('\n')}`]);
  const why = report || `Chief Janitor: kit sync ${from.slice(0, 8)}..${to.slice(0, 8)} — ${changed.length} factory files (${changed.slice(0, 6).join(', ')}${changed.length > 6 ? ', …' : ''}). Improvements from the kit / other factories. Verify: selftests green, next run healthy.`;
  try {
    // Run the factory's own apply INSIDE its container (like its janitor does). Never with the HQ's env: AF_CONTAINER=af-hq
    // made restart-when-idle restart the HQ, post a false "console restarted" to the factory and strand its drain file
    // (foli 2026-12-28 02:56: foreman idled 1 h, console code unloaded 13 h).
    const container = `af-${slug}`;
    let running = false;
    try { running = execFileSync('docker', ['inspect', '-f', '{{.State.Running}}', container], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'true'; } catch {}
    const out = running
      ? execFileSync('docker', ['exec', '-w', jan, ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), container, 'bash', 'scripts/factory-apply.sh', why], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      : execFileSync('bash', ['scripts/factory-apply.sh', why], { cwd: jan, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env, AF_CONTAINER: container } });
    return { ...plan, status: conflicts.length ? 'applied-with-conflicts' : 'applied', changed, conflicts, output: out.trim().split('\n').slice(-4).join('\n'), skipped };
  } catch (e) {
    return { ...plan, status: 'apply-failed', changed, conflicts, error: String(e.stdout || '') + String(e.stderr || e.message), skipped };
  }
}
