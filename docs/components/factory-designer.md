# Factory designer

> This page describes the designer that is in the kit and that `lactory new` installs. Its successor, with stations and paths instead of built-in teams, is specified in [The framework](../designer.md). It runs one factory today; its engine is not in this repository yet.

The **Factory** page of the console shows how a factory is organised and lets you change it. The design is data: `factory/design.json` on `main`. The console runs from it and the hooks enforce it, so the picture is what happens.

![The Factory page in Edit mode](../assets/screenshots/factory-edit.png)

## Watch and Edit

**Watch** shows the map with live state: what each team does now, the board counts, the last thing that went live. *How a card travels* replays the route of a card. *Allowed* shows the rights; *Last 24 h* shows who really talked to whom.

![The Factory page in Watch mode](../assets/screenshots/factory-watch.png)

**Edit** has these tools:

| Tool | What you can do |
|---|---|
| Click a card | Change a team: name, job, leader, members, model, what wakes it |
| Drag a card's dot onto another card | Connect two teams, or a team and a file or the board |
| **Add team** | A new team with a leader, agents and triggers |
| **Add file** | A shared file with who may read and write it |
| **Agents** | Edit an agent's description, instructions, model and tools; create new ones; keep one for your other factories |
| **Checks** | Switch the built-in checks and add your own commands |
| **Outside tools** | MCP servers a team may use |
| **Saved factories** | Load Standard, Mini or a design you saved; save the current one |
| **History** | Every change to the design, including the janitor's, each with **Undo** |

Nothing changes until you press **Save**. The change is committed and applied when your teams are free.

## What a design contains

The format is defined in `kit/factory/lib/design.mjs`; `kit/factory/designs/standard.json` is the reference.

| Part | Meaning |
|---|---|
| `teams` | Each has an `id`, a `name`, a `job`, a leader (agent and model), `members`, `triggers`, the MCP tools it may use, and optionally `enabled` |
| `files` | Shared files: `path`, a description, `write` and `read` lists (`*` means everyone) |
| `links` | From one team to another, with rights: `talk` (send a message), `work` (give work), `return` (send work back) |
| `board` | Who may `add`, `take`, `return` and `approve` cards |
| `checks` | `tests` (the CI gate), `briefs` (the brief gate), `format`, and `custom` commands |
| `mcp` | Outside tools by name: a command or a web address |
| `layout` | Positions on the map |

Eight teams are built in: `foreman`, `foreman-b`, `product`, `quick`, `janitor`, `ux`, `bob`, `avengers`. Models a team may use: `inherit`, `haiku`, `sonnet`, `opus`. The Builder can be switched off but not removed. The janitor always keeps its board and message rights, because it has to keep the factory running.

**Triggers** wake a team you added:

- a **schedule**, at least every 15 minutes,
- a **shared file** changed by someone else,
- a **card** reaching a state.

Such a team runs as its own Claude session in its own copy of the code, `~/factories/<slug>/lane-<id>` (`kit/factory/server/teams.mjs`).

### The two built-in designs

| Design | Teams on | For |
|---|---|---|
| **Standard** | Product, Builder, Quick dev, UX, Janitor, Avengers (Second builder and Bob off) | The full factory |
| **Mini** | Product, Builder, Quick dev, Janitor, Avengers | One builder with two engineers and a reviewer; light on your Claude plan |

Pick one when you create a factory: `lactory new "My App" --design mini`. Designs you save are stored in `~/.lactory/designs/` and offered for new factories on the same host.

## When rules are enforced

A factory that was never customised runs the Standard design, shown but **not enforced**. From your first save on, the design is enforced by `kit/.claude/hooks/design-gate.mjs` for every session the console started:

- a team may only dispatch its own members,
- messages, work and returns need the matching link right,
- board commands need the matching board right (`factory.mjs` checks this too),
- reads and writes of shared files need the matching file right.

**One limit:** file rights cover the normal ways to read and write. A write from a script is noticed afterwards and put back. A script that hides which file it reads cannot be stopped. Do not use file rights to keep a secret from an agent.

## Validation

Saving is refused, with a plain message, when for example:

- a team has no leader or uses an agent that does not exist,
- a schedule is shorter than 15 minutes,
- a shared file is a protected path (`.env`, anything with "secret", `.claude/`, `factory/design.json`),
- an outside tool's definition contains a key. Keys go into `secrets/mcp.env` and are referenced as `${NAME}`.

If the design changed while you were editing, saving asks you to reload first.

## Moving to a new factory

A change that makes a team leave (you switch it off, delete it or load another saved design) cannot simply be saved while that team may hold work. **Save** becomes **Move…** and the old factory closes in order (`kit/factory/lib/move.mjs`, `kit/factory/server/move.mjs`):

```mermaid
flowchart LR
  closing[Closing<br/>no new cards start] --> handover[Handover<br/>leaving teams write notes]
  handover --> check[Check<br/>the janitor confirms<br/>nothing is lost]
  check --> switching[Switching<br/>the new design starts]
  switching --> done([Done])
  closing -.->|Cancel| cancelled([Cancelled])
  closing -.->|Switch now| switching
```

1. No new cards are started. For each open card of a leaving team you choose: finish it first, give it to another team, or put it back on the board.
2. Unfinished code is saved on a branch. Leaving teams write a handover note into the shared files.
3. The janitor checks that nothing is lost.
4. The new factory starts; its teams pick up the cards and the notes.

Every step is code with a time limit, so an agent that does not answer cannot block the move. The state is a file, so a console restart in the middle carries on. You can cancel until the switch starts, or press **Switch now** to skip the waiting.

Your app, its database, the board and the Live site are not touched. **Undo** in the history brings the old teams back, not the work done since.

## The janitor and the design

The janitor may change agents and the design too. Its prompt binds it to rules that protect your choices: one change per commit with a plain subject, never loosen a right you set without asking, never remove a team or switch one off. Those changes appear in the History with an Undo. The console shows a dot when the newest change was not yours.
