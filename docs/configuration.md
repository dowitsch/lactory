# Configuration

Lactory starts without any configuration. This page lists what you can change, and where.

There are four places:

1. [Environment variables](#environment-variables-of-lactory) for `./lactory up`.
2. [Files in the state folder](#the-state-folder-lactory) `~/.lactory`, for the HQ and the Chief.
3. [`project.env`](#projectenv-one-factory) for one factory's identity and targets.
4. [`factory/config.json`](#factoryconfigjson-one-factorys-behaviour) for one factory's behaviour.

Secrets are covered [at the end](#secrets).

## Environment variables of `./lactory`

Set them in the shell before `./lactory up`. All are optional.

| Variable | Default | Meaning |
|---|---|---|
| `AF_HQ_PORT` | `4300` | The HQ's port. See the note below before you change it |
| `AF_HQ_BIND` | `127.0.0.1` | The address the HQ listens on. `0.0.0.0` exposes it; do that only on a trusted network |
| `AF_HOME` | `~/.lactory` | The state folder. On a machine set up before the rename, `~/.agent-factory` is used while it holds the registry |
| `AF_FACTORIES` | `~/factories` | Where new factories are created |
| `AF_IMAGE` | `lactory:latest` | The image tag |
| `AF_USER_HOME` | your home | The home mounted into the containers |
| `AF_NETWORK` | `host` on Linux, `container:af-net` on macOS | The network mode of the HQ and the consoles |
| `AF_LOCAL` | empty; `1` on macOS and after `install.sh` | Own-computer mode: `localhost` links, ports closed to the network, a Live version on this machine |
| `DOCKER_GID` | detected | The group of the Docker socket as containers see it |
| `TZ` | the host's timezone | Timezone inside the containers |

**Another HQ port and workers.** Factory containers are not told about `AF_HQ_PORT`: they look for the HQ at `http://127.0.0.1:4300`. On another port CI steps are not handed to [workers](workers.md) and run locally, and `hq/restart-when-idle.sh` looks at the wrong port unless you set `HQ_URL`. Keep 4300 if you use workers.

**`ANTHROPIC_API_KEY` is not enough.** `./lactory up` sees it in your shell and skips its "not logged in" hint, but the key is not passed into the containers, so the agents stay logged out. Use `./lactory token` or `./lactory login`.

`install.sh` reads `AF_DIR` (default `~/LactoryHome`), `AF_SOURCE` (the repository to install from) and `AF_HQ_PORT`.

A worker reads `AF_WORKER_HOME` (default `~/.lactory-worker`) and `AF_WORKER_PORT` (default `4400`).

## The state folder `~/.lactory`

| File | Written by | Content |
|---|---|---|
| `projects.json` | the CLI | The registry of factories |
| `claude-token` | `./lactory token` | The Claude Code token, mode 600 |
| `hq.json` | you | `bind`: a list of addresses the HQ listens on. `defaultFactory`: the factory that answers paths the HQ does not own |
| `chief.json` | you | `model` (default `opus`), `everyMinutes` (default `60`), `enabled` (default `true`) |
| `chief/goals.json` | you or the Chief | Goals for the flow check, for all factories (`"*"`) or per slug |
| `chief/host.json` | you or the Chief | The host governor |

```jsonc
// ~/.lactory/chief.json
{ "model": "opus", "everyMinutes": 60, "enabled": true }
```

With `"enabled": false` the Chief does not run hourly, but still answers when you write to it.

```jsonc
// ~/.lactory/hq.json
{ "bind": ["127.0.0.1", "172.17.0.1"], "defaultFactory": "plant-diary" }
```

```jsonc
// ~/.lactory/chief/host.json  (defaults shown; background is empty by default)
{
  "governor": true,
  "background": { "photo-sync": 0.5 },
  "high": 1.5,
  "critical": 3,
  "releaseAfterMin": 20
}
```

`background` maps container names to a CPU cap. While factories work or the host is under pressure, those containers are capped with `docker update --cpus`. They get their CPUs back after `releaseAfterMin` calm minutes. `high` and `critical` are load per CPU.

Goals for the flow check, with their defaults:

```jsonc
// ~/.lactory/chief/goals.json
{ "*": { "ciP50": 6, "ciMax": 12, "shipP50": 8, "shipMax": 15, "approvedMin": 30, "idleLaneMin": 15, "load": 3, "swap": 0.5 } }
```

Times are minutes. `load` is per CPU; `swap` is a share.

### Registry entries

`projects.json` is written by the CLI. Two fields are yours to set by hand:

- `syncHold`: a reason. While set, `lactory sync` skips this factory unless you pass `--force`.
- `prodDirs` (adopted factories): paths the Chief may never touch. Set with `lactory adopt --prod-dir`.

## `project.env`, one factory

`~/factories/<slug>/project.env` is written by `lactory new`. It is not secret and not in git. The Chief is stopped from editing it; a factory's own agents are not.

| Key | Example | Meaning |
|---|---|---|
| `PROJECT` | `plant-diary` | The slug: container and compose project names |
| `PROJECT_TITLE` | `"Plant Diary"` | The name shown |
| `SLOT` | `1` | The port slot |
| `CONSOLE_PORT` | `4301` | The console's port |
| `APP_PORT` | `8101` | The dev app's port |
| `APP_URL` | `http://server:8101` | The dev app's address |
| `HOST_NAME` | `server` | The host name used in links |
| `PREVIEW_PORT_BASE` | `10200` | The first preview port |
| `APP_HTTP_PORT` | `8301` | The production app's port on this host |
| `APP_HTTP_BIND` | unset, which means `127.0.0.1` | The address that port listens on. Not written by `lactory new` |
| `LANGUAGE` | `English` | What your app's users read; Bob answers in it |
| `TIMEZONE` | unset | Defaults to the host's |
| `PROD_URL` | empty | The public address. Empty means no production: Approve merges to `main` |
| `PROD_SSH` | empty | `user@host` to deploy to another server. Empty means this host |
| `PROD_DIR` | `~/factories/<slug>/prod` | The production checkout |
| `PREVIEW_DOMAIN` | empty | Previews at `https://<card>.<domain>` |
| `PROXY_NETWORK` | empty | The Docker network of your reverse proxy |
| `PREVIEW_BIND` | unset, which means **all interfaces** (`0.0.0.0`); `127.0.0.1` in own-computer mode | The address preview ports listen on, also when `PREVIEW_DOMAIN` is set |
| `HQ_URL` | `http://127.0.0.1:4300` | Where the factory finds the HQ |

The app's own settings are in `~/factories/<slug>/app/.env`, as in any Laravel project. `lactory new` fills in ports, PostgreSQL, Redis and Mailpit and generates a database password.

Production and previews are explained in [production.md](production.md).

## `factory/config.json`, one factory's behaviour

> **Old kit.** This part describes factories made by `lactory new`. For the newer kind, see [The design](designer.md#the-file) and [the engine's settings](engine.md#settings).

In the factory's tree. Changes go through the janitor's flow, or `scripts/factory-apply.sh`. The console reads it from its own checkout of `main`.

| Key | Default | Meaning |
|---|---|---|
| `autonomy` | `balanced` | `strict`, `balanced` or `autopilot`. Guidance for the agents' prompts, not enforced in code |
| `gates.spec` | `large-only` | When the agents open a spec gate. With `team.auto` on, the console approves it at once ([gates](components/agent-team.md#autonomy-and-gates)) |
| `gates.dependency`, `gates.destructive`, `gates.agentChange` | `always` | When the agents open these gates. Also guidance for prompts; which kinds wait for you is fixed in the console |
| `loop.maxFixRounds` | `3` | Maximum fix rounds per card |
| `team.auto` | `true` | Hand the next card to a free foreman, answer the foreman's questions with the recommended option, and approve gates that are not held for you |
| `team.freshSessionPerCard` | `true` | Start a fresh session for each new card |
| `team.lanes` | `1` | `2` adds a second foreman; meant for 8 or more cores |
| `janitor.enabled`, `janitor.model`, `janitor.everyMinutes` | `true`, `opus`, `0` | `0` means no own schedule: it is woken on trouble and by the Chief |
| `janitor.freshSession` | `true` | Start the janitor fresh on automatic wake-ups |
| `ux.enabled`, `ux.model`, `ux.autoShip` | `true`, `opus`, `false` | With `autoShip` off, each UX result waits for your Approve |
| `bob.enabled`, `bob.model` | `false`, `sonnet` | The support lane |
| `avengers.enabled`, `avengers.model`, `avengers.dir` | `true`, `opus`, `<factory>/lane-avengers` | The Avengers. Not in the file by default; the team's model in the designer wins |
| `dependencies.composerMonthly`, `dependencies.npmWeekly` | `50000` | Downloads above which `factory dep` clears a package |
| `voice.ttsModel`, `voice.sttModel`, `voice.dailyChars`, `voice.maxChars`, `voice.lanes` | see file | Voice models, budget and a voice per lane |
| `verifyBeforeStop` | `true` | The Stop gate |
| `notify` | `true` | Notifications |
| `runner.permissionMode` | `bypassPermissions` | Claude Code's permission mode for lanes; the guard hooks still apply |
| `runner.model`, `runner.productModel`, `runner.quickModel` | unset | Model for the foreman, Product and Quick dev lanes |
| `limitResumeDelayMin` | none | `{ "<lane>": minutes }`: lets a lane resume later than the others after a usage limit |
| `hardLimitPaths` | `[]` | Extra paths the janitor may never touch |
| `roster` | see file | Department, icon and role text per agent, for the UI |

Teams, models per team and rights are not here. They are in `factory/design.json`, edited in the [designer](components/factory-designer.md).

## Environment variables inside a factory

Set by `lib/runtime.mjs` when it creates the console container. You rarely change them.

| Variable | Meaning |
|---|---|
| `FACTORY_ROOT`, `FACTORY_PROJECT_HOME` | The team's tree and the factory's folder |
| `FACTORY_RUNNER` | `1` runs the lanes |
| `FACTORY_PORT`, `FACTORY_BIND` | Port and addresses |
| `FACTORY_READONLY`, `FACTORY_ACCESS_TOKEN` | A read-only console, and an access token for one |
| `FACTORY_NUDGE_MS` | Minimum time between nudges to a lane (default 45 000) |
| `FACTORY_AGENT`, `FACTORY_ROLE`, `FACTORY_LANE` | Who is calling; set for agent sessions |
| `CLAUDE_BIN` | The Claude Code binary to run |
| `AF_REMOTE` | `0` keeps CI off remote workers |
| `CI_VERBOSE`, `CI_NOCACHE` | Full CI output; ignore the CI cache |

## Secrets

| Secret | Where | Notes |
|---|---|---|
| Claude Code token | `~/.lactory/claude-token` | Mode 600. Loaded by the container entrypoint as `CLAUDE_CODE_OAUTH_TOKEN` |
| Claude Code browser login | `~/.claude/` | Shared by every container through the home mount |
| App secrets | `~/factories/<slug>/app/.env` | Mode 600. Editing it with the edit tools asks you first; see [the limits](security.md#limits-of-these-guards) |
| Production secrets | `<PROD_DIR>` on the production server | Created at the first deploy. Never read or written by agents |
| Voice key | `~/factories/<slug>/secrets/voice.env` | `ELEVENLABS_API_KEY=…`. Template: `kit/factory/runner/voice.env.example` |
| Bob token | `~/factories/<slug>/secrets/bob-token` | Created by the console when Bob is enabled |
| MCP keys | `~/factories/<slug>/secrets/mcp.env` | Referenced in the design as `${NAME}` |
| Worker submit key | `~/.lactory/workers/submit.key` | Lets factories on this host queue jobs |
| Worker token | `~/.lactory-worker/config.json` on the worker | Mode 600. Stored hashed on the HQ |

None of these belong in git. The repository's `.gitignore` excludes `/.env`.
