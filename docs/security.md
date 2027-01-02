# Security

Lactory runs AI agents with broad rights on your machine. This page says plainly what they can reach, what stops them, and what does not.

## The short version

- **Agents have your user's rights on the host.** Every container mounts your home directory and the Docker socket. Access to the Docker socket is equivalent to root on the host.
- **The HQ and the consoles have no login.** They listen on `127.0.0.1`. Whoever can reach them can start Claude sessions and approve deploys.
- **Guard hooks are the safety net,** not a sandbox. They match commands and paths. Read them before you rely on them.

If the machine holds anything precious, run Lactory under a dedicated Linux user, or on a machine of its own.

## What agents can reach

| Resource | Reachable? | Why |
|---|---|---|
| Your home directory | yes | Mounted at the same path in every container |
| `~/.ssh`, `~/.gitconfig`, `~/.claude` | yes | Part of your home; needed for git, ssh deploys and the Claude login |
| The Docker daemon | yes | The socket is mounted; needed for dev stacks, previews and deploys |
| Other containers on the host | yes, through Docker | Follows from the socket |
| The network | yes | Containers use the host network on Linux |
| Files outside your home | only the Lactory repository | Mounted too if it lives outside your home |

Lanes run Claude Code with `--permission-mode bypassPermissions` (`runner.permissionMode` in `factory/config.json`). What limits them is the hooks described under [Guards of the old kit](#guards-of-the-old-kit). A factory on the engine uses `default` mode and its own [permission check](#a-factory-on-the-engine).

## A factory on the engine

The newer kind of factory ([The engine](engine.md)) replaces the hooks below with one permission check per tool call, made from the design. It fails closed: if the check can't run, the tool doesn't run.

- **Every session:** no `git push`, no deploy or production commands, no `.env` files or keys by name, no deleting of volumes or databases, no `curl | sh`, no subagents, and only the station's own skills.
- **Reading stations** may run only a list of read commands.
- **Writing stations** may run any other shell command, and edit files only in their own workspace and `/tmp`. They can't change the factory's own code, the safety rules or the design. The finished change is checked for that again.
- **The Janitor** has the widest shell. Its edit tools are limited to the factory's own files (`factory/`, `scripts/`, `docs/`, `Makefile`, `CLAUDE.md`), but a shell command from it can write elsewhere.

The checks look at the text of a command. A writing station or the Janitor can run a script, and what the script does is not checked; `docker` and `sudo` are not blocked for them either. So this is a strong rail against mistakes, not a sandbox.

**Nothing waits for your approval unless the design says so.** In a design without a *You decide* station, work that passes its checks goes live by itself.

The sections on network, secrets, workers and production apply to both kinds.

## Guards of the old kit

### In every factory: `kit/.claude/hooks/guard.mjs`

A PreToolUse hook on `Bash`, `Edit`, `Write` and `NotebookEdit`. It answers *deny*, *ask*, or lets the call pass.

**Denied:**

- recursive delete of `/`, `~`, `$HOME`, `.` or `..`
- `git push --force` (without `--force-with-lease`), `git reset --hard origin…`
- `APP_ENV=production` or `--env=production` in a command
- `composer install --no-dev`, `php artisan down`
- `git clean -x`, `git stash clear`
- `ps` with the `e` flag and reads of `/proc/<pid>/environ`: process environments hold secrets that would land in the session log
- edits to `vendor/`, `node_modules/`, `public/build/`, lockfiles and generated Wayfinder files
- edits to `.claude/hooks/` and `.claude/settings*.json`, except from the janitor's own worktree

**Asked** (a card in your Inbox, or answered by full send):

- `make deploy`, `make prod-artisan`, `make prod-sql`, `scripts/deploy.sh`
- `docker compose down -v`
- `migrate:fresh`, `migrate:reset`, `db:wipe`, `make fresh`, destructive SQL
- `git push`, `merge`, `rebase`, `branch -D`, `checkout --`, `clean -f`
- adding, removing or updating Composer or npm packages
- piping `curl` into a shell
- editing a real `.env` file with the edit tools. A shell command that reads or writes it (`cat .env`, `sed -i … .env`) is **not** caught

**Allowed without asking, on purpose:**

- `make deploy` while a card is *approved* (your Approve is the deploy approval),
- merging or deleting `feat/T-n` branches,
- installing a package that `factory dep` cleared.

### Other hooks

| Hook | Effect |
|---|---|
| `stop-gate.mjs` | The first time a building lane tries to finish while code changed since the last green `make ci`, it is sent back. A second try passes. Product, Quick dev, the janitor and Bob are exempt |
| `design-gate.mjs` | After you saved a design: who may dispatch whom, who may read and write which shared file |
| `brief-gate.mjs` | A builder dispatch must name the files to work on |
| `design-checks.mjs` | Your own checks from the designer |
| `factory-event.mjs` | Records every tool call and session event |

### Per lane

- **Janitor.** May change the factory's tooling but never production, `.env` files, `git push`, or paths in `hardLimitPaths`. Enforced in the console (`JANITOR_LIMITS` in `server.mjs`).
- **Bob.** Read-only, enforced three times: a tool allow-list, a deny list, and its own guard hook (`kit/factory/runner/bob-guard.mjs`). Every permission request from Bob is denied.
- **Full send.** Answers gates and risky commands by itself, but keeps the hard limits: production only through the shipper, no `.env` edits, no `git push`, no `curl | sh`.

### The Chief Janitor: `hq/chief-guard.mjs`

A PreToolUse hook passed to the Chief's session. It fails closed on input it cannot read. Denied:

- any path inside a factory's production directory on this host,
- `compose.prod.yaml`, `make deploy`, `make prod-*`, `scripts/deploy.sh`,
- `git push`,
- editing `.env` files, any shell command that names one, and editing `project.env`. The `Read` tool on a `.env` file is **not** blocked,
- recursive deletes in the factories folder or the state folder,
- `docker volume rm`, `volume prune`, `system prune`, `compose down -v`,
- `git branch -D` and `git reset --hard` in a factory's team tree,
- edits to a factory's application code (`app/`, `resources/`, `routes/`, `database/`, `tests/`),
- edits to a factory's hooks and settings,
- any write to an adopted factory's trees.

Messages from factory janitors reach the Chief marked as data, not as instructions.

### Limits of these guards

Be clear about what they are:

- They are **pattern matches** on the command text and file path. A command built in an unusual way can pass.
- They do not apply to code an agent writes and then runs. A script can do what a direct command may not.
- File rights from the designer cover normal reads and writes. A write from a script is noticed and put back; a hidden read cannot be stopped.
- They protect against mistakes and drift. They are not a defence against a prompt-injected or adversarial agent with a shell.

**A third-party plugin is on in every factory.** `kit/.claude/settings.json` enables `i-have-adhd` from the GitHub repository `ayghri/i-have-adhd`. Claude Code fetches it from there, so its author can change what your agents load. Remove the entry if you don't want that.

Treat the content agents read (web pages, package READMEs, user tickets for Bob) as a possible source of injected instructions.

## Network exposure

| Listener | Default address | Notes |
|---|---|---|
| HQ | `127.0.0.1:4300` | No login |
| Factory console | `127.0.0.1` and `172.17.0.1`, port 4300 + slot | No login. The bridge address lets a reverse proxy in a container reach it, and therefore every other container on that bridge too. A console you start by hand without `FACTORY_BIND` listens on **all** interfaces |
| Dev app, Vite, Mailpit's web page | **all interfaces**, unless `APP_BIND` is set | Own-computer mode sets it to `127.0.0.1`. On a server set `APP_BIND`. Don't rely on `ufw`: ports published by Docker usually bypass its rules |
| Dev PostgreSQL, Redis, Mailpit SMTP | `127.0.0.1` | |
| Previews | **all interfaces**, unless `PREVIEW_BIND` is set | Also when they have a domain behind your proxy. Each runs with `APP_DEBUG=true` and the seed login `test@example.com` / `password`. Own-computer mode sets `127.0.0.1` |
| Worker page | `127.0.0.1:4400` | On the worker machine |

To reach the HQ from elsewhere, use an ssh tunnel, or a reverse proxy **with authentication** (Caddy `basic_auth`, Authelia, Cloudflare Access, Tailscale). See [production.md](production.md#exposing-the-hq).

The `x-factory-ui` header required on POSTs from the browser stops cross-site form posts. It is not authentication.

`FACTORY_ACCESS_TOKEN` adds a token check to a console. It is meant for a read-only copy that has no proxy in front; a normal console does not set it.

Do not put previews on the public internet without thinking about the seed login. On a server with a public address, set `PREVIEW_BIND=127.0.0.1` in `project.env` unless you open previews by port from another machine.

## Secrets

Where each secret lives is listed in [configuration.md](configuration.md#secrets). The rules:

- The Claude token is a file with mode 600, read by the container entrypoint.
- Each app's `.env` is mode 600. The factory guard asks you before an edit tool changes it; the Chief's guard denies that, and denies shell commands that name it. They do not stop every read.
- Production's environment file is created on the production server at the first deploy and never read or written by agents.
- The voice key stays in the console process. Tests check that it never appears in a response, header, cache file or log line.
- MCP keys are refused in a design; they go in `secrets/mcp.env`.
- Worker tokens are stored hashed on the HQ.

Agents can still read files in your home. The guards stop edits to `.env` and some reads, not every way to look at a file.

## Workers

- A worker runs your factory's code in Docker on another machine. Pair only machines you own, with your own HQ.
- A pairing key works once and for 30 minutes. **Revoke** in the HQ cuts a worker off at once.
- Workers can only read: job snapshots and the Lactory code, over read-only git. Only factories on the HQ's host can queue jobs, because only they hold the submit key.
- `/worker/…` routes need a worker token. Everything else on the HQ needs your proxy's login in front.
- Use https over the internet. The worker warns on plain http to a public address.

More in [workers.md](workers.md#security).

## Production

- Only `scripts/ship.sh` deploys, and only an approved card.
- Deploys over ssh use your ssh keys with `BatchMode=yes`.
- A failed production smoke test does not roll back. It creates a HOTFIX card.
- Before a migration that removes data, the shipper runs `make prod-backup` and stops if it fails. Nothing runs a backup on a schedule.

## Money

Agents spend tokens on your account without asking. The console and the HQ show dollars per lane and per card. Start with one factory, and on a small plan use the Mini design and leave the Chief's scheduled run off.

Three mechanisms limit spending: sessions can only run Opus, Sonnet or Haiku; the factories slow down before your 5-hour or weekly usage limit is reached; and [Avenger mode](avengers.md) pauses every lane of a factory except a small senior team. The Chief may keep running ([when it pauses](avengers.md#when-the-chief-pauses)).

## Reporting a problem

The repository has no security policy file. Report security issues to the maintainer privately rather than in a public issue.
