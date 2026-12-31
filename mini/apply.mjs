#!/usr/bin/env node
// 🪶 Mini factory: turns a clone of an existing factory's repo into the small one. Two builders that do a whole card themselves
// (backend + frontend + tests), one QA check, Product chat, support chat, a janitor for trouble. No foreman, architect, UX, perf, Avengers.
// Usage: node mini/apply.mjs <home>     <home>/app = the clone on branch main. Every edit must match, else it stops.
// Why (measured 2026-12-31): each session AND each subagent loaded ~47k tokens before its first step, 12-19 runs per card.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { watchEdits } from './watch.mjs';
import { janitorEdits } from './janitor.mjs';
import { skillsEdits } from './skills.mjs';

const HOME = path.resolve(process.argv[2] || '');
const APP = path.join(HOME, 'app');
const HERE = path.dirname(fileURLToPath(import.meta.url));
if (!fs.existsSync(path.join(APP, 'factory/server/server.mjs'))) { console.error('usage: apply.mjs <home> (needs <home>/app)'); process.exit(1); }
const f = (p) => path.join(APP, p);
const put = (from, to) => { fs.mkdirSync(path.dirname(f(to)), { recursive: true }); fs.copyFileSync(path.join(HERE, from), f(to)); };
function edit(file, pairs) {
  let s = fs.readFileSync(f(file), 'utf8');
  for (const [a, b, all] of pairs) {
    const hit = a instanceof RegExp ? a.test(s) : s.includes(a);
    if (!hit) { console.error(`✖ ${file}: not found: ${String(a).slice(0, 100)}`); process.exit(1); }
    if (a instanceof RegExp) { a.lastIndex = 0; s = s.replace(a, () => b); } else s = all ? s.split(a).join(b) : s.replace(a, () => b);
  }
  fs.writeFileSync(f(file), s);
}

// ---------- prompts, agents, hooks ----------
put('CLAUDE.md', 'CLAUDE.md');
put('builder.md', 'factory/foreman.md');
put('product.md', 'factory/product.md');
put('settings.json', '.claude/settings.json');
fs.rmSync(f('.claude/agents'), { recursive: true, force: true });
fs.rmSync(f('.claude/agent-memory'), { recursive: true, force: true });
put('agents/qa.md', '.claude/agents/qa.md');

// ---------- config ----------
const cfg = JSON.parse(fs.readFileSync(f('factory/config.json'), 'utf8'));
const R = cfg.roster;
cfg.roster = {
  product: R.product,
  foreman: { dept: 'Engineering', icon: 'layers', role: 'Builder A: one card at a time, backend + frontend + tests' },
  'foreman-b': { dept: 'Engineering', icon: 'layers', role: 'Builder B: the same, on another card' },
  qa: { dept: 'Quality', icon: 'check', role: 'One check per card: real bugs, security, uses the screen once' },
  bob: R.bob,
};
cfg.team = { auto: true, lanes: 2, planAhead: false, contextCap: 0 };
cfg.models = { default: 'sonnet', L: 'opus', note: 'builder model by card size; a card\'s own model setting wins' };
cfg.janitor = { enabled: false }; cfg.ux = { enabled: false }; cfg.quick = { enabled: false }; cfg.avengers = { enabled: false };
cfg.layers = { perf: { enabled: false } };
cfg.verifyBeforeStop = false;
delete cfg.limitResumeDelayMin; delete cfg.loop;
fs.writeFileSync(f('factory/config.json'), JSON.stringify(cfg, null, 2) + '\n');

// ---------- sessions load only what a builder needs ----------
edit('factory/server/runner.mjs', [
  [`      ...extraArgs,\n    ];`, `      ...(LEAN[name] ? ['--strict-mcp-config', '--setting-sources', 'project', '--tools', LEAN[name]] : []),\n      ...extraArgs,\n    ];`],
  [`export function createRunner(`, `const BUILD_TOOLS = 'Bash,Read,Edit,Write,Grep,Glob,Agent';\nconst LEAN = { foreman: BUILD_TOOLS, 'foreman-b': BUILD_TOOLS, product: 'Bash,Read,Write,Grep,Glob,AskUserQuestion' }; // 🪶 no plugins, connectors, skills list\nexport function createRunner(`],
  [`env: { ...process.env, MCP_TOOL_TIMEOUT`, `env: { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_AUTO_COMPACT_WINDOW: '120000', MCP_TOOL_TIMEOUT`],
]);

// ---------- console: two builders, the console does the bookkeeping ----------
edit('factory/server/server.mjs', [
  [`fs.readFileSync(path.join(ROOT_DIR_TEAM, 'factory/foreman.md'), 'utf8')`, `fs.readFileSync(path.join(ROOT_DIR, 'factory/foreman.md'), 'utf8')`], // the console's own copy (= main): a builder's old branch must not bring back an old prompt
  [`teamOn('quick')`, `teamOn('quick', config().quick?.enabled !== false)`],
  [/const PRODUCT_PROMPT = `[\s\S]*?`;\n/, `const PRODUCT_PROMPT = fs.readFileSync(path.join(ROOT_DIR, 'factory/product.md'), 'utf8');\n`],
  [`const LANE_B_DIR = path.join(process.env.HOME || '/tmp', 'foli-lane-b');`, `const LANE_B_DIR = project.dirs.laneB;`],
  [/const LANE_B_PROMPT = `[\s\S]*?`;\n/, `const LANE_B_PROMPT = 'You are builder B. Your tree is ' + LANE_B_DIR + '.';\n`],
  [`if (laneB && night.on) teamNudgeLane('B', laneB);`, `if (laneB) teamNudgeLane('B', laneB);`],
  [`  if (n.action === 'build') claimLane(n.task.id, lane);\n`, `  const dir = lane === 'B' ? LANE_B_DIR : ROOT_DIR_TEAM;\n  if (n.action === 'build') claimLane(n.task.id, lane);\n`],
  [`  if (lane === AVENGERS && n.task.adopted === AVENGERS && n.action !== 'adopt') msg +=`, `  if (lane === 'A' || lane === 'B') { // 🪶 the console prepares the branch and hands over the whole card: no turns spent on looking it up
    const note = prepareCard({ lane, dir, task: n.task, base: baseFor(b, n.task), fresh: n.action === 'build', cli: path.join(ROOT_DIR, 'factory/bin/factory.mjs'), root: ROOT_DIR_TEAM });
    msg = cardMessage(n.action, board().tasks.find((x) => x.id === n.task.id) || n.task, note);
  }
  if (lane === AVENGERS && n.task.adopted === AVENGERS && n.action !== 'adopt') msg +=`],
  [`rn.setModel(CARD_MODELS.includes(n.task.model) ? n.task.model : null);`, `{ const M = config().models || {}; rn.setModel(CARD_MODELS.includes(n.task.model) ? n.task.model : M[String(n.task.size || '').toUpperCase()] || M.default || 'sonnet'); }`],
  [`function wakeJanitor(reason) {\n`, `let lastAlarm = '';\nfunction wakeJanitor(reason) {\n  if (!janitor) { // 🪶 no janitor: the Chief hears about it once per problem\n    if (reason !== lastAlarm) { lastAlarm = reason; chiefInbox('console', \`⚠ \${reason}\`); appendEvent({ type: 'janitor', agent: 'foreman', detail: \`⚠ \${reason} (told the Chief)\` }); }\n    return;\n  }\n`],
  [`import { project, prompt, fill } from '../lib/project.mjs';`, `import { project, prompt, fill, chiefInbox } from '../lib/project.mjs';\nimport { prepareCard, cardMessage } from '../lib/card.mjs';`],
  [`import { nextWork, `, `import { baseFor, nextWork, `],
  [/const NIGHT_ON = `[\s\S]*?`;\n/, ''],
  [`    runner.prompt(NIGHT_ON, { fromHuman: false });\n`, ''], // the switch changes who approves, not how a builder works
  [/    runner\.prompt\('✋ FULL SEND is OFF[^\n]*\n/, ''],
]);
put('card.mjs', 'factory/lib/card.mjs');
put('card.test.mjs', 'factory/test/card.test.mjs');

// ---------- cards ship on their own: no holding back for a train ----------
edit('factory/lib/store.mjs', [
  [`export function trainHold(b, t) {\n`, `export function trainHold(b, t) {\n  return null; // 🪶 every finished card ships at once (a ship takes ~2 min with affected tests)\n`],
]);
edit('factory/server/bob.mjs', [
  [/   - ops \/ factory[\s\S]*?\n   - small Foli bug[^\n]*\n/, `   - a bug in the app or anything technical (service down, download stuck) → foreman (the console turns it into a bug card)\n`],
  [`~/foli-bob`, `$FACTORY_BOB_DIR`, true],
  [`~/foli-dev/`, path.join(APP, '/'), true],
]);

// ---------- containers: dev image + own copies of vendor/node_modules, no dev stack ----------
const DEPS = path.join(HOME, 'deps'); const VOL = `${path.basename(HOME)}_node_modules`;
const STACK = '$HOME/foli-dev';
edit('Makefile', [
  [`ifneq ($(filter foli-lane-%,$(notdir $(CURDIR))),)\nTEAM := $(HOME)/foli-dev\n`, `ifneq ($(filter ${HOME}/%,$(CURDIR)),)\nTEAM := $(HOME)/foli-dev\n`],
  [`-v $(TEAM)/vendor:/var/www/html/vendor:ro -v foli-dev_node_modules:`, `-v ${DEPS}/vendor:/var/www/html/vendor:ro -v ${VOL}:`],
  [/(CI_STEPS  := [^\n]*tv-selftest) factory-selftest/, 'CI_STEPS  := lint-php lint-js types-php types-js assets test-affected test-timeshift test-redis test-js tv-selftest'],
  [`##@ Database\n`, `##@ Packages (shared by both builders)
deps-add: ## Add a package: make deps-add MGR=composer|npm PKG=foo/bar (updates json + lock here, installs it for both trees)
	@cp composer.json composer.lock package.json package-lock.json ${DEPS}/
	@if [ "$(MGR)" = composer ]; then docker run --rm -u $(UID):$(shell id -g) -e HOME=/tmp -v ${DEPS}:/w -w /w --entrypoint= foli-app:dev composer require $(PKG) --no-scripts --no-interaction; \\
	else docker run --rm -u $(UID):$(shell id -g) -e HOME=/tmp -v ${DEPS}:/w -v ${VOL}:/w/node_modules -w /w --entrypoint= foli-app:dev npm install $(PKG) --no-audit --no-fund; fi
	@cp ${DEPS}/composer.json ${DEPS}/composer.lock ${DEPS}/package.json ${DEPS}/package-lock.json . && rm -f bootstrap/cache/packages.php bootstrap/cache/services.php
deps-sync: ## Install what this tree's lock files say
	@cp composer.json composer.lock package.json package-lock.json ${DEPS}/
	docker run --rm -u $(UID):$(shell id -g) -e HOME=/tmp -v ${DEPS}:/w -w /w --entrypoint= foli-app:dev composer install --no-scripts --no-interaction --no-progress
	docker run --rm -u $(UID):$(shell id -g) -e HOME=/tmp -v ${DEPS}:/w -v ${VOL}:/w/node_modules -w /w --entrypoint= foli-app:dev npm ci --no-audit --no-fund
	@rm -f bootstrap/cache/packages.php bootstrap/cache/services.php

##@ Database\n`],
]);
edit('compose.yaml', [[/^name: .*$/m, `name: ${path.basename(HOME)}`]]); // never the live app's project name
const HOT = `mkdir -p public; echo http://127.0.0.1:5173 > public/hot`; // makes @vite work in tests without a build
edit('scripts/ship.sh', [
  [`cp "$DEV/.env" .env; cp "$DEV/public/hot" public/hot 2>/dev/null || true`, `cp "${STACK}/.env" .env; ${HOT}`],
  [`SHIP=\${SHIP_DIR:-$HOME/foli-ship}`, `SHIP=\${SHIP_DIR:-${HOME}/ship}`],
]);
edit('scripts/nightly-tests.sh', [
  [`cp "$DEV/.env" .env; cp "$DEV/public/hot" public/hot 2>/dev/null || true`, `cp "${STACK}/.env" .env; ${HOT}`],
  [`TREE=\${NIGHTLY_DIR:-$HOME/foli-nightly}`, `TREE=\${NIGHTLY_DIR:-${HOME}/nightly}`],
]);
edit('scripts/pest-parallel.sh', [
  [`"$DEV/vendor":/var/www/html/vendor:ro`, `${DEPS}/vendor:/var/www/html/vendor:ro`],
  [/NM_VOL=\$\(docker compose[^\n]*\n/, `NM_VOL=${VOL}\n`],
]);
edit('scripts/runtime-sync.sh', [[`RT=\${RUNTIME_TREE:-$HOME/foli-factory}`, `RT=\${RUNTIME_TREE:-${HOME}/console}`]]);
edit('scripts/restart-when-idle.sh', [
  [`AF_CONTAINER=\${CONSOLE_CONTAINER:-af-foli}`, `AF_CONTAINER=\${CONSOLE_CONTAINER:-af-${path.basename(HOME)}}`],
  [`\${FACTORY_ROOT:-$HOME/foli-dev}`, `\${FACTORY_ROOT:-${APP}}`],
]);
watchEdits(edit, HOME);
janitorEdits(edit, put, f('factory/config.json'));
skillsEdits(edit, APP);
console.log('✅ mini layer applied to', APP);
