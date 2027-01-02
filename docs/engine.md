# The engine

How a factory runs its [design](designer.md): the technical reference for the newer kind of factory.

> The code is in the repository of the factory that runs on it, below `factory/`, not in this one. Paths on this page are relative to that repository. This page was checked against its commit `2f5c5a81` (2027-01-02), where its 101 tests pass. For factories made by `lactory new`, see [the old kit's console](components/factory-console.md).

## Overview

One Node process per factory, no npm dependencies. It serves the page, runs the design and starts every Claude Code session.

```mermaid
flowchart LR
  you([You]) --> page[Page /v2/]
  page -->|POST /api/...| server[server.mjs]
  server -->|live state| page
  server --> engine[engine.mjs<br/>moves, checks, clock]
  design[(design.json)] --> engine
  engine --> session[claude -p<br/>one per piece of work]
  session -->|each tool call| gate[gate.mjs hook]
  session -->|finish, note, ask| mcp[line-mcp.mjs]
  mcp -->|POST /api/session| engine
  engine --> script[ship.sh,<br/>nightly-tests.sh]
```

| File | Job |
|---|---|
| `factory/server/server.mjs` | HTTP, live updates |
| `factory/server/engine.mjs` | who works on what, handover checks, every move, chats, Janitor wake-ups |
| `factory/server/session.mjs` | one headless Claude Code session |
| `factory/server/prompts.mjs` | the texts and tools a session gets, made from the design |
| `factory/server/design-file.mjs` | loads, saves and versions the design |
| `factory/lib/design.mjs` | the rules of a design; the page runs the same file |
| `factory/lib/gate-rules.mjs`, `factory/runner/gate.mjs` | decides every tool call |
| `factory/runner/line-mcp.mjs` | the session's tools to talk to the console |
| `factory/lib/skills.mjs`, `skill-source.mjs` | the skill library, skills from GitHub |
| `factory/lib/usage-limit.mjs` | the account's 5-hour and weekly use |
| `factory/bin/health.mjs` | health check every 10 minutes; written for the host it runs on |
| `factory/janitor.md` | the Janitor's instructions |

## A card's life

```mermaid
sequenceDiagram
  participant E as Engine
  participant A as Agent
  participant S as Ship script
  E->>E: top card, free station, not blocked, not paused
  E->>A: fresh session, own git worktree, branch feat/T-x
  A->>E: finish(result, summary, deliveries)
  E->>E: check the handover, make ci
  E-->>A: not accepted: reasons (up to "tries" times)
  A->>E: finish again
  E->>A: accepted, session ends
  E->>E: move along the arrow for that result
  E->>S: ship
  S-->>E: done, or failed with the log
```

- The engine looks for work every 2 seconds, and from the last station back to the first. Cards close to done go first.
- A card is at exactly one station. A session working on a card that is somewhere else is stopped.
- Each worker has its own worktree, `lanes/<station>-<n>`. Writing stations work on `feat/T-x`, rebased onto `main` at the start. Reading stations get the handed-over commit checked out.
- Unfinished changes are never thrown away at a writing station: they are committed to the branch, or to a `rescue/…` branch.
- A commit that was green once is not tested again at a handover.
- If the ship script fails because of the card (conflict, red tests), the card follows the `failed` arrow. If something else is broken, it goes to you and the Janitor is woken.

## Sessions

Every session is started with a fixed set of options, so nothing from the host leaks in:

- `--setting-sources ''`: no personal or project settings,
- `--strict-mcp-config`: only the console's own tools,
- `--tools`: only those of the station; there are no subagents,
- `--plugin-dir`: a folder that holds exactly the pinned skills,
- `--model`, and a list of allowed models: Opus, Sonnet, Haiku.

The start report of Claude Code is compared with the design. Any difference ends the session and stops the station until you press **Try again** or save a new design.

| Situation | What happens |
|---|---|
| The agent stops without handing over | It is reminded; after the third reminder the result is `failed` |
| The process dies | It is resumed up to 4 times, then the card goes to you |
| The usage limit is reached | The session waits for the reset and continues |
| 35 minutes without a sign of life | The Janitor is woken |
| Time limit reached | The agent is told to hand over; 25 minutes later `failed` |
| The console restarts | Running work resumes with the same session |

### Tools of a session

| Tool | Who has it |
|---|---|
| `finish` | every station; its fields are the station's deliveries |
| `board`, `card` | everyone |
| `note` | stations that work on a card |
| `ask` | stations that may ask you |
| `read_shared`, `write_shared` | as the shared notes say |
| `make_cards`, `tell_card` | chats, as *Talks to you* says |
| `factory`, `retry`, `restart_work`, `suggest_change`, `tell_chief` | the Janitor |

## When does new work start?

| State | Running work | Next station of a card | New cards | Timers |
|---|---|---|---|---|
| Normal | yes | yes | yes | yes |
| Paused | yes | yes | no | no |
| Usage level *brake*, or host pressure *critical* | yes | yes | one at a time | yes |
| Usage level *stop*, hold, or a drain file younger than 20 minutes | yes | no | no | no |
| The design has a red point or was changed outside | yes | no | no | no |

*Brake* starts at 75 % of the 5-hour window if it would fill up before the reset, or when weekly use is 20 points ahead of an even pace. *Stop* is 95 % of the 5-hour window or 97 % of the week.

## HTTP API

On the factory's own port, and through the HQ at `/p/<slug>/`. Every `POST` of the page needs the header `x-factory-ui: 1`.

| Read | Returns |
|---|---|
| `GET /api/state` | everything the page shows; `"line": 1` marks this kind of factory |
| `GET /api/events` | the same as a live stream (server-sent events) |
| `GET /api/design[?version=n]` | design, problems, history, examples |
| `GET /api/card?id=T-1`, `/api/work?id=W-1` | one card; the log of one step |
| `GET /api/chat?id=<station>` | a chat with its steps |
| `GET /api/numbers[?days=14]`, `/api/search?q=` | figures; card search |
| `GET /api/skills`, `/api/skill?ref=name@1` | library; one skill |
| `GET /api/context`, `/api/file?name=` | attached files; one picture |

| Act | Body |
|---|---|
| `POST /api/card` | `title`, `why`, `size`, `top`, `spec`, `start` |
| `POST /api/act` | `id`, `do`: `comment`, `top`, `edit`, `send` (`to`), `result` (`result`, `choice`), `done`, `drop` |
| `POST /api/pause` | `on`, `hold` |
| `POST /api/chat`, `/api/chat/new`, `/api/chat/stop` | `id`, `text` |
| `POST /api/prompt` | `lane`, `text`; used by `lactory tell` |
| `POST /api/design/check`, `/api/design` | `design`, `base`, `map`, `why` |
| `POST /api/design/accept`, `/restore`, `/practice` | restore: `version` |
| `POST /api/skill`, `/api/skill/fetch`, `/take`, `/check` | save a skill; GitHub skills |
| `POST /api/suggestion`, `/api/red` | `id`, `yes`; `id` |
| `POST /api/upload` | the file, with the header `x-filename` |

`POST /api/session` is for the console's own sessions and needs their token.

Your app's backend posts user messages to `/api/bob/…` with a bearer token: `POST /api/bob/messages`, `GET /api/bob/tickets?member=<id>`, `POST /api/bob/tickets/<B-n>/confirm`. A message starts the design's `ticket` start. The bodies are as in [Bob](bob.md#api).

## Files

Below the factory's home, `~/factories/<slug>/`:

| Path | What |
|---|---|
| `app/` | the repository; `app/factory/state/` is not in git |
| `console/`, `janitor/`, `ship/`, `nightly/` | worktrees of the console, the Janitor and the scripts |
| `lanes/<station>-<n>/` | the workers' worktrees |
| `design/` | `design.json`, its git history and `.approved`, the fingerprint of the version you approved |
| `line/` | the sessions' skill folders and permission files |
| `secrets/` | short-lived session tokens, folder mode 700 |

Below `app/factory/state/`:

| Path | What |
|---|---|
| `board.json` | the cards, with their way, notes and deliveries |
| `line.json` | running work, runs, chats, troubles, suggestions |
| `events.jsonl` | what happened, including every refused tool call |
| `work/W-*.jsonl` | the log of each step |
| `chat/<station>.jsonl`, `.steps.jsonl` | chats and their steps |
| `specs/`, `notes/`, `context/` | specs, shared notes, attached files |
| `ship-T-*.log`, `nightly.log` | script logs |
| `pause.json`, `drain` | pause switches |
| `bob/tickets.json` | messages from your app's users |

The skill library is shared by all factories: `~/.lactory/library/skills/<name>/<version>/` (`~/.agent-factory/…` on older installs).

## Settings

Almost everything is in the design. `factory/config.json` holds one key, `ship.testScope`: `affected` (only tests the change touches) or `full`.

| Variable | Default | Meaning |
|---|---|---|
| `FACTORY_PORT` | the factory's port | where the console listens |
| `FACTORY_BIND` | `127.0.0.1` | addresses, separated by commas |
| `FACTORY_ROOT` | the repository the code is in | the app's repository |
| `FACTORY_PROJECT_HOME` | | the factory's home |
| `FACTORY_ACCESS_TOKEN` | none | asks for `?access=<token>` once, then uses a cookie |
| `FACTORY_READONLY` | off | `1` refuses every change |
| `FACTORY_BOB`, `FACTORY_BOB_TOKEN_FILE` | on | `0` skips making the token for user messages; where the token is |
| `AF_HOME` | `~/.lactory` | the HQ's folder |
| `CLAUDE_BIN` | `~/.local/bin/claude` | the Claude Code program |
| `LINE_DESIGN_DIR`, `LINE_LIBRARY` | see above | other places for the design and the library |
| `LINE_HEALTH` | on | `0` switches the health check off |
| `LINE_TICK`, `LINE_SHIP_BIN`, `LINE_SKILL_HOST` | | for tests |

## The command line

`node factory/bin/factory.mjs` can look and add, not move: `board`, `task show|add|note`, `event`, `report`, `chief`, `dep`, `design`, `events [n]`, `works`.

## Trying it without Claude

The tests do this: `factory/test/fake-claude.mjs` stands in for Claude Code, and `LINE_SHIP_BIN` for the ship script.

```bash
node --test factory/test/*.test.mjs     # in the factory's repository
```

They use temporary folders and a free port. Some also read `scripts/` and the `Makefile`, so run them in a full checkout.
