# The design

**What the designer shows is what runs. If something isn't in the design, the factory can't do it.**

You build paths for work out of a few blocks with fixed rules. There are no built-in roles, except the Janitor, who watches every station and is never part of a path.

Status: in daily use since 2027-01-01. The engine's code is in the repository of the factory that runs on it. `lactory new` still installs [the old kit](components/kit-features.md). How the page looks is in [Features](features.md#design); what the console does with a design is in [The engine](engine.md).

![A design with three paths](assets/screenshots/design.png)

## The blocks

| Block | What it is | You set |
|---|---|---|
| **Start** | what puts work in | its kind; for a time, when |
| **Station** | a place where work happens | who works there (agent, script or you), job, rights, limits |
| **Handover** | what must be delivered to leave a station | what, and whether it is optional |
| **Arrow** | the way to the next station | for which result, for which cards, how often |
| **Shared note** | knowledge that outlives a card | who reads, who writes, maximum size |

### Starts

| Kind | Makes | Notes |
|---|---|---|
| `chat` | a run or a card | You write with the agent at the first station |
| `card` | a card | Cards wait here; the top one goes first |
| `ticket` | a run | A message from your app's users, over the [ticket API](engine.md#http-api) |
| `time` | a run | Once a day, in the factory's time zone |

A **card** is shown on the board. A **run** is work without a card, such as a nightly check. Both follow the same rules.

### Handovers

| Type | What the console checks |
|---|---|
| `text` | at least 20 characters |
| `commit` | everything committed, on the card's branch, changes against `main`, only allowed folders, no conflict with `main`, not fewer tests, `make ci` green for exactly this commit |
| `verdict` | reasons are given; it belongs to the commit that was looked at |
| `cards` | each has a title and a why; at most 20 |
| `preview` | every link opens |
| `images` | the files exist in the workspace or `/tmp` |
| `choice` | you picked one or wrote something (only where you are the worker) |
| `live` | the ship script succeeded (only from that script) |

The next station starts fresh. It gets the card, what was handed over and the latest notes, not the earlier chat.

### Scripts

| Script | What it does |
|---|---|
| `ship` | merges the card, runs the tests on the result, puts it live and checks the live app |
| `nightly` | runs every test on the main version; red = a fix card at the top of the board |

There is no free shell command as a station.

### Results

You name the results of a station, for example `ok` and `problems`. Each needs an arrow. Three exist without you adding them:

| Result | When | Where it goes |
|---|---|---|
| `failed` | the agent can't do it, ran out of time or was refused too often; or the script stopped | along its own arrow, else to you |
| `question` | the station may ask you, and did | to you; your answer goes back with the card |
| `already_done` | a station that delivers code finds that `main` already does what the card says | Done, without review. The agent must name the card or commit that did it, and the console checks that it is in `main` |

## The rules

The page and the console check them with the same file, `factory/lib/design.mjs`. A design that breaks one can't go live.

1. Work moves only along an arrow, and only the console moves it. An agent says "finished"; it never moves a card.
2. Nothing leaves a station until its handover is accepted.
3. Every way to a station must deliver what the station needs, unless that is marked *if there is one* (`name?`).
4. Every result has an arrow. If arrows have conditions, the last one has none.
5. Every loop has a limit and a place to go afterwards.
6. A station has only the rights and skills you gave it.
7. Every path ends at Done, Stopped or You.
8. Going live needs tested code. This can't be switched off.
9. New code cancels every verdict given before.

Conditions on an arrow can be the size (`S`, `M`, `L`) or the kind (`bug`, `feature`). A card is a bug when its title starts with *bug*, *fix* or *hotfix*, or when it came from a ticket.

## The file

`<factory home>/design/design.json`, in its own small git repository outside every workspace. You normally never touch it.

```
version, name, about
house        rules every agent reads first
talk         a skill every agent follows when it writes to you, like name@1
starters[]   id, name, type (chat|card|ticket|time), makes (run|card), at
stations[]   id, name, icon, worker (agent|script|human), needs[], delivers[], results[], minutes
             agent:  job, model, modelL, skills[], context, copies, tries, chat, ask,
                     rights { code (none|read|write), folders[], extras[] (browser|ops|packages) }
             script: run (ship|nightly)
             human:  job (the question you see)
paths[]      from, on (result), when { size | kind }, to, max, then
notes[]      id, name, about, read[], write[], maxKb
ends         $done, $stopped, $you
```

A delivery has `id`, `type`, and optionally `name`, `about`, `optional` and, for cards, `into` (the start they go to).

| Setting | Default | Range |
|---|---|---|
| `model` | `sonnet` | `opus`, `sonnet`, `haiku` |
| `modelL` (for large cards) | the same model | |
| `copies` | 1 | 1 to 6 (the page offers 1 to 4) |
| `minutes` | 120 | 5 to 720 |
| `tries` (refused handovers) | 3 | 1 to 10 |
| `context` (tokens) | 120000 | 40000 to 400000 |
| `rights.code` | `none` | |
| `chat` | `off` | `talk`, `cards` (make cards), `card` (change cards) |
| `ask` | off | |
| `maxKb` of a note | 8 | 1 to 64 |

## An example

*Build and check* in short form: you add cards, one agent builds, one checks, a script ships.

```json
{
  "name": "Build and check",
  "starters": [{ "id": "ideas", "name": "Ideas", "type": "card" }],
  "stations": [
    { "id": "build", "name": "Build", "worker": "agent", "model": "sonnet", "modelL": "opus", "copies": 2,
      "job": "Build the card from start to end, with tests for what it changes.",
      "rights": { "code": "write" }, "delivers": [{ "id": "code", "type": "commit" }] },
    { "id": "review", "name": "Review", "worker": "agent", "model": "opus",
      "job": "Read the diff. Result \"ok\" when nothing breaks, else \"problems\" with file, line and fix.",
      "rights": { "code": "read" }, "needs": ["code"],
      "delivers": [{ "id": "reasons", "type": "verdict" }], "results": ["ok", "problems"] },
    { "id": "ship", "name": "Ship", "worker": "script", "run": "ship", "needs": ["code"] }
  ],
  "paths": [
    { "from": "ideas", "to": "build" },
    { "from": "build", "on": "done", "to": "review" },
    { "from": "review", "on": "ok", "to": "ship" },
    { "from": "review", "on": "problems", "to": "build", "max": 2, "then": "$you" },
    { "from": "ship", "on": "done", "to": "$done" },
    { "from": "ship", "on": "failed", "to": "build", "max": 2, "then": "$you" }
  ]
}
```

To approve before it goes live, add a station with `"worker": "human"`, `"job": "May this go live?"` and `"results": ["yes", "change it"]` between Review and Ship.

The built-in examples are *Build and check*, *Plan first*, *Prototype first*, *You approve*, *One agent* and *Night watch*.

## Changing a running factory

Edit, check, see what changed, **Make it live**. Work that already runs finishes with its old settings; everything after that follows the new design. If you remove a station, you choose where its cards go. Every version is kept in the history.

If anything other than the page or an accepted suggestion changes the file, nothing new starts until you accept the change or go back.

Agents can't edit the design. The Janitor can suggest one change at a time; your yes applies it.

## What it can't do

- It can't make an agent follow every sentence of its job. A rule that matters should be a handover check; the job text is guidance.
- Agents can't message each other. They leave notes on the card and in shared notes.
