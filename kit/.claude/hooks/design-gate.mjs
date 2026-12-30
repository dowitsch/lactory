#!/usr/bin/env node
// 🧩 The factory design is the law: who may dispatch whom, who reads and writes which shared file (factory/lib/design.mjs).
// PreToolUse + PostToolUse. Only for sessions the console started (FACTORY_ROLE) in a factory whose design was saved.
import fs from 'node:fs';
import path from 'node:path';
import { appendEvent, readStdin, STATE } from '../../factory/lib/store.mjs';
import { runningDesign, agentIds, trees, sharedPath, hash, fileLog, recordWrites } from '../../factory/lib/design-store.mjs';
import { memberAllowed, fileFor, canRead, canWrite, commandViolation, team } from '../../factory/lib/design.mjs';

const role = process.env.FACTORY_ROLE;
if (!role) process.exit(0);
const h = readStdin(); const input = h.tool_input || {}; const tool = h.tool_name;
const who = { team: role, agent: h.agent_type || null };
const deny = (why) => {
  appendEvent({ type: 'guard', agent: who.agent || role, lane: role, decision: 'deny', tool, detail: `design: ${why}` });
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `🧩 factory design: ${why}. The human set this in the designer; work within it, or say what you need.` } }));
  process.exit(0);
};
const cwd = h.cwd || process.cwd();
const target = input.file_path || input.notebook_path || '';
const abs = target && path.resolve(cwd, target);
const cmd = tool === 'Bash' ? String(input.command || '') : '';
const pre = h.hook_event_name !== 'PostToolUse';

// Nobody changes the rules or their own identity from inside (the Janitor may edit the design: it shows up in the history)
if (pre && role !== 'janitor' && ['Edit', 'Write'].includes(tool) && /\/factory\/design\.json$/.test(abs)) deny('only the human and the Janitor change the design');
if (pre && cmd && /\bFACTORY_ROLE=|\/api\/design\b/.test(cmd)) deny('an agent may not act as another team or change the design');

// The files the rules live in: readable, and only the Janitor may write design.json with a command
if (pre && cmd) { const why = commandViolation({ files: ['design-active.json', 'design-move.json', ...(role === 'janitor' ? [] : ['design.json'])].map((p) => ({ path: p, write: [], read: '*' })) }, cmd, who); if (why) deny(why); }
if (pre && ['Edit', 'Write'].includes(tool) && /\/design-(active|move)\.json$/.test(abs)) deny('only the console writes this file');

const { custom, design: d } = runningDesign();
if (!custom || !team(d, role)) process.exit(0);

const snap = path.join(STATE, `.design-${String(h.tool_use_id || h.session_id || 'x').replace(/[^\w-]/g, '')}`);
if (pre) {
  if (tool === 'Agent' || tool === 'Task') {
    const type = String(input.subagent_type || 'general-purpose');
    if (!memberAllowed(d, role, type, agentIds())) deny(`"${type}" is not on the team "${team(d, role).name}"`);
  }
  if (abs) {
    const f = fileFor(d, abs, trees());
    if (f && ['Edit', 'Write', 'NotebookEdit'].includes(tool) && !canWrite(f, who)) deny(`${f.path} is read-only for ${who.agent || role}`);
    if (f && !canRead(f, who)) deny(`${f.path} is closed to ${who.agent || role}`);
  }
  if (tool === 'Grep' || tool === 'Glob') {
    const f = input.path && fileFor(d, path.resolve(cwd, input.path), trees()); if (f && !canRead(f, who)) deny(`${f.path} is closed to ${who.agent || role}`);
  }
  if (cmd) {
    const why = commandViolation(d, cmd, who); if (why) deny(why);
    // A script can write without naming the file: remember the files this actor may not write, and put them back afterwards
    const keep = d.files.filter((f) => !canWrite(f, who) && fs.existsSync(sharedPath(f)));
    if (keep.length) { fs.mkdirSync(snap, { recursive: true }); for (const f of keep) fs.copyFileSync(sharedPath(f), path.join(snap, f.id)); }
  }
} else {
  if (cmd && fs.existsSync(snap)) {
    const log = fileLog();
    for (const id of fs.readdirSync(snap)) {
      const f = d.files.find((x) => x.id === id); if (!f) continue;
      const now = hash(sharedPath(f)); if (now === hash(path.join(snap, id)) || now === log[id]?.hash) continue; // unchanged, or written by someone who may
      fs.copyFileSync(path.join(snap, id), sharedPath(f));
      appendEvent({ type: 'guard', agent: who.agent || role, lane: role, decision: 'deny', tool, detail: `design: ${f.path} was changed by a script without the right to; put back` });
      process.stdout.write(JSON.stringify({ decision: 'block', reason: `🧩 factory design: your command changed ${f.path}, which is read-only for you. The old content was restored.` }));
    }
    fs.rmSync(snap, { recursive: true, force: true });
  }
  if (['Edit', 'Write', 'Bash'].includes(tool)) {
    const mine = { ...d, files: d.files.filter((f) => canWrite(f, who) && (cmd || (abs && fileFor(d, abs, trees())?.id === f.id))) };
    if (mine.files.length) recordWrites(mine, role);
  }
}
