# CLI reference

There are four command surfaces:

| Command | Runs | For |
|---|---|---|
| `./lactory` (or `./af`) | on the host | Starting the HQ and logging in |
| `lactory …` | inside the HQ container; the host command passes it through | Managing factories |
| `node factory/bin/factory.mjs …` | inside a factory | The board, gates and learnings; used by agents |
| `make …` | inside a factory's app | Everything about the app and its stacks |

`af` is the old name of `lactory` and still works everywhere.

## Host commands

| Command | What it does |
|---|---|
| `./lactory up` | Build the image, start the HQ, bring back factories that were running. Idempotent. |
| `./lactory down` | Stop the HQ. Factories keep running. |
| `./lactory stop-all` | Stop every factory, then the HQ. |
| `./lactory login` | Claude Code's browser login, inside the HQ container. |
| `./lactory token` | Create a 1-year token and save it to `~/.lactory/claude-token` (mode 600). |
| `./lactory install` | Link `~/.local/bin/lactory` to this checkout. |
| `./lactory shell` | A shell inside the HQ container. |
| `./lactory logs [slug]` | Follow the HQ's log, or a factory console's. `TAIL=200` sets the number of lines. |
| `./lactory migrate <slug> <unit> [--when-idle <tree>]` | Move a console that runs under systemd into its container, with automatic rollback. |
| `./lactory worker [--hq URL --key afp_… --name N --header "K: V" --port P --no-ui]` | On another machine: lend its CPU to an HQ. See [workers.md](workers.md). |
| `./lactory help` | This list, plus the CLI's help when the HQ runs. |

Any other command is passed to the CLI in the HQ, so `./lactory list` and `lactory list` are the same.

## Factory management

| Command | What it does |
|---|---|
| `lactory new "Name" [--pitch "…"] [--design standard\|mini\|<saved>]` | Create a factory. Further options: `--prod-url URL`, `--prod-ssh user@host`, `--preview-domain D`, `--proxy-network NET`, `--host NAME`, `--language L`, `--title T`. Run it again to continue a setup that stopped. |
| `lactory list [--json]` | Every factory with its light, port and board counts. |
| `lactory status [slug] [--json]` | One factory: board, who works, what ships, full send, shipped in 24 h, last event. |
| `lactory start <slug>` / `--all` | Start the dev stack and the console container. |
| `lactory stop <slug>` / `--all` | Stop the console and the dev stack. Data stays. `--keep-stack` leaves the dev stack up. |
| `lactory restart <slug>` / `--all` | Restart the console container. Running agents are interrupted and resume. |
| `lactory recreate <slug> --yes` | Remove and create the console container again, on the current image. |
| `lactory logs <slug> [--follow] [--tail N]` | The console's log. |
| `lactory tell <slug> <lane> "text"` | Send a message to a lane: `foreman`, `product`, `janitor`, `ux`. |
| `lactory chief "text"` | Send a message to the Chief Janitor. |
| `lactory sync <slug…>` / `--all` | Bring factories up to the current kit. `--dry-run` lists files; `--force` passes a sync hold; `--report "…"` sets the report text. |
| `lactory link <slug> --url URL [--api URL] [--team DIR] [--title T]` | Register a factory that runs elsewhere, to watch it. |
| `lactory adopt <slug> --cwd DIR --port N [--root DIR] [--env-from F] [--url URL] [--bind A,B] [--prod-dir D,E] [--title T]` | Let Lactory run the console of a factory it did not create. |
| `lactory remove <slug> --yes` | Unregister a factory and remove its console container. Files are never deleted. |
| `lactory doctor` | Check Docker, Compose, the tools, the Claude login and the HQ. |

Lights in `list`: 🔴 needs you, 🟢 working, ⚪ idle, ⚫ console down.

`lactory sync` results: `up-to-date`, `applied`, `applied-with-conflicts`, `conflict`, `janitor-busy`, `held`, `apply-failed`, `dry-run`.

## The Chief's tools

Run from the repository inside the HQ.

| Command | What it does |
|---|---|
| `node hq/directives.mjs list` / `show D-1` | Directives and their steps |
| `node hq/directives.mjs scope D-1 --factory <slug> --open` / `--cards T-1,T-2` | Say which cards count |
| `node hq/directives.mjs add\|remove D-1 --factory <slug> T-9 …` | Change the scope |
| `node hq/directives.mjs manual D-1 <done> <total> "what"` | A goal that is not cards |
| `node hq/directives.mjs plan D-1 "…"` / `step D-1 check\|enforce\|plan\|note\|risk "…"` | Record the plan and what was done |
| `node hq/directives.mjs achieved\|missed\|cancel D-1 "…"` | Close a directive |
| `node hq/directives.mjs priorities "1st" "2nd" …` | The Chief's priority list, shown in the HQ |
| `node hq/chief-flow.mjs [--hours 3]` | CI time, ship time, idle lanes and throughput against goals |
| `node hq/workers.mjs status\|issues\|jobs\|log <job>\|messages\|offload\|probes` | Look at the worker pool |
| `node hq/workers.mjs tell\|diag\|update\|capacity\|probe <w-id> …` / `refuse\|accept <factory> <step…>` | Act on a worker, or keep a step off all workers |
| `bash hq/chief-apply.sh "report"` | Publish a committed kit change; refuses red tests |

## The factory CLI

> **Old kit.** This part describes factories made by `lactory new`. For the newer kind, see [the engine's command line](engine.md#the-command-line).

`node factory/bin/factory.mjs <command>`, run in a factory's tree. Every command writes an event, so the console updates live.

| Command | What it does |
|---|---|
| `task add "title" [--size S\|M\|L] [--why "…"] [--spec-file F] [--top]` | Add a card; prints its id |
| `task move <id> <status> [--note "…"]` | Move a card. Statuses: backlog, spec, ready, building, review, waiting, changes, approved, done, dropped |
| `task set <id> --branch\|--preview\|--base\|--size\|--title\|--why\|--train\|--after\|--model …` | Change a card |
| `task note <id> "…"` / `task assign <id> <owner>` / `task show <id>` | Notes, owner, JSON |
| `next` | The next thing this lane should do |
| `board` / `status` / `trains` | Print the board, a one-line status, the merge trains |
| `stage <name> --task <id>` | Set the stage shown in the console |
| `gate open "<question>" --kind <kind> [--task <id>]` / `gate close <id> approved\|rejected` | Ask the human. Kinds that wait: `dependency`, `destructive`, `agentChange`, `question`. Without `--kind`, or with another spelling, the gate is approved automatically while `team.auto` is on |
| `learn "<rule>"` | Record a rule for every later session |
| `dep composer\|npm <package>` | Check whether a package is cleared for installing |
| `fullsend [on\|off]` | Show or switch full send |
| `avenger` | Print whether Avenger mode is on. Read-only: only you switch it, in Settings |
| `tell <lane> "…"` / `say "…"` / `report "…"` | Message a lane, set the janitor's bubble, send a report |
| `chief "…"` | Write to the Chief Janitor's inbox |
| `ux order` / `ux orders` | Cards the UX team orders from the Builder |
| `ux run on\|off` / `ux status` / `ux candidate "…" --note "…"` | The UX lane |
| `bob new\|show\|answer\|handoff\|reply …` | Bob's tickets |
| `cycle start\|end` / `event <signal> "…"` / `reset` | Improvement cycles, raw events, reset the live state |

After you save a design, board commands check the caller's rights.

## Make targets

`make help` in a factory's `app/` lists everything. The main ones:

| Group | Targets |
|---|---|
| Stack | `setup`, `up`, `down`, `restart`, `rebuild`, `ps`, `logs`, `health` |
| App | `sh`, `tinker`, `artisan ARGS="…"`, `composer ARGS="…"`, `npm ARGS="…"`, `migrate`, `rollback`, `fresh`, `seed`, `routes`, `clear`, `pail` |
| Quality | `ci`, `lint`, `fix`, `types`, `test ARGS="--filter=…"`, `test-redis`, `test-timeshift`, `test-js`, `assets`, `smoke-built`, `e2e URL=…` |
| Database | `db`, `sql Q="…"`, `tables`, `describe T=users`, `db-dump`, `db-restore F=…`, `redis` |
| Previews | `preview-up ID=T-004`, `preview-down ID=T-004`, `previews` |
| Production | `deploy`, `prod-ps`, `prod-logs`, `prod-artisan`, `prod-sql`, `prod-backup` |
| Factory | `board`, `factory-status`, `learnings`, `factory-selftest`, `factory-reload`, `factory-logs`, `console-logs` |
| Worker | `worker-image`, `worker-deps` (run by a worker, not by hand) |
