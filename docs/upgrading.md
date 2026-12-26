# Upgrading factories (`af sync`)

Each factory records the kit commit it was built from in `factory/kit.json`. `af sync <slug>` (or `--all`):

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

## Upgrading agent-factory itself

```bash
cd agent-factory && git pull && ./af up     # rebuilds the image, restarts the HQ
./af sync --all                             # carry kit changes into every factory (through their janitors)
./af recreate <slug> --yes                  # optional: move a console onto the new image (interrupts running agents)
```

Factory containers keep running on the image they were created from until you recreate them. That's safe: kit code lives in each factory's own tree and reaches it through `af sync`. The image only carries tools (node, git, docker CLI, Claude Code).
