#!/usr/bin/env bash
# Deploy the LOCAL working tree (incl. uncommitted changes) to production.   make deploy
#   ship → build → start → migrate → health check. Run by scripts/ship.sh for every approved card.
# Where: project.env — PROD_URL (required), PROD_SSH (user@host; empty = this host), PROD_DIR (default PROJECT_HOME/prod),
#        PROXY_NETWORK (optional docker network of your reverse proxy), APP_HTTP_PORT (host port, default 8090).
set -euo pipefail
cd "$(dirname "$0")/.."
. scripts/lib/project.sh
[ -n "$PROD_URL" ] || { echo "✖ no PROD_URL in $PROJECT_HOME/project.env — this project has no production (ship = merge to main)"; exit 1; }
DIR=${PROD_DIR:-$PROJECT_HOME/prod}
on_server() { if [ -z "$PROD_SSH" ]; then bash -s "$@"; else ssh -o BatchMode=yes "$PROD_SSH" bash -s "$@"; fi; }

FACTORY="node factory/bin/factory.mjs"
SHA="$(git rev-parse --short HEAD 2>/dev/null || echo none)"
DIRTY="$(git status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
REV="$SHA$([ "$DIRTY" != 0 ] && echo "+${DIRTY}dirty" || true)"
START=$(date +%s)

fail() { echo "✖ $1"; $FACTORY event deploy-fail "$REV: $1" >/dev/null 2>&1 || true; exit 1; }
trap 'fail "step failed (line $LINENO)"' ERR

echo "▶ 1/4 Ship $REV → ${PROD_SSH:-local}:$DIR/src"
$FACTORY event deploy-start "$REV" >/dev/null 2>&1 || true
# Exactly what git sees: tracked + untracked-but-not-ignored files (no vendor/node_modules/secrets).
BUNDLE="$(mktemp -t af-deploy.XXXXXX)"
git ls-files -co --exclude-standard -z | while IFS= read -r -d '' f; do [ -e "$f" ] && printf '%s\0' "$f"; done \
  | COPYFILE_DISABLE=1 tar --null -T - -czf "$BUNDLE"
SHIP="set -e; mkdir -p '$DIR'; cd '$DIR'; rm -rf src.new; mkdir src.new; tar -xzf - -C src.new 2>/dev/null; rm -rf src; mv src.new src; echo '$REV $(date -u +%FT%TZ)' > src/REVISION"
if [ -z "$PROD_SSH" ]; then bash -c "$SHIP" < "$BUNDLE"; else ssh -o BatchMode=yes "$PROD_SSH" "$SHIP" < "$BUNDLE"; fi
rm -f "$BUNDLE"

echo "▶ 2/4 Build + start"
REMOTE_OUT="$(mktemp -t af-deploy-out.XXXXXX)"
on_server -- "$DIR" "$PROD_URL" "$PROJECT" "${PROXY_NETWORK:-}" "${APP_HTTP_PORT:-8090}" <<'REMOTE' | tee "$REMOTE_OUT"
set -euo pipefail
DIR="$1"; URL="$2"; PROJECT="$3"; PROXY="$4"; HTTP_PORT="$5"
cd "$DIR"
ENVF=.env
# First deploy: create the production env file on the server (secrets never leave it).
if [ ! -f "$ENVF" ]; then
  echo "  first deploy → creating the server env file"
  cp src/.env.example "$ENVF"
  setenv() { if grep -q "^$1=" "$ENVF"; then sed -i "s|^$1=.*|$1=$2|" "$ENVF"; else echo "$1=$2" >> "$ENVF"; fi; }
  setenv APP_ENV production
  setenv APP_DEBUG false
  setenv APP_URL "$URL"
  setenv APP_KEY "base64:$(openssl rand -base64 32)"
  setenv DB_CONNECTION pgsql
  setenv DB_HOST pgsql
  setenv DB_PORT 5432
  setenv DB_DATABASE "$(echo "$PROJECT" | tr - _)"
  setenv DB_USERNAME "$(echo "$PROJECT" | tr - _)"
  setenv DB_PASSWORD "$(openssl rand -hex 24)"
  setenv REDIS_HOST redis
  setenv CACHE_STORE redis
  setenv SESSION_DRIVER database
  setenv QUEUE_CONNECTION redis
  setenv LOG_CHANNEL stderr
  setenv LOG_LEVEL warning
  setenv SESSION_SECURE_COOKIE "$(case "$URL" in https:*) echo true ;; *) echo false ;; esac)"
  setenv MAIL_MAILER log
  setenv COMPOSE_PROJECT_NAME "$PROJECT"
  setenv APP_HTTP_PORT "$HTTP_PORT"
  chmod 600 "$ENVF"
fi
ln -sfn "../$ENVF" "src/$ENVF"
cd src
FILES="-f compose.prod.yaml"
[ -n "$PROXY" ] && FILES="$FILES -f compose.proxy.yaml"
export PROXY_NETWORK="$PROXY" PROXY_ALIAS="$PROJECT-app"
DC="docker compose -p $PROJECT-prod $FILES"
$DC build --pull app > ../build.log 2>&1 || { tail -40 ../build.log; exit 1; }
$DC up -d --remove-orphans --wait app pgsql redis
$DC up -d --remove-orphans queue scheduler
# This script arrives on stdin (bash -s). Every `exec` MUST read </dev/null, else docker swallows the rest of the
# script and bash exits 0 silently (migrations skipped without an error). Use app_exec, never bare exec.
app_exec() { $DC exec -T app "$@" </dev/null; }

echo "▶ 3/4 Migrate + cache"
app_exec php artisan migrate --force --no-interaction
if app_exec php artisan migrate:status | grep -q Pending; then echo "✖ migrations still pending after migrate"; exit 1; fi
app_exec php artisan optimize
app_exec php artisan storage:link --no-interaction
app_exec php artisan queue:restart
echo "▶ 3/4 done"
# only this project's old images: the machine may host other projects
docker image prune -f --filter "label=com.docker.compose.project=$PROJECT-prod" >/dev/null
REMOTE
# A remote step that swallows stdin ends the remote script early with exit 0 — require the last marker.
grep -q '3/4 done' "$REMOTE_OUT" || { rm -f "$REMOTE_OUT"; fail "remote steps stopped early (migrate did not run)"; }
rm -f "$REMOTE_OUT"

echo "▶ 4/4 Health check (app container /up)"
CODE="$(on_server <<<"docker exec $PROJECT-prod-app-1 curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/up")"
[ "$CODE" = 200 ] || fail "health check returned $CODE"

trap - ERR
$FACTORY event deploy-ok "$REV in $(( $(date +%s) - START ))s" >/dev/null 2>&1 || true
echo "✅ Deployed $REV in $(( $(date +%s) - START ))s → $PROD_URL"
