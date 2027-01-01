# Factory designer: the framework

Status: built and used by Foli (`foli-mini`) since 2027-01-01. The code is in Foli's repo (`factory/`). `lactory new` still installs the old kit.

## Goal

**What the designer shows is what runs. If something isn't in the design, the factory can't do it.**

You build your own paths for work out of a few blocks with fixed rules. Lactory ships no fixed roles. Only the Janitor is always there: he represents the Chief layer, watches every station and is never part of a path.

The loop: idea → build the factory → run it a few days → read the KPIs → change it.

## The five blocks

| Block | What it is | You set |
|---|---|---|
| **Station** | a place where work happens | who works there (agent, script or you), job, skills, rights, copies |
| **Handover** | what must be delivered to leave a station | deliverables and their checks |
| **Path** | an arrow to the next station | when it is used |
| **Starter** | what puts work in | your chat, a card you add, a ticket, a time, an alarm |
| **Shared note** | knowledge that outlives a card | who reads, who writes, maximum size |

A starter makes a **card** (shown on the board) or a **run** (a chat or a nightly check, not shown on the board). Both follow the same rules.

## The rules

The designer checks these while you draw and says in plain words what is wrong. A design that breaks one can't be started.

1. Work moves only along a path, and only the console moves it. An agent says "finished"; it never moves a card.
2. Nothing leaves a station until its handover checks pass.
3. A station says what it needs. Every route to it must deliver that, unless it is marked optional (`spec?`).
4. Every result of a station has a path. If paths have conditions, the last one has none.
5. Every loop has a limit and a place to go afterwards.
6. A station has only the rights and skills you gave it.
7. Every path ends in Done, Stopped or You.
8. Going live needs a tested commit, in every factory. This one can't be switched off.
9. A new commit cancels every verdict and test result made for an older one.

If a station crashes, runs out of time or fails its checks three times, its result is `failed`. Without a path of its own, `failed` goes to You.

## Handover types

| Type | Checks code can run |
|---|---|
| `text` | required sections are there, maximum length |
| `commit` | tests green for this commit, only allowed folders changed |
| `verdict` | one of the allowed answers, made for the current commit |
| `choice` | you picked one; your comment is attached |
| `preview` | the link answers |
| `images` | at least n files |
| `cards` | each has a title and a why; names the starter they go into |
| `live` | the smoke test passed |

The next station starts fresh: it gets the card and the deliverables it needs, not the earlier chat. A new type is allowed only together with a check that code can run.

## Talking to each other

- **Card notes:** anything about one card. The default.
- **Shared notes:** lasting knowledge. Each has a size limit. Workers add entries; the Janitor merges, shortens and archives.
- **Ask:** one question on a card to another station, visible to you. Off by default.
- There is no free messaging between agents.

## Talking to you

Each agent station has the switch **Talks to human**, off by default.

- **On:** the agent is in your chat list with its name and icon. You choose what the chat may do: `talk`, `cards` (create cards) or `card` (change the card it works on).
- **Off:** no chat, and the console refuses messages to it. You can still watch it read-only. Its questions land in your inbox on the card, and your notes on the card reach the next station that works on it.
- Several copies of one agent share one chat entry; you pick the card.
- The Janitor always has a chat, set apart at the bottom of the list.

## Skills

- One library in the HQ for all factories. You write a skill, import one, or draft it with Claude.
- A design pins the version (`laravel@1`), so editing a skill never changes a running factory by itself.
- The library shows each skill's size, who uses it and how often it was really loaded.

## The design file

`factory/design.json` is the only setup. No other file holds a model, tool list, prompt or right.

```
starters  id, type (chat|card|ticket|time|alarm), makes (card|run), at
stations  id, name, icon, worker (agent|script|human)
          agent:  job, model, skills[], context (tokens)
          script: run (a name from the kit's list, never free shell)
          rights: code (none|read|write), folders[], tools[]
          copies, minutes (time limit)
          needs[], delivers[] { id, type, checks… }, results[]
          chat (off|talk|cards|card), ask[]
paths     from, on (result), when (card field = value), to, max, then
notes     id, file, read[], write[], maxKb
ends      $done, $stopped, $you
```

Defaults: `copies` 1, `chat` off, `results` `["done"]`, `rights.code` none. The designer shows every default it uses.

## Six ideas in this format

Short form: jobs, icons and limits are left out where they add nothing.

### 1. One builder does everything

```json
{
  "version": 2, "name": "Solo",
  "starters": [{ "id": "idea", "type": "card", "makes": "card" }],
  "stations": [
    { "id": "build", "worker": "agent", "model": "sonnet", "skills": ["laravel@1", "vue@1"], "rights": { "code": "write" }, "copies": 2,
      "delivers": [{ "id": "commit", "type": "commit", "tests": "green" }] },
    { "id": "ship", "worker": "script", "run": "ship", "needs": ["commit"], "delivers": [{ "id": "live", "type": "live" }] }
  ],
  "paths": [
    { "from": "idea", "to": "build" },
    { "from": "build", "on": "done", "to": "ship" },
    { "from": "ship", "on": "done", "to": "$done" }
  ]
}
```

### 2. Spec, build, review, with a short way for small cards

```json
{
  "version": 2, "name": "Three agents",
  "starters": [{ "id": "idea", "type": "card", "makes": "card" }],
  "stations": [
    { "id": "spec", "worker": "agent", "model": "opus", "skills": ["laravel@1", "vue@1"], "rights": { "code": "read" },
      "delivers": [{ "id": "spec", "type": "text", "sections": ["Files", "Steps", "Edge cases", "Tests"] }] },
    { "id": "build", "worker": "agent", "model": "sonnet", "skills": ["laravel@1", "vue@1"], "rights": { "code": "write" }, "copies": 2,
      "needs": ["spec?", "verdict?"], "delivers": [{ "id": "commit", "type": "commit", "tests": "green" }] },
    { "id": "review", "worker": "agent", "model": "opus", "rights": { "code": "read" }, "needs": ["commit", "spec?"],
      "delivers": [{ "id": "verdict", "type": "verdict" }], "results": ["pass", "problems"] },
    { "id": "ship", "worker": "script", "run": "ship", "needs": ["commit", "verdict"], "delivers": [{ "id": "live", "type": "live" }] }
  ],
  "paths": [
    { "from": "idea", "when": { "size": "S" }, "to": "build" },
    { "from": "idea", "to": "spec" },
    { "from": "spec", "on": "done", "to": "build" },
    { "from": "build", "on": "done", "to": "review" },
    { "from": "review", "on": "pass", "to": "ship" },
    { "from": "review", "on": "problems", "to": "build", "max": 2, "then": "$you" },
    { "from": "ship", "on": "done", "to": "$done" }
  ]
}
```

### 3. Prototypes with variants, then you choose

```json
{
  "version": 2, "name": "Prototype first",
  "starters": [{ "id": "wish", "type": "chat", "makes": "card" }],
  "stations": [
    { "id": "prototype", "worker": "agent", "model": "opus", "skills": ["vue@1", "design@1"], "chat": "card",
      "rights": { "code": "write", "folders": ["prototypes/"] }, "needs": ["choice?"],
      "delivers": [{ "id": "variants", "type": "preview", "min": 2 }, { "id": "shots", "type": "images", "min": 2 }] },
    { "id": "choose", "worker": "human", "needs": ["variants", "shots"],
      "delivers": [{ "id": "choice", "type": "choice" }], "results": ["chosen", "again", "drop"] },
    { "id": "build", "worker": "agent", "model": "sonnet", "skills": ["laravel@1", "vue@1"], "rights": { "code": "write" },
      "needs": ["choice", "shots"], "delivers": [{ "id": "commit", "type": "commit", "tests": "green" }] },
    { "id": "ship", "worker": "script", "run": "ship", "needs": ["commit"], "delivers": [{ "id": "live", "type": "live" }] }
  ],
  "paths": [
    { "from": "wish", "to": "prototype" },
    { "from": "prototype", "on": "done", "to": "choose" },
    { "from": "choose", "on": "chosen", "to": "build" },
    { "from": "choose", "on": "again", "to": "prototype", "max": 5, "then": "$you" },
    { "from": "choose", "on": "drop", "to": "$stopped" },
    { "from": "build", "on": "done", "to": "ship" },
    { "from": "ship", "on": "done", "to": "$done" }
  ]
}
```

### 4. Bob: family support

`into` names the starter that new cards enter, here one in another path of the same factory.

```json
{
  "version": 2, "name": "Support",
  "starters": [
    { "id": "ticket", "type": "ticket", "makes": "run" },
    { "id": "idea", "type": "card", "makes": "card" }
  ],
  "stations": [
    { "id": "bob", "worker": "agent", "model": "sonnet", "rights": { "code": "read" },
      "delivers": [{ "id": "answer", "type": "text", "sections": ["Answer"] }, { "id": "bugs", "type": "cards", "min": 0, "into": "idea" }] },
    { "id": "build", "worker": "agent", "model": "sonnet", "rights": { "code": "write" },
      "delivers": [{ "id": "commit", "type": "commit", "tests": "green" }] },
    { "id": "ship", "worker": "script", "run": "ship", "needs": ["commit"], "delivers": [{ "id": "live", "type": "live" }] }
  ],
  "paths": [
    { "from": "ticket", "to": "bob" },
    { "from": "bob", "on": "done", "to": "$done" },
    { "from": "idea", "to": "build" },
    { "from": "build", "on": "done", "to": "ship" },
    { "from": "ship", "on": "done", "to": "$done" }
  ]
}
```

### 5. DevOps: a script ships, an agent only repairs

```json
{
  "version": 2, "name": "Shipping with repair",
  "starters": [{ "id": "idea", "type": "card", "makes": "card" }],
  "stations": [
    { "id": "build", "worker": "agent", "model": "sonnet", "rights": { "code": "write" },
      "delivers": [{ "id": "commit", "type": "commit", "tests": "green" }] },
    { "id": "ship", "worker": "script", "run": "ship", "needs": ["commit"], "delivers": [{ "id": "live", "type": "live" }] },
    { "id": "devops", "worker": "agent", "model": "opus", "skills": ["shipping@1"], "rights": { "code": "write" },
      "needs": ["commit"], "delivers": [{ "id": "commit", "type": "commit", "tests": "green" }] }
  ],
  "paths": [
    { "from": "idea", "to": "build" },
    { "from": "build", "on": "done", "to": "ship" },
    { "from": "ship", "on": "done", "to": "$done" },
    { "from": "ship", "on": "failed", "to": "devops", "max": 2, "then": "$you" },
    { "from": "devops", "on": "done", "to": "ship" }
  ]
}
```

### 6. Nightly check that creates cards

```json
{
  "version": 2, "name": "Nightly check",
  "starters": [
    { "id": "night", "type": "time", "at": "03:00", "makes": "run" },
    { "id": "idea", "type": "card", "makes": "card" }
  ],
  "stations": [
    { "id": "check", "worker": "agent", "model": "sonnet", "rights": { "code": "read" },
      "delivers": [{ "id": "found", "type": "cards", "min": 0, "into": "idea" }] },
    { "id": "triage", "worker": "human", "results": ["keep", "drop"] }
  ],
  "paths": [
    { "from": "night", "to": "check" },
    { "from": "check", "on": "done", "to": "$done" },
    { "from": "idea", "to": "triage" },
    { "from": "triage", "on": "keep", "to": "$you" },
    { "from": "triage", "on": "drop", "to": "$stopped" }
  ]
}
```

## What the screens take from the design

- **Board:** every station that handles cards is a column. Several paths are several rows. Runs get no column.
- **Card:** its own path, where it is now, what was handed over.
- **Chat list:** only agents with Talks to human on, then the Janitor.
- **Inbox:** everything waiting at a human station or at `$you`.
- **KPIs:** per station and per path: time, cost, send-backs, unused skills, peak context. Before and after each design change.

No screen has a built-in list of roles.

## Enforcement

1. **Clean start.** One launcher builds each session from the design: only its skills, tools, rights and prompt. Personal Claude settings and plugins stay out.
2. **No other way in.** A kit test fails if a model, tool list or prompt is hardcoded elsewhere. A missing or broken design starts nothing, and the page says why.
3. **Console owns the path.** Moves, checks, loop limits, time and context limits run in code.
4. **Design is read-only for agents.** The Chief and the Janitor may suggest a change; only you approve it.
5. **Hook as safety net.** Each tool and skill call is checked against the design.
6. **Proof.** Each session records the design version it started with. What Claude reports at startup is compared with the design; a difference stops the station and turns it red.

Not enforceable: whether an agent follows every sentence of its job. A rule that matters becomes a check; the job text is guidance.

## Changing a running factory

Edit → check → see the difference → approve. Each station uses the new version from its next card. If you remove a station, you choose where its cards go. Every version is kept and can be restored.

## Decided while building (2027-01-01)

- The design lives in its own small git repo, `<factory home>/design/design.json`, outside every workspace. Its fingerprint is stored on save. A file changed by anything else than the page starts nothing until you accept it.
- A practice card before the first start is **offered**, never required.
- A card is at **one** station at a time.
- Scripts: `ship` and `tests` (full test run).
- `tries` per station: how often a refused handover may be repeated before the result is `failed`.
- A deliverable can be optional (`optional: true`), and a chat may make a run or a card.
- With `ask` on, a station has the extra result `question`: the card waits at You, and your answer goes back with it.
- Skills: `~/.agent-factory/library/skills/<name>/<version>/`. A saved version never changes.

## Not built yet

- The framework as the start of every new factory.
- Ask between stations.
