# Architecture

## Layers

| Layer | Process | Owns |
|---|---|---|
| **HQ** (`hq/server.mjs`, :4300) | container `af-hq` (`compose.yaml`, started by `./af up`) | the registry in `~/.agent-factory/projects.json`, the factory switcher, the proxy from `/p/<slug>/` to each console, the Chief Janitor session |
| **Chief Janitor** (`hq/chief.mjs`) | a headless `claude -p` session resumed across runs | the kit (`kit/`) and the health of every factory |
| **Factory console** (`kit/factory/server/server.mjs`, :430n) | container `af-<slug>` (`lib/runtime.mjs`) | one project's board, lanes, hooks and ship |
| **Lanes** (`kit/factory/server/runner.mjs`) | one headless `claude -p` per lane, inside the factory's container | Foreman (builds cards), Product (your chat), Quick (small fixes), Janitor (hourly), UX loop, Bob |
| **Dev stack** (`compose.yaml`) | docker compose project `<slug>` | app, pgsql, redis, queue, scheduler, mailpit, vite |

All configuration for one project lives in `~/factories/<slug>/project.env`. Three things read it:

- `kit/factory/lib/project.mjs` (node)
- `kit/scripts/lib/project.sh` (bash)
- the Makefile, which `-include`s it

No path, port or domain is hard-coded anywhere else.

## Containers

One image (`Dockerfile`, tag `agent-factory:latest`) runs both the HQ and every factory console. `./af up` builds it with
your uid, gid and home path baked in, then starts `af-hq`. The HQ creates one container `af-<slug>` per factory.

- **Host network.** Consoles, dev apps and previews listen on `127.0.0.1:<port>`, as they would on a bare host, and reach each other there.
- **Docker socket.** A console starts its dev stack, previews and ships as *sibling* containers through `/var/run/docker.sock`.
- **Same-path mounts.** The daemon resolves bind mounts on the host, so your home is mounted at the same path inside every container. `~/factories/x/app` is the same path everywhere, and so are `~/.claude` (the login), `~/.ssh` and `~/.gitconfig`.
- **Own process namespace.** A console sees only its own agents, so "is anyone still running `make ci`?" checks never see another factory.
- **Restarts.** `restart: unless-stopped`: containers come back after a reboot without systemd or lingering. A console restarts itself through a short-lived sibling container (`af_console_restart` in `kit/scripts/lib/project.sh`), because a container cannot survive its own restart.

## A card's life

1. **Idea.** You brainstorm in the Product chat. `requirements-engineer` writes the spec. `release-manager` puts the card on a train: stacked on a card it depends on, or fresh from main.
2. **Build.** The Foreman (`factory/foreman.md`) creates the branch `feat/T-n`.
   - `architect` plans the slices and routes each one to a senior or junior engineer by risk.
   - The engineers build test-first.
   - `make ci` must be green before the card can move on. The Stop hook enforces this.
3. **Review.** `code-reviewer` and `security-auditor` run in parallel. After a fix, only the changed lines are reviewed again.
4. **Preview.** `scripts/preview.sh up T-n` builds the production image for the branch and posts the URL on the card. The card moves to *waiting*.
5. **You.** You approve, or you give feedback and the card goes back to build. Full-send mode approves automatically.
6. **Ship.** `scripts/ship.sh T-n` runs in its own worktree. Steps:
   1. merge
   2. `make ci`
   3. deploy, if `PROD_URL` is set
   4. migrations
   5. smoke test

   Then the card is *done*. If a step fails, the card goes back with the log.
7. **Retro.** The janitor's hourly run turns each thing that went wrong into a mechanical fix (a test, a make target, a hook or a prompt rule), not just a note.

## How a factory changes itself

The team works in `app/`. The janitor changes the factory tooling (agents, hooks, console, scripts, rules) in `janitor/`, its own worktree. It commits there, then runs `scripts/factory-apply.sh "<report>"`. That script:

- fast-forwards main
- updates the console's runtime copy (`console/`) and the team's tree
- schedules a console restart for when every lane is idle

Agents add rules with `factory.mjs learn "…"`, and the janitor folds them into `factory/rules/*.md`.

## Hooks (kit/.claude/hooks)

- **`guard.mjs`** (PreToolUse) is the deny list. It blocks:
  - production paths and commands
  - environment files
  - force pushes and destructive git
  - docker volume removal
  - writes into another lane's tree
- **Stop hook**: an agent can't finish while code has changed since the last green `make ci`.
- **`factory-event.mjs`** writes every tool and session event to `factory/state/events.jsonl`. That file feeds the console timeline and is the janitor's evidence.
- **`session-brief.mjs`** (SessionStart) puts the board, open gates and docker health into one line.

## Cost control built in

- Builders are senior (opus) or junior (sonnet). The architect picks per slice.
- A review gate moves to sonnet only where that has been measured to be safe. `architect`, `code-reviewer` and `security-auditor` never go below sonnet.
- Lane prompts live in `factory/prompts/*.md`, so you can edit them without a restart. Area rules are read when needed instead of being loaded into every session.
- `janitor-deep.mjs` finds token leaks in the raw transcripts: $ per agent, context growth, re-reads and redundant `make ci` runs.
