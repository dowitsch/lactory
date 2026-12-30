# Mac Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `af` start on a stock Mac, run one real factory there, and decide how networking works.

**Architecture:** Host detection moves from `af` into one small shell file with tests. A probe compares two network
designs using tiny containers. The better one then runs a complete factory from a throwaway clone, and the measured
results go back to the human for a decision.

**Tech Stack:** bash 3.2, Node 22+ (`node --test`, zero dependencies), Docker Compose v2

**Spec:** `docs/superpowers/specs/2026-12-30-start-on-this-computer-design.md`

## Where this fits

The spec's networking gate means later work can't be planned exactly yet. Each plan below ships something usable:

1. **This plan:** Mac support in `af`, Mac test, networking decision
2. Prebuilt image, installer, Claude sign-in, chosen network design
3. Localhost links, local Live, creation progress, setup wizard
4. First card, simple navigation, speed, sleep message, HQ buttons

## Global Constraints

- `af` runs on stock macOS bash 3.2, without `getent` or GNU `stat`.
- Existing Linux installs keep their current mounts, ports and settings.
- Zero npm dependencies.
- Claude sign-in happens only inside the unmodified Claude Code program. Never print, copy or commit credentials.
- Everything created by the test lives in `~/af-mac-test` or has a name starting with `af-`/`mac-test`.
- Never stop, restart or remove containers the test didn't create. This Mac runs other projects and a worker job.
- Never run a Docker prune. Never change Docker Desktop settings without the human's explicit yes: applying them
  restarts Docker and every container on this Mac.
- Spike code stays in the throwaway clone and is never merged.

## Known facts (checked 2026-12-30)

- Mac: Apple silicon, 12 CPUs, macOS 15.6.1, `/bin/bash` 3.2.57, 51 GB disk free
- Docker Desktop 4.37.2, 9 GB memory for Docker, host networking **off**, OrbStack not installed
- Under `/bin/bash`, an empty `"${t[@]}"` fails with `unbound variable`; `getent` is missing and ends the script
- Baseline: `npm test` passes, 300 tests
- `kit/scripts/deploy.sh` runs `docker image prune -f`, which removes dangling images from *all* projects

## Review Focus

- `AF_USER_HOME` containing a space: the path stays in one piece (Task 1)
- Homebrew GNU `stat` first on PATH: the Mac still uses Docker group 0 (Task 1)
- No readable timezone: falls back to `UTC` instead of ending the script (Task 1)
- A needed port already in use: the probe names the port and stops before creating anything (Task 2)
- HQ restarts while a console is running: the console stays reachable (Task 2)

## Files

| File | Responsibility |
|---|---|
| `lib/host-env.sh` (new) | Home, Docker group and timezone on macOS and Linux |
| `af` | Uses those functions; safe empty arrays |
| `test/host-env.test.mjs` (new) | Runs the functions under `/bin/bash` with fake tools |
| `test/mac-net-probe.sh` (new) | Compares the two network designs |
| `.github/workflows/test.yml` | Adds a macOS job |
| `docs/superpowers/specs/2026-12-30-mac-test-results.md` (new) | Measurements and recommendation |

---

### Task 1: `af` runs on a stock Mac

**Files:** Create `lib/host-env.sh`, `test/host-env.test.mjs`. Modify `af`, `package.json` (`lint:sh`), `.github/workflows/test.yml`.

**Interfaces — produces:** `lib/host-env.sh`, safe to source under `set -euo pipefail`, each function printing one line:
- `af_home_dir` → `$AF_USER_HOME` if set, else the passwd home, else `$HOME`
- `af_docker_gid <socket>` → `0` on Darwin, else the socket's group, else `0`
- `af_timezone` → `$TZ` if set, else the host's IANA zone, else `UTC`

- [ ] **Step 1: Write the failing tests**

Helper `run(fn, { env, tools })` writes `tools` (name → script) into a temp folder placed first on PATH, then runs
`/bin/bash -c 'set -euo pipefail; . lib/host-env.sh; <fn>'` and returns trimmed stdout.

```js
const mac = { uname: 'echo Darwin' }, linux = { uname: 'echo Linux' };
test('home: explicit value wins and keeps spaces', () =>
  assert.equal(run('af_home_dir', { env: { AF_USER_HOME: '/tmp/My Home' }, tools: mac }), '/tmp/My Home'));
test('home: no getent falls back to HOME', () =>
  assert.equal(run('af_home_dir', { env: { HOME: '/Users/x' }, tools: { ...mac, getent: 'exit 127' } }), '/Users/x'));
test('home: Linux passwd entry beats a rewritten HOME (snap)', () =>
  assert.equal(run('af_home_dir', { env: { HOME: '/home/x/snap/docker/1' }, tools: { ...linux, getent: 'echo x:x:1:1::/home/x:/bin/bash' } }), '/home/x'));
test('docker gid: Mac is 0 even with GNU stat', () =>
  assert.equal(run('af_docker_gid /s', { tools: { ...mac, stat: 'echo 20' } }), '0'));
test('docker gid: Linux uses the socket group', () =>
  assert.equal(run('af_docker_gid /s', { tools: { ...linux, stat: 'echo 998' } }), '998'));
test('timezone: Mac reads the localtime link', () =>
  assert.equal(run('af_timezone', { tools: { ...mac, readlink: 'echo /var/db/timezone/zoneinfo/Europe/Zurich' } }), 'Europe/Zurich'));
test('timezone: unreadable falls back to UTC', () =>
  assert.equal(run('af_timezone', { tools: { ...mac, readlink: 'exit 1' } }), 'UTC'));
test('af has no bare empty-array expansion', () =>
  assert.doesNotMatch(fs.readFileSync('af', 'utf8'), /docker exec "\$\{t\[@\]\}"/));
```

- [ ] **Step 2:** Run `node --test test/host-env.test.mjs`. Expected: FAIL, `lib/host-env.sh` not found.
- [ ] **Step 3:** Implement the three functions with the signatures above.
- [ ] **Step 4:** In `af`, source the file after the container check and use the functions for `AF_USER_HOME`,
  `DOCKER_GID` and `TZ`, keeping an already-set `DOCKER_GID`. In `in_hq`, use `${t[@]+"${t[@]}"}`.
- [ ] **Step 5:** Add `lib/*.sh` to `lint:sh`. Add a `macos-latest` job with Node 22 that runs `/bin/bash -n af` and `npm test`.
- [ ] **Step 6:** Run `npm test && npm run lint:sh && /bin/bash af help`. Expected: all pass; help prints
  `(HQ not running — ./af up)`.
- [ ] **Step 7:** Commit: `feat: run af on stock macOS`.

### Task 2: Compare two network designs

**Files:** Create `test/mac-net-probe.sh`; modify `package.json` (`lint:sh` includes `test/*.sh`).

**The designs**
- **host:** today's `--network host`
- **shared:** a small `af-net` container owns the network and publishes only HQ on `127.0.0.1`. HQ and consoles join it
  with `--network container:af-net`, so they still reach each other on `127.0.0.1`. Forwarders inside it pass app
  ports to `host.docker.internal`, so scripts can keep using `localhost`.

**Interfaces — produces:** `bash test/mac-net-probe.sh host|shared`. Prints `PASS <check>` or `FAIL <check>` per line;
exits 0 if all pass, 1 on a failed check, 2 if a port is busy.

- [ ] **Step 1:** Write the probe with `node:22-trixie-slim` and one-line Node servers. Names start with `af-probe-`.
  Ports: HQ 14300, console 14301, app 18101. A trap removes only those containers. Checks, by exact name:

| Check | Passes when |
|---|---|
| `mac-to-hq` | the Mac gets a 200 from `127.0.0.1:14300` |
| `hq-to-console` | HQ gets a 200 from `127.0.0.1:14301` |
| `console-to-app` | the console gets a 200 from `127.0.0.1:18101`, an app published by a separate bridge container |
| `mac-to-app` | the Mac gets a 200 from `127.0.0.1:18101` |
| `lan-closed` | the Mac's LAN address refuses ports 14300 and 18101 |
| `hq-restart` | after restarting HQ, `mac-to-hq` and `hq-to-console` pass within 15 s |

- [ ] **Step 2:** Test the busy port: hold it with
  `node -e "require('net').createServer().listen(14300,'127.0.0.1')" &`, then run the probe.
  Expected: exit 2, the output contains `14300`, and `docker ps -a --filter name=af-probe-` is empty. Stop that Node process by its id.
- [ ] **Step 3:** Run `shared`, then `host`. Record both outputs. With the setting off, `host` is expected to fail
  `mac-to-hq`; that is a result, not a bug.
- [ ] **Step 4:** Continue with `shared` if all its checks pass. If not, **stop** and show the human the failures and the
  choice of enabling host networking, including that this restarts Docker.
- [ ] **Step 5:** Run `npm run lint:sh`. Commit: `test: probe Docker networking on macOS`.

### Task 3: Run a real factory on the Mac

**Files:** none in this repo. Work in `~/af-mac-test/repo`, a clone of this branch, on branch `spike/mac`.

**Before starting, ask the human:** this uses their Claude plan, several GB of disk, and needs one sign-in.
Stop if less than 25 GB of disk is free.

- [ ] **Step 1:** Confirm that ports 4300, 4301, 5201, 8101, 8201, 8301, 1101, 5501 and 6401 are free, and that
  `~/af-mac-test`, `af-hq` and `af-net` don't exist. If anything is taken, stop and report it.
- [ ] **Step 2:** In the clone, apply `shared` with the smallest change to `compose.yaml` and `lib/runtime.mjs`.
  HQ listens on `0.0.0.0` *inside* `af-net`, which publishes it only on the Mac's `127.0.0.1`; `FACTORY_BIND` is
  `127.0.0.1`. Forward 8101, 8301, 5201 and the preview range 10200–10399. Remove the `docker image prune` line from the
  clone's `kit/scripts/deploy.sh`. Commit in the clone.
- [ ] **Step 3:** Create `~/af-mac-test/home/.agent-factory/chief.json` with `{"enabled": false}`. Run
  `AF_USER_HOME=~/af-mac-test/home AF_IMAGE=agent-factory:mac-test /bin/bash af up` (use the same two variables for every
  `af` command). Expected: `✅ HQ running`, and the page opens in the Mac's browser.
- [ ] **Step 4:** The human runs `af login` with those variables and signs in. Then
  `docker exec af-hq claude -p "Reply with OK"` prints `OK`. Run `docker restart af-hq` and repeat; it still prints `OK`.
- [ ] **Step 5:** Run, with timing:
  `af new "Mac Test" --pitch "A small plant diary" --host localhost --prod-url http://localhost:8301`.
  Record the time for each of the nine steps and whether `make ci` is green.
- [ ] **Step 6:** Run `make deploy` in the factory's `app` folder from inside `af-mac-test`. Live answers at `http://localhost:8301`.
- [ ] **Step 7:** Through Product, request "Show the name Plant Diary as the homepage heading." Wait for the Preview, open
  it on the Mac, let the human approve it, and confirm the heading in Live.
- [ ] **Step 8:** While app, Preview and Live run, record `docker stats --no-stream` for the test's containers, disk
  used, and a second `make ci` time. Check that files in `~/af-mac-test` belong to the Mac user.
- [ ] **Step 9:** Ask the human to let the Mac sleep overnight. Afterwards, record which of HQ, console, app and Live
  answer without help, and whether Claude is still signed in.

### Task 4: Report and decide

**Files:** Create `docs/superpowers/specs/2026-12-30-mac-test-results.md`.

- [ ] **Step 1:** Answer the spec's six questions with measurements. Mark anything not tested as **not tested**,
  including OrbStack unless the human asked for it. List every manual workaround as work for plan 2.
- [ ] **Step 2:** Recommend `host` or `shared`, the minimum memory and disk for the installer's warnings, and whether
  the 30-minute target looks realistic. Include the machine-wide `docker image prune` as something to fix.
- [ ] **Step 3:** Run `npm test && npm run lint:sh`. Commit: `docs: record macOS test results`.
- [ ] **Step 4:** Ask the human to approve the network design. Don't start plan 2 before that.
- [ ] **Step 5:** List the test's exact containers, volumes, images and folder, and ask before removing them.
