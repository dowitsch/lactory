#!/usr/bin/env node
// PostToolUse(Edit|Write): auto-format PHP with Pint inside Docker. Silent when containers are down.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { ROOT, readStdin } from '../../factory/lib/store.mjs';

const h = readStdin();
const file = h.tool_input?.file_path || '';
if (!file.endsWith('.php') || !file.startsWith(ROOT) || /\/(vendor|storage|bootstrap\/cache)\//.test(file)) process.exit(0);

const { runningDesign } = await import('../../factory/lib/design-store.mjs');
if (!runningDesign().design.checks.format) process.exit(0); // switched off in the designer

const rel = path.relative(ROOT, file);
execFile('docker', ['compose', 'exec', '-T', 'app', 'vendor/bin/pint', '--quiet', rel], { cwd: ROOT, timeout: 20000 }, () => process.exit(0));
