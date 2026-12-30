#!/usr/bin/env node
// 🧩 Stop: the checks the human added in the designer. A red one sends the team back to work (once per turn).
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { appendEvent, readStdin, readJSON, writeJSON, STATE } from '../../factory/lib/store.mjs';
import { runningDesign } from '../../factory/lib/design-store.mjs';

const role = process.env.FACTORY_ROLE; const h = readStdin();
if (!role || h.stop_hook_active) process.exit(0);
const { custom, design } = runningDesign();
const checks = custom ? design.checks.custom.filter((c) => c.teams === '*' || (c.teams || []).includes(role)) : [];
if (!checks.length) process.exit(0);
const cwd = process.env.CLAUDE_PROJECT_DIR || process.cwd(); const file = path.join(STATE, 'design-checks.json');
let key = ''; try { key = `${execFileSync('git', ['-C', cwd, 'rev-parse', 'HEAD'], { encoding: 'utf8' })}${execFileSync('git', ['-C', cwd, 'diff', 'HEAD'], { encoding: 'utf8', maxBuffer: 64 << 20 }).length}${execFileSync('git', ['-C', cwd, 'status', '--porcelain'], { encoding: 'utf8' })}${JSON.stringify(checks)}`; } catch {}
if (key && readJSON(file, {})[role] === key) process.exit(0); // nothing changed since the last green run
for (const c of checks) {
  const r = spawnSync('bash', ['-c', c.run], { cwd, encoding: 'utf8', timeout: 540_000 });
  if (r.status === 0) continue;
  appendEvent({ type: 'guard', agent: role, lane: role, decision: 'verify', detail: `check "${c.name}" failed` });
  process.stdout.write(JSON.stringify({ decision: 'block', reason: `The check "${c.name}" failed (\`${c.run}\`). Fix it before you finish.\n${String(r.stdout + r.stderr).slice(-2500)}` }));
  process.exit(0);
}
writeJSON(file, { ...readJSON(file, {}), [role]: key });
