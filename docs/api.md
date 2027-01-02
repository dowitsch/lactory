# HTTP API

> The console routes here belong to the old kit. A factory on the newer engine has its own: [The engine](engine.md#http-api).

Both servers speak plain JSON over HTTP. There is no versioning and no authentication of their own; see [security.md](security.md). The routes below are read from `hq/server.mjs` and `kit/factory/server/server.mjs`.

**One rule for both:** every `POST` to `/api/…` needs the header `x-factory-ui: 1`. Without it the answer is 403. This blocks cross-site form posts. It is not authentication. Exceptions: `/api/bob/…` takes a bearer token instead, and the internal `/api/permission` and `/api/permission-withdraw` take the lane's `x-factory-token`.

```bash
curl -s http://127.0.0.1:4300/api/projects
curl -s -X POST -H 'content-type: application/json' -H 'x-factory-ui: 1' \
  -d '{"text":"How is plant-diary doing?"}' http://127.0.0.1:4300/api/chief/prompt
```

## HQ (port 4300)

### Factories

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/projects` | Every factory with its summary and light, plus slugs being created |
| GET | `/api/setup` | Saved designs, whether Claude is connected, the login command |
| POST | `/api/new` | Start `lactory new`. Body: `name`, `pitch`, `prodUrl`, `design` |
| GET | `/api/new/<slug>/log` | Setup log: `running`, step `marks`, the last 20 000 characters |
| POST | `/api/factory/<slug>/start` | Run `lactory start <slug>` |
| any | `/p/<slug>/…` | Reverse proxy to that factory's console, including its event stream |

If `~/.lactory/hq.json` names a `defaultFactory`, paths the HQ does not own go to that factory's console without a prefix. This keeps old bookmarks working.

### Chief Janitor

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/chief?limit=150` | State (working, queue, live phase, cost, session) and recent events |
| POST | `/api/chief/prompt` | Send a message. Body: `text` (up to 8000 characters) |
| POST | `/api/chief/run` | Run the scheduled check now |
| POST | `/api/chief/stop` | Stop the running turn and clear the queue |
| POST | `/api/chief/new-session` | Start fresh at the next run |

### Directives and host

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/directives` | All directives with pace and steps, the Chief's priorities and goals |
| POST | `/api/directives` | Create one. Body: `text`, optional `hours`, optional `factories` |
| POST | `/api/directives/<D-n>/cancel` | Cancel |
| POST | `/api/directives/<D-n>/note` | Add a note; the Chief is told. Body: `text` |
| POST | `/api/directives/<D-n>/check` | Check it now |
| GET | `/api/limits` | The account's Claude usage plan: 5-hour and weekly share used, and the level (`ok`, `slow`, `brake`, `stop`) |
| GET | `/api/host` | Load, memory, swap, disk space and inodes, CPU per container, pressure level, governor actions, 1 hour of history |

### Workers, for the HQ's UI and the factories

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/workers` | The pool, jobs and issues |
| GET | `/api/workers/available` | `{ free, online }` |
| POST | `/api/workers/pair` | Create a one-time pairing key. Body: `name` |
| POST | `/api/workers/<w-id>/revoke` \| `forget` | Cut a worker off, or remove it from the list |
| POST | `/api/workers/<w-id>/message` | Message a worker, or ask for diagnostics |
| POST | `/api/workers/<w-id>/capacity` \| `probe` \| `settings` | Jobs at once, a load test, the *only while plugged in* rule |
| GET | `/api/workers/messages?worker=&since=` | The conversation with a worker |
| POST | `/api/workers/jobs` | Queue a job. Needs the header `x-af-submit-key` |
| GET | `/api/workers/jobs/<id>?offset=` | Status and log of a job |
| POST | `/api/workers/jobs/<id>/cancel` | Cancel a job |
| POST | `/api/workers/local` | A factory reports a step it ran locally. Needs the submit key |

### Workers' own API

Called by `worker/worker.mjs` from another machine. The worker's token goes in the header `X-AF-Worker-Token`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/worker/api/pair` | Exchange a pairing key for a token. No token needed |
| GET | `/worker/api/ping` | Reachability check |
| POST | `/worker/api/heartbeat` | Renew leases, report state, receive settings |
| POST | `/worker/api/next` | Long poll for the next job (up to 50 s) |
| POST | `/worker/api/jobs/<id>` | Job events: log lines, phase, done, release |
| POST | `/worker/api/messages` | Answers, diagnostic results, patches |
| GET | `/worker/git/<factory>.git/…` | Read-only git over HTTP for job snapshots and the Lactory code |

## Factory console (port 4300 + slot)

Through the HQ, prefix every path with `/p/<slug>`.

### Reading

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/state` | The whole live snapshot: board, lanes, agents, timeline, gates, metrics, shipping, full send |
| GET | `/api/stream` | The same as Server-Sent Events |
| GET | `/api/design` | The active design, agents, saved designs, history |
| GET | `/api/design/saved/<id>` | One saved design |
| GET | `/api/architecture` | Agents, rule books and who talked to whom in 24 h |
| GET | `/api/architecture/agent/<id>` | One agent in depth: prompt, rules, memory, recent messages |
| GET | `/api/janitor` | Data for the Janitor page |
| GET | `/api/context` | Files you uploaded |
| GET | `/api/voice…` | Voice status |

### Acting

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/prompt` | Message a lane. Body: `lane`, `text` |
| POST | `/api/stop` | Stop a lane's running turn |
| POST | `/api/new-session` | Start a lane's session fresh |
| POST | `/api/task` | Board actions from the UI. Body: `action` (approve, feedback, drop, restore, rank, model, start) and the card `id` |
| POST | `/api/gate` | Answer a gate. Body: `id`, `verdict`, `note` |
| POST | `/api/permission/<id>` | Answer a permission request or question |
| POST | `/api/fullsend` | Switch full send. Body: `on`. `/api/night` and `/api/autoapprove` are older names for it |
| POST | `/api/avenger` | Switch Avenger mode. Body: `on`. Only you switch it; agents have no command for it |
| POST | `/api/janitor` | Wake the janitor |
| POST | `/api/first-change` | Put the suggested first change of a new local app on the board |
| POST | `/api/design` | Save the design |
| POST | `/api/design/undo` \| `save-as` \| `move` \| `move-cancel` \| `move-now` | Undo a change, save a copy, run a move |
| POST | `/api/design/library` | Keep an agent for use in other factories (`~/.lactory/library/agents`). Body: `id` |
| POST | `/api/upload` | Upload a file |
| POST | `/api/voice/…` | Text to speech and speech to text |

Lane actions answer 409 when the console runs without `FACTORY_RUNNER=1`.

`/api/permission` and `/api/permission-withdraw` are internal: the permission MCP server of a running agent calls them.

### Bob

For your app, server to server, with a bearer token. See [bob.md](bob.md).

| Method | Path |
|---|---|
| POST | `/api/bob/messages` |
| GET | `/api/bob/tickets?member=<id>` |
| POST | `/api/bob/tickets/<B-n>/confirm` |

## Useful one-liners

```bash
# What is every factory doing?
curl -s http://127.0.0.1:4300/api/projects | jq '.projects[] | {slug, light, board: .summary.board}'

# Cards waiting for you in one factory
curl -s http://127.0.0.1:4300/p/plant-diary/api/state | jq '.board.tasks[] | select(.status=="waiting") | {id, title, preview}'

# Host pressure as the factories see it
curl -s http://127.0.0.1:4300/api/host | jq '{level, load1, cpus, swap}'
```
