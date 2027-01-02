# Development and testing

How to work on Lactory itself.

## Setup

You need Node 22 or newer and git. Docker is needed only for the end-to-end test and for running real factories.

```bash
git clone https://github.com/dowitsch/lactory && cd lactory
npm test
```

There is nothing to install: no `node_modules`, no build step, no bundler.

## Commands

| Command | What it does |
|---|---|
| `npm test` | `node --test 'test/*.test.mjs'` (96 tests: HQ, CLI, workers, host environment, the mini factory), then the kit's console tests in `kit/factory/test/` (284 tests). No network, no Docker. The two parts are joined with `&&`: on macOS the first one fails (see [Tests](#tests)) and the second never starts |
| `cd kit/factory && node --test 'test/*.test.mjs'` | Only the kit's console tests. Use this on macOS |
| `npm run lint:sh` | `bash -n` on the shell scripts, except those in `mini/` |
| `npm run hq` | `node hq/server.mjs` |
| `bash test/worker-e2e.sh` | A real HQ, a worker and jobs: pair, run, fail, stop, kill, fall back. Needs Docker |
| `bash test/mac-net-probe.sh` | Checks which containers can reach which on a Mac |
| `node --check <file>` | What CI runs on every `.mjs` and `.js` file |

There is no JavaScript linter or formatter configured. Match the style of the file you edit.

## Running it from source

### An HQ without Docker

```bash
AF_HOME=/tmp/af AF_HQ_PORT=4399 node hq/server.mjs
```

This gives you the HQ's UI against an empty scratch registry. Notes:

- Set `{"enabled": false}` in `$AF_HOME/chief.json` before you add a factory, or the Chief starts a real Claude session.
- On macOS the host monitor logs `host sample failed` every 30 seconds, because it reads `/proc/meminfo`. In the container it runs on Linux and works.

### A console without agents

> **Old kit.** This part describes factories made by `lactory new`. For the newer kind, see [Trying it without Claude](engine.md#trying-it-without-claude).

Copy the kit somewhere, make it a git repository and start the server without `FACTORY_RUNNER`:

```bash
mkdir -p /tmp/demo/hq && cp -R kit /tmp/demo/app && cd /tmp/demo/app
git init -q -b main && git add -A && git commit -qm scaffold
printf 'PROJECT=demo\nPROJECT_TITLE="Demo"\nCONSOLE_PORT=4391\n' > ../project.env
AF_HOME=/tmp/demo/hq CLAUDE_BIN=/usr/bin/false \
  FACTORY_ROOT=$PWD FACTORY_PROJECT_HOME=/tmp/demo FACTORY_PORT=4391 FACTORY_BIND=127.0.0.1 \
  node factory/server/server.mjs
```

`AF_HOME` keeps it away from your real `~/.lactory`. `CLAUDE_BIN` points the console at a program that exits at once, so nothing can start a paid session.

Open http://127.0.0.1:4391/v2/. Fill the board with the factory CLI:

```bash
cd /tmp/demo/app
export AF_HOME=/tmp/demo/hq FACTORY_ROOT=$PWD FACTORY_PROJECT_HOME=/tmp/demo
node factory/bin/factory.mjs task add "Dark mode" --size S --why "Evening use"
```

With `FACTORY_RUNNER=1` the console shows every lane and starts Claude sessions when you write to one, or by itself when a card or gate is open. Don't combine it with `/usr/bin/false`: the console crashes with `EPIPE` when it writes to a session that has already exited. Point `CLAUDE_BIN` at a script that only reads its input (`#!/bin/sh`, then `exec cat >/dev/null`). Do not move a card to *approved* in such a scratch copy: the console would start the shipper.

The pictures in `docs/assets/screenshots/old-kit/` were made this way, with `FACTORY_RUNNER=1`, sample cards and sample events.

### The full thing

`./lactory up` on a machine with Docker. To keep it apart from a real install, use another state folder and port:

```bash
AF_HOME=~/.lactory-dev AF_FACTORIES=~/factories-dev AF_HQ_PORT=4310 ./lactory up
```

Only one HQ container (`af-hq`) can exist per Docker daemon, so stop a real one first.

## Repository layout

| Path | Language | What |
|---|---|---|
| `lactory`, `af`, `install.sh` | bash | Host entry points. Must run on bash 3.2 (stock macOS) |
| `lib/host-env.sh` | bash | Host facts without `getent` or GNU `stat` |
| `bin/lactory` | Node | The CLI |
| `lib/*.mjs` | Node | Registry, ports, scaffolding, runtime, sync, summary, host monitor, workers |
| `hq/` | Node, HTML | HQ server, UI, the Chief and its tools |
| `kit/` | Node, bash, Markdown, PHP | The template copied into every factory |
| `mini/` | Node, bash, Markdown | Turns a copy of an existing factory into a mini factory |
| `worker/` | Node, HTML | The worker and its page |
| `docker/` | Dockerfile, bash | Container entrypoint, the worker's runner image |
| `test/` | Node, bash | Tests for everything outside `kit/` |
| `kit/factory/test/` | Node | Tests for the console; they also run inside every factory's `make ci` |

## Conventions

These are visible throughout the code. Follow them.

1. **Zero dependencies.** Only Node's standard library. No `package.json` dependencies, no bundler, no framework in the browser.
2. **Pure logic, thin I/O.** Decisions live in pure functions (`summarize`, `portsFor`, `dockerRunArgs`, `decide`, `govern`, `movePlan`, every `*-logic.js`). The code around them does the reading, writing and spawning. Tests cover the pure part.
3. **One place for names.** Paths, ports and names of a factory come from `project.env` through `kit/factory/lib/project.mjs`, `kit/scripts/lib/project.sh` and the Makefile. Do not hard-code them elsewhere.
4. **State is files.** JSON for current state, JSONL for logs. Shared files are written under a lock or through a rename.
5. **Idempotent steps.** `./lactory up`, `lactory new` and the scripts can be run again after a failure.
6. **Mechanical over prose.** A rule an agent must follow becomes a hook, a make target or a test, not only a sentence in a prompt.
7. **Comments carry the reason.** Many comments name the incident that led to a line. Keep that habit: say why.
8. **Old names keep working.** `af`, `~/.agent-factory` and the `agent-factory.*` container labels are still honoured. Do not remove that support casually.
9. **Commit messages** use conventional prefixes: `feat(ui):`, `fix:`, `chore(chief):`.

## Where to add things

| You want to | Change |
|---|---|
| Add a CLI command | A method in `commands` in `bin/lactory`; add it to `help()` and to [cli.md](cli.md) |
| Add an HQ endpoint | `hq/server.mjs`; add the prefix to `HQ_OWN_API` if it is new |
| Add an HQ screen | `hq/public/hq.js`, `index.html`, `hq.css`, with pure helpers in `hq-logic.js`. Theme and icons come from the kit's `theme.css` and `icons.js` |
| Add a console endpoint | `kit/factory/server/server.mjs` |
| Add a console screen | A module in `kit/factory/server/public/v2/js/`, with its pure part in `*-logic.js` and a test in `kit/factory/test/` |
| Add or change an agent | `kit/.claude/agents/<name>.md`, and its `roster` entry in `kit/factory/config.json` |
| Change a lane's prompt | `kit/factory/prompts/<lane>.md` or `kit/factory/foreman.md` |
| Add a guard rule | `kit/.claude/hooks/guard.mjs` for factories, `hq/chief-guard.mjs` for the Chief; add a test |
| Add a CI step | A target in `kit/Makefile`, then `CI_STEPS`; add it to `CI_REMOTE` and `CI_HEAVY` if it fits |
| Add a `project.env` key | `projectEnv` in `lib/scaffold.mjs`, then read it in `project.mjs` and `project.sh` |
| Add a built-in design | A JSON file in `kit/factory/designs/` |

## Changing the kit

`kit/` is not used directly by running factories. It is copied at `lactory new` and merged later by `lactory sync`. This has consequences:

- A change in `kit/` reaches a factory only after `lactory sync <slug>`. The merge is 3-way per file, so the factory's own edits survive.
- Files listed in `PROJECT_OWNED` in `lib/sync.mjs` are never synced: `CLAUDE.md`, `factory/vision.md`, `factory/kit.json`, `factory/design.json`, `tests/`, `database/`.
- Deleting or renaming a kit file that other kit files import can leave a factory half-updated if a merge conflicts. For such a change, hold the sync for affected factories (`syncHold` in the registry) and do it by hand.
- The kit's tests run in every factory's `make ci`. A red kit test blocks every lane of every factory after the next sync.
- `kit/CLAUDE.md` and `kit/factory/vision.md` contain `{{TITLE}}` and `{{PITCH}}`, filled in at scaffolding.

The Chief Janitor changes the kit too, in its own worktree, and publishes with `hq/chief-apply.sh`. That script refuses red tests and fast-forwards `main` in the checkout the HQ runs from, if it is clean and on `main`. Keep that checkout clean and on `main`; do your own development in a separate clone.

## Tests

| File | Covers |
|---|---|
| `test/hq.test.mjs` | Registry, ports, scaffolding helpers, runtime arguments, summary, sync, directives, the Chief's guard |
| `test/workers.test.mjs` | Pairing, leases, dispatch, diagnosis |
| `test/host-env.test.mjs` | `lib/host-env.sh` on Linux and macOS |
| `test/ship.test.mjs`, `test/review-fixes.test.mjs` | The ship script and regressions found in review |
| `test/chief-run-end.test.mjs`, `chief-session.test.mjs` | How a Chief run ends and starts. One test fails on macOS: it uses the Linux-only `ps` field `sid` |
| `test/week-pace.test.mjs`, `kit/factory/test/usage-limit.test.mjs` | Usage limit levels and the weekly pace |
| `kit/factory/test/avenger.test.mjs`, `plan-check.test.mjs`, `data-loss.test.mjs` | Avenger mode, the lean plan limits, the backup check |
| `kit/factory/test/guards.test.mjs`, `bob.test.mjs` | Request guards and Bob's read-only rules |
| `kit/factory/test/design.test.mjs`, `move.test.mjs` | The design's rules and moves |
| `kit/factory/test/v2*.test.mjs` | The UI's logic modules |
| `kit/factory/test/voice*.test.mjs` | The voice proxy, including that the key never leaks |

Tests use `node:test` and `node:assert`. They need no network and write only to temporary folders.

## Continuous integration

`.github/workflows/test.yml` runs on every push and pull request:

| Job | Runs |
|---|---|
| `test` | `npm test`, `npm run lint:sh`, `node --check` on every Node file (Ubuntu, Node 22) |
| `macos` | `/bin/bash -n lactory` on the stock bash 3.2, then `npm test`. Expect it to fail until the `ps` test is fixed |
| `image` | Builds the image and checks that node, git, docker, compose, claude, make and jq run inside |
| `worker-e2e` | `bash test/worker-e2e.sh` |

There is no release or publish job. Deployment of Lactory is `git pull && ./lactory up`.

## Debugging

| You want | Do |
|---|---|
| The HQ's log | `./lactory logs` |
| A console's log | `lactory logs <slug> --follow` |
| A shell in the HQ or a factory | `./lactory shell`, `docker exec -it af-<slug> bash` |
| What a console thinks | `curl -s http://127.0.0.1:<port>/api/state \| jq` |
| Raw events | `tail -f ~/factories/<slug>/app/factory/state/events.jsonl` |
| Why a ship failed | `~/factories/<slug>/app/factory/state/ship-*.log`, `/tmp/ship-<id>.log` inside the container |
| The Chief's runs | `~/.lactory/chief/events.jsonl` |
| A factory's health | `node factory/bin/janitor-health.mjs` in its tree |
| Where tokens went | `node factory/bin/janitor-deep.mjs --hours 6` |
