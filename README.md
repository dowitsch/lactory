# 🏭 Lactory

**Self-hosted software factories for Laravel + Vue apps. You say what you want. Claude Code agents build it, check it and put it live, along a path that you draw.**

Each factory owns one app. You write a wish in a chat; it becomes a card on a board; the card travels from station to station until it is live. At a station works an agent, a script, or you. **The path is yours:** which stations there are, who works there, what they may do and what must be right before a card moves on.

Above all factories sits the **HQ** with the **Chief Janitor**, who keeps them running.

It is built for one person, or a small team, who wants several apps built on hardware they control, with a Claude subscription.

![The HQ with a factory open on its board](docs/assets/screenshots/hq-with-factory.png)

> **Read this before you install.** This README shows the factory the author runs every day. Its engine lives in that factory's repository and is **not in this one yet**. `lactory new` still creates an older kind, [the old kit](docs/components/kit-features.md), with fixed teams and other pages. The HQ, the Chief Janitor and workers are in this repository and serve both.

---

## What it looks like

The pictures show the real engine with a demo app, *Plant Diary*. Cards, chats and figures are sample data.

**Board.** The stations of your design are stops on a track. A yellow lamp shows who works right now, and on what.

![The board with the columns With you, Ideas, Build, Review, Ship and Done](docs/assets/screenshots/board.png)

**Chat.** You say what you want, the agent asks at most what it needs and puts cards on the board.

![Chat with Product, which made two cards](docs/assets/screenshots/chat.png)

**Design.** What you draw here is what runs. What isn't in the design, the factory can't do.

![The design: starts, stations and arrows](docs/assets/screenshots/design.png)

**A station.** Its job in your words, the model, how many work at once, skills, rights and what it must hand over.

![The panel of the Build station](docs/assets/screenshots/design-station.png)

**Inbox.** Only what needs you: questions, decisions, stuck cards, suggestions.

![Inbox with a question and a suggestion](docs/assets/screenshots/inbox.png)

**Numbers.** Time to live, cost per card, and whether your last design change helped.

![Numbers per station and per design version](docs/assets/screenshots/numbers.png)

Skills, the card view and the phone layout are in [docs/features.md](docs/features.md).

---

## What can it do?

**Draw your own factory**

- **Stations, arrows, handovers.** Any number of them, with forks by result, size or kind of card. Six examples to start from.
- **Checked while you draw.** The page says in plain words what is wrong and often offers to fix it. A broken design can't go live.
- **You in the path, or not.** Add a *You decide* station and nothing ships without your yes. Leave it out and checked work goes live by itself.
- **Every version kept**, with numbers before and after each change.

**Trust the result**

- **Handovers are checked by code.** Committed, no conflict, `make ci` green, not fewer tests. An agent can't move a card; only the console does.
- **Nothing ships without tested code.** This rule can't be switched off.
- **Rights per station.** Each tool call is compared with the design. Reading stations can't write.
- **Loops, time and memory have limits.** A card that goes round too often comes to you.

**Let it run**

- **The Janitor** wakes up when something is stuck, fixes the cause and sends the card on. It may suggest changes to the design, never make them.
- **Skills** from your own library or from GitHub, pinned to a version, opened only when needed.
- **Usage limits** of your Claude account are watched: fewer new cards close to the limit, none right before it.
- **Night work:** a full test run or an agent that looks for bugs, at a time you set.
- **Messages from your app's users** can start a path too.

**Run many**

- **One HQ** for all factories, with the [Chief Janitor](docs/chief-janitor.md) and [directions](docs/features.md#many-factories), goals it pursues across factories.
- **[Workers](docs/workers.md):** another Mac or Linux box takes the heavy test runs.

---

## How it works

This is the example design *Build and check*. Yours can look different.

```mermaid
flowchart LR
  you([You write]) --> product[Product<br/>makes cards]
  product -.-> ideas([Ideas])
  ideas --> build[Build × 2]
  build --> review[Review]
  review -->|ok| ship[Ship: merge, test,<br/>deploy, check]
  review -->|problems, max 2×| build
  ship -->|failed, max 2×| build
  ship --> done([Done])
```

At every arrow the console checks the handover first, then moves the card.

```mermaid
flowchart TB
  browser([Your browser]) --> hq
  subgraph host[Your server or Mac]
    hq[HQ container af-hq<br/>overview, Chief Janitor, workers]
    hq -->|proxies /p/slug/| c1[Factory container<br/>console, engine, Claude Code sessions]
    hq --> c2[Another factory]
    c1 -->|Docker socket| s1[Dev stack, previews,<br/>production of the app]
  end
  worker[Worker on another machine] -->|HTTPS, outbound only| hq
```

- **One container per factory**, one image for all. It holds Node, git, make, jq, the Docker CLI and Claude Code.
- **Each worker has its own copy of the code**, a git worktree, and its own branch per card.
- **Plain files.** The app is a normal git repository in `~/factories/<slug>/`. State is JSON. There is no database for Lactory itself.

More: [The design](docs/designer.md), [The engine](docs/engine.md), [Architecture](docs/architecture.md).

---

## Technology stack

| Area | What |
|---|---|
| **Lactory itself** | Node.js 22+ with zero npm dependencies, bash, plain HTML/CSS/JS in the browser, IBM Plex fonts bundled |
| **Agents** | Claude Code, run headless (`claude -p`); models Opus, Sonnet and Haiku |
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

Create a factory in the HQ with **New factory**, or from the shell. This makes an [old-kit](docs/components/kit-features.md) factory:

```bash
./lactory new "Plant Diary" --pitch "Track watering and photos of our house plants, used on phones"
```

Setup takes several minutes, longer the first time because Docker downloads images. Then the factory has a fresh Laravel + Vue app, the kit on top, a running dev stack and a baseline `make ci` run. Open it, go to the **Product** chat and describe your first feature.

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
| `~/factories/<slug>/design/design.json` | The design of a newer factory. Change it on the Design page | made by the page |
| `~/factories/<slug>/app/factory/config.json` | Old kit: gates, lanes, models, voice | optional |
| `~/factories/<slug>/secrets/` | Voice key, Bob token, MCP keys | optional |

Secrets never go into git: the token file is mode 600, and agents are kept away from each app's `.env` ([how, and where that ends](docs/security.md)).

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
kit/                 the old kit: what `lactory new` installs
  .claude/           agents, hooks, commands, settings
  factory/           console server and UI, board CLI, prompts, rules, designs, tests
  scripts/           ship, deploy, preview, factory-apply and CI helpers
  Makefile, compose*.yaml, docker/   the app's dev, preview and production stacks
worker/              ./lactory worker: lend another machine's CPU
test/                tests for the HQ, CLI and workers
docs/                the documentation
```

Where to look:

- The HQ: `hq/server.mjs` and `hq/public/`; what the Chief may not do: `hq/chief-guard.mjs`
- The old kit: `kit/factory/server/server.mjs`, `kit/factory/foreman.md`, `kit/scripts/ship.sh`, `kit/.claude/hooks/guard.mjs`
- The newer engine is in its factory's repository; [docs/engine.md](docs/engine.md) lists its files

---

## Documentation

| | |
|---|---|
| **The factory** | [Features](docs/features.md) · [The design](docs/designer.md) · [The engine](docs/engine.md) |
| **Install and run** | [Getting started](docs/getting-started.md) · [Production](docs/production.md) · [Upgrading](docs/upgrading.md) · [Troubleshooting](docs/troubleshooting.md) |
| **Around it** | [Architecture](docs/architecture.md) · [Chief Janitor](docs/chief-janitor.md) · [Workers](docs/workers.md) · [Security](docs/security.md) |
| **Reference** | [CLI](docs/cli.md) · [HTTP API](docs/api.md) · [Configuration](docs/configuration.md) · [Data and state](docs/data-and-state.md) |
| **The old kit** | [Features](docs/components/kit-features.md) · [Console](docs/components/factory-console.md) · [Agent team](docs/components/agent-team.md) · [Ship pipeline](docs/components/ship-pipeline.md) |
| **Working on Lactory** | [Development and testing](docs/development.md) |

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

Version 0.1.0. It runs the author's own factories and changes daily; many rules in it come from measured incidents there. It was called *agent-factory* before, and the `af` command and `~/.agent-factory` state folder still work. macOS support is recent: see the [open points](docs/troubleshooting.md#macos). New factories are meant to run on the newer engine, but `lactory new` still installs the old kit.

MIT licensed ([LICENSE](LICENSE)). Not affiliated with Anthropic or Laravel.
