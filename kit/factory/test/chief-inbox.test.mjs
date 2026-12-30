// A factory's message to the Chief reaches the HQ inbox.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('chiefInbox writes one line to AF_HOME', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'af-inbox-'));
  process.env.AF_HOME = dir;
  const { chiefInbox } = await import('../lib/project.mjs');
  chiefInbox('janitor', 'KIT CANDIDATE');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'chief-inbox.jsonl'), 'utf8')).text, 'KIT CANDIDATE');
});
