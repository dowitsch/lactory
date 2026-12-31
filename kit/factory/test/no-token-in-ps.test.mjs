// Secrets stay out of process listings: not on the agents' command line, and agents cannot list environments.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
test('the runner hands the MCP config over as a 0600 file, never as JSON arguments', () => {
  const s = fs.readFileSync(path.join(ROOT, 'factory/server/runner.mjs'), 'utf8');
  assert.match(s, /const mcpArg = path\.join\(project\.dirs\.secrets/);
  assert.match(s, /writeFileSync\(mcpArg, .*mode: 0o600/);
  assert.doesNotMatch(s, /mcpArg = JSON\.stringify/);
});
test('guard: ps with environment is denied, normal listings pass', () => {
  const src = fs.readFileSync(path.join(ROOT, '.claude/hooks/guard.mjs'), 'utf8');
  const list = new Function(`return ${src.match(/const DENY_BASH = (\[[\s\S]*?\n\]);/)[1]}`)();
  const denied = (cmd) => list.some(([re]) => re.test(cmd));
  for (const c of ['ps eww', 'ps auxe', 'ps auxeww | grep x', 'cd /tmp && ps axe', 'ps e -p 12', 'ps -p 12 e', 'x=$(ps eww 5)', 'cat /proc/12/environ', "tr '\\0' '\\n' < /proc/$p/environ"]) assert.equal(denied(c), true, c);
  for (const c of ['ps aux', 'ps -ef', 'ps -eo pid,etimes,args', 'ps auxww | grep server', 'docker compose ps redis', 'docker ps -a', 'docker compose ps', 'cat /proc/loadavg']) assert.equal(denied(c), false, c);
});
