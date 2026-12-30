# 🏭 Lactory

**Self-hosted AI software teams for Laravel + Vue apps. One command to start, and they keep shipping while you sleep.**

You describe a feature in a chat. A team of Claude Code agents writes the spec, plans it, builds it test-first, runs CI, reviews it for correctness and security, and puts up a **preview**. You try the preview on a Kanban board and press **Approve**. The factory merges it, deploys it and smoke-tests production. Then it takes the next card, day and night.

One server runs many factories, one per project, each in its own Docker container. Above them sits the **HQ**, with the **Chief Janitor**: an AI supervisor that checks every factory each hour, unsticks stuck lanes and carries what one factory learned into all the others.

```bash
git clone https://github.com/dowitsch/lactory && cd lactory
./lactory up        # builds the image, starts the HQ → http://127.0.0.1:4300
./lactory token     # log Claude Code in once (a 1-year token: right for 24/7 work)
```

Open the HQ, click **＋ New factory**, give it a name and one paragraph about the app. About 10 minutes later you have a running Laravel + Vue app with a team working on it.

---

## Contents

- [How it fits together](#how-it-fits-together)
- [Requirements](#requirements)
- [Start on this computer](#start-on-this-computer)
- [Quick start (server)](#quick-start-server)
- [Your first feature](#your-first-feature)
- [Design your factory](#design-your-factory)
- [Day to day](#day-to-day)
- [What you get in every factory](#what-you-get-in-every-factory)
- [The Chief Janitor](#the-chief-janitor)
- [Borrow CPU from other machines](#borrow-cpu-from-other-machines)
- [Production deploys](#production-deploys)
- [Bring an existing factory](#bring-an-existing-factory)
- [Upgrading](#upgrading)
- [Troubleshooting](#troubleshooting)
- [Security model](#security-model)
- [Development](#development)

## How it fits together

```
 you ── browser ──▶  HQ  http://127.0.0.1:4300                      container  af-hq
                     overview · factory switcher · Chief Janitor chat · ＋ New factory
                         │
           ┌─────────────┼──────────────────────────┐
           ▼             ▼                          ▼
   ┌───────────────┐ ┌───────────────┐      ┌───────────────┐
   │ af-shop       │ │ af-blog       │  …   │ af-<slug>     │   one container per factory:
   │ console :4301 │ │ console :4302 │      │               │   console + every Claude Code
   │ foreman lanes │ │ …             │      │               │   lane (foreman, product,
   │ product · ux  │ │               │      │               │   janitor, UX loop, shipper)
   │ janitor · bob │ │               │      │               │
   └──────┬────────┘ └──────┬────────┘      └───────────────┘
          │ docker socket   │
          ▼                 ▼
   dev stack shop-*   dev stack blog-*      app · pgsql · redis · queue · scheduler · mailpit · vite
   previews, ships    previews, ships       (sibling containers, ports 81xx / 52xx / 10xxx)
```

- **One image** (`Dockerfile`) runs the HQ and every factory console. It contains Node, git, make, jq, the Docker CLI and Claude Code.
- **Each factory is a container** `af-<slug>`. Its agents run inside it, and it starts the project's own dev stack, previews and production deploys as sibling containers through the Docker socket.
- **Everything restarts by itself** after a reboot (`restart: unless-stopped`). There are no systemd units and no cron jobs.
- **Your files stay plain files** in `~/factories/<slug>/`: a normal git repo you can open in your editor at any time.

## Requirements

- A **Linux** server: a homelab box or a VPS. 4+ cores and 8 GB RAM are comfortable for one or two busy factories.
- **Docker Engine** with Compose v2, and your user in the `docker` group. That's all the host needs.
- **A Claude subscription** (Max recommended) or Anthropic API credits. A busy factory uses a lot of tokens; the console shows $ per lane and per card.

macOS works for a factory on your own computer (see below); Windows is not supported as a host. You can of course use the HQ from any browser, and a Mac (or any Linux box) can **lend its CPU** to your server as a [worker](#borrow-cpu-from-other-machines).

## Start on this computer

For trying it out or building on your own Mac or Linux machine. You need Docker and a Claude subscription.

```bash
git clone https://github.com/dowitsch/lactory && bash lactory/install.sh
```

You need read access to this repository while it is private.

It installs into `~/LactoryHome`, opens Claude Code's own sign-in, then opens http://localhost:4300. Describe your app there.
**Preview** shows a proposed change, **Live** shows what you approved; both run on `localhost` and are closed to your network.
Work pauses while the computer sleeps. The rest of this README is about a server that runs day and night.

## Quick start (server)

```bash
git clone https://github.com/dowitsch/lactory ~/lactory
cd ~/lactory
./lactory up
```

`./lactory up` checks Docker, builds the `lactory` image with your user id baked in (~2 min the first time), starts the HQ container and prints its URL. Run it again any time: it is idempotent and also brings back factories that should be running.

**Log Claude Code in, once:**

```bash
./lactory token     # recommended: creates a 1-year token (claude setup-token) for unattended work
# or
./lactory login     # the normal browser login (expires after a few weeks — fine for trying it out)
```

The login lives in your `~/.claude` and the token in `~/.lactory/claude-token`. Every container shares them.

> Set up before the rename to Lactory? Your state stays in `~/.agent-factory`. Read `~/.lactory/…` in these docs as `~/.agent-factory/…`.

**Open the HQ:** http://127.0.0.1:4300. For a remote server, tunnel it with `ssh -L 4300:127.0.0.1:4300 you@server`, or put it behind your reverse proxy with authentication ([docs/production.md](docs/production.md)).

**Optional:** run `./lactory install` to put `lactory` on your PATH, so you can type `lactory list` from anywhere.

## Your first feature

1. In the HQ, click **＋ New factory**. Give it a name (*Plant Diary*) and a pitch (*Track watering and photos of our house plants, used on phones*). From the CLI: `lactory new "Plant Diary" --pitch "…"`.
2. Watch the log. About 10 minutes later the factory has:
   - a fresh app from the official Laravel installer (`laravel new --vue --pest`)
   - the agent kit installed on top, its dev stack running and a green baseline `make ci`
   - its console container `af-plant-diary` up
3. Open the factory and go to the **Product** chat. Describe what you want, as you would to a colleague. Product asks a few questions, writes a spec with acceptance criteria and puts a card on the board.
4. The **foreman** picks the card up. Architect, builders, tests, `make ci`, code review, security review and a preview all happen without you.
5. The card shows up in **waiting** with a preview link. Try it on your phone, then press **Approve** or write feedback.
6. The shipper merges, deploys (if you configured production) and smoke-tests it. Done.

Turn on **🚀 full send** in the console settings and approved-by-default cards ship without waiting for you.

## Design your factory

Open **Factory** in the console. **Watch** shows what every team does right now, **Edit** lets you change it. You see your factory as a map: teams, their agents, shared files, the board, and arrows for who may do what.

- **Change it:** click a card, or drag its dot onto another card to connect them. Nothing changes until you press **Save**; it starts when your teams are free.
- **Teams:** add your own with a leader, agents, a model, and what wakes them up (a schedule, a changed file, a card on the board).
- **Rights:** for each team, choose who it may message, give work to or send work back to, and which files it may read or write. From your first save on, these rules are enforced, not just suggested.
- **Agents:** edit them or make new ones, and keep them for your other factories.
- **History:** every change to the factory is listed, also the ones the Janitor makes on its own. Each has an **Undo**.
- **Save as:** keep a design and pick it for a new app. **Standard** and **Mini** are built in. In the terminal: `./lactory new "My App" --design mini`.

### Move to a new factory

Small changes can be saved while the factory runs. When teams would leave (you switch one off, delete it or load another saved factory), **Save** becomes **Move…** and the old factory closes properly first:

1. No new cards are started. For each open card of a leaving team you choose: finish it first, give it to another team, or put it back on the board.
2. Unfinished code goes on a branch. Leaving teams write a handover note, and the Janitor checks that nothing is lost.
3. The new factory starts, and its teams pick up the cards and the notes.

You can cancel until the new factory is being started, or press **Switch now** to skip the waiting. Your app, its database, the board and the Live site are not touched. **Undo** in the history brings the old teams back, not the work done since.

Outside tools (MCP) that need a key read it from `secrets/mcp.env` in the factory's folder, never from the design.

One limit: file rights cover the normal ways to read and write. A write from a script is noticed and put back, but a script that hides which file it reads can't be stopped, so don't use this to keep secrets from an agent.

## Day to day

| You want to… | Do |
|---|---|
| see every factory at a glance | the HQ overview (a red dot means it needs you: a gate, a permission or a preview) |
| switch factory | the rail on the left, keys `1`…`9`, `0` = overview, `c` = Chief |
| try a preview | card on the board → preview link → Approve or give feedback |
| tell a lane something | the console chat, or `lactory tell <slug> foreman "…"` |
| ask the Chief | the HQ's Chief chat, or `lactory chief "…"` |
| see what a factory is doing | `lactory status <slug>` · `lactory logs <slug> --follow` |
| pause a project | `lactory stop <slug>` (code, database and board stay; `lactory start <slug>` resumes) |
| stop everything | `./lactory stop-all` |

**All commands:**

```
./lactory up | down | login | token | install | shell | logs [slug] | migrate     (host side: HQ + setup)
lactory new "Name" [--pitch "…"] [--prod-url URL] [--prod-ssh user@host] [--preview-domain D]
lactory list | status [slug] [--json]
lactory start | stop | restart <slug> | --all          lactory recreate <slug> --yes
lactory logs <slug> [--follow]                         lactory tell <slug> <lane> "text"
lactory chief "text"                                   lactory sync <slug…> | --all [--dry-run]
lactory link <slug> --url URL                          lactory adopt <slug> --cwd DIR --port N …
lactory remove <slug> --yes                            lactory doctor
```

## What you get in every factory

- **A real app:** Laravel 13, Inertia v3, Vue 3 + TypeScript, Tailwind v4, Fortify auth, Wayfinder, Pest and Laravel Boost (MCP + guidelines). It runs in Docker with PostgreSQL 17, Redis, a queue worker, a scheduler, Mailpit and Vite.
- **An 18-agent team** in `.claude/agents`:
  - planning: product-owner, requirements-engineer, architect, release-manager
  - building: senior and junior Laravel and Vue engineers, ui-designer, test-engineer
  - reviewing: code-reviewer, security-auditor, quality-auditor, browser-qa
  - UX loop: ux-critic, ux-qa
  - other: devops-engineer, retro-coach
- **The console:** a zero-dependency Node server. It has:
  - a Kanban board and the lanes: Foreman (builds cards), Product (your chat), Quick (small fixes), Janitor (hourly upkeep), the UX loop and an optional Bob (user support)
  - gates, previews, push notifications, voice and full-send mode
- **Guard rails that are code, not wishes:**
  - A PreToolUse hook blocks production access, `.env` edits, force pushes and destructive git.
  - A Stop hook refuses "done" until `make ci` is green.
  - Only approved cards ship.
- **A janitor per factory.** Every hour it checks health, cost per card and stuck lanes. It fixes the factory itself (prompts, scripts, hooks, make targets) and writes a short report with numbers.
- **Hard-won rules:** `factory/learnings.md` and `factory/rules/*.md`. They come from several hundred cards shipped by the factory this kit grew out of. Examples: Pest on SQLite vs PostgreSQL in production, SSR in tests, Wayfinder route-name traps, merge trains, ship-only test failures.

## The Chief Janitor

The Chief Janitor is a long-running Claude Code session inside the HQ container. It runs every hour and whenever you write to it. Each run it:

1. **Checks** every factory: is it working on the right thing? Is a lane stuck, looping or waiting for something that doesn't need you?
2. **Briefs** each factory's janitor with what it found.
3. **Spreads learnings.** A rule one factory learned the hard way goes into `kit/`, and `lactory sync` carries it to every factory.
4. **Improves the kit:** prompts, console fixes, make targets. The tests must pass before a change lands.
5. **Reports** Keep / Problem / Try with numbers.

Its limits are enforced by `hq/chief-guard.mjs`, not by prompt wording. It never touches production or `.env` files, never pushes, never deletes factories or data, and never edits a factory's application code (it files a card instead). With no factories, it doesn't run, so it costs nothing. Settings: `~/.lactory/chief.json` (`{"model": "opus", "everyMinutes": 60, "enabled": true}`). More in [docs/chief-janitor.md](docs/chief-janitor.md).

## Borrow CPU from other machines

A small server gets slow when three lanes run PHPStan and Pest at once. Your laptop or desktop can take that work:

```bash
# on the other machine (macOS or Linux, with Docker, git and Node 22+)
git clone https://github.com/dowitsch/lactory && cd lactory
./lactory worker          # → http://127.0.0.1:4400: paste your HQ's URL + a pairing key (HQ → 🤝 Workers → ＋ Add worker)
```

The worker connects **out** to your HQ over HTTPS. There's nothing to open on your router, and it works from anywhere. `make ci`
sends lint, types and tests there and streams the log back. When the machine goes away (Ctrl+C, lid closed, unplugged, Wi-Fi
gone), the factory runs the step locally again, within a second or within a lease (~45 s). It never waits for a machine that
is gone. The HQ tracks each worker: jobs, minutes, failures, remote vs host speed. It reports problems to the Chief Janitor,
which can talk to the worker's own agent and fix the worker code. Details: [docs/workers.md](docs/workers.md).

## Production deploys

Production is optional. Leave `PROD_URL` empty and an approved card is simply merged to `main`. To deploy, set it when you create the project:

```bash
lactory new "Plant Diary" --prod-url https://plants.example.com                    # production on this host
lactory new "Plant Diary" --prod-url https://plants.example.com --prod-ssh me@box   # or on another server over ssh
```

The ship pipeline builds the production image, runs migrations, health-checks `/up` and runs a smoke test. Previews run on deterministic local ports, or on `https://<card>.<PREVIEW_DOMAIN>` behind a wildcard reverse proxy. See [docs/production.md](docs/production.md).

## Bring an existing factory

Do you already run a factory of this kind (for example under systemd)? The HQ can take it over without rebuilding it:

```bash
lactory adopt myapp --cwd ~/myapp-console --root ~/myapp-dev --port 4321 \
  --url https://factory.example.com/ --prod-dir ~/myapp-prod    # registers it; the Chief may never touch --prod-dir
./lactory migrate myapp myapp-console.service                         # switch now, or:
./lactory migrate myapp myapp-console.service --when-idle ~/myapp-dev # switch when no agent is working
```

`migrate`:

1. stops and disables the systemd unit
2. starts container `af-myapp` with the same directories, port and environment
3. waits until the console answers from inside the container

If it doesn't answer within 90 s, it removes the container and starts the systemd unit again. Your files never move.

To only *watch* a factory that runs somewhere else: `lactory link <slug> --url <its console URL>`.

## Upgrading

```bash
git pull && ./lactory up        # new image + HQ
lactory sync --all              # kit changes into every factory, 3-way, through each factory's own janitor
```

Running factory containers keep their image until `lactory recreate <slug> --yes`. See [docs/upgrading.md](docs/upgrading.md).

## Troubleshooting

| Symptom | Fix |
|---|---|
| `cannot talk to Docker` | `sudo usermod -aG docker $USER`, then log out and in again |
| agents stop with an auth error after a few weeks | browser logins expire. Run `./lactory token` once, then `lactory restart --all` |
| a factory shows "console down" | `lactory logs <slug>`, then `lactory start <slug>` |
| a port is already in use | every factory owns a fixed port block (slot n: console 430n, app 810n, …); check `ss -ltnp` for the squatter |
| Docker installed as a snap | works. Bind mounts must stay under your home, which is how lactory is laid out |
| something is odd and you want a shell | `./lactory shell` (HQ) or `docker exec -it af-<slug> bash` (a factory) |

`lactory doctor`, run inside the HQ, checks Docker, the tools, the Claude login and the HQ itself.

## Security model

- **Agents have your user's rights on this server.** Each container has your home mounted (same path as on the host) and the Docker socket. The socket alone is equivalent to root on the host. The guard hooks are the safety net: read `kit/.claude/hooks/guard.mjs` before you rely on it. If the box hosts anything precious, run lactory under a dedicated Linux user.
- **Bind addresses:** the HQ and the consoles listen on `127.0.0.1` only. Don't expose them without authentication in front: the HQ can start Claude sessions and approve deploys.
- **Secrets:**
  - App secrets live in each project's `.env`, which agents are blocked from editing.
  - The Claude token is stored in `~/.lactory/claude-token` (mode 600).
- **Workers** run your factory's tests on another machine. Pair only machines you own. The pairing key works once, revoking in the HQ cuts a worker off at once, and workers can only read job snapshots and the lactory code. Only factories on the HQ's host (holding `~/.lactory/workers/submit.key`) can queue jobs. The worker routes (`/worker/…`) need a worker token, but put your proxy's login in front of the rest of the HQ ([docs/workers.md](docs/workers.md#security)).
- **Costs are real.** The console and the HQ show $ per lane and the janitors report $ per card. Start with one factory.

## Development

```bash
npm test          # HQ + CLI tests and the kit's console selftests (~300 tests, no network, no docker)
npm run lint:sh   # bash -n on every script
bash test/worker-e2e.sh   # a real HQ + worker + job round trip on this machine (needs Docker)
AF_HOME=/tmp/af AF_HQ_PORT=4399 node hq/server.mjs   # an HQ against a scratch registry
```

Layout:

```
lactory              host command (bash): up/down/login/token, everything else → the CLI in the HQ
Dockerfile, compose.yaml, docker/   the image and the HQ service
bin/lactory          the CLI (node, zero dependencies)
lib/                 registry, ports, scaffold (lactory new), runtime (containers), sync, summaries
hq/                  HQ server + UI, Chief Janitor runner, playbook and guard, migrate-systemd.sh
kit/                 what every factory gets: agents, console, hooks, scripts, Makefile, compose files, rules
worker/              ./lactory worker: lend another machine's CPU (worker + its page); docker/runner.Dockerfile
docs/                architecture, Chief Janitor, workers, production, upgrading, Bob
```

MIT licensed. Not affiliated with Anthropic or Laravel.
