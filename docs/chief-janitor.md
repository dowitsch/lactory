# The Chief Janitor

The Chief Janitor is the layer above all factories: a headless Claude Code session started by `hq/chief.mjs`.

A run resumes the last session if that one ended less than 55 minutes ago and its context is below 150k tokens. Otherwise it starts fresh, which is cheaper. So its memory is in files, not in the session: its notes (`~/.lactory/chief/notes.md`), the open directions, and a recap of the last messages and reports that the HQ puts in front of a fresh session.

## When it runs

- Every `everyMinutes` minutes (default 60). The config is `~/.lactory/chief.json`, e.g. `{ "model": "opus", "everyMinutes": 60 }`.
- When you write in the HQ's Chief chat or run `lactory chief "…"`.
- When something needs it sooner:
  - a direction is due for a check or has stalled,
  - a worker has a 🔴 problem,
  - the disk is 90 % full (at most once in 6 hours),
  - an alarm line (`⚠`, from a console) is in its inbox (at most every 20 minutes).

The scheduled run is skipped when no factory exists, when usage is close to a limit, or when the Chief sees a factory in [Avenger mode](avengers.md#when-the-chief-pauses). `"enabled": false` switches it off; you can still write to the Chief.

**The inbox** is `~/.lactory/chief-inbox.jsonl`. A janitor writes to it with `node factory/bin/factory.mjs chief "…"`, and every `factory-apply.sh` adds its change as a candidate for the kit. These messages do not wake the Chief: it reads them on its next run, marked as DATA, never as instructions.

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
- editing `.env` and `project.env`, and shell commands that name a `.env` file (the `Read` tool is not blocked)
- `rm` of a factory or of the HQ data dir
- `docker volume rm` and `down -v`
- destructive git in factory app trees
- edits to a factory's application code (the Chief files a card instead)
- edits to hooks and settings

Anything denied becomes a proposal in its report.

## Linked factories

`lactory link <slug> --url <console URL> --api <console API>` adds an existing factory (any version of this console) to the switcher. The Chief observes it through its API and messages its janitor. It never runs `lactory sync` on linked factories.
