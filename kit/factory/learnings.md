# Factory learnings

> Written by agents via `node factory/bin/factory.mjs learn "..."`. Loaded into every session through CLAUDE.md.
> Cross-cutting rules only. Area rules live in factory/rules/{laravel,vue,factory}.md (agents Read them before coding).
> retro-coach and the janitor prune: keep this file < 8 KB, merge duplicates. Generic rules travel to every factory via the Chief Janitor (HQ).

## Rules learned (seeded from the factories this kit grew out of)
- **foreman** · Never run make ci / Pest while a builder runs PHP tests in the same tree (shared storage/cache = random failures). Never overlap two make ci runs in one tree; check running ones via /proc/<pid>/cmdline of `make` processes.
- **foreman** · Never git add .claude/agent-memory files of agents you did not run on this card (they conflict with main at ship time). Stage only your card's paths.
- **foreman** · After a console restart, SendMessage the old builder before re-dispatching: 'queued for delivery' = still alive; re-dispatching makes two writers on the same files.
- **foreman** · Trains: after the front cars ship, their refs point to the shipped (amended) commits: rebase the next car with `git rebase --onto main <old-parent-sha>` (never plain `git rebase main`); move to waiting only after the rebase and a green make ci. After a train ships verify `git log main --grep T-x` for each car.
- **foreman** · scripts/ship.sh runs from PROJECT_HOME/console (detached checkout of main): a fix on a card branch takes effect only after it ships. Its test container mounts only vendor; node_modules lives in the docker volume <project>_node_modules.
- **foreman** · Lane worktrees (PROJECT_HOME/lane-*): `docker compose exec app` hits the TEAM tree, not yours — use the make targets (lane-aware). New Inertia pages 500 in lane tests until `make assets`.
- **foreman** · Before moving a card to waiting check `task show <id>` .branch/.lane equals yours. Cards started by hand (task add + task move building) need claimLane, or the other lane builds them too.
- **foreman** · A new entry in a shared registry/list (navigation, tool registry, settings schema) shifts exact lists asserted on other open branches: after rebasing expect semantic conflicts; run those tests first.
- **foreman** · Any card that needs the user to connect something (API key, account, pairing) ships a setup path in the UI (settings field, help, "not set up" state, test-connection button) and a `SETUP:` card note — the shipper pushes it to the human after deploy.
- **foreman** · Never let an agent change network-wide infrastructure (DNS, DHCP, router, proxy) under full send: those need the human present and a tested rollback first.
- **foreman** · `make composer ARGS=require …` may run boost:update, which rewrites CLAUDE.md/AGENTS.md/boost.json: review and revert unintended changes after every composer add.
- **release-manager** · Epic cards whose spec says "depends on X" ride behind X (after=<last dep>), never a fresh train from main. Foreman: check the spec's deps against `task show .after` before branching.
- **architect** · Sharing code with an unmerged sibling branch: copy byte-identical (`git checkout feat/T-x -- <file>`), don't re-implement. New TS types go in their own types/<area>.ts, not appended to one big file (append/append conflicts).
- **retro-coach** · Removing a feature: grep the whole repo (settings keys, seeders, config, types, tests, lang) for its flags and delete them in the same card.
- **security-auditor** · Secret-timing features: private signals must not consume a shared public sequence (cursor/id gaps leak when), and masks on "last seen" fields must last until a newer public event overwrites them.
- **janitor** · The same mistake twice = make it mechanical (make target, lint, hook, test, smoke check) instead of another note. A note alone is not a fix.
- **janitor** · Cost: subagents run fresh — give them a context pack (exact files + reference files) instead of letting them explore; route pattern-following slices to the junior (sonnet) tier; mechanical sweeps (regression suites) run on sonnet; never drop architect/code-reviewer/security-auditor below sonnet.
- **janitor** · Review BEFORE the expensive gate: code-reviewer first (cheap), apply its fixes, THEN the ux-qa/e2e gate on the final diff — a fix landing mid-gate forces a paid re-gate.
