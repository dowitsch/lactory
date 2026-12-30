#!/usr/bin/env node
// PreToolUse(Agent|Task): a builder dispatch needs a CONTEXT PACK — the exact files to edit (+ 1–3 reference files).
// Measured (Chief 2026-12-29, foli): builders briefed with a title only explored the repo themselves — vue-engineer T-488
// $10.58 / 83 calls / ctx 43k→189k, laravel-engineer 31–40 explore calls per run ($4–8) right after the architect had
// already explored the same card; briefed with file lists they ran $1.8–3.2. The rule was prose in foreman.md/architect.md
// and was skipped → this gate. It only asks for ≥ 2 file paths (or a "context pack" section); it never judges content.
import { appendEvent, readStdin } from '../../factory/lib/store.mjs';

const h = readStdin();
const input = h.tool_input || {};
const type = String(input.subagent_type || '');
if (!/-engineer(-junior)?$/.test(type)) process.exit(0); // builders only (laravel/vue/homelab/… engineers)

const { runningDesign } = await import('../../factory/lib/design-store.mjs');
if (!runningDesign().design.checks.briefs) process.exit(0); // switched off in the designer

const prompt = String(input.prompt || '');
// Code paths only: spec/plan paths (docs/, factory/, .claude/) passed the gate without a pack (foli 12-29: T-486 S1 $10, T-487
// S1 $9 — briefs named only the spec + plan; the builders cat'ed 35–66 files, mostly the templates' dependency graph).
const paths = new Set((prompt.match(/[\w@.-]*\/[\w@./-]*\.[a-z]{2,5}\b/g) || []).filter((p) => !/^(\.\/)?(docs|factory|\.claude)\//.test(p)));
const noExplore = /do not explore|don't explore|no exploring/i.test(prompt);
if ((paths.size >= 2 || /context pack/i.test(prompt)) && noExplore) process.exit(0);

const reason = `Builder brief without a CONTEXT PACK (${paths.size} code path(s) named${noExplore ? '' : ', no "do not explore beyond these files"'}). PASTE the plan's context pack into the prompt (spec/plan paths don't count): the exact app/resources/tests files to create/modify, 1–3 reference files to copy, the signatures of the interfaces/collaborators they call (grep -n, don't cat whole files) and fixture facts — plus the line "do not explore beyond these files". Take them from the plan (architect's "Context pack per slice") or a quick grep yourself. A vague brief costs ~3× (measured: $10.58 vs $1.8–3.2 per builder run).`;
appendEvent({ type: 'guard', agent: process.env.FACTORY_ROLE || 'foreman', decision: 'deny', detail: `brief-gate: ${type} without context pack` });
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `🧭 brief gate: ${reason}` } }));
process.exit(0);
