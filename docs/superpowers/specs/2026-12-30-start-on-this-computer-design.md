# Stage 1: Start on this computer

Status: **draft, waiting for approval** · 2026-12-30

## Why

Setup today assumes a Linux admin. We want someone who has built things with Claude, but isn't a developer, to get a
factory running on their own computer and see their own site improve.

**Who it's for:** a technically comfortable designer with a Claude Max subscription. They can paste a command. They
shouldn't need to know Docker, ports, SSH or Laravel. They leave the factory running for a few days and look at their
sites on `localhost`. *Assumed, not confirmed: they use a MacBook with Apple silicon.*

**Success:** someone who has never used Docker goes from the install command to their first approved change, visible in
Live, in 30 minutes, not counting the Docker download. They use one terminal command and one Claude sign-in.
This is a target to measure, not a known number.

## The bigger path

Everyone starts small and grows without starting over. Each stage is its own project with its own design.

1. **On my computer** (this document)
2. **Always on:** move a factory to a homelab or server
3. **Online:** domain, HTTPS, backups, deploy on Approve
4. **More power:** workers, more factories, Chief

## Goals

- One install command on macOS and Linux
- Browser-based setup after that
- A new Laravel + Inertia + Vue app every time, with no stack choice
- Two clear addresses: **Preview** (a proposed change) and **Live** (what you approved), both on `localhost`
- Sensible use of a Max plan by default
- Daily use without a terminal
- Existing Linux installs keep working unchanged

## Not in this stage

- Moving to another machine, public domains, HTTPS, or new worker features
- Importing existing projects, or any other stack
- A native Mac app, or Windows
- Choosing between generated visual directions, and click-to-comment on previews (the next design-focused project)

**It has failed if** users must edit a config file, choose a port, read a build log to know what's happening, or
discover that their Max limit is gone without having been told why.

## Approaches considered

| Approach | Trade-off |
|---|---|
| A. Goal picker at install | Clear, but asks for an infrastructure choice too early |
| B. Always local first | Easiest start, but a detour for homelab users |
| **C. Local by default, with a server side door** | **Picked.** One obvious path; servers reuse the same steps |

## The experience

### 1. Install

```
$ curl -fsSL https://<install-address> | bash

  ✓ Docker is running
  ✓ Factory downloaded
  → Sign in to Claude   (Claude Code opens its own sign-in here)
  ✓ Claude is connected
  Opening http://localhost:4300 …
```

- If Docker is missing or stopped, or a needed setting is off, the installer gives **one** instruction, waits, and
  continues by itself. Running the command again is always safe.
- A small "Setting up a server?" link leads to the current Linux/server instructions.

### 2. Create the first app

```
What are you making?
  [ Portfolio ] [ Booking ] [ Small shop ] [ Diary ] [ Something else ]
Name          [ Plant Diary            ]
Who uses it, and for what?   [                         ]
How should it feel?          [ calm, green, lots of space ]

                                    [ Start on this computer ]
```

The answers go into the project's vision file, so Product starts with them. The starter ideas only prefill text; they
are not templates.

### 3. Watch it being built

```
Building Plant Diary
  ✓ Creating your app
  ● Starting it on your computer
  ○ Checking that everything works
  ○ Publishing your first Live version
                                          Show details
```

Closing or refreshing the page doesn't lose progress. A failed step shows a plain sentence, **Try again** and
**Show details**. Try again continues from the failed step.

### 4. The first win

The app opens with one suggested card: "Put my name and style on the homepage." It is filled from the setup answers
and starts only when the user presses **Build this**. It teaches the loop: describe → preview → approve → Live.

### 5. Daily use

- The main navigation is **Chat, Board, Preview, Live**. The factory floor stays visible with plain labels, such as
  "Designer is working on your homepage". Everything else sits under **Advanced**.
- Start, pause, restart, update and logs are buttons in HQ.
- **Speed:** Light (default), Normal, Full.
- After sleep: "Your computer slept for 9 hours. Work has continued since 08:12."
- **Grow your factory** lists the later stages. In Stage 1 it links to the existing guides and doesn't promise buttons
  that don't exist yet.

## How it works

### Install and image
- Publish one prebuilt image for Apple silicon and Intel/AMD. Today's image bakes in the user's id and home folder, so
  that part moves to container start.
- The installer needs only Docker and `curl`. It uses the image's own git to fetch a tagged release into
  `~/.agent-factory/repo`; the factory and the Chief both rely on that being a git checkout.
- `af` must run on a stock Mac: bash 3.2, without `getent` or GNU `stat`.

### Files and isolation
- New installs mount only `~/.agent-factory` and `~/factories`, not the whole home folder. The containers use a
  separate home inside `~/.agent-factory`.
- This prevents accidents; it is **not a security wall**. The Docker socket still lets an agent reach further, and the
  setup says so in one plain sentence.
- Existing installs keep their current mounts.

### Claude sign-in
- The user signs in **inside the unmodified Claude Code program**, in the installer's terminal. Claude Code stores its
  own login. HQ only shows connected / not connected.
- HQ must not offer its own Claude login or accept a pasted subscription token. Anthropic's
  [published rules](https://code.claude.com/docs/en/legal-and-compliance) forbid third-party products from offering
  Claude.ai login or collecting those credentials, and allow users to sign in to unmodified Claude Code themselves.
- `./af token` stores a pasted token, so it stays out of the guided path. It needs a policy check before public release.
- The rules describe plan limits as assuming "ordinary, individual usage". They don't say whether a factory running for
  days fits. **Get that answered before a public launch.** An API key is the fallback.
- If the login expires, HQ pauses new work and shows the one command that signs in again.

### Local addresses
- Local installs use `localhost` in every link. Today, new factories use the computer's hostname.
- **Live** reuses the existing production setup on this computer, with `PROD_URL=http://localhost:<830n>`. The scaffold
  finishes with a first deploy, so Live exists from the start.
- Live has its own database. The interface says that test data in Preview doesn't appear in Live.
- If a port is taken, setup picks the next free factory slot instead of failing.

### Creation progress
- `af new` already has nine repeatable steps. It will also write machine-readable step events; HQ groups them into the
  four steps above and stores them on disk, so an HQ restart doesn't lose them.
- The Claude connection and Docker are checked before creation starts.

### Speed

| | Building lanes | Chief's scheduled check | UX loop |
|---|---|---|---|
| **Light** | 1 | off | off |
| **Normal** | 1 | every 4 hours | off |
| **Full** | 2 if the computer has 8+ cores, otherwise 1 | every hour | available |

- The factory janitor still wakes when something is stuck. The Chief still answers when asked.
- We show **working**, **paused** or **Claude limit reached, continues at 14:00**. The factory already detects the limit
  and resumes. We don't show "% of plan used", because we have no reliable source for it.

### Sleep
- HQ notices a gap in its own clock, checks each factory, restarts what is down and shows the message above.
- We don't keep the Mac awake without asking. The setup explains that a closed laptop pauses work.

## First: a Mac test

Before building the rest, run the existing factory on a Mac by hand and answer these questions:

1. Do HQ, consoles, app, Preview and Live reach each other and the Mac's browser? Docker Desktop supports the host
   networking we use from 4.34, but it is off by default and Docker's instructions include signing in to Docker.
2. Is OrbStack a simpler choice?
3. Are file access and permissions correct, and is `make ci` fast enough?
4. How much memory do the app, a Preview and Live need together?
5. Does Claude Code's sign-in work from inside the container, and survive a restart?
6. Does everything recover after a night asleep?

**Decision after the test:** if host networking needs manual Docker settings, compare that with a normal Docker network
where only the needed ports are published. If the second is needed, bring the changed plan back for approval, because it
touches HQ, consoles, previews and workers.

## When things go wrong

| Situation | What the user sees |
|---|---|
| Docker stops | "Docker isn't running. Open it and we'll continue." |
| Disk or memory is low | A warning before creation, with the amount needed (set from the Mac test) |
| First full check fails | The app still opens; "One check needs attention" with **Fix it for me** |
| First Live deploy fails | The app stays usable; Live shows **Try again** |
| Claude signed out or at its limit | Work pauses, with the reason and what happens next |

## How we check it

- Automated tests for step events, resume after failure, speed settings, port choice and local links
- CI runs `af` under bash 3.2 and builds the image for both processor types
- A full install on a clean Mac and a clean Linux machine
- An existing Linux install upgraded without changed mounts, ports or settings
- Three people like the target user try it without help; we time them and note every place they stop

## Build order

1. Mac test and networking decision
2. `af` on Mac, prebuilt image, installer, sign-in
3. Local addresses and Live
4. Setup wizard and creation progress
5. First card, simple navigation, speed, sleep message, HQ buttons

## Calls made here, open to correction

- macOS and Linux only; Windows later
- Light speed by default
- Every app gets a local Live version, at the cost of extra memory
- Setup asks its questions before building. Product can't chat during creation, because its console starts near the end.
- Visual directions and click-to-comment come right after Stage 1

## Left to the builder

Wording, visual design within the current HQ style, event format, the exact installer checks, and image hosting.

## Needs an answer before public release

- The product name: `lactory`, `agent-factory` or something new
- Where the installer, code and image are publicly hosted
- Anthropic's view on long-running factories using a personal subscription
