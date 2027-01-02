# Architecture

> Layers, containers, networking, the HQ and workers are the same for every factory. Where this page speaks of lanes, the foreman and the shipper, it means factories made by `lactory new` (the old kit). The inside of the newer kind is in [The engine](engine.md).

Lactory has three layers: the **HQ** above everything, one **factory** per app, and the app's own **stacks** (dev, previews, production). A fourth, optional part is **workers** on other machines.

```mermaid
flowchart TB
  human([You, in a browser]) -->|:4300| hq

  subgraph host[Host: Linux server or Mac]
    subgraph hqc[Container af-hq]
      hq[HQ server<br/>hq/server.mjs]
      chief[Chief Janitor<br/>claude -p]
      hq --- chief
    end

    subgraph fc[Container af-shop, one per factory]
      console[Factory console<br/>kit/factory/server/server.mjs]
      lanes[Lanes: foreman, product, quick,<br/>janitor, UX, Bob, your own teams<br/>each a claude -p session]
      shipper[Shipper<br/>scripts/ship.sh]
      console --- lanes
      console --- shipper
    end

    hq -->|reverse proxy /p/shop/| console
    chief -->|lactory tell, lactory sync| console
    lanes -->|Docker socket| dev[Dev stack shop<br/>app, vite, queue, scheduler,<br/>pgsql, redis, mailpit]
    lanes -->|Docker socket| pv[Previews shop-pv-t-004]
    shipper -->|Docker socket or ssh| prod[Production shop-prod]

    state[(~/.lactory<br/>registry, chief, workers)]
    files[(~/factories/shop<br/>git trees, project.env, secrets)]
    hq --- state
    console --- files
  end

  worker[Worker<br/>worker/worker.mjs] -->|HTTPS long poll, git fetch| hq
  lanes -.->|make ci submits heavy steps| hq
```

## Components

| Component | Code | Runs as | Owns |
|---|---|---|---|
| **Host command** | `lactory` (bash), `lib/host-env.sh` | on the host | Building the image, starting the HQ, login. Passes everything else to the CLI inside the HQ. |
| **CLI** | `bin/lactory` | inside `af-hq` | Creating, starting, stopping, syncing and messaging factories. |
| **HQ** | `hq/server.mjs`, `hq/public/` | container `af-hq`, port 4300 | The registry, the overview, the proxy to each console, directives, the host monitor, the worker pool. |
| **Chief Janitor** | `hq/chief.mjs`, `hq/chief.md`, `hq/chief-guard.mjs` | a headless `claude -p` session inside `af-hq`, resumed when the last run is recent | The health of all factories and the shared kit. |
| **Factory console** | `kit/factory/server/` | container `af-<slug>`, port 4300 + slot | One app's board, lanes, gates, shipper and UI. |
| **Lanes** | `kit/factory/server/runner.mjs` | one headless `claude -p` session per lane, inside the factory container | Building, product chat, quick fixes, upkeep, UX, support. |
| **Factory CLI** | `kit/factory/bin/factory.mjs` | called by agents and scripts | The board, gates, stages, learnings. Every command writes an event. |
| **Hooks** | `kit/.claude/hooks/` | inside every agent session | Guards, the CI gate, event logging. |
| **Dev stack** | `kit/compose.yaml`, `kit/Makefile` | compose project `<slug>` | The running app the team works against. |
| **Previews** | `kit/scripts/preview.sh`, `kit/compose.preview.yaml` | compose project `<slug>-pv-<card>` | One production-like copy per card. |
| **Production** | `kit/scripts/deploy.sh`, `kit/compose.prod.yaml` | compose project `<slug>-prod`, here or over ssh | The live app. |
| **Worker** | `worker/worker.mjs`, `docker/runner.Dockerfile` | a Node process on another machine | Running CI steps sent by the HQ. |

Lactory itself is plain Node.js with no npm dependencies. Both servers use `node:http` directly and serve static HTML, CSS and JavaScript modules. There is no build step.

## One image, many containers

`./lactory up` builds one image (`Dockerfile`, tag `lactory:latest`) from `node:22-trixie-slim`. It adds git, make, jq, the Docker CLI with Compose and Buildx, and Claude Code. Your user id, group id and home path are build arguments, so files written by agents belong to you.

The HQ and every factory console run from this image. Four choices make that work:

- **Docker socket.** `/var/run/docker.sock` is mounted into every container. A console starts its dev stack, previews and production as *sibling* containers.
- **Same-path mounts.** The Docker daemon resolves bind mounts on the host. Your home is therefore mounted at the same path inside every container, so `~/factories/shop/app` means the same directory everywhere. `~/.claude`, `~/.ssh` and `~/.gitconfig` come along.
- **Own process namespace.** A console sees only its own agents.
- **Restart policy.** Containers use `restart: unless-stopped` and come back after a reboot. A console restarts itself through a short-lived sibling container, because a container cannot survive its own restart (`af_console_restart` in `kit/scripts/lib/project.sh`).

The image carries tools only. The kit's code lives in each factory's git tree, so a factory keeps working on an older image until you run `lactory recreate <slug> --yes`.

## Networking

**Linux:** containers use the host network. The HQ, consoles, dev apps and previews listen on `127.0.0.1:<port>` and reach each other there. A console also listens on the Docker bridge address `172.17.0.1`, so a reverse proxy in a container can reach it.

**macOS:** Docker's host network is not the Mac's. A small container `af-net` is started first; the HQ and all consoles join its network (`AF_NETWORK=container:af-net`). Only the HQ port is published. `lib/net-forward.mjs` runs inside `af-net` and forwards each factory's app, mail, database and preview ports to the Mac, so code inside keeps using `localhost`.

### Ports

The HQ uses 4300. Each managed factory gets a **slot** `n` from 1 to 99 (`lib/ports.mjs`):

| Port | Use |
|---|---|
| 4300 + n | Factory console |
| 8100 + n | Dev app |
| 5200 + n | Vite dev server |
| 8200 + n | Mailpit dashboard |
| 1100 + n | Mailpit SMTP |
| 5500 + n | PostgreSQL |
| 6400 + n | Redis |
| 8300 + n | Production app on this host |
| 10000 + 200·n to +199 | Previews (`base + hash(card) % 200`) |

A worker's local page uses 4400.

## The three kinds of factory

The registry (`~/.lactory/projects.json`, `lib/registry.mjs`) holds one entry per factory:

| Kind | Created by | What Lactory does |
|---|---|---|
| `managed` | `lactory new` | Runs its console container, syncs the kit, proxies it. |
| `adopted` | `lactory adopt` | Runs the console container of a factory with its own layout. Synced only if its team and janitor trees are registered. |
| `linked` | `lactory link` | Only observes it through its API. Never started, stopped or synced. |

Three flags change this. A factory whose state reports `line` runs on [the newer engine](engine.md): the HQ reads its own summary and the kit is never synced into it. An entry with `mini` or with production directories keeps its app containers to itself: `lactory start` and `stop` touch only the console (`ownsStack` in `lib/runtime.mjs`). An `archived` entry is a saved old factory and is not shown in the HQ.

## A factory on disk

```
~/factories/<slug>/
  project.env     ports, production target, preview domain (not in git, not secret)
  secrets/        voice key, Bob token, MCP keys (mode 700)
  app/            the team's tree: the Laravel app, the kit, the board and state
  console/        the console's own checkout of main; the server runs from here
  janitor/        the janitor's worktree, where the factory changes itself
  ship/           the shipper's worktree
  quick/ lane-b/ lane-ux/ bob/ lane-<team>/   worktrees for other lanes, created when used
  prod/           the production checkout, when production runs on this host
```

All of these except `project.env`, `secrets/` and `prod/` are worktrees of one git repository. `project.env` is the single source for names, ports and domains. Three readers use it: `kit/factory/lib/project.mjs` (Node), `kit/scripts/lib/project.sh` (bash) and the Makefile.

The console runs from `console/`, not from `app/`. The team's tree sits on feature branches, and a stale branch there must not change how the console behaves.

## Data flows

### State and live updates

Lactory has no database. Each factory keeps its state as files in `app/factory/state/`:

1. Hooks and the factory CLI append to `events.jsonl`. `board.json`, `gates.json` and `session.json` hold the current board, gates and stage.
2. The console tails `events.jsonl` every 300 ms and folds it into live state: agents, timeline, tokens, metrics.
3. Browsers get that state over Server-Sent Events (`/api/stream`); `/api/state` returns the same snapshot.
4. The HQ polls each console's `/api/state` and reduces it to one line and a traffic light (`lib/summary.mjs`).

### A card's life

```mermaid
stateDiagram-v2
  [*] --> backlog: Product adds a card
  backlog --> building: Foreman takes it
  building --> review: make ci green
  review --> waiting: Reviews pass, preview is up
  waiting --> changes: You send feedback
  changes --> waiting: Fixed
  waiting --> approved: You approve (or full send)
  approved --> done: Shipper merged, tested, deployed
  approved --> changes: Ship failed
  done --> [*]
```

The stages in detail are in [components/ship-pipeline.md](components/ship-pipeline.md).

### How a human message reaches an agent

1. The browser posts to `/api/prompt` with the lane name.
2. The console's runner for that lane starts or resumes its `claude -p` session and writes the message to it as stream-JSON.
3. Tool calls pass through the hooks. A call that needs permission goes through a small MCP server (`kit/factory/runner/permission-mcp.mjs`) back to the console, which shows it as a card and waits for your answer.
4. The session's final message becomes a report card in the conversation.

### How a factory changes itself

The team works in `app/`. The janitor changes the factory's tooling in `janitor/`, commits there and runs `scripts/factory-apply.sh "<report>"`. That script:

1. refuses red console tests,
2. waits for a running ship, then fast-forwards `main`,
3. updates the console's checkout and the team's tree,
4. schedules a console restart for when every lane is idle,
5. sends you a report.

Agents add rules with `factory.mjs learn "…"`. The janitor sorts them into `factory/rules/*.md`.

### How improvements travel between factories

```mermaid
flowchart LR
  f1[Factory A learns a rule] -->|factory.mjs chief| inbox[(chief-inbox.jsonl)]
  inbox --> chief[Chief Janitor]
  chief -->|edits its kit worktree,<br/>chief-apply.sh| kit[kit/ on main]
  kit -->|lactory sync, 3-way merge| f2[Factory B]
  kit --> f3[Factory C]
```

Each factory records the kit commit it was built from in `factory/kit.json`. `lactory sync` merges every kit file changed since then into the factory's janitor tree and publishes it through that factory's own `factory-apply.sh`. See [upgrading.md](upgrading.md).

### CI on a worker

`make ci` asks `kit/factory/bin/remote-run.mjs` to run each heavy step remotely. It pushes a snapshot commit to a per-factory git repository on the HQ and submits a job. A worker long-polls the HQ, fetches the snapshot, runs the step in Docker and streams the log back. Exit code 75 means "not done remotely", and the step then runs locally. See [workers.md](workers.md).

## Timers

Nothing uses cron. The servers run their own timers:

| Where | Every | What |
|---|---|---|
| HQ | 60 s | Chief tick: start the scheduled run when due and at least one factory exists; watch for alarms in the Chief's inbox and for mini factories whose console stopped answering |
| HQ | 60 s | Directive engine: measure progress on the boards, wake the Chief when due or stalled |
| HQ | 30 s | Host monitor, disk check and CPU governor (`lib/host.mjs`) |
| HQ | 5 s | Worker pool diagnosis |
| Console | 300 ms | Read new events, hand out cards, answer gates under full send, wake teams, ship approved cards |
| Console | 10 min | Health probe; a new ❌ finding wakes the janitor |

## External services

| Service | Used for | Required |
|---|---|---|
| Anthropic (through Claude Code) | Every agent session | yes |
| Docker Hub and Debian mirrors | Building images | yes, at build time |
| Packagist and npm | The apps' dependencies | yes, inside factories |
| GitHub (`ayghri/i-have-adhd`) | A Claude Code plugin enabled in `kit/.claude/settings.json` | no, can be removed |
| ElevenLabs | Voice replies and dictation | no |
| Your reverse proxy or Cloudflare Access | Reaching the HQ and previews from outside | no |
| MCP servers you add in the designer | Extra tools for a team | no |

## Cost control

- Builders are senior (`inherit`, the lane's model) or junior (`sonnet`). The architect picks per slice.
- `architect`, `code-reviewer` and `security-auditor` run on `opus`. The janitor's rules forbid moving them below `sonnet`.
- Lane prompts live in `factory/prompts/*.md` and area rules in `factory/rules/*.md`. Rules are read when needed instead of being loaded into every session.
- A hook refuses a builder dispatch that names no files to work on (`brief-gate.mjs`).
- `janitor-deep.mjs` finds token leaks in the raw transcripts.
- The Chief does not run while no factory exists, nor while it sees a factory in Avenger mode. It does not see factories made with `lactory new` ([why](avengers.md#when-the-chief-pauses)).
- The lean pipeline limits hand-overs: each one loads the session's context again.
- Sessions start fresh when idle with a large context, instead of carrying it on.
- Usage limits are tracked for the whole account; see [features](features.md#limits-and-safety).
