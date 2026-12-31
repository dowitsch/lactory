#!/usr/bin/env node
// Register (or move) a mini factory: node mini/register.mjs <slug> <title> <port> [--from <old slug>]
// Then: lactory start <slug>. A changed port needs `lactory recreate <slug> --yes`.
import os from 'node:os';
import path from 'node:path';
import { find, upsert } from '../lib/registry.mjs';

const [slug, title, port, , from] = process.argv.slice(2);
const old = from ? find(from) : null;
const home = path.join(os.homedir(), 'factories', slug);
const app = path.join(home, 'app');
upsert({
  slug, title, kind: 'managed', mini: true, home, team: app, consolePort: Number(port), api: `http://127.0.0.1:${port}`,
  ...(old?.url ? { url: old.url } : {}), prodDirs: old?.prodDirs || [], status: 'running', created: find(slug)?.created || new Date().toISOString(),
  syncHold: 'mini factory: its small prompts and config are its own, the big kit is not merged in',
  run: {
    cwd: path.join(home, 'console'),
    envFile: old?.run?.envFile || null,
    env: {
      FACTORY_RUNNER: '1', FACTORY_PORT: String(port), CONSOLE_PORT: String(port), FACTORY_BIND: old?.run?.env?.FACTORY_BIND || '127.0.0.1',
      FACTORY_ROOT: app, FACTORY_PROJECT_HOME: home, FACTORY_BOB_DIR: path.join(home, 'bob'),
      SHIP_DIR: path.join(home, 'ship'), NIGHTLY_DIR: path.join(home, 'nightly'), RUNTIME_TREE: path.join(home, 'console'), CONSOLE_CONTAINER: `af-${slug}`,
    },
  },
});
console.log(JSON.stringify(find(slug), null, 1));
