# Upgrading factories (`lactory sync`)

Each factory records the kit commit it was built from in `factory/kit.json`. `lactory sync <slug>` (or `--all`):

1. Lists the kit files that changed between the recorded commit and the current one.
2. Resets the factory's **janitor** worktree to its main. If that tree holds unpublished work, the sync stops with `janitor-busy` and changes nothing.
3. Merges each file on its own with `git merge-file` (3-way: old kit, factory, new kit). Local edits survive. A file the factory removed stays removed.
4. Commits as `chore(chief): kit sync <from>..<to> (<n> files)` and publishes through the factory's own `scripts/factory-apply.sh`. The console restarts only when all lanes are idle.

**Conflicts do not stop the sync.** Clean files land. A conflicting file keeps the factory's version and is listed under `conflicts` in `factory/kit.json` with its commit range. Merge it by hand; this shows what the kit changed:

```bash
git -C <lactory checkout> diff <from> <to> -- kit/<file>
```

| Option or state | Effect |
|---|---|
| `--dry-run` | Lists the files that would change |
| `syncHold: "<why>"` in the factory's registry entry | The sync answers `held`. `--force` overrides it |
| Factory runs on the newer engine | Refused: the kit is never merged into it |
| Linked factory | Refused: change it through its janitor |

**Project-owned files, never touched by sync:**

- `CLAUDE.md`, `factory/vision.md`, `factory/kit.json`, `factory/design.json`
- `tests/`, `database/`
- your application code in `app/`, `resources/` and `routes/` (the kit does not contain any)
- anything you list under `owned` in `factory/kit.json`

Rules your factory learned stay in its tree. The Chief promotes the generic ones into `kit/`, so the next sync carries them to every factory.

## Upgrading lactory itself

```bash
cd lactory && git pull && ./lactory up     # rebuilds the image, restarts the HQ
./lactory sync --all                             # carry kit changes into every factory (through their janitors)
./lactory recreate <slug> --yes                  # optional: move a console onto the new image (interrupts running agents)
```

Factory containers keep running on the image they were created from until you recreate them. That's safe: kit code lives in each factory's own tree and reaches it through `lactory sync`. The image only carries tools (node, git, docker CLI, Claude Code).

**From agent-factory (the old name):** pull, then run `./lactory up`. Your state stays in `~/.agent-factory` and keeps being used, also if a `~/.lactory` folder appears. `af` still works. To go back to a version from before the rename, run `docker rm -f af-hq` first, check out the old version, then `./af up`.
