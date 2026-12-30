# Factory designer

**Why:** the owner could not see how teams work together or change it. The design is now a file the factory runs from, with a map to edit it.

- **Source of truth:** `factory/design.json` on main. Missing = the kit's `factory/designs/standard.json`, shown but not enforced, so existing factories behave as before. `lactory sync` never touches it.
- **Rules:** `factory/lib/design.mjs` (pure, also served to the browser). Enforced by `.claude/hooks/design-gate.mjs` (members, files), `design-checks.mjs` (own checks on Stop), `factory/bin/factory.mjs` (board, messages) and `/api/prompt`.
- **Own teams:** `factory/server/teams.mjs`; one session and one worktree (`lane-<id>`) each; wake-ups are capped per day.
- **Saving:** own worktree `designer`, one commit `design: …`, published by `scripts/factory-apply.sh` like the Janitor's changes. History = git log of the files that define the factory; Undo = revert.
- **Reuse:** `AF_HOME/designs/*.json` (design + its agents), `AF_HOME/library/agents/*.md`.
- **Locked:** the safety guard, protected files, acting as another team. The Janitor may edit the design (it shows in the history) and always reaches every team and the board.
- **Not covered:** hiding a file from a script that builds its name at run time; machines (set in the HQ) are not on the map.

## Moving to a new factory

- `lib/move.mjs` (pure: who leaves, card choices, what to write on the board) and `server/move.mjs` (closing → handover → check → switching → done; held / failed / cancelled). State: `factory/state/design-move.json`, so a restart carries on.
- Every step is code with a time limit (15 min to go idle, 5 min for a note or the check). Agents only add knowledge.
- Cards change team at the boot of the new factory, never before. The same step catches teams that vanished without a move.
- Hooks and commands follow `design-active.json` (written at boot): new rights start together with the teams they were made for.
