#!/usr/bin/env node
// SessionStart: give the foreman a 5-line briefing (board, gates, vision gaps, stack health).
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { board, gates, paths, config, ROOT } from '../../factory/lib/store.mjs';
import { project } from '../../factory/lib/project.mjs';

const b = board();
const count = (s) => b.tasks.filter((t) => t.status === s).length;
const open = gates().items.filter((g) => g.status === 'open');
const visionTodo = (fs.readFileSync(paths.vision, 'utf8').match(/_TBD/g) || []).length;

let stack = 'down';
try {
  const out = execFileSync('docker', ['compose', 'ps', '--services', '--filter', 'status=running'], { cwd: ROOT, timeout: 4000 }).toString();
  const running = out.trim().split('\n').filter(Boolean);
  stack = running.length ? `up (${running.join(', ')})` : 'down';
} catch {}

const lines = [
  `FACTORY BRIEF · autonomy=${config().autonomy} · docker=${stack}${stack === 'down' ? ' → run `make up` before building' : ''}`,
  `Board: building=${count('building')} review=${count('review')} waiting=${count('waiting')} backlog=${count('backlog')} done=${count('done')}`,
  open.length ? `OPEN GATES (human): ${open.map((g) => `${g.id} ${g.question}`).join(' | ')}` : 'No open gates.',
  visionTodo ? `factory/vision.md has ${visionTodo} TBD sections → before the first spec, ask the human (one question at a time) and fill it in.` : 'Vision: complete.',
  `Console: http://localhost:${project.consolePort} · Foreman playbook: factory/foreman.md.`,
];

process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: lines.join('\n') } }));
