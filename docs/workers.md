# 🤝 Workers — borrow CPU from your other machines

Your factory server is busy: every card runs lint, PHPStan, vue-tsc and the Pest suite, often for several lanes at once. If you
have a laptop or a desktop that is mostly idle, let it do that work. A **worker** is that machine running `./af worker`. It
connects **out** to your HQ, takes CI steps, and runs them in Docker. Nothing connects into it.

```
 factory (make ci)        HQ (your server)                         worker (MacBook, desktop …)
 ───────────────          ──────────────────────────────           ─────────────────────────────
 step "types" ──submit──▶ queue ──────── long poll (HTTPS) ◀────── "anything for me?"
 snapshot commit ──push─▶ git/<factory>.git ◀──── git fetch ────── checkout into a warm workdir
                                                                   make worker-image / worker-deps (only when changed)
 log streams ◀────────── job log ◀───────── log + heartbeat ────── make types   (in the factory's own dev image)
 ✅ / ❌ ◀─────────────── verdict ◀──────── done (exit code) ─────
 ↩ "run it here" ◀────── lost / nowork / infra / HQ down: the factory runs the step locally, at once
```

## Set one up (5 minutes)

On the worker machine you need **Docker** (Docker Desktop or OrbStack on macOS), **git** and **Node 22+**.

1. In the HQ: **🤝 Workers → ＋ Add worker** → a one-time pairing key (valid 30 min).
2. On the machine:
   ```bash
   git clone https://github.com/<you>/agent-factory && cd agent-factory
   ./af worker
   ```
3. Open http://127.0.0.1:4400, paste your HQ's URL and the key → **Connect**.

Or in one line, headless: `./af worker --hq https://factory.example.com --key afp_… --name "MacBook"`.

The first job builds two images on the worker: the small runner and your app's dev image, natively for its CPU, so Apple
Silicon runs arm64. It also installs `vendor` and `node_modules` into that tree's workdir. That takes a few minutes once. After
that a job only fetches the changed files and starts the step right away. PHPStan's, Pint's and vue-tsc's caches stay warm in
the workdir.

### Your HQ behind a login (Cloudflare Access, basic auth)

The worker uses the same public URL as your browser, so it has to get past whatever guards it:

- **Cloudflare Access:** in Zero Trust → Access → Service Auth, create a **service token**. In your Access application, add a
  policy *Service Auth → that token*. On the worker page, under *Behind a login proxy?*, enter:
  ```
  CF-Access-Client-Id: <id>.access
  CF-Access-Client-Secret: <secret>
  ```
  (`--header "CF-Access-Client-Id: …"` on the command line.)
- **Basic auth** (e.g. Caddy `basic_auth`): put it in the URL: `https://user:password@factory.example.com`.

Everything is stored only in `~/.agent-factory-worker/config.json` (mode 600). The worker's own token travels in
`X-AF-Worker-Token`, so it never collides with your proxy's `Authorization`.

## What it does and doesn't do

- **What runs remotely:** the steps in the Makefile's `CI_REMOTE` (default `lint types test test-timeshift test-redis test-js`).
  `assets`, `smoke-built` and the factory selftests stay on the server; they need the dev stack. `AF_REMOTE=0` turns
  remote steps off for a factory.
- **It never waits for a machine that is gone.** The factory checks whether a worker is free before it even snapshots (≈0.1 s).
  A queued step that no worker takes within 20 s runs locally. Each running job has a **lease** that only the worker's
  heartbeats renew:
  - stop the worker (Ctrl+C), pause it or unplug the laptop → it hands the job back right away (≈1 s);
  - kill it, close the lid or lose Wi-Fi → the lease runs out, the HQ requeues the job on another worker or hands it back (≈35–45 s);
  - an HQ restart or an unreachable HQ (30 s) → the factory runs the step locally.
- **Failures are judged honestly.** A red step on a worker is a red step: the log is the step's own output. Setup trouble
  (git, image build, dependencies, Docker errors) is *infra*: the job is tried on another worker or run locally, and the
  worker's health score drops.
- **Your rules on the worker page:** lend CPU on/off, *only while plugged in* (default on macOS), *only while I'm away*
  (macOS: no input for 5 min), jobs at the same time, CPU cap per job, pause. Rules apply immediately: a running job is
  handed back as soon as one says no.
- **From the HQ:** *Only while plugged in* can also be switched from the HQ (Workers → the worker's card): the worker applies it at its next heartbeat and saves it in its own config. The Chief can't change your rules.

## Tracking and the self-improvement loop

- **HQ → 🤝 Workers** shows each machine live: the step it runs, the phase (fetch → image → deps → run) and the last log lines.
  It also shows 24 h numbers per worker (jobs, passed, failed, infra, lost, minutes of work done, p50 per step next to the
  same step's p50 on the host), the recent jobs with phase timings, and open issues.
- **The HQ diagnoses the pool every 5 s:**
  - infra failures in a row;
  - workers that vanished with jobs;
  - connection flapping;
  - cold caches (setup over 5 min);
  - a step that is slower remotely than on the host;
  - Docker down;
  - version skew.

  A 🔴 issue wakes the Chief Janitor (at most once an hour). Every issue is in each Chief wake message.
- **The Chief talks to the worker:** `node hq/workers.mjs tell <w-id> "…"`, `diag <w-id>`, `jobs`, `log <job>`. A worker
  always answers `diag` with a mechanical report.
- **The worker's own agent:** enable *Let my agent answer the Chief* on the worker page; it needs Claude Code logged in on that
  machine. The agent then investigates on the machine itself: Docker, disk, caches, logs. It may fix local, reversible things
  (stale containers, its own caches), and answers in the conversation.
- **Patches:** if the agent changes the worker code, the diff goes to the HQ as a **patch**
  (`~/.agent-factory/workers/patches/`) and is reverted on the worker. The Chief reviews it like any kit candidate, applies
  it, and runs `chief-apply`. Workers with *Update myself from the HQ* fetch the new code from the HQ when idle and restart.
  The issue should then disappear from the HQ's diagnosis, which closes the loop.

## Security

- A worker runs your factory's code (tests) in Docker. Pair only machines you own, and only with your own HQ.
- The pairing key works once and for 30 min. The worker token is stored hashed on the HQ. **Revoke** in the HQ cuts a worker
  off at once, and its jobs go back to the factories.
- Workers can only read: their job snapshots and the agent-factory code (git over HTTP, `upload-pack` only), plus their own
  messages. Only the factories on the HQ's host can queue jobs: they hold `~/.agent-factory/workers/submit.key`.
- The worker's agent can't commit, push, or touch anything outside its checkout and `~/.agent-factory-worker`. Its code
  changes reach the factories only through the Chief's review.
- Over the internet, use **https**. The worker warns on plain http to a public address.

## Files

| Where | What |
|---|---|
| `worker/worker.mjs`, `worker/public/` | the worker and its page |
| `docker/runner.Dockerfile` | make + bash + git + Docker CLI; runs `make <step>` against the mounted Docker socket |
| `lib/workers.mjs`, `lib/workers-logic.mjs` | HQ side: pairing, leases, dispatch, git endpoint, messages, diagnosis |
| `hq/workers.mjs` | CLI for the Chief and you |
| `kit/factory/bin/remote-run.mjs` | the factory side: snapshot, submit, stream, verdict (exit 75 = run it here) |
| `kit/Makefile` | `CI_REMOTE`, worker mode (`AF_WORKER=1`), `worker-image`, `worker-deps` |
| `~/.agent-factory/workers/` (HQ) | workers.json, jobs.jsonl + jobs/*.log, messages.jsonl, patches/, git/ |
| `~/.agent-factory-worker/` (worker) | config.json, repos/, work/ (warm trees), stamps/, jobs.jsonl |
