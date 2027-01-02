# Features

What Lactory does, page by page. This describes the factory the author runs every day: one **design** you draw, and one **engine** that runs it.

> **Which factory do you get?** `lactory new` still installs an older kind, [the old kit](components/kit-features.md), with other pages and fixed teams. The engine described here lives in the repository of the factory that runs on it, not in this one yet. The HQ works with both.

The screenshots come from that engine, running with a demo app called *Plant Diary*. Cards, chats and figures are sample data; the agents were stand-ins.

## Contents

- [The HQ](#the-hq)
- [Board](#board)
- [Chat](#chat)
- [Inbox](#inbox)
- [Design](#design)
- [Skills](#skills)
- [Numbers](#numbers)
- [The Janitor](#the-janitor)
- [Limits and safety](#limits-and-safety)
- [On a phone](#on-a-phone)
- [Many factories](#many-factories)
- [More machines](#more-machines)
- [Not built yet](#not-built-yet)

## The HQ

One page for every factory on the host, at port 4300. Open a factory and its console appears beside the list.

![The HQ with the Plant Diary factory open on its board](assets/screenshots/hq-with-factory.png)

| Feature | What you can do | Code |
|---|---|---|
| **All factories** | See each factory with a light: needs you, working, idle, down. Each tile shows the last finished card and the board counts. | `hq/public/hq.js`, `lib/summary.mjs` |
| **Factory switcher** | Keys `1` to `9` switch factory. | `hq/server.mjs` (proxy `/p/<slug>/`) |
| **New factory** | Name, a sentence about the app, a design. Creates an [old-kit](components/kit-features.md) factory. | `hq/server.mjs` (`/api/new`), `lib/scaffold.mjs` |
| **Chief Janitor** | Ask about any factory or give an order for all of them. | `hq/chief.mjs` |
| **Directions** | Set a goal with an optional deadline and see progress, pace and every step the Chief logged. | `hq/directives.mjs` |
| **This computer** | Load, swap and CPU per container. | `lib/host.mjs` |
| **Workers** | Pair another machine, watch its jobs, revoke it. | `lib/workers.mjs` |

![All factories, with one that needs you](assets/screenshots/hq-overview.png)

![A direction with its progress, the Chief's plan and the steps it logged](assets/screenshots/hq-direction.png)

![The New factory dialog](assets/screenshots/hq-new-factory.png)

![The Workers page before any worker is paired](assets/screenshots/hq-workers.png)

## Board

The stations of your design are stops on one track. A yellow lamp shows where somebody works right now, with what they are doing and for how long.

![The board: With you, Ideas, Build, Review, Ship, Done](assets/screenshots/board.png)

- **The columns come from the design.** Add a station and the board has a new column. No column is built in, except **With you** and **Done**.
- **With you** appears only when a card needs you.
- A card that waits for another one shows that card's number. It starts by itself when the other is done.
- `↵ 1×` means the card was sent back once.
- **New card** takes a sentence, a size (small, normal, large) and "Do this next". **Find a card** also finds old ones.
- Work without a card, such as the nightly test run, shows up in its own column while it runs.
- **Pause** lets running work finish and its cards travel on, but starts no new card and no timer.

Open a card to watch the agent live, say something about it, move it, put it first, close it or drop it. What you write reaches a working agent at its next step.

![An open card with the agent's steps](assets/screenshots/card.png)

Afterwards the card shows its whole way: every station, the result, time, cost and model. **Look inside** opens the log of that step.

![The way of a finished card, sent back once by Review](assets/screenshots/card-trail.png)

## Chat

You talk to the agents whose station has **Talks to you** switched on, and always to the Janitor. In this demo that is Product, which turns wishes into cards.

![Chat with Product, which put two cards on the board](assets/screenshots/chat.png)

- The steps between your message and the answer are folded: "3 steps, 18 s".
- Attach or paste pictures, PDFs and text files up to 25 MB.
- Write to an agent that is working on a card, and it answers in between and goes on.
- A chat left alone for about an hour starts a fresh session with the last messages as a recap. That keeps it cheap.
- An agent without the switch has no chat, and the console refuses messages to it.

## Inbox

Everything that waits for you, and nothing else.

![Inbox with a question from Build and a suggestion from the Janitor](assets/screenshots/inbox.png)

| Kind | When | What you do |
|---|---|---|
| **Question** | An agent may ask and did | Answer; the card goes back to it with your answer |
| **Your decision** | The card reached a station where *you* are the worker | Press one of the results you designed, for example *yes* or *change it*; pick a version if there are several |
| **Stuck** | A station failed, or a card was sent back too often | Try again, send it elsewhere, or drop it |
| **Suggestion** | The Janitor proposes a change of the design | Yes or no |
| **Stopped** | A session did not start exactly as designed | Try again, or ask the Janitor |
| **Design** | The design can't run, or its file was changed outside the page | Open the designer, or accept the change |

**There is no built-in approval before going live.** With the design above, a card that passes Review ships by itself. Want to say yes first? Put a **You decide** station before Ship, or start from the example *You approve*.

## Design

The heart of a factory. What you see here is what runs; what is not in the design, the factory can't do.

![The design of the demo factory: three paths with their stations](assets/screenshots/design.png)

- **Starts** (round) put work in: a chat with you, a card, a ticket from your app's users, a time of day.
- **Stations** do the work: an agent, a script, or you.
- **Arrows** say where a card goes for each result. Dashed arrows send it back, with a limit.
- The dotted line shows who puts new cards on the board.

Press `+` on an arrow to add a station there. Tap a station to change it:

![The panel of the Build station](assets/screenshots/design-station.png)

You set its job in your own words, the model (and Opus for large cards only), how many work at once, skills, what it may do, what it must hand over, its results, whether it talks to you and its limits.

The page checks the rules on every change and says in plain words what is wrong, often with a **Fix it** button. A design with a red point can't go live.

![A red point: Build must deliver code but may not change code](assets/screenshots/design-check.png)

- **Your changes are a draft** until you press **Make it live**. You see what changed first.
- Cards at a station you removed: you choose where they go.
- After going live you can send a **practice card** through every station. It never ships.
- **History** keeps every version. Look at an old one and make it live again.

Six examples to start from:

![The six example designs](assets/screenshots/design-examples.png)

The rules and the file format are in [The design](designer.md).

## Skills

Pages of know-how that an agent opens only when a card needs them, so they cost nothing otherwise. All your factories share one library.

![The skill library](assets/screenshots/skills.png)

- Every save makes a new version. A station keeps the version it has until you press **Give version 2 to …**, so editing a skill never changes a running factory by itself.
- **Add from GitHub** shows you first what it is for, how many files it has and signs such as "can use the network". Afterwards the console looks once a day for news and asks you before it takes any.
- The check for signs knows a few patterns only. Agents follow this text, so take skills only from people you trust.
- A skill can also be a **way of talking** that every agent follows when it writes to you. Choose it in the designer under **Factory rules**.

## Numbers

![Numbers: cards live, time to live, cost per card, right the first time](assets/screenshots/numbers.png)

Four figures first, then per station: how often, time, cost, waiting time, how often cards came back, failures and the fullest memory. **Before and after a design change** compares the versions of your design. **Skills really used** shows which ones earn their place.

Costs are what the work would cost over the API. On a subscription you don't pay them separately.

## The Janitor

Always there, never part of a path. It sleeps until something is wrong or somebody writes.

- It is woken by trouble: a stuck card, a crashed or silent session, a failed ship, a failed health check. The health check runs every 10 minutes.
- It can look at the whole factory, send a card on, restart work, add cards and fix the factory's own scripts.
- It can't change the design. Once a week it looks at the numbers and may **suggest one** change, which lands in your inbox.
- The same trouble three times in six hours goes to the [Chief Janitor](chief-janitor.md).

## Limits and safety

| Feature | What it does |
|---|---|
| **Handover checks** | A station hands over through one tool. The console checks it: code is committed, on the right branch, without conflicts, `make ci` is green, and there are not fewer tests than before. Refused work goes back to the agent with the reason. |
| **No shipping without tested code** | Ship needs a commit that passed the tests. This rule can't be switched off. New code cancels every older verdict. |
| **Rights per station** | No code, read code or change code; only certain folders; a test browser; a look at running services; adding packages. Every tool call is checked against the design. |
| **A clean start** | Each session gets only its station's tools, skills, model and job. Your personal Claude settings and plugins stay out. The console compares what Claude reports with the design and stops a session that differs. |
| **Loops have a limit** | Every way back says how often, and where the card goes after that. |
| **Time limits** | Each station has one. The agent is told to hand over; 25 minutes later the card counts as failed. Unfinished work stays on its branch. |
| **Usage limits** | The console knows your account's 5-hour and weekly use. Close to the limit, one new card at a time starts. Right before it, nothing new starts. |
| **Survives a restart** | After a restart of the console, agents continue where they were. |
| **Only Opus, Sonnet and Haiku** | Any other model does not start. |

What these guards do not cover is in [Security](security.md#a-factory-on-the-engine).

## On a phone

Every page works on a phone, and you can add the console to the home screen.

<img src="assets/screenshots/phone.png" alt="The inbox on a phone" width="300">

## Many factories

| Feature | What it does | Code |
|---|---|---|
| **Chief Janitor** | Scheduled health check of all factories, briefs for their janitors, kit improvements, a report with numbers. | `hq/chief.mjs`, `hq/chief.md` |
| **Flow check** | Measures CI time, ship time, idle lanes and throughput against goals. | `hq/chief-flow.mjs` |
| **Directions** | Goals that live outside any agent session, so no session can forget them. Every factory prompt carries the open ones. | `hq/directives.mjs`, `kit/factory/lib/hq-link.mjs` |
| **Kit sync** | `lactory sync` carries kit changes into factories with a per-file 3-way merge. You can hold a factory's sync. | `lib/sync.mjs` |
| **Host governor** | Under load, optional work waits, and containers you name are capped with `docker update --cpus`. | `lib/host.mjs` |
| **Disk alarm** | The HQ measures disk space and inodes. At 90 % of either it wakes the Chief to find what grows and have it cleaned, at most once in 6 hours. | `lib/host.mjs`, `hq/server.mjs` |
| **Adopt and link** | Take over a factory that runs under systemd, or only watch one that runs elsewhere. | `bin/lactory`, `hq/migrate-systemd.sh` |

See [chief-janitor.md](chief-janitor.md) and [upgrading.md](upgrading.md).

## More machines

| Feature | What it does |
|---|---|
| **Workers** | Another machine runs the heavy CI steps. It connects out; leases and heartbeats make sure a vanished worker never blocks a card. |
| **Lending rules** | On the worker: only while plugged in, only while you are away, how many jobs at once, a CPU cap. |
| **Worker agent** | Optional: a Claude Code session on the worker that answers the Chief and can fix local problems. |
| **Bob** | Optional: your app posts its users' messages to the console; Bob answers, asks before risky steps and hands bugs to the team. |

See [workers.md](workers.md) and [bob.md](bob.md).

## Not built yet

- **New factories on this engine.** `lactory new` installs the old kit.
- **Agents asking each other.** Stations talk through handovers and card notes only.
- **Login.** Neither the HQ nor the console has one. See [Security](security.md).
- **Windows hosts** are not supported.
