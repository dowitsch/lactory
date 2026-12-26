import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAgent, comms, agentCatalog, agentDetail, overview } from '../lib/architecture.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('frontmatter parse', () => {
  const a = parseAgent('---\nname: x\nmodel: sonnet\n---\nbody factory/rules/vue.md');
  assert.equal(a.meta.model, 'sonnet');
  assert.match(a.body, /body/);
});
test('comms aggregates dispatch pairs', () => {
  const c = comms([{ type: 'dispatch', agent: 'ux', target: 'ux-qa', detail: 'a', ts: 1 }, { type: 'dispatch', agent: 'ux', target: 'ux-qa', detail: 'b', ts: 2 }, { type: 'tool', agent: 'ux' }]);
  assert.deepEqual(c, [{ from: 'ux', to: 'ux-qa', count: 2, last: 'b', lastTs: 2 }]);
});
test('real catalog + detail, path traversal refused', () => {
  const cat = agentCatalog(root);
  const cr = cat.find((a) => a.id === 'code-reviewer');
  assert.equal(cr.stage, 'Review');
  assert.ok(cr.rules.length > 0);
  assert.ok(agentDetail(root, '/nonexistent', 'code-reviewer').prompt.length > 100);
  assert.equal(agentDetail(root, '/nonexistent', '../../etc/passwd'), null);
  assert.ok(overview(root, '/nonexistent').rules.some((r) => r.file === 'factory/learnings.md'));
});
