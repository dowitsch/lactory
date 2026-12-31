// 🪶 What the console does for a builder before it starts: branch ready, card marked, everything about the card in one message.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

/** Put the lane's tree on the card's branch. Never loses work: leftovers are committed on the branch they belong to.
 *  Returns a note for the builder ('' = nothing special). */
export function prepareCard({ lane, dir, task, base = 'main', fresh = true, cli, root, run = execFileSync }) {
  const g = (...a) => run('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const ok = (...a) => { try { g(...a); return true; } catch { return false; } };
  const branch = task.branch || `feat/${task.id}`;
  let note = '';
  try {
    const on = g('branch', '--show-current');
    if (on !== branch) {
      if (g('status', '--porcelain')) {
        if (!on) g('switch', '-q', '-c', `wip/${lane}-${Date.now()}`);
        g('add', '-A'); g('commit', '-q', '--no-verify', '-m', `wip: left over in lane ${lane}`);
      }
      if (ok('rev-parse', '-q', '--verify', `refs/heads/${branch}`)) {
        g('switch', '-q', branch);
        if (fresh) {
          note = `The branch already has work on it (git log ${base}..HEAD). Continue from there.`;
          if (!ok('rebase', '-q', base)) { ok('rebase', '--abort'); note += ` It conflicts with ${base}: rebase first.`; }
        }
      } else g('switch', '-q', '-c', branch, base);
    }
    if (fresh && cli) {
      const c = (...a) => run(process.execPath, [cli, ...a], { cwd: root, stdio: 'ignore', env: { ...process.env, FACTORY_ROOT: root, FACTORY_LANE: lane } });
      c('task', 'set', task.id, '--branch', branch); c('task', 'move', task.id, 'building');
    }
  } catch (e) { note = `The console could not prepare the branch (${String(e.stderr || e.message).trim().split('\n').pop().slice(0, 200)}). Do it yourself: git switch ${branch}, or git switch -c ${branch} ${base}.`; }
  return note;
}

const read = (p) => { try { return fs.readFileSync(p, 'utf8').trim(); } catch { return ''; } };
/** The whole card as one message. */
export function cardMessage(action, t, note = '') {
  const head = { build: 'Build this card.', continue: 'This card is still open. Continue where it stands (git log, git status, notes below).', fix: 'This card came back. Fix the feedback below.' }[action] || 'Continue this card.';
  const spec = t.spec ? read(t.spec) : '';
  const fb = (t.feedback || []).filter((x) => !x.done).map((x) => `- ${x.text}`);
  const notes = action === 'build' && !note ? [] : (t.notes || []).slice(-4).map((n) => `- ${String(n.text || '').slice(0, 600)}`);
  return [
    `${head}\n\n${t.id} · size ${t.size || 'S'} · branch ${t.branch || `feat/${t.id}`}\n${t.title}`,
    t.why && `Why: ${t.why}`,
    spec && (spec.length <= 6000 ? `Spec (${t.spec}):\n${spec}` : `Spec: ${t.spec} (${Math.round(spec.length / 1000)} KB, read it first)`),
    fb.length && `Feedback:\n${fb.join('\n')}`,
    notes.length && `Last notes:\n${notes.join('\n')}`,
    note,
  ].filter(Boolean).join('\n\n');
}
