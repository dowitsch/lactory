// 🔄 af sync — bring a managed factory up to the current kit (3-way, through the factory's own janitor flow).
// The project records the kit commit it was built from / last synced to in factory/kit.json. sync = the kit's diff
// since then, applied with `git apply -3` in the project's janitor tree, committed, and published with that project's
// scripts/factory-apply.sh (selftests, ship lock, idle restart, report). Conflicts abort cleanly and are reported.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { find } from './registry.mjs';
import { REPO } from './scaffold.mjs';

// Files the project owns after scaffolding (templated or app code): never patched by a sync.
export const PROJECT_OWNED = ['CLAUDE.md', 'factory/vision.md', 'factory/kit.json', 'tests/', 'database/'];
export const owned = (f) => PROJECT_OWNED.some((o) => (o.endsWith('/') ? f.startsWith(o) : f === o));

const git = (cwd, args, opts = {}) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...opts });

export function syncPlan(slug) {
  const p = find(slug);
  if (!p) throw new Error(`no factory "${slug}" (af list)`);
  if (p.kind !== 'managed') throw new Error(`"${slug}" is linked, not built from the kit — the Chief passes learnings to its janitor instead (af tell ${slug} janitor "…")`);
  const app = path.join(p.home, 'app');
  const kit = JSON.parse(git(app, ['show', 'main:factory/kit.json']));
  const to = git(REPO, ['rev-parse', 'HEAD']).trim();
  const files = kit.commit === to ? [] : git(REPO, ['diff', '--name-only', '--relative=kit', kit.commit, to]).split('\n').filter(Boolean);
  return { p, app, from: kit.commit, to, files: files.filter((f) => !owned(f)), skipped: files.filter(owned) };
}

export function sync(slug, { dryRun = false, report = '' } = {}) {
  const plan = syncPlan(slug);
  const { p, from, to, files, skipped } = plan;
  if (!files.length) return { ...plan, status: 'up-to-date' };
  if (dryRun) return { ...plan, status: 'dry-run' };
  const jan = path.join(p.home, 'janitor');
  if (!fs.existsSync(jan)) git(plan.app, ['worktree', 'add', '-q', '--detach', jan, 'main']);
  git(jan, ['checkout', '-q', '--detach', 'main']);
  git(jan, ['reset', '-q', '--hard', 'main']);
  git(jan, ['clean', '-qfd']);
  const patch = execFileSync('git', ['-C', REPO, 'diff', '--binary', '--relative=kit', from, to, '--', ...files.map((f) => `kit/${f}`)], { maxBuffer: 64 << 20 });
  try {
    execFileSync('git', ['-C', jan, 'apply', '-3', '--index', '--whitespace=nowarn'], { input: patch, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) {
    const conflicts = git(jan, ['diff', '--name-only', '--diff-filter=U']).split('\n').filter(Boolean);
    git(jan, ['reset', '-q', '--hard', 'main']);
    return { ...plan, status: 'conflict', conflicts, error: String(e.stderr || e.message).slice(0, 800) };
  }
  const kitFile = path.join(jan, 'factory/kit.json');
  const kit = JSON.parse(fs.readFileSync(kitFile, 'utf8'));
  fs.writeFileSync(kitFile, JSON.stringify({ ...kit, commit: to, synced: new Date().toISOString() }, null, 2) + '\n');
  git(jan, ['add', 'factory/kit.json']);
  const subject = `chore(chief): kit sync ${from.slice(0, 8)}..${to.slice(0, 8)} (${files.length} files)`;
  git(jan, ['-c', 'user.name=chief-janitor', '-c', 'user.email=chief@agent-factory.local', 'commit', '-q', '-m', `${subject}\n\n${files.join('\n')}`]);
  const why = report || `Chief Janitor: kit sync ${from.slice(0, 8)}..${to.slice(0, 8)} — ${files.length} factory files (${files.slice(0, 6).join(', ')}${files.length > 6 ? ', …' : ''}). Generic improvements from the kit/other factories. Verify: selftests green, next janitor run healthy.`;
  try {
    const out = execFileSync('bash', ['scripts/factory-apply.sh', why], { cwd: jan, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FACTORY_ROOT: plan.app, FACTORY_PROJECT_HOME: p.home } });
    return { ...plan, status: 'applied', output: out.trim().split('\n').slice(-4).join('\n'), skipped };
  } catch (e) {
    return { ...plan, status: 'apply-failed', error: String(e.stdout || '') + String(e.stderr || e.message), skipped };
  }
}
