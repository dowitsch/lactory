# 🏭 Lactory

**Self-hosted AI software teams for Laravel + Vue apps. You describe features and approve previews; a team of Claude Code agents does everything in between, day and night.**

Lactory turns one server (or your own Mac) into a set of **software factories**. Each factory owns one app. You talk to its Product agent about what you want. The team writes the spec, plans it, builds it test-first, runs CI, reviews it and puts up a **preview**. You try the preview and press **Approve** on a Kanban board. The factory merges, deploys and smoke-tests it, then takes the next card.

How a factory is organised is yours to decide. The **factory designer** shows the teams, who may do what and how a card travels, and lets you change it.

Above all factories sits the **HQ** with the **Chief Janitor**: an AI supervisor that checks every factory, unsticks stuck work and carries what one factory learned into all the others.

It is built for one person, or a small team, who wants several apps built and maintained on hardware they control, with a Claude subscription instead of a hosted agent platform.

```bash
git clone https://github.com/dowitsch/lactory && cd lactory
./lactory up        # builds the image, starts the HQ → http://127.0.0.1:4300
./lactory token     # log Claude Code in once (a 1-year token, right for 24/7 work)
```

Then open the HQ, click **New factory**, and give it a name and a sentence about the app.

---

## What it looks like

The screenshots show a demo factory called *Plant Diary* with sample cards. No agents were running when they were taken. The HQ and the console share one dark graphite theme and their own bundled font.

**The HQ** lists every factory and opens each one's console in place. A red dot means a factory needs you. Here the Builder has finished one card and asks before it adds a dependency for the next.

![The HQ with the Plant Diary factory open](docs/assets/screenshots/hq-with-factory.png)

**The Product chat** is where a wish becomes a card. You answer a question or two; the agent writes the spec.

![Product chat turning a request into a card](docs/assets/screenshots/product-chat.png)

**The board** is where work moves from idea to live. The **Waiting** column is yours.

![Kanban board with cards in backlog, building, waiting and done](docs/assets/screenshots/board.png)

**Reviewing a card:** open the preview, then approve it or send feedback. The panel shows the stages the card went through and the team's note on what to try.

![Card panel with Approve and ship, Preview and the card's stages](docs/assets/screenshots/card-review.png)

**The Factory page** is the designer. It shows your teams, the files they share and who may do what. **Watch** shows what happens now; **Edit** lets you change teams, agents, models and rights.

| Watch | Edit |
|---|---|
| ![Factory map in Watch mode](docs/assets/screenshots/factory-watch.png) | ![Factory map in Edit mode with teams and agents](docs/assets/screenshots/factory-edit.png) |

**Pulse** answers four questions with numbers: how fast wishes go live, what a shipped card costs, whether shipped work keeps working, and where the money goes.

![Pulse page with throughput, cost and crew activity](docs/assets/screenshots/pulse.png)

**Settings** holds the two big switches: **Full send** takes you out of the loop, **Avenger mode** cuts the factory down to a small senior team when your Claude usage limit is close.

![Settings with Full send, Avenger mode, notifications and voice](docs/assets/screenshots/settings.png)

More screens, including the phone layout, are in [docs/features.md](docs/features.md).

---

## What can it do?

### Build software without you in the loop

- **Product chat.** Describe a feature as you would to a colleague. The Product agent asks what it needs to, writes a spec with acceptance criteria and puts cards on the board.
- **A full team per app.** 18 agents: product owner, requirements engineer, architect, senior and junior Laravel and Vue engineers, UI designer, test engineer, code reviewer, security auditor, quality auditor, browser QA, UX critic, UX QA, DevOps engineer, release manager and retro coach.
- **A lean pipeline.** Small cards and bugs go to one builder and one review. Medium and large cards get a short plan first. A plan check enforces the limits (at most 4 slices for a medium card, 8 for a large one); a card that does not fit is cut into a smaller first version.
- **Test-first builds with a hard gate.** A card cannot leave the team until `make ci` is green: lint, static analysis, Pest tests, a clock-shifted run, a real-Redis run, the asset build and a page smoke test.
- **Used once before you see it.** For a card with a screen, a QA agent opens the result at phone and tablet size and does what the card is for, start to end.
- **Previews.** Every finished card gets its own running copy of the app, built from its branch, with a link on the card.
- **One-click shipping.** Approve merges the card, runs the tests on the merged result, deploys if you configured production and smoke-tests the live site. A failure sends the card back with the log. A migration that removes data does not go live without a fresh production backup.
- **Merge trains.** Cards that build on each other ship together, in order.
- **Full send.** One switch removes you from the loop: finished cards ship without waiting.
- **Quick dev.** A separate lane for small direct changes that skip the ceremony and go straight to the shipper.
- **UX loop.** An optional lane that keeps simplifying and polishing the interface on its own branch.

### Stay in control

- **Gates.** New dependencies, destructive actions and changes to the agents themselves stop and ask you.
- **Guard rails in code.** Hooks deny force pushes, production commands and edits to generated code; they ask before deploys, history rewrites and database wipes. An agent cannot finish its turn while code has changed since the last green CI run.
- **Design your factory.** Add teams, pick models, decide who may message whom and who may read or write which file. From your first save on, those rules are enforced. Every change has an Undo.
- **Usage limits are anticipated.** Every session reports your account's real 5-hour and weekly Claude usage. Before a limit is reached, optional work waits first, then new cards on the extra lanes, and only right before the limit everything.
- **Avenger mode.** One switch for a tight budget: only a small senior team (one expert per role, on Opus) keeps working. Every other lane pauses, and is debriefed when you switch back. See [docs/avengers.md](docs/avengers.md).
- **A model wall.** Factories run on Opus, Sonnet and Haiku only. Whatever a card, a design or a prompt asks for, another model does not start.
- **Costs in view.** Tokens and dollars per lane, per agent and per shipped card.
- **Phone-friendly.** The console works on a phone, with browser notifications and optional voice replies.

### Run many factories

- **One HQ, many apps.** Each factory runs in its own container with its own port block. The HQ shows all of them and proxies their consoles.
- **Chief Janitor.** On a schedule and whenever you write to it, it checks every factory, briefs their janitors, promotes useful rules into the shared kit and reports with numbers. Cost per shipped card is one of its goals.
- **Directions.** Give a goal for all factories, such as "ship every open card tonight". The HQ measures progress on the boards every minute and wakes the Chief when it stalls.
- **Kit sync.** Improvements to the shared kit reach every factory through a 3-way merge that keeps each factory's own edits.
- **Host governor.** The HQ watches load, swap, disk space and inodes. It can cap named background containers while factories work, and wakes the Chief when the disk is 90 % full.

### Use more machines

- **Workers.** Another Mac or Linux box can take the heavy CI steps. It connects out to the HQ, so there is nothing to open on your router. If it goes away, the step runs locally.
- **Support lane (Bob).** Optional and off by default: a read-only agent that answers your app's users and hands real bugs to the team.

Every feature is described in [docs/features.md](docs/features.md).

### Where the designer is going

The designer in this repository arranges built-in teams. Its successor, **the framework**, has no built-in roles at all: you draw stations, handovers and paths, and what is not in the design cannot happen.

| | Designer in the kit (what `lactory new` installs) | The framework |
|---|---|---|
| Building blocks | Teams, shared files, connections, board rights | Stations, handovers, paths, starters, shared notes |
| Roles | Eight built-in teams plus your own | None built in, except the Janitor |
| Who moves a card | The lanes, by commands the design allows | Only the console, along a path, after the handover checks pass |
| Status | In this repository, tested | Specified in [docs/designer.md](docs/designer.md) and running one of the author's factories. Its engine is not in this repository yet |

The HQ and the Chief already understand factories that run on the framework: they show on the overview, and `lactory sync` leaves them alone.

---

## How it works

```mermaid
flowchart LR
  you([You]) -->|describe a feature| product[Product chat]
  product -->|card with spec| board[(Kanban board)]
  board --> foreman[Foreman]
  foreman --> build[Architect and engineers<br/>build test-first]
  build --> ci{make ci green?}
  ci -->|no| build
  ci -->|yes| review[Review and a usage check]
  review --> preview[Preview]
  preview --> you2([You: try it])
  you2 -->|feedback| build
  you2 -->|Approve| ship[Shipper: merge, test,<br/>backup check, deploy, smoke test]
  ship --> live([Live])
```

Three layers run this:

```mermaid
flowchart TB
  browser([Your browser]) --> hq
  subgraph host[Your server or Mac]
    hq[HQ container af-hq<br/>overview, Chief Janitor, workers]
    hq -->|proxies /p/slug/| c1[Factory container af-shop<br/>console + Claude Code lanes]
    hq --> c2[Factory container af-blog]
    c1 -->|Docker socket| s1[Dev stack, previews,<br/>production of shop]
    c2 -->|Docker socket| s2[Dev stack, previews,<br/>production of blog]
  end
  worker[Worker on another machine] -->|HTTPS, outbound only| hq
```

- **One image** runs the HQ and every factory console. It holds Node, git, make, jq, the Docker CLI and Claude Code.
- **Each factory is a container** named `af-<slug>`. Its agents run inside it and start the app's dev stack, previews and production as sibling containers.
- **Your files stay plain files** in `~/factories/<slug>/`: a normal git repository.
- **Nothing else to install.** No database for Lactory itself, no systemd units, no cron jobs. State is JSON files.

The full picture is in [docs/architecture.md](docs/architecture.md).

---

## Technology stack

| Area | What |
|---|---|
| **Lactory itself** | Node.js 22+ with zero npm dependencies, bash, plain HTML/CSS/JS in the browser, IBM Plex fonts bundled |
| **Agents** | Claude Code, run headless (`claude -p`) with hooks and subagents; models Opus, Sonnet and Haiku |
| **Runtime** | Docker Engine and Compose v2; one image based on `node:22-trixie-slim` |
| **State** | JSON and JSONL files in `~/.lactory` and in each factory's `factory/state/` |
| **Apps it builds** | Laravel 13, PHP 8.4, Inertia v3, Vue 3 + TypeScript, Tailwind v4, Fortify, Wayfinder, Pest, Laravel Boost |
| **App services** | PostgreSQL 17, Redis 7, Mailpit, Vite |
| **Optional integrations** | ElevenLabs (voice), a reverse proxy such as Caddy, Cloudflare Access, MCP servers you add |
| **CI for this repo** | GitHub Actions: tests on Linux and macOS, image build, worker end-to-end test |

---

## Prerequisites

**Required**

- **Linux** (a homelab box or VPS) or **macOS**. Windows is not supported as a host.
- **Docker Engine with Compose v2.** On Linux your user must be in the `docker` group. On macOS: Docker Desktop, or Colima.
- **A Claude subscription** (Max recommended) or Anthropic API credits. A busy factory uses a lot of tokens.
- **git**, to clone this repository.

**Recommended**

- 4+ CPU cores and 8 GB RAM for one or two busy factories; 20 GB of free disk.

**Optional**

- A domain and a reverse proxy, for production sites and preview URLs.
- A second machine with Node 22+, git and Docker, to use as a [worker](docs/workers.md).
- An ElevenLabs API key, for voice replies.
- Node 22+ on the host, only if you want to run the tests or develop Lactory.

Do not run it as root: agents get the rights of the user who starts it.

---

## Quick start

### On a server (recommended for day-and-night work)

```bash
# 1. Clone
git clone https://github.com/dowitsch/lactory ~/lactory
cd ~/lactory

# 2. Build the image and start the HQ (about 2 minutes the first time)
./lactory up

# 3. Log Claude Code in, once
./lactory token     # 1-year token, best for unattended work
# or: ./lactory login   (browser login; expires after a few weeks)

# 4. Optional: put `lactory` on your PATH
./lactory install
```

Open http://127.0.0.1:4300. For a remote server, tunnel it first:

```bash
ssh -L 4300:127.0.0.1:4300 you@server
```

Create your first factory in the HQ with **New factory**, or from the shell:

```bash
./lactory new "Plant Diary" --pitch "Track watering and photos of our house plants, used on phones"
```

Setup takes several minutes, longer the first time because Docker downloads images. Then the factory has a fresh Laravel + Vue app, the agent kit on top, a running dev stack and a baseline `make ci` run. Open it, go to the **Product** chat and describe your first feature.

There are no dependencies to install and no migrations to run for Lactory itself. `./lactory up` is idempotent: run it again after a reboot or an update.

### On your own computer

For trying it out on a Mac or Linux machine:

```bash
git clone https://github.com/dowitsch/lactory && bash lactory/install.sh
```

It installs into `~/LactoryHome`, opens Claude Code's sign-in and then http://localhost:4300. Preview and Live both run on `localhost` and are closed to your network. Work pauses while the computer sleeps. You need read access to the repository while it is private.

The complete guide, including what each step does, is in [docs/getting-started.md](docs/getting-started.md).

---

## Configuration

Lactory needs no configuration to start: `./lactory up` derives everything from your host.

| Where | What it holds | Required? |
|---|---|---|
| Environment of `./lactory up` | `AF_HQ_PORT` (4300), `AF_HQ_BIND` (127.0.0.1), `AF_HOME`, `AF_FACTORIES`, `AF_IMAGE` | all optional |
| `~/.lactory/claude-token` | The Claude Code token, written by `./lactory token` | a token **or** a browser login (`./lactory login`) |
| `~/.lactory/chief.json` | Chief Janitor: `model`, `everyMinutes`, `enabled` | optional |
| `~/factories/<slug>/project.env` | One factory: ports, `PROD_URL`, `PROD_SSH`, `PREVIEW_DOMAIN`, `PROXY_NETWORK`, language | written by `lactory new`; production keys optional |
| `~/factories/<slug>/app/factory/config.json` | One factory's behaviour: gates, lanes, models, voice | optional |
| `~/factories/<slug>/secrets/` | Voice key, Bob token, MCP keys | optional |

Secrets never go into git: the token file is mode 600, each app's `.env` is written once, and an agent that opens it in an edit tool has to ask you first.

Every key, with defaults: [docs/configuration.md](docs/configuration.md).

---

## Project structure

```
lactory, af          host command (bash): up, down, login, token; everything else goes to the CLI in the HQ
install.sh           one-step install on your own computer
Dockerfile, compose.yaml, docker/    the image, the HQ service, the worker's runner image
bin/lactory          the CLI (Node)
lib/                 registry, ports, scaffolding, containers, kit sync, host monitor, workers
hq/                  HQ server and UI, Chief Janitor runner, playbook, guard, directives
mini/                turns a copy of an existing factory into a small one: two builders, one QA check
kit/                 what every factory gets
  .claude/           agents, hooks, commands, settings
  factory/           console server and UI, board CLI, prompts, rules, designs, tests
  scripts/           ship, deploy, preview, factory-apply and CI helpers
  Makefile, compose*.yaml, docker/   the app's dev, preview and production stacks
worker/              ./lactory worker: lend another machine's CPU
test/                tests for the HQ, CLI and workers
docs/                the documentation
```

Where to look:

- How a card moves and ships: `kit/factory/foreman.md`, `kit/scripts/ship.sh`
- What agents may not do: `kit/.claude/hooks/guard.mjs`, `hq/chief-guard.mjs`
- The console: `kit/factory/server/server.mjs` and `kit/factory/server/public/v2/`
- The HQ: `hq/server.mjs` and `hq/public/`

---

## Documentation

**Start here**

- [Getting started](docs/getting-started.md): install, first factory, first feature
- [Features](docs/features.md): everything it can do, with screenshots

**How it is built**

- [Architecture](docs/architecture.md): layers, containers, data flows
- [Factory console](docs/components/factory-console.md): the per-factory server, lanes and UI
- [Agent team](docs/components/agent-team.md): the agents, lanes and playbooks
- [Ship pipeline](docs/components/ship-pipeline.md): CI, previews, merge trains, deploys
- [Factory designer](docs/components/factory-designer.md): teams, rights and moves
- [The framework](docs/designer.md): the designer's successor, stations and paths instead of fixed roles
- [Avenger mode](docs/avengers.md): the budget mode
- [Chief Janitor](docs/chief-janitor.md) · [Workers](docs/workers.md) · [Bob](docs/bob.md)
- [Data and state](docs/data-and-state.md): every file Lactory keeps

**Reference**

- [CLI](docs/cli.md) · [HTTP API](docs/api.md) · [Configuration](docs/configuration.md)

**Running it**

- [Production, previews and exposing the HQ](docs/production.md)
- [Upgrading](docs/upgrading.md)
- [Security](docs/security.md)
- [Troubleshooting](docs/troubleshooting.md)

**Working on Lactory**

- [Development and testing](docs/development.md)

The full index is [docs/README.md](docs/README.md).

---

## Development

Lactory has no build step and no npm dependencies.

```bash
npm test                  # HQ, CLI and worker tests, then the kit's console tests (380 tests, no network, no Docker)
npm run lint:sh           # bash -n on the shell scripts (not the ones in mini/)
bash test/worker-e2e.sh   # a real HQ, worker and job round trip (needs Docker)

# An HQ against scratch state, without Docker:
AF_HOME=/tmp/af AF_HQ_PORT=4399 node hq/server.mjs
```

There is no formatter or linter configuration for JavaScript in this repository; CI runs `node --check` on every file. On macOS one test (`test/chief-run-end.test.mjs`) currently fails, because it relies on a Linux-only `ps` field. `npm test` then stops before the kit's tests; run those with `cd kit/factory && node --test 'test/*.test.mjs'`.

Changes to `kit/` reach running factories through `lactory sync`, not through the image. See [docs/development.md](docs/development.md) for conventions and how to add to each part.

---

## Status and license

Version 0.1.0. It runs the author's own factories and changes daily; many rules in it come from measured incidents there. It was called *agent-factory* before, and the `af` command and `~/.agent-factory` state folder still work. macOS support is recent: see the [open points](docs/troubleshooting.md#macos). The framework is the direction for new factories, but `lactory new` still installs the kit.

MIT licensed ([LICENSE](LICENSE)). Not affiliated with Anthropic or Laravel.
