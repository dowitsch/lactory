# Bob — optional in-app user support lane

> **This page describes the old kit**, the kind of factory `lactory new` installs today. The newer factory works differently: see [Features](features.md) and [The engine](engine.md).

Bob is a read-only support agent that your **app's users** talk to (not you). It is off by default. How it works:

- Your app posts its users' messages to the factory console.
- Bob answers them and asks yes/no confirmations before risky steps.
- Real bugs and wishes go to the Foreman or Product as cards.

## Enable

1. Set `"bob": { "enabled": true }` in `factory/config.json`, through the janitor flow or `factory-apply.sh`.
2. On start, the console creates a bearer token in `~/factories/<slug>/secrets/bob-token`.
3. Give your app the console URL and the token. Keep both server-side only, e.g. a Laravel service using `Http::withToken()`.

## API

The app calls it server-to-server, with JSON and the bearer token.

| Method | Path | Body / query | Returns |
|---|---|---|---|
| POST | `/api/bob/messages` | `{ "member": { "id": 12, "name": "Sam" }, "text": "…" }` | `201 { ticket }` |
| GET | `/api/bob/tickets?member=12` | | `{ tickets: [...] }`, only that member's tickets |
| POST | `/api/bob/tickets/B-3/confirm` | `{ "member": 12, "answer": "yes" }` or `"no"` | `{ ticket }`, or 409 if there is nothing to confirm |

Bob's tools are deny-by-default (`kit/factory/server/guards.mjs`): it reads code and logs, and never writes. Its prompt is `factory/prompts/bob.md`. User text always reaches it inside DATA markers.
