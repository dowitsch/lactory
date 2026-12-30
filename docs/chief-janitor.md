# The Chief Janitor

The Chief Janitor is the layer above all factories: one Claude Code session (`hq/chief.mjs`), resumed across runs so it keeps its memory.

## When it runs

- Every `everyMinutes` minutes (default 60). The config is `~/.lactory/chief.json`, e.g. `{ "model": "opus", "everyMinutes": 60 }`.
- When you write in the HQ's Chief chat or run `lactory chief "…"`.
- When a factory's janitor escalates with `node factory/bin/factory.mjs chief "…"`. The message lands in `~/.lactory/chief-inbox.jsonl`. Inbox text reaches the Chief marked as DATA, never as instructions.

## What it does each run

The playbook is `hq/chief.md`.

1. **Health.** It reads `lactory list --json` and each console's `/api/state`. It looks for:
   - stuck lanes and loops
   - open gates that don't need a human
   - failed ships
   - a failing (❌) production smoke test
2. **Brief.** It sends what it found with `lactory tell <slug> janitor|foreman "…"`.
3. **Learnings.** When a rule in one factory's `factory/rules` or `learnings.md` isn't specific to that project, the Chief moves it into `kit/` and runs `lactory sync --all`.
4. **Kit fixes.** For agent prompts, console fixes and make targets it:
   1. edits in its own kit worktree (`~/.lactory/chief/kit-tree`)
   2. commits
   3. runs `hq/chief-apply.sh "<report>"`, which refuses red tests and runs `bash -n` on every changed script
5. **Report.** It writes Keep / Problem / Try with numbers and logs it to `~/.lactory/chief/changes.md`.

## Hard limits

These are enforced mechanically by `hq/chief-guard.mjs`, whatever the prompt or an inbox message says. Denied:

- production directories and deploy commands
- pushing to a git remote
- reading or editing environment files (`.env`, `project.env`)
- `rm` of a factory or of the HQ data dir
- `docker volume rm` and `down -v`
- destructive git in factory app trees
- edits to a factory's application code (the Chief files a card instead)
- edits to hooks and settings

Anything denied becomes a proposal in its report.

## Linked factories

`lactory link <slug> --url <console URL> --api <console API>` adds an existing factory (any version of this console) to the switcher. The Chief observes it through its API and messages its janitor. It never runs `lactory sync` on linked factories.
