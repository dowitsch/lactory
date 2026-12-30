#!/usr/bin/env bash
# Preview deployments per feature (runs on the factory host).
#   scripts/preview.sh up T-004 [branch]   build branch (default feat/T-004) → URL (see below)
#   scripts/preview.sh down T-004          remove it
#   scripts/preview.sh list                running previews
# URL: with PREVIEW_DOMAIN (+ PROXY_NETWORK) in project.env → https://t-004.<PREVIEW_DOMAIN> via your reverse proxy
#      (wildcard route *.<PREVIEW_DOMAIN> → <slug>-pv-<id>:8080); without → http://<HOST_NAME>:<port> (deterministic port).
# Seed login on every preview: test@example.com / password (DatabaseSeeder of the starter kit).
set -euo pipefail
cd "$(dirname "$0")/.."
. scripts/lib/project.sh
ROOT=$PWD
CMD=${1:-list}
ID=$(echo "${2:-}" | tr '[:upper:]' '[:lower:]')
NAME="$PROJECT-pv-$ID"
WORK="$ROOT/factory/state/previews/$ID"
ev() { node factory/bin/factory.mjs event "$@" >/dev/null 2>&1 || true; }
dc() {
  local files=(-f "$ROOT/compose.preview.yaml")
  [ -n "$PROXY_NETWORK" ] && files+=(-f "$ROOT/compose.proxy.yaml")
  PREVIEW_IMAGE="$PROJECT-preview:$ID" PREVIEW_ENV="$WORK/env" PREVIEW_PORT="$(af_preview_port "$ID")" PROXY_ALIAS="$NAME" PROXY_NETWORK="$PROXY_NETWORK" \
    docker compose -p "$NAME" "${files[@]}" "$@"
}

case "$CMD" in
  up)
    # PREVIEW_FORCE=1: the UX lane (ux/base previews) needs previews even under full send
    if [ -z "${PREVIEW_FORCE:-}" ] && [ "$(jq -r '.on // false' "$DEV/factory/state/fullsend.json" 2>/dev/null)" = true ]; then
      echo "🚀 FULL SEND is on: no preview needed — finished cards ship straight away. Run: node factory/bin/factory.mjs task move ${2} waiting"; exit 0
    fi
    [ -n "$ID" ] || { echo "usage: preview.sh up T-004 [branch]"; exit 1; }
    BRANCH=${3:-feat/${2}}
    git rev-parse --verify -q "$BRANCH" >/dev/null || { echo "✖ no branch $BRANCH"; exit 1; }
    URL=$(af_preview_url "$ID")
    echo "▶ preview $ID from $BRANCH ($(git rev-parse --short "$BRANCH"))"
    rm -rf "$WORK/src" && mkdir -p "$WORK/src"
    git archive "$BRANCH" | tar -x -C "$WORK/src"
    cat > "$WORK/env" <<ENV
APP_NAME="$PROJECT_TITLE preview $2"
APP_ENV=staging
APP_DEBUG=true
APP_KEY=base64:$(openssl rand -base64 32)
APP_URL=$URL
LOG_CHANNEL=stderr
DB_CONNECTION=pgsql
DB_HOST=pgsql
DB_PORT=5432
DB_DATABASE=app
DB_USERNAME=app
DB_PASSWORD=preview
SESSION_DRIVER=database
SESSION_SECURE_COOKIE=$(case "$URL" in https:*) echo true ;; *) echo false ;; esac)
CACHE_STORE=file
QUEUE_CONNECTION=sync
MAIL_MAILER=log
ENV
    if ! docker build -q -f "$WORK/src/docker/php/Dockerfile.prod" --label "lactory.preview=$PROJECT" -t "$PROJECT-preview:$ID" "$WORK/src" > "$WORK/build.log" 2>&1; then
      tail -30 "$WORK/build.log"; echo "✖ build failed (full log: $WORK/build.log)"; exit 1
    fi
    dc up -d --wait --force-recreate >/dev/null
    docker image prune -f --filter "label=lactory.preview=$PROJECT" >/dev/null || true # the build this one replaced
    dc exec -T app php artisan migrate --seed --force >/dev/null </dev/null
    dc exec -T app php artisan optimize >/dev/null </dev/null
    code=$(dc exec -T app curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/up </dev/null || true)
    [ "$code" = 200 ] || { echo "✖ preview /up returned $code"; dc logs --tail=30 app; exit 1; }
    echo "$URL" > "$WORK/url"
    ev preview-up
    echo "✅ $URL  (login: test@example.com / password)"
    ;;
  down)
    [ -n "$ID" ] || { echo "usage: preview.sh down T-004"; exit 1; }
    dc down -v --remove-orphans >/dev/null 2>&1 || true
    docker image rm "$PROJECT-preview:$ID" >/dev/null 2>&1 || true
    rm -rf "$WORK"
    echo "🗑 preview $ID removed"
    ;;
  list)
    for d in "$ROOT"/factory/state/previews/*/; do [ -f "$d/url" ] && echo "$(basename "$d")  $(cat "$d/url")"; done 2>/dev/null || true
    ;;
  *) echo "usage: preview.sh up|down|list"; exit 1 ;;
esac
