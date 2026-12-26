#!/usr/bin/env node
// 🛟 Bob's own PreToolUse hook (T-122), passed only to the bob runner via --settings. Deny-by-default, fail closed:
// unreadable input → deny JSON; ANY crash (import, decision, output) → exit 2 = blocking error, the tool does not run.
// Allowed calls get an explicit allow (Bob's permission requests are auto-denied otherwise).
import fs from 'node:fs';
import path from 'node:path';

function fail(why) {
  try { process.stderr.write(`🛟 bob guard failed closed: ${String(why).slice(0, 200)}\n`); } catch {}
  process.exit(2);
}
process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);

try {
  const { appendEvent, ROOT } = await import('../lib/store.mjs');
  const { bobToolDecision } = await import('../server/guards.mjs');

  const out = (decision, reason, tool) => {
    if (decision === 'deny') {
      try { appendEvent({ type: 'guard', agent: 'bob', decision, tool, detail: reason }); } catch {}
    }
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: `🛟 bob guard: ${reason}` },
    }));
    process.exit(0);
  };

  let h;
  try {
    h = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (!h || typeof h !== 'object' || typeof h.tool_name !== 'string') throw new Error('no tool');
  } catch {
    out('deny', 'unreadable hook input (fail closed).', '?');
  }

  const home = process.env.HOME || '';
  const bobDir = process.env.FACTORY_BOB_DIR || (await import('../lib/project.mjs')).project.dirs.bob;
  const teamDir = process.env.FACTORY_ROOT || ROOT;
  const d = bobToolDecision(h.tool_name, h.tool_input || {}, { home, bobDir, teamDir, cwd: typeof h.cwd === 'string' && h.cwd ? h.cwd : bobDir });
  out(d.allow ? 'allow' : 'deny', d.allow ? 'read-only allowlist' : d.reason, h.tool_name);
} catch (e) {
  fail(e?.message || e);
}
