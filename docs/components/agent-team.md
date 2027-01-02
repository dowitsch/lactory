# Agent team

> **This page describes the old kit**, the kind of factory `lactory new` installs today. The newer factory works differently: see [Features](../features.md) and [The engine](../engine.md).

A factory's work is done by two kinds of Claude Code session:

- **Lanes** are long-lived sessions the console starts. Each has a role, a prompt and its own git worktree.
- **Agents** are subagents a lane dispatches for one job. They are defined in `kit/.claude/agents/*.md`.

## Lanes

| Lane | Prompt | Works in | Role |
|---|---|---|---|
| Foreman (shown as *Builder*) | `factory/foreman.md` | `app/` | Runs the Kanban loop: one card per session, from branch to preview. |
| Foreman B | `factory/prompts/lane-b.md` | `lane-b/` | A second foreman for another merge train. Runs only under full send. Needs enough cores. |
| Product | `factory/prompts/product.md` | `app/` | Brainstorms with you, has specs written, adds cards. Never runs git, make or Docker. |
| Quick | `factory/prompts/quick.md` | `quick/` | Small changes you ask for directly. Creates a card that is already approved, so the shipper takes it. |
| Janitor | `factory/prompts/janitor.md` | `janitor/` | The boss of this factory's tooling. Changes agents, prompts, hooks, scripts and the console through `factory-apply.sh`. |
| UX | `factory/prompts/ux.md` | `lane-ux/`, branch `ux/main` | Agrees a vision with you, then runs a loop that redesigns one view per round. |
| Bob | `factory/prompts/bob.md` | `bob/` | Read-only support for your app's users. Off by default. |
| Avengers | `factory/prompts/avengers.md` | `lane-avengers/` | A senior team, one expert per role, on Opus. In normal mode it answers only you. In [Avenger mode](../avengers.md) it is the only lane that works. |
| Your teams | Written in the designer | `lane-<id>/` | Whatever you define. |

Prompts are read at the start of each session, so an edit applies to the next session without a restart. Placeholders such as `{{TEAM}}` and `{{APP_URL}}` are filled from `project.env` (`promptVars` in `kit/factory/lib/project.mjs`).

Every session also loads the app's `CLAUDE.md`, which imports `AGENTS.md` (Laravel Boost's guidelines) and `factory/learnings.md`. The foreman playbook is kept out of `CLAUDE.md` on purpose: builders and reviewers never need it.

## Agents

| Stage | Agent | Model | Does |
|---|---|---|---|
| Product | `product-owner` | inherit | Specs, acceptance criteria, backlog order |
| Product | `requirements-engineer` | inherit | Turns a brainstorm into a complete spec |
| Product | `ux-critic` | inherit | Audits the app and proposes improvements |
| Plan | `architect` | opus | Technical plan, slices, who builds each slice |
| Plan | `release-manager` | sonnet | Merge trains: what builds on what, what ships together |
| Build | `laravel-engineer` | inherit | Models, controllers, jobs, Pest tests |
| Build | `laravel-engineer-junior` | sonnet | Lower-risk backend slices |
| Build | `vue-engineer` | inherit | Inertia pages, Vue components, TypeScript |
| Build | `vue-engineer-junior` | sonnet | Lower-risk frontend slices |
| Build | `ui-designer` | inherit | Visual design, Tailwind, the design system |
| Verify | `test-engineer` | sonnet | Test strategy, coverage, `make ci` |
| Verify | `browser-qa` | sonnet | Checks pages of the running app |
| Review | `code-reviewer` | opus | Correctness, conventions, simplicity |
| Review | `security-auditor` | opus | OWASP, auth, validation, secrets |
| Review | `quality-auditor` | sonnet | Accessibility, performance, SEO |
| UX | `ux-qa` | sonnet | UI inventory, parity ledger, end-to-end tests for the UX lane |
| Ops | `devops-engineer` | sonnet | Docker, Makefile, CI, environment |
| Learn | `retro-coach` | sonnet | Retros, learnings, improvements to the factory |

*inherit* means the agent runs on the model of the lane that dispatched it. Models can be changed per agent in the designer, and per card on the board (opus or sonnet for the foreman).

**The model wall.** A factory runs on Opus, Sonnet and Haiku only (`kit/factory/lib/models.mjs`). Every session starts with that list as its allowed models, so it holds for subagents too. A saved model name outside the list becomes `opus`.

## How the foreman builds a card

From `kit/factory/foreman.md`. The **lean pipeline** at the top of that file wins over every other line in it:

| Size | Path | Limit |
|---|---|---|
| **S** and bugs | One builder does it all. A junior by default; a senior only for money, auth, secrets or data migrations. No architect, no spec run | 1 builder and 1 review |
| **M** | `architect` writes a short plan, then builders, then one review | At most 4 slices, plan at most 14 KB |
| **L** | The same. First question: can a smaller first version ship alone? | At most 8 slices, plan at most 24 KB |

`plan-check.mjs` enforces the limits. A card that does not fit is cut: the smallest usable version ships first and the rest becomes a new card.

The steps:

1. Start from a clean tree and create `feat/T-x` from the base the board gives.
2. Refine the card's spec into `docs/specs/T-x-<slug>.md`. Open questions are decided from the vision and learnings, and noted.
3. For medium and large cards, `architect` writes a plan with slices. `plan-check.mjs` rejects a slice of more than 8 files.
4. Dispatch each slice to the tier the plan names, in parallel, at most 3 builders at once and never two on the same files. Every brief carries the exact files to edit; the `brief-gate` hook refuses one that does not.
5. `make ci` must be green. Then **one review**: `code-reviewer` on the final diff, security included. `security-auditor` joins only when the card touches login, permissions, secrets, public access, health data or payments.
   **Use it once.** For a card with a screen, one `browser-qa` or `ux-qa` run opens the result at phone and tablet size and does what the card is for, start to end. After a fix, only the step that was red is repeated.
6. One commit on the branch. Fix rounds are amended into it.
7. Start the preview, move the card to *waiting* with a three-line note: what works, where to click, the risk.
8. End the turn. The next card starts in a fresh session.

A junior that answers `ESCALATE:` or fails twice is replaced by the senior for that slice.

## Rules and learning

| File | What it holds |
|---|---|
| `factory/vision.md` | What the app is for. Written from your pitch, refined by Product. |
| `factory/learnings.md` | Cross-cutting rules, loaded into every session. Kept short. |
| `factory/rules/laravel.md`, `vue.md`, `factory.md` | Area rules. An agent reads the one it touches. |
| `factory/state/janitor-notes.md` | The janitor's memory between runs. |
| `.claude/agents/*.md` | Each agent's own prompt; agents also keep project memory. |

The loop that keeps these useful:

1. An agent hits a trap and runs `node factory/bin/factory.mjs learn "<rule>"`.
2. The janitor runs `fold-learnings.mjs`, sorts new rules into the right file and commits.
3. A rule that would help every factory goes to the Chief (`factory.mjs chief "…"`), which moves it into `kit/`.
4. When the same mistake happens twice, the janitor makes it mechanical: a test, a make target or a hook.

## Commands for a direct session

`kit/.claude/commands/` adds slash commands for when you open Claude Code yourself in the team tree: `/feature`, `/iterate`, `/audit`, `/retro`, `/autonomy`, `/factory`, `/design-review` and `/design-deslop`.

## Autonomy and gates

`factory/config.json` sets the level (`strict`, `balanced`, `autopilot`) and when agents open a gate. Both are instructions in the agents' prompts. What the console enforces is which gates wait: with `team.auto` on (the default) it approves `spec` and `merge` gates at once and holds `dependency`, `destructive`, `agentChange` and `question`.

| Gate | Default | Meaning |
|---|---|---|
| `spec` | large cards only | The spec before the build. Waits for you only when `team.auto` is off |
| `merge`, `deploy` | Kanban | Not asked separately: your Approve on the card is the approval |
| `dependency` | always | Any Composer or npm add or remove, unless `factory dep` cleared the package |
| `destructive` | always | Database wipes, volume deletes, history rewrites |
| `agentChange` | always | Edits to agents, `CLAUDE.md`, hooks or settings |
