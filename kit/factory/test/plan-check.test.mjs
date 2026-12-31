import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '../bin/plan-check.mjs');
const run = (n, extra = '', ...args) => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'plan-')), 'plan.md');
  fs.writeFileSync(f, `${extra}\n${Array.from({ length: n }, (_, i) => `### S${i + 1} x — \`vue-engineer-junior\`\n- Create: \`a/B${i}.vue\`\n`).join('\n')}`);
  return spawnSync(process.execPath, [BIN, f, ...args], { encoding: 'utf8' });
};
test('lean limits: M 4 slices and 14 KB, L 8 slices and 24 KB', () => {
  assert.equal(run(4).status, 0);
  const many = run(5); assert.equal(many.status, 1); assert.match(many.stdout, /5 slices > 4/);
  assert.equal(run(8, '', '--size', 'L').status, 0); assert.equal(run(9, '', '--size', 'L').status, 1);
  const long = run(2, 'x'.repeat(15 * 1024)); assert.equal(long.status, 1); assert.match(long.stdout, /KB > 14 KB/);
  assert.equal(run(2, 'x'.repeat(15 * 1024), '--size', 'L').status, 0);
});
