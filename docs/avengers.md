# 🦸 Avenger mode

> **This page describes the old kit**, the kind of factory `lactory new` installs today. The newer factory works differently: see [Features](features.md) and [The engine](engine.md).

A budget mode for when the week's usage limit is close. One switch in a factory's **Settings** (next to Full send, also in
the command palette): only the **Avengers** keep working — a small senior team, one expert per role, every one on Opus.
Everything else pauses.

| | Normal mode | Avenger mode |
|---|---|---|
| Builders A/B, UX loop, Product, Quick, Bob, own teams | work | **paused**: a running turn stops now and resumes later; messages wait in their queue |
| Janitor (factory) | wakes on trouble | **asleep**; debriefs every lane when the mode ends |
| Chief Janitor (HQ) | hourly + wake-ups | **asleep** while it sees a factory in Avenger mode (the limit is per account; see [below](#when-the-chief-pauses)); the human can still write to it |
| Avengers | work **only when the human writes to them** (senior-only jobs) | take cards from the board like a builder lane (lane `avengers`, own tree), decide alone |
| Shipping approved cards, previews, workers | as usual | as usual (no tokens) |

## The team (designer → Avengers)
Built-in team `avengers` in the Standard and Mini designs: leader model `opus`, members product-owner, architect,
ui-designer, laravel-engineer, vue-engineer, test-engineer, code-reviewer (one each). In the designer you change the
members, the leader's model or switch the team off. Subagents run on the leader's model too
(`CLAUDE_CODE_SUBAGENT_MODEL`, and the prompt tells the leader to pass the model on every Agent call).
`config.json` → `avengers: { enabled, model, dir }` (dir = their worktree; default `PROJECT_HOME/lane-avengers`).

## When the Chief pauses
The HQ finds the mode by reading `factory/state/avenger.json` in the factory's tree, and it only knows that tree for
registry entries with a `team` field (`avengerFactories()` in `hq/chief.mjs`). Adopted factories registered with `--root`,
links made with `--team` and mini factories have one. **Factories made with `lactory new` do not, so the Chief keeps its
schedule while they are in Avenger mode.** To save its tokens as well, set `"enabled": false` in `~/.lactory/chief.json`
until the week is over. While the Chief is paused, **Run now** is skipped too; only a message from you reaches it.

## Taking over paused work
- **Builder cards**: no free card → the Avengers take over the top in-progress card of a paused builder lane (A/B) and work
  in THAT lane's tree (card flag `adopted`, notes on the card). When normal mode is back they commit their WIP and write a
  handover note; the lane stays held until the Avengers are idle, then gets the card back with a message ("read the notes").
- **Loops (UX rounds)**: a loop doesn't work from the board, so every loop lead keeps a **loop brief**
  `factory/state/shared/loop-<lane>.md` (tree + branch, how work ships, Now, an ordered `## Next` checklist). The console
  adds this rule to the loop's prompt. Nothing else free → the Avengers take the first open Next item, work in the loop's
  tree, tick it and log it under `## 🦸 Done by the Avengers`. The loop's next round after the mode starts with a REVIEW of
  those entries (the console puts them in front of the round message).
- Gate answers go to the lane that owns the card (they used to go to lane A only).

## The avenger report
`factory/state/shared/avenger-report.md`. The console writes a header when the mode starts and, when it ends, a line with
every card on the Avengers' lane. The Avengers append one block per card or decision (what changed, decisions, who must
know). When normal mode is back the Avengers write their last block; then (once they are idle, at most 15 min) the
console wakes the Janitor with a **DEBRIEF**: read the report, tell each lane what it missed, archive the report as
`avenger-report-<time>.md`.

## Who decides
Only the human switches the mode (Settings / palette / `POST /api/avenger {on}`). `node factory/bin/factory.mjs avenger`
only prints it. The Chief and the janitors must never switch it or give the Avengers work in normal mode.
