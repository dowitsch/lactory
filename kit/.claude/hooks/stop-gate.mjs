#!/usr/bin/env node
// Stop hook: code changed since the last green `make ci`? Then don't finish yet.
import { appendEvent, config, readStdin, session } from '../../factory/lib/store.mjs';

import { runningDesign } from '../../factory/lib/design-store.mjs';
import { BUILTIN, boardRight } from '../../factory/lib/design.mjs';

const h = readStdin();
const cfg = config();
const s = session();

if (cfg.verifyBeforeStop === false || h.stop_hook_active || ['product', 'janitor', 'quick', 'bob'].includes(process.env.FACTORY_ROLE)) process.exit(0); // product/janitor never edit app code in this tree

const { custom, design } = runningDesign(); const role = process.env.FACTORY_ROLE;
if (custom && (!design.checks.tests || (role && !BUILTIN.includes(role) && !boardRight(design, role, 'take')))) process.exit(0); // switched off in the designer / a team that doesn't build

const lastEdit = s.lastEdit || 0;
const lastPass = s.lastCiPass || 0;

if (lastEdit > lastPass) {
  appendEvent({ type: 'guard', agent: 'foreman', decision: 'verify', detail: 'Stop blocked: code changed since last green make ci' });
  process.stdout.write(JSON.stringify({
    decision: 'block',
    reason: 'Factory verify gate: code changed since the last green `make ci`. Run `make ci` (containers must be up: `make up`) and fix failures. If it truly cannot run, say why in one line and stop.',
  }));
}
process.exit(0);
