# Upgrading factories (`lactory sync`)

Each factory records the kit commit it was built from in `factory/kit.json`. `lactory sync <slug>` (or `--all`):

1. Resets the factory's **janitor** worktree to its main.
2. Computes `git diff <recorded>..<current> -- kit/` in this repo.
3. Applies that diff with `git apply -3`, a 3-way merge. Local edits made by the factory's janitor survive. A real conflict stops the sync, and the sync reports it.
4. Commits as `chore(kit): sync <from>..<to>` and publishes through the factory's own `scripts/factory-apply.sh`. The console restarts only when all lanes are idle.

`--dry-run` lists the files that would change.

**Project-owned files, never touched by sync:**

- `CLAUDE.md`, `factory/vision.md`, `factory/kit.json`
- `tests/`, `database/`
- your application code in `app/`, `resources/` and `routes/`

Rules your factory learned stay in its tree. The Chief promotes the generic ones into `kit/`, so the next sync carries them to every factory.

## Upgrading lactory itself

```bash
cd lactory && git pull && ./lactory up     # rebuilds the image, restarts the HQ
./lactory sync --all                             # carry kit changes into every factory (through their janitors)
./lactory recreate <slug> --yes                  # optional: move a console onto the new image (interrupts running agents)
```

Factory containers keep running on the image they were created from until you recreate them. That's safe: kit code lives in each factory's own tree and reaches it through `lactory sync`. The image only carries tools (node, git, docker CLI, Claude Code).

**From agent-factory (the old name):** pull, then run `./lactory up`. Your state stays in `~/.agent-factory` and keeps being used, also if a `~/.lactory` folder appears. `af` still works. To go back to a version from before the rename, run `docker rm -f af-hq` first, check out the old version, then `./af up`.
