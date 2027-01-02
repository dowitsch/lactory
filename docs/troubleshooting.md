# Troubleshooting

Symptoms, causes and fixes. Start with these three commands:

```bash
lactory doctor            # Docker, tools, Claude login, HQ
lactory list              # every factory with its light
lactory logs <slug>       # a console's log
```

## Starting up

| Symptom | Cause | Fix |
|---|---|---|
| `Docker is not installed` | No Docker CLI | Install Docker Engine, or Docker Desktop on macOS |
| `cannot talk to Docker` | The daemon is down, or your user is not in the `docker` group | `sudo usermod -aG docker $USER`, then log out and in. On macOS open Docker Desktop |
| `Docker Compose v2 is missing` | Only the old `docker-compose` is installed | Install `docker-compose-plugin` |
| `run lactory as a normal user, not root` | Started with sudo | Run it as your own user |
| `HQ did not come up — logs above` | Usually the port is taken | `AF_HQ_PORT=4310 ./lactory up` ([not with workers](configuration.md#environment-variables-of-lactory)); find the other process with `ss -ltnp` (Linux) or `lsof -nP -iTCP:4300` (macOS) |
| `the HQ is not running` on any `lactory` command | The HQ container is stopped | `./lactory up` |
| The installer says Lactory is already set up elsewhere | One HQ per computer | Use that checkout: `cd <path> && git pull && ./lactory up` |
| Docker installed as a snap | Works | Keep everything under your home; snap Docker can only mount from there |

## Claude login

| Symptom | Cause | Fix |
|---|---|---|
| The HQ says Claude isn't connected | No token and no login | `./lactory token` or `./lactory login`, then reload |
| Agents stop with an auth error after a few weeks | A browser login expired | `./lactory token`, then `./lactory up && lactory restart --all` |
| A new token is ignored | Containers read it at start | `lactory restart --all` |
| `lactory doctor` shows ❌ for Claude Code | The image is old or broken | `./lactory up` rebuilds it |

## Factories

| Symptom | Cause | Fix |
|---|---|---|
| A factory shows "console down" | Its container stopped or crashed | `lactory logs <slug>`, then `lactory start <slug>` |
| `lactory new` stopped | A step failed (network, disk, Docker) | Run the same command again; steps already done are skipped |
| A port is already in use | Another program sits in the factory's port block | Slot `n` uses 4300+n, 8100+n, 5200+n, 8200+n, 1100+n, 5500+n, 6400+n, 8300+n and 10000+200n upward. Stop the other program |
| `<slug> is linked — it runs on its own setup` | Linked factories are only watched | Manage it where it runs, or `lactory adopt` it |
| The console answers 409 "runner is not enabled" | It runs without `FACTORY_RUNNER=1` | Start it with `lactory start <slug>`, not by hand |
| The console changed its code but behaves as before | The restart waits until every lane is idle | Wait, or `make factory-reload` in the app; see `factory/state/reload.log` |
| No new cards start | A restart is pending (the `drain` marker), a move is running, or the host is under pressure | Check Pulse and the Factory page. A stale drain marker clears after 20 minutes or at the next console start |

## Cards and shipping

> **Old kit.** This part describes factories made by `lactory new`. For the newer kind, see [Inbox](features.md#inbox) and [the Janitor](features.md#the-janitor).

| Symptom | Cause | Fix |
|---|---|---|
| A card stays in *building* for a long time | CI waits for the host-wide heavy lock, or the lane is stuck | Look at the lane's conversation. Ask the janitor: `lactory tell <slug> janitor "T-12 seems stuck"` |
| An agent says it cannot finish | The Stop gate: code changed since the last green `make ci` | It has to get `make ci` green. The failing step's log is in `/tmp/af-ci-<project>-<tree>-<step>.log` inside the container |
| A card came back to *changes* with "Ship failed" | Merge conflict or red tests on the merged result | The reason is in the card's feedback; the foreman fixes it. Full log: `factory/state/ship-*.log` |
| "train not ready" | A card in front of it in the merge train is not approved | Approve the earlier card, or approve the last one to ship them together |
| Approved, but nothing ships | Another ship is running; ships are serial | Wait. `lactory status <slug>` shows what ships now |
| "deploy failed — card stays approved" | Production build, migration or health check failed | Read `/tmp/ship-<id>.log` in the container; fix the cause; the card ships at the next attempt |
| A HOTFIX card appeared | The production smoke test failed after a deploy | The team fixes it first. Nothing was rolled back |
| The shipper refuses with fewer tests | A test was deleted or weakened | Restore it, or add a card note `tests-removed: <why>` if the removal is right |
| The preview link does not open | The preview was removed, or its port is not reachable from your machine | `make previews` in the app. On a remote server, tunnel the port or set `PREVIEW_DOMAIN` |

## Kit sync

| Result of `lactory sync` | Meaning | What to do |
|---|---|---|
| `janitor-busy` | The janitor's tree has unpublished work | Retry later |
| `held` | You set `syncHold` on this factory | Finish the manual step, then `lactory sync <slug> --force` |
| `applied-with-conflicts` | Clean files landed; some conflicted and were left alone | The files are listed in `factory/kit.json` under `conflicts`. Merge them by hand, or tell the Chief |
| `apply-failed` | The factory's `factory-apply.sh` refused, usually red console tests | Read the output; fix in the kit or in the factory |
| `has no factory/kit.json on main` | The factory was not created from this kit | Linked factories and adopted ones without registered trees cannot be synced |

## The Chief Janitor

| Symptom | Cause | Fix |
|---|---|---|
| It never runs | No factories exist, or `"enabled": false` in `chief.json` | Create a factory; enable it. It still answers messages when disabled |
| "chief run ended with code …" | Claude Code failed, often the login | Check the login; the HQ's Chief page shows the last lines |
| It repeats old context | A long session | **New session** on the Chief page. Its memory is in its notes, directives and priorities |
| A directive shows no progress | It is still *scoping*: nothing is counted yet | The Chief sets the scope at its next check; press **Check now** |

## Workers

| Symptom | Cause | Fix |
|---|---|---|
| A worker shows offline | The machine sleeps, is unplugged with *only while plugged in* on, or lost the network | Jobs fall back to the server by themselves |
| Every remote step falls back | No worker is free, or the HQ is unreachable from the worker | HQ → Workers shows the reason per worker |
| The first job takes minutes | It builds the runner and the app's dev image and installs dependencies | Once per worker and factory |
| A worker stopped updating its code after the HQ's history was rewritten | A fast-forward is impossible after a rebase | A worker whose checkout holds exactly the code the HQ delivered follows by itself. One with its own commits does not: update that checkout by hand |
| 401 "unknown or revoked worker token" | The worker was revoked or forgotten | Pair it again |
| The worker cannot get past your proxy | The HQ sits behind a login | Give the worker a service token or basic auth; see [workers.md](workers.md) |

## macOS

macOS support is recent. What is known:

- **Network.** The HQ and consoles share the network of a container `af-net`, which forwards the apps' ports. If `af-net` restarts, `./lactory up` recreates the containers that were attached to it.
- **Only the HQ port is published.** Open a factory through the HQ (`http://localhost:4300/#/f/<slug>`), not on its console port.
- **Sleep.** Work pauses while the Mac sleeps. A full overnight sleep test was still pending in the last recorded test run (`docs/superpowers/specs/2026-12-30-mac-test-results.md`).
- **Docker socket group.** It differs between Docker Desktop and Colima; `./lactory up` detects it from inside a container.
- **Stock bash 3.2.** The `lactory` script must run on it; CI checks this.
- **Running the HQ with plain `node` on a Mac** logs `host sample failed … /proc/meminfo` every 30 seconds. The host monitor expects Linux, which it gets inside the container.
- **A worker and a local factory on the same Mac** share Docker Desktop and compete for its CPUs and memory.

## Getting more information

| You want | Do |
|---|---|
| A shell | `./lactory shell` (HQ), `docker exec -it af-<slug> bash` (a factory) |
| A console's state | `curl -s http://127.0.0.1:<console port>/api/state \| jq` |
| A factory's health check | `docker exec -w ~/factories/<slug>/app af-<slug> node factory/bin/janitor-health.mjs` |
| The flow numbers | In the HQ container: `node hq/chief-flow.mjs --hours 6` |
| Setup logs | `~/.lactory/logs/new-<slug>.log`; for `install.sh`: `~/LactoryHome/install.log` |

## Coming from agent-factory

Lactory was called agent-factory. After `git pull && ./lactory up`:

- Your state stays in `~/.agent-factory` and keeps being used, also if an empty `~/.lactory` appears. Read `~/.lactory/…` in these docs as `~/.agent-factory/…`.
- `af` still works.
- To go back to a version from before the rename: `docker rm -f af-hq`, check out the old version, `./af up`.
