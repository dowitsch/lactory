# Data and state

Lactory has no database of its own. All of its state is files: JSON for current state, JSONL (one JSON object per line) for logs. The apps it builds use PostgreSQL and Redis; those belong to each app.

This page lists every place Lactory writes to, and what to back up.

## Overview

```mermaid
flowchart LR
  subgraph home[Your home directory]
    af[~/.lactory<br/>HQ state]
    fac[~/factories/slug<br/>one folder per factory]
    cl[~/.claude<br/>Claude Code login and transcripts]
  end
  subgraph docker[Docker volumes]
    dev[(slug: dev PostgreSQL, Redis)]
    pv[(slug-pv-card: preview databases)]
    prod[(slug-prod: production PostgreSQL,<br/>Redis, storage)]
  end
  fac --> dev
  fac --> pv
  fac --> prod
```

## The HQ: `~/.lactory`

`AF_HOME` changes the location. Machines set up before the rename keep using `~/.agent-factory`.

| Path | Format | Content |
|---|---|---|
| `projects.json` | JSON | The registry: one entry per factory (slug, title, kind, slot, home, ports, status, kit commit) |
| `claude-token` | text | The Claude Code token |
| `hq.json`, `chief.json` | JSON | Settings, see [configuration](configuration.md) |
| `host.json` | JSON | The current host pressure, rewritten every 30 s; factories read it |
| `chief-inbox.jsonl` | JSONL | Messages from factory janitors to the Chief |
| `logs/new-<slug>.log`, `.json` | text, JSON | The setup log of `lactory new`, and the request for *Try again* |
| `designs/` | JSON | Factory designs you saved |
| `usage-limit.jsonl` | JSONL | The account's 5-hour and weekly Claude usage, appended by every session on the host |
| `library/skills/<name>/<version>/` | folders | The skill library of factories on the newer engine; a saved version never changes |
| `archive/<slug>-<date>/` | git bundle, files | A factory saved by `mini/cutover.sh` before it was replaced |
| `chief/session.json` | JSON | The Chief's session id, last run, cost, inbox offset |
| `chief/events.jsonl` | JSONL | The Chief's chat, tool lines and reports; trimmed to the last 2000 |
| `chief/kit-tree/` | git worktree | Where the Chief edits the kit |
| `chief/changes.md` | Markdown | A log of every kit change the Chief published |
| `chief/directives.json` | JSON | Directives with scope, progress and status |
| `chief/directive-steps.jsonl` | JSONL | Every step logged for a directive |
| `chief/focus.json` | JSON | The Chief's priority list |
| `chief/goals.json`, `chief/host.json` | JSON | Flow goals and governor settings |
| `chief/host-actions.jsonl` | JSONL | CPU caps the governor set and released |
| `workers/workers.json`, `pairing.json` | JSON | Paired workers (tokens hashed) and open pairing keys |
| `workers/submit.key` | text | The key factories use to queue jobs |
| `workers/jobs.jsonl`, `jobs/*.log` | JSONL, text | Job history and logs |
| `workers/messages.jsonl`, `patches/` | JSONL, patch files | Conversations with workers and code changes they proposed |
| `workers/git/<factory>.git` | bare git | Job snapshots the workers fetch |
| `workers/status.json`, `capacity.jsonl`, `probes.jsonl`, `local.jsonl` | JSON, JSONL | Pool status, capacity tuning, load tests, steps run locally |

Writes that two processes share go through a temporary file and a rename, or a lock directory (`hq/directives.mjs`).

## A factory: `~/factories/<slug>`

| Path | In git | Content |
|---|---|---|
| `project.env` | no | Identity, ports, targets |
| `secrets/` | no | Voice key, Bob token, MCP keys |
| `app/` | yes | The team's tree: the Laravel app plus the kit |
| `console/`, `janitor/`, `ship/`, `quick/`, `lane-*/`, `bob/` | worktrees of `app/` | One per lane |
| `prod/` | no | The production checkout and backups, when production is on this host |

### In the repository

| Path | Content |
|---|---|
| `factory/kit.json` | The kit commit this factory is in sync with, and open sync conflicts |
| `factory/design.json` | The factory design, once you saved one |
| `factory/config.json` | Behaviour settings |
| `factory/vision.md`, `learnings.md`, `rules/*.md` | What the app is for, and what the factory learned |
| `factory/prompts/*.md`, `foreman.md` | Lane prompts and the foreman playbook |
| `.claude/agents/`, `hooks/`, `commands/`, `settings.json` | The agents and their guard rails |
| `docs/specs/T-x-*.md` | The spec of every card that was built |

### Runtime state: `app/factory/state/` (not in git)

> **Old kit.** This part describes factories made by `lactory new`. For the newer kind, see [the engine's files](engine.md#files).

| Path | Content |
|---|---|
| `events.jsonl` | Every event: tool calls, chat, card moves, CI results, deploys. The console's timeline and the janitor's evidence |
| `board.json` | The cards: id, title, size, status, branch, preview, train, notes, feedback |
| `gates.json` | Open and closed gates |
| `session.json` | The current stage per lane and the improvement cycle |
| `fullsend.json` | Whether full send is on, and since when |
| `runner*.json` | Each lane's Claude session id and queue |
| `design-active.json`, `design-move.json` | The design the console runs, and a move in progress |
| `teams.json` | When your own teams last ran and what they saw |
| `shared/` | Shared files of the design, handover notes, `avenger-report.md` and the loop briefs `loop-<lane>.md` |
| `specs/` | Spec drafts from Product |
| `context/` | Files you dropped into a chat |
| `previews/<card>/` | Each preview's source, environment, build log and URL |
| `ship-*.log`, `reload.log` | Ship logs and console restart logs |
| `janitor.json`, `janitor-notes.md`, `janitor-ledger.json`, `health.jsonl` | The janitor's schedule, memory, incidents and tunings, health probes |
| `bob/tickets.json` | Support tickets |
| `ux.json`, `voice/`, `usage-offsets.json`, `dep-allow.json` | UX loop switch, voice cache and budget, token counting offsets, cleared packages |
| `drain` | A marker: the console is about to restart, no new cards start |

Writes to `board.json` and other shared files go through `withLock` in `kit/factory/lib/store.mjs`.

### The card record

A card in `board.json` looks like this in essence:

```json
{
  "id": "T-003",
  "title": "Watering reminders by e-mail",
  "size": "M",
  "why": "Nobody remembers the fern",
  "status": "waiting",
  "branch": "feat/T-003",
  "preview": "http://localhost:10257",
  "lane": "A",
  "notes": [{ "at": "…", "by": "foreman", "text": "Reminders are sent at 08:00 …" }],
  "feedback": [],
  "updated": "…"
}
```

Other fields appear when used: `spec`, `train` and `after` (merge trains), `base`, `model`, `manualApprove`, `uxOrder`, `bob`.

## The apps' databases

| Stack | Compose project | Data |
|---|---|---|
| Dev | `<slug>` | PostgreSQL 17 and Redis in named volumes |
| Preview | `<slug>-pv-<card>` | Its own PostgreSQL, seeded, removed with the preview |
| Production | `<slug>-prod` | PostgreSQL, Redis and uploaded files in named volumes |

Tests run on SQLite in memory, and once per CI run against PostgreSQL (`smoke-built`) and a real Redis (`test-redis`).

Schema changes are ordinary Laravel migrations in each app, written by the team and run by `make migrate`, by each preview and by each deploy.

## On a worker: `~/.lactory-worker`

| Path | Content |
|---|---|
| `config.json` | HQ address, token, lending rules; mode 600 |
| `repos/`, `work/` | Fetched snapshots and warm working trees with `vendor` and `node_modules` |
| `stamps/`, `jobs.jsonl` | What is already built, and job history |

## What to back up

| Priority | What | Why |
|---|---|---|
| 1 | Production databases and uploads | Your users' data. `make prod-backup` writes a dump and an archive to `<PROD_DIR>/backups` |
| 1 | `~/factories/<slug>/app` (the git repository) | Your code and its history. Agents never push; add a remote and push it yourself, or copy the folder |
| 2 | `~/factories/<slug>/project.env` and `secrets/`, each app's `.env` | Needed to bring a factory back |
| 2 | `~/.lactory/projects.json`, `claude-token`, `chief/` | The registry and the Chief's memory |
| 3 | `app/factory/state/board.json` | Open cards. Everything else in `state/` is history or can be rebuilt |

Lactory makes no scheduled backups. The only automatic one is `make prod-backup`, which the shipper runs before it deploys a migration that removes data. For everything else, set up your own.

## Removing things

- `lactory remove <slug> --yes` unregisters a factory and removes its console container. It deletes no files and no volumes.
- To delete a factory for good: stop its stacks (`make down` in `app/`, and the production stack if any), then delete `~/factories/<slug>` and its Docker volumes yourself.
- Agents are stopped from deleting factories, state folders and Docker volumes.
