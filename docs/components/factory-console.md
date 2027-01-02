# Factory console

> **This page describes the old kit**, the kind of factory `lactory new` installs today. The newer factory works differently: see [Features](../features.md) and [The engine](../engine.md).

The console is the server that runs one factory. It is a single Node process with no dependencies: `kit/factory/server/server.mjs`. Each factory has its own copy, in its own container `af-<slug>`.

It does four jobs:

1. **Folds events into live state** and streams that to browsers.
2. **Runs the lanes:** one headless Claude Code session per lane.
3. **Drives the loop:** hands cards to free lanes, answers gates under full send, wakes teams.
4. **Ships** approved cards.

## Starting it

`lactory start <slug>` creates the container with `lib/runtime.mjs`. The command inside is:

```bash
node factory/server/server.mjs      # working directory: ~/factories/<slug>/console
```

| Variable | Meaning |
|---|---|
| `FACTORY_ROOT` | The team's tree, `~/factories/<slug>/app` |
| `FACTORY_PROJECT_HOME` | `~/factories/<slug>` |
| `FACTORY_RUNNER=1` | Run lanes. Without it the console only shows state and the Builder is read-only. |
| `FACTORY_PORT` | Port to listen on (default: `CONSOLE_PORT` from `project.env`) |
| `FACTORY_BIND` | Addresses to listen on, comma-separated. Unset means all interfaces; `lactory` always sets it |
| `FACTORY_READONLY=1` | Refuse every write. Used for a read-only copy of a console. |
| `FACTORY_ACCESS_TOKEN` | If set, open the console once with `?access=<token>`; that sets a cookie, and requests without it get 401. Unset on a normal console. |

## Modules

| File | Responsibility |
|---|---|
| `server/server.mjs` | HTTP routes, the event fold, the 300 ms loop, the shipper queue |
| `server/runner.mjs` | One lane: starts and resumes `claude -p`, streams JSON in and out, queues prompts |
| `server/teams.mjs` | Lanes for teams you added in the designer, and what wakes them |
| `server/move.mjs` | Runs a move to a new factory design, step by step |
| `server/ux.mjs` | The UX lane's night loop and daily regression sweep |
| `server/bob.mjs` | Bob's HTTP API and wake logic |
| `server/voice.mjs` | Proxy to ElevenLabs for speech in both directions, with a daily character budget |
| `server/context.mjs` | File uploads from the chat composer |
| `server/guards.mjs` | Read-only mode, the access token, Bob's tool rules |
| `server/static.mjs` | Static files for the UI |
| `lib/store.mjs` | The board, gates, session, events, file locks, `nextWork` |
| `lib/project.mjs` | Names, directories, ports and URLs from `project.env` |
| `lib/design.mjs`, `lib/design-store.mjs` | The factory design: rules and storage |
| `lib/hq-link.mjs` | Reads the HQ's directives and host pressure |
| `lib/usage.mjs` | Token counts from Claude Code transcripts |
| `lib/janitor-stats.mjs` | Data for the Janitor page |
| `lib/architecture.mjs` | Agent catalogue and who-talked-to-whom for the Factory page |
| `runner/permission-mcp.mjs` | A small MCP server that turns permission prompts into console cards |
| `runner/bob-guard.mjs` | Bob's tool guard |
| `bin/factory.mjs` | The factory CLI used by agents |
| `bin/janitor-*.mjs`, `bin/fold-learnings.mjs`, `bin/plan-check.mjs`, `bin/remote-run.mjs` | Tools for the janitor, the foreman and `make ci` |

## Events and state

Everything observable is an event: one JSON line in `factory/state/events.jsonl`. Events come from three writers.

- **Hooks.** `kit/.claude/hooks/factory-event.mjs` runs on every tool call and session event of every agent.
- **The factory CLI.** `task move`, `gate open`, `learn` and the rest each append an event.
- **The console itself**, for chat, turns, permissions and the shipper.

The console tails that file and keeps in memory:

- `agents`: status, current detail, token counts and context size per agent,
- `timeline`: what a human cares about (chat, reports, gates, CI results, deploys, card moves), last 300,
- `activity`: what the machines do (tool calls), last 120,
- `metrics`: tokens, tool calls, CI passes and failures, cost.

On start it reads the last 4 MB of the file. Agents that looked busy more than 30 minutes ago are set to idle.

`GET /api/state` returns the snapshot. `GET /api/stream` sends it as Server-Sent Events whenever something changed.

## Lanes

A lane is created with `createRunner` and gets:

- a name and a working directory (its own worktree),
- a system prompt from `factory/prompts/<name>.md`, with `{{PLACEHOLDERS}}` filled from `project.env`,
- for the foreman, the playbook `factory/foreman.md`,
- a model, taken from the design or `factory/config.json`,
- `--permission-prompt-tool` pointing at the permission MCP server.

The session starts on the first prompt and is resumed afterwards. Its state is in `factory/state/runner*.json`.

**Fresh sessions.** A long session re-reads its whole context on every call. The console therefore starts a fresh session for each card and passes a short recap.

**Nudges.** When a foreman is free and `team.auto` is on, the console sends it the next card (`nextWork` in `lib/store.mjs`). Lane B gets cards from other merge trains, so the two never collide.

**Watchdog.** It reconciles what the UI shows with what the runner sees, and wakes the janitor for a hung or stuck lane.

## Permissions, questions and gates

Three things can stop and wait for you:

| Kind | Where it comes from | How you answer |
|---|---|---|
| **Permission** | The guard hook answers *ask* for a risky command | Allow or deny in the Inbox |
| **Question** | An agent calls `AskUserQuestion` | Pick an option. The foreman's questions reach you only when `team.auto` is off; Product's always do |
| **Gate** | An agent runs `factory.mjs gate open "<question>" --kind <kind>` | Approve or reject, with an optional note |

Requests wait as long as needed; the server has no request timeout for this reason. The Stop button and "withdraw" cancel them.

**With `team.auto` on, which is the default,** the console already answers part of this by itself: it picks the recommended option for the foreman's questions, and approves every gate except `dependency`, `destructive`, `agentChange` and `question`. A `deploy` gate is closed, because approving the card is what deploys.

Under **full send** it answers the rest too: the recommended option for questions, *approved* for gates, *allow* for risky commands except the hard limits. See [ship-pipeline.md](ship-pipeline.md#full-send).

## The browser UI

`kit/factory/server/public/v2/` holds plain ES modules, no framework and no bundler.

| File | Screen |
|---|---|
| `main.js`, `shell.js` | Start-up, navigation rail, routing |
| `conversation.js`, `composer.js`, `inbox.js` | Lane chats, message box with uploads and voice, the Inbox |
| `board.js`, `cardpanel.js` | The board and the card panel |
| `pulse.js`, `janitor.js` | Pulse and Janitor pages |
| `designer.js`, `archpanel.js` | The Factory page |
| `settings.js`, `palette.js` | Settings, command palette |
| `simple.js` | The simple view for a first app on your own computer |
| `*-logic.js`, `logic.js` | Pure functions behind each screen, covered by the tests in `kit/factory/test/` |
| `css/theme.css`, `js/icons.js` | Theme and icons, shared with the HQ |

The split between `x.js` (DOM) and `x-logic.js` (pure) is the main convention here: put anything that can be tested without a browser into the logic file.

## The loop

Every 300 ms the console:

1. reads new events and checks watched files for changes,
2. answers gates when full send is on,
3. nudges free lanes,
4. advances a running move,
5. ticks the UX lane, your own teams and Bob,
6. queues a ship for every approved card whose train is ready,
7. broadcasts the state if anything changed.

Optional work (UX rounds, PERF cards) waits while the HQ reports host pressure or a directive is open.
