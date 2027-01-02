# Ship pipeline

> **This page describes the old kit**, the kind of factory `lactory new` installs today. The newer factory works differently: see [Features](../features.md) and [The engine](../engine.md).

How a change gets from a branch to production: the CI gate, previews, merge trains, the shipper and the deploy.

```mermaid
flowchart LR
  branch[feat/T-x] --> ci[make ci]
  ci --> rev[Reviews]
  rev --> use[Used once by QA]
  use --> pv[Preview]
  pv --> ok{Approve}
  ok -->|feedback| branch
  ok --> merge[Merge into main<br/>in the ship worktree]
  merge --> t[Tests on the merged tree]
  t --> bk[Backup check]
  bk --> dep[Deploy]
  dep --> main[Move main]
  main --> smoke[Production smoke test]
  smoke --> done([Done, preview removed])
  t -->|red| back[Card goes back<br/>with the log]
  smoke -->|red| hot[HOTFIX card on top]
```

## The CI gate: `make ci`

`make ci` in the app runs these steps, one line of output per step and the full log only for a failure:

| Step | What it checks |
|---|---|
| `lint` | Pint for PHP, `npm run check` for JS and Vue, and the factory's own lints |
| `types` | PHPStan and vue-tsc |
| `test` | Pest |
| `test-timeshift` | Pest on a clock shifted by 3 days, for the test files that travel in time |
| `test-redis` | The `redis` test group against a throwaway real Redis |
| `test-js` | JS unit tests, if the project has them |
| `assets` | The production asset build |
| `smoke-built` | Migrations on PostgreSQL 17, then every page as guest and as user: no 5xx, headers under 7 KB |
| `factory-selftest` | The console's own tests |

How it stays fast and honest:

- **Cache.** A step whose inputs did not change since its last green run in this tree is skipped (`scripts/ci-cache-key.sh`). `CI_NOCACHE=1` forces it.
- **Remote.** Steps listed in `CI_REMOTE` go to a worker when one is free. `AF_REMOTE=0` turns that off. See [workers](../workers.md).
- **Heavy lock.** PHPStan and Pest run one at a time across all lanes on the host. A waiter gives up after 30 minutes and runs anyway.
- **Hand-run steps too.** A bare `make types` or `make test` from a builder also tries a worker first, then runs locally (`scripts/remote-first.sh`).
- **Lane mode.** In a lane worktree there is no dev stack; each step runs in a one-off container of the dev image.
- **Events.** The result is written as `ci-pass` or `ci-fail`. The Stop hook reads it: an agent cannot finish while code changed since the last green run.

## Previews

`make preview-up ID=T-004` (`kit/scripts/preview.sh`):

1. Exports the branch into `factory/state/previews/<id>/`.
2. Builds the production image `docker/php/Dockerfile.prod` for it.
3. Starts it as compose project `<slug>-pv-<id>` with its own PostgreSQL.
4. Runs `migrate --seed`. Every preview has the seed login `test@example.com` / `password`.
5. Checks `/up` and prints the URL.

The URL is `https://<id>.<PREVIEW_DOMAIN>` when a preview domain and proxy network are set. Otherwise it is a local port: `PREVIEW_PORT_BASE + hash(id) % 200`. The same formula is in `project.sh` and `project.mjs`.

`make preview-down ID=T-004` removes it; `make previews` lists them. Under full send no preview is built.

## Merge trains

Cards that build on each other are stacked: each branch starts from the one before. The `release-manager` agent decides membership and order. `node factory/bin/factory.mjs trains` shows them.

Approving a card ships it together with every car in front of it, in one merge. A card whose train is not ready stays in *waiting* with a note naming the blocking cards.

When a card in the middle gets feedback, the foreman fixes it and rebases every car behind it with `git rebase --update-refs`.

## The shipper

The console starts `scripts/ship.sh T-x` for every approved card. It never touches the team's working tree. One ship runs at a time (a file lock).

1. **Worktree.** A detached worktree at `main` in `~/factories/<slug>/ship`.
2. **Merge.** The card's branch is merged in. A conflict in a factory file keeps `main`'s version; any other conflict sends the card back (exit 3). A merge that fails for another reason stops everything (exit 8).
3. **Tests may not shrink.** The number of Pest tests and assertions in `tests/` must not drop, unless a card note contains `tests-removed: <why>`.
4. **Tests on the merged result**, in the dev image. A failure sends the card back to *changes* with a summary (exit 4).
5. **Backup check.** If a migration that is new since the old `main` removes data (drop, delete, truncate), production is backed up first. Without a good backup nothing goes live (exit 9). `scripts/backup-before-drop.sh`.
6. **Deploy** this exact tree, if `PROD_URL` is set. A failure leaves the card approved (exit 5).
7. **Move `main`.** If `main` moved meanwhile, the new commits are folded in. A deployed commit is never left outside `main`.
8. **Production smoke test.** `scripts/prod-smoke.php` requests every page as guest and as user, and checks for pending migrations and header size. A failure does not roll back: the card is done and a HOTFIX card goes to the top of the board.
9. **Clean up.** The preview is removed. Cards that rode in front are marked done. Notes starting with `SETUP:` are sent to you as a notification.

Each ship log ends with step timings.

## Deploy

`make deploy` (`kit/scripts/deploy.sh`) is run by the shipper only:

1. Packs exactly what git sees (tracked and untracked-but-not-ignored files) and unpacks it into `<PROD_DIR>/src`, on this host or over ssh.
2. Builds `docker/php/Dockerfile.prod`.
3. Starts `compose.prod.yaml` as project `<slug>-prod`: app, queue, scheduler, PostgreSQL, Redis.
4. Runs migrations and checks `/up`.

The first deploy creates the server's environment file from `.env.example` with a fresh `APP_KEY`. You fill in mail and other settings there. Agents never read or write it.

Targets and the reverse proxy are described in [production.md](../production.md).

## Full send

One switch in Settings (or `node factory/bin/factory.mjs fullsend on`):

- A card moved to *waiting* becomes *approved* at once and ships. No preview is built.
- Questions get the recommended option; gates are approved.
- Risky commands the guard would ask about are allowed.
- **Hard limits stay:** production only through the shipper, no `.env` edits, no `git push`, no `curl | sh`.
- A second foreman (lane B) may work in parallel.

Cards marked for manual approval, such as a UX release candidate when `ux.autoShip` is off, still wait for you.

## Quick fixes

The Quick lane commits a small change on `quick/<slug>`, adds a card for it and moves that card straight to *approved*. The shipper then treats it like any other card: merge, tests, deploy, smoke test.
