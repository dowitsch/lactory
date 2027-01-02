# The old kit: features

> **This is the older kind of factory.** `lactory new` still installs it, so a new factory looks like this page. The factory the author runs every day is the newer one: see [Features](../features.md).

What a factory made from `kit/` can do. HQ features are the same for both kinds and are in [Features](../features.md#the-hq).

The screenshots show a demo factory with sample data.

## The factory console

Each factory has its own console. You reach it through the HQ, or directly on its port.

### Conversations

Every lane has a conversation: Builder (the foreman), Product, Quick dev, UX, Janitor, and Bob when enabled. You write to a lane and read its reports. A session sleeps when idle; your next message wakes it and resumes the same conversation.

![Product chat](../assets/screenshots/old-kit/product-chat.png)

- Attach files (screenshots, PDFs, notes up to 25 MB) and agents can read them. `kit/factory/server/context.mjs`
- Dictate a message and have replies read aloud. Uses ElevenLabs if you add a key, otherwise the browser's own speech. `kit/factory/server/voice.mjs`
- Slash commands and a command palette (`⌘K`) that jumps to any page, lane or card.

![The command palette over the board](../assets/screenshots/old-kit/command-palette.png)

### Inbox and gates

Everything that needs you is in one place: permission requests, questions from agents, and gates. A gate is a decision an agent may not take alone, such as adding a dependency.

![The Inbox with one open gate](../assets/screenshots/old-kit/inbox.png)

The same gate also shows in the conversation of the lane that asked:

![A gate with Approve and Reject](../assets/screenshots/old-kit/approval-gate.png)

### The board

Columns: Backlog, Building, Review, Waiting, Done. **New idea** adds a card. Open a card to see its stages, notes, fix rounds and ship attempts, to pick the model that builds it, and to approve it or send feedback.

![The board](../assets/screenshots/old-kit/board.png)

![A card ready for review](../assets/screenshots/old-kit/card-review.png)

Code: `kit/factory/server/public/v2/js/board.js`, `cardpanel.js`; storage in `kit/factory/lib/store.mjs`.

### The Factory page

A map of your factory: you, the teams, the board, shared files and Live, with arrows for who may do what.

- **Watch** shows the state right now and can replay how a card travels.
- **Edit** lets you add teams and files, edit agents, add checks and outside tools, save the design and undo changes.

![Watch](../assets/screenshots/old-kit/factory-watch.png)

![Edit](../assets/screenshots/old-kit/factory-edit.png)

Details: [components/factory-designer.md](factory-designer.md).

### Pulse

Numbers for the last 6 hours, 24 hours or 7 days:

- how many things went live per day,
- dollars per shipped card,
- change failure rate,
- share of spending that went into features.

Below that: tokens now, CI results, who is working on what, each lane's card and stage, and recent ships.

![Pulse](../assets/screenshots/old-kit/pulse.png)

Code: `kit/factory/server/public/v2/js/pulse.js`, `pulse-logic.js`.

### Janitor page

What the factory's janitor tracks: health probes, incidents, tunings with before and after numbers, cost per agent, and the changes it made.

![The Janitor page with health, incidents and cost per agent](../assets/screenshots/old-kit/janitor.png)

Code: `kit/factory/lib/janitor-stats.mjs`.

### Settings

Full send, Avenger mode, notifications, voice replies, automatic pick-up of cards, usage this session, and the advanced view that shows every lane.

![Settings](../assets/screenshots/old-kit/settings.png)

### On a phone

The console has a phone layout with a tab bar. It can be added to the home screen (it has a web app manifest).

<img src="../assets/screenshots/old-kit/console-phone.png" alt="The console on a phone" width="320">

## The team and its lanes

A **lane** is a long-lived Claude Code session with a role. A lane leads **agents**, which are subagents it dispatches.

| Lane | What it does | Default |
|---|---|---|
| **Builder (foreman)** | Takes the next card, plans it, dispatches builders and reviewers, puts up the preview. | on |
| **Second builder (lane B)** | A second foreman in its own worktree, for another merge train. Works only under full send. | off |
| **Product** | Brainstorms with you, has the spec written, adds cards. Never writes code. | on |
| **Quick dev** | Small direct changes you ask for, shipped without spec or preview. | on |
| **Janitor** | Keeps this factory healthy and improves it. Woken on trouble and by the Chief. | on |
| **UX** | Agrees a UX vision with you, then polishes the interface view by view on the branch `ux/main`. | on, its loop starts when you say go |
| **Bob** | Answers your app's users. Read-only. | off |
| **Your own teams** | Added in the designer, each with a leader, agents, a model and what wakes it. | none |

The 18 agents and their models are listed in [components/agent-team.md](agent-team.md).

**Self-improvement** is built in:

- Any agent can record a rule with `factory.mjs learn`. Every later session reads it.
- The janitor turns repeated mistakes into mechanical fixes: a test, a make target, a hook.
- A retro runs after shipped cards.

## Quality and safety

| Feature | What it does | Code |
|---|---|---|
| **CI gate** | `make ci` runs lint, static analysis, tests, a clock-shifted test run, a real-Redis test run, JS tests, the asset build, a built-page smoke test and the console's own tests. | `kit/Makefile` |
| **Stop gate** | An agent cannot end its turn while code changed since the last green `make ci`. | `kit/.claude/hooks/stop-gate.mjs` |
| **Guard** | Denies or asks before risky commands and edits. | `kit/.claude/hooks/guard.mjs` |
| **Lean pipeline** | Small cards get one builder and one review; medium and large cards a short plan with at most 4 or 8 slices. A plan that is too big is refused and the card is cut. | `kit/factory/foreman.md`, `kit/factory/bin/plan-check.mjs` |
| **Reviews** | One review per card by `code-reviewer`, security included. `security-auditor` joins for login, permissions, secrets, public access, health data or payments. | `kit/.claude/agents/` |
| **Usage check** | For a card with a screen, a QA agent uses the result once at phone and tablet size before you see it. | `kit/factory/foreman.md` |
| **Model wall** | Sessions and their subagents can only run Opus, Sonnet or Haiku. | `kit/factory/lib/models.mjs` |
| **Usage limits** | Every session reports the account's 5-hour and weekly usage. The levels are *ok*, *slow* (optional work waits), *brake* (only the first builder starts new cards) and *stop* (no lane is nudged until the reset; your chat still works). The HQ shows the current level. | `kit/factory/lib/usage-limit.mjs`, HQ `/api/limits` |
| **Avenger mode** | A switch in Settings: only the Avengers, a senior team on Opus, work. Every other lane pauses; the Chief pauses only for factories it can check ([details](../avengers.md#when-the-chief-pauses)). When you switch back, the janitor debriefs every lane from the avenger report. See [avengers.md](../avengers.md). | `kit/factory/server/server.mjs`, `kit/factory/prompts/avengers.md` |
| **Backup before data loss** | A migration that removes data does not go live without a fresh production backup. | `kit/scripts/backup-before-drop.sh`, `kit/factory/lib/data-loss.mjs` |
| **Tests may not shrink** | The shipper refuses a merge with fewer tests or assertions than `main`, unless a card note says why. | `kit/scripts/ship.sh` |
| **Dependency check** | `factory.mjs dep` approves popular, maintained packages by itself; others need a gate. | `kit/factory/bin/factory.mjs` |
| **Design rules** | After you save a design, who may dispatch whom and who may touch which file is enforced. | `kit/.claude/hooks/design-gate.mjs` |
| **Your own checks** | Commands you add in the designer run when a team finishes; a red one sends it back to work. | `kit/.claude/hooks/design-checks.mjs` |
| **Chief guard** | The Chief cannot touch production, secrets, a factory's app code, or push. | `hq/chief-guard.mjs` |

What these guards do and do not cover is in [security.md](../security.md).

## Shipping

| Feature | What it does |
|---|---|
| **Previews** | `make preview-up ID=T-004` builds the production image for a card's branch and starts it with its own database. Local port, or `https://<card>.<PREVIEW_DOMAIN>` behind your proxy. |
| **Approve** | Moves the card to *approved*. The console starts the shipper. |
| **Shipper** | In its own worktree: merge into `main`, run the tests on the result, deploy, move `main`, smoke-test production, remove the preview. One ship at a time. |
| **Merge trains** | Cards stacked on each other ship together when the last one is approved. |
| **Production** | Optional. On this host or another server over ssh. Without it, shipping means merging to `main`. |
| **Hotfix cards** | If the production smoke test fails after a deploy, a HOTFIX card goes to the top of the board. |
| **Full send** | Finished cards are approved and shipped without a preview or your review. Gates and questions are answered automatically. Hard limits stay: production only through the shipper, no `.env` edits, no `git push`, no piping `curl` into a shell. |
| **Backups** | `make prod-backup` dumps the production database and archives uploads. |

Details: [components/ship-pipeline.md](ship-pipeline.md) and [production.md](../production.md).

## The mini factory

`mini/` turns a copy of an existing factory into a small one: two builders that do a whole card themselves, one QA check, a Product chat, a janitor that wakes only on trouble. It was made to cut the tokens each session loads. The scripts (`mini/apply.mjs`, `register.mjs`, `cutover.sh`) were written for the author's own factory. `lactory new` does not run them; its own *Mini* design is a saved design of the kit.

## Not built

- **Performance loop.** `factory/config.json` has a `layers.perf` entry marked as planned and switched off.
