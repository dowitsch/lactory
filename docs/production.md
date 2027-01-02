# Production, previews and exposing the HQ

## Production targets (project.env)

| Key | Meaning |
|---|---|
| `PROD_URL` | The public URL. Empty = no production: Approve merges to main and nothing is deployed. |
| `PROD_SSH` | `user@host` to deploy to another server over ssh. Empty = this host. |
| `PROD_DIR` | Where the production checkout lives (default `~/factories/<slug>/prod`). |
| `PROXY_NETWORK` | The external docker network of your reverse proxy (optional). |
| `APP_HTTP_PORT` | Host bind of the production app when you don't use a proxy network (`lactory new` writes `8300 + slot`; without the key the compose file uses `8090`). It listens on `127.0.0.1` unless you set `APP_HTTP_BIND`. |

Only `scripts/ship.sh` runs the deploy target, and only for an approved card. It:

1. builds `docker/php/Dockerfile.prod`
2. starts the production compose file as compose project `<slug>-prod`
3. runs migrations
4. checks `/up`
5. runs `scripts/prod-smoke.php`

The first deploy creates the server's environment file from `.env.example` with a fresh `APP_KEY`. Fill in mail and the other settings there yourself: agents never read or write that file.

**Backup before data loss.** When a card brings a new migration that drops, deletes or truncates something, `ship.sh` runs `make prod-backup` first. If the backup fails, the card is not deployed. Other deploys make no backup, and nothing makes one on a schedule.

## Reverse proxy (Caddy example)

With `PROXY_NETWORK=proxy`, the app joins that network as `<slug>-app` and each preview as `<slug>-pv-<card>`:

```caddy
plants.example.com {
    reverse_proxy plant-diary-app:8080
}
*.preview.example.com {
    tls {
        dns cloudflare {env.CF_API_TOKEN}
    }
    @pv header_regexp host Host ^([a-z0-9-]+)\.preview\.example\.com$
    reverse_proxy @pv plant-diary-pv-{re.host.1}:8080
}
```

Without a preview domain, each preview gets a deterministic local port: `PREVIEW_PORT_BASE + hash(card) % 200`.

## Exposing the HQ

The HQ and the consoles can start Claude sessions and approve deploys, so treat them like root. Options:

- Simplest: `ssh -L 4300:127.0.0.1:4300 you@server`.
- A reverse proxy with authentication in front of `127.0.0.1:4300`: Caddy `basic_auth`, Authelia, Cloudflare Access or Tailscale serve.
- On a trusted LAN only: `AF_HQ_BIND=0.0.0.0 ./lactory up`.

POSTs from the browser need the `x-factory-ui` header. That blocks cross-site form posts, but it is CSRF hygiene, not authentication.
