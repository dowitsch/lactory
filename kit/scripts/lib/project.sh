# shellcheck shell=bash
# 🏷 Project identity for every script (same layout as factory/lib/project.mjs). Source it: . "$(dirname "$0")/lib/project.sh"
# PROJECT_HOME/{app,console,janitor,quick,lane-b,lane-ux,bob,secrets} + PROJECT_HOME/project.env
_af_tree=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
if [ -n "${FACTORY_ROOT:-}" ]; then PROJECT_HOME=${FACTORY_PROJECT_HOME:-$(dirname "$FACTORY_ROOT")}; else PROJECT_HOME=${FACTORY_PROJECT_HOME:-$(dirname "$_af_tree")}; fi
if [ -f "$PROJECT_HOME/project.env" ]; then set -a; . "$PROJECT_HOME/project.env"; set +a; fi
PROJECT=${PROJECT:-$(basename "$PROJECT_HOME")}
PROJECT_TITLE=${PROJECT_TITLE:-$PROJECT}
DEV=${FACTORY_ROOT:-$PROJECT_HOME/app}          # the team's tree (dev stack, board, state)
RUNTIME_TREE=${RUNTIME_TREE:-$PROJECT_HOME/console}
JANITOR_TREE=$PROJECT_HOME/janitor
SECRETS=$PROJECT_HOME/secrets
SERVICE=af-$PROJECT
SHIP_LOCK=/tmp/af-$PROJECT-ship.lock
RELOAD_LOG=$DEV/factory/state/reload.log  # not /tmp: per-container, lost on restart (foli 2026-12-28)
CONSOLE_PORT=${CONSOLE_PORT:-4321}
PROD_URL=${PROD_URL:-}
PROD_SSH=${PROD_SSH:-}
PROD_DIR=${PROD_DIR:-}
PREVIEW_DOMAIN=${PREVIEW_DOMAIN:-}
PREVIEW_PORT_BASE=${PREVIEW_PORT_BASE:-9000}
PROXY_NETWORK=${PROXY_NETWORK:-}
export PROJECT PROJECT_TITLE PROJECT_HOME DEV RUNTIME_TREE SERVICE
# 🔄 Restart this factory's console. Runtimes: container af-<slug> (AF_CONTAINER set inside it; default) or a systemd
# --user unit (older installs). RESTART_CMD overrides both (e.g. a one-off migration). In a container the restart kills
# the caller too, so a short-lived sibling container restarts us and then posts the follow-up message ($1) to the console.
af_console_restart() {
  local msg=${1:-}
  if [ -n "${RESTART_CMD:-}" ]; then bash -c "$RESTART_CMD"
  elif [ -n "${AF_CONTAINER:-}" ]; then
    # Restart THIS project's console container, never the caller's AF_CONTAINER (2026-12-28 02:56: run from af-hq it
    # restarted the HQ, posted a false "restarted" and stranded the drain). The sibling posts $msg ONLY if StartedAt changed;
    # it is kept under a fixed name so `docker logs af-<project>-restarter` shows why; still alive after 120 s = failed → loud.
    local c=${CONSOLE_CONTAINER:-$SERVICE} r="$SERVICE-restarter" before
    before=$(docker inspect -f '{{.State.StartedAt}}' "$c" 2>&1)
    echo "restarting container $c $(date -u +%T) (StartedAt $before)"
    docker rm -f "$r" >/dev/null 2>&1
    docker run -d --name "$r" --network "${AF_NETWORK:-host}" --user 0 -v /var/run/docker.sock:/var/run/docker.sock --entrypoint bash -e C="$c" -e B="$before" -e PORT="$CONSOLE_PORT" -e MSG="$msg" \
      "${AF_IMAGE:-agent-factory:latest}" -c 'set -x; docker restart -t 30 "$C" || exit 2; [ "$(docker inspect -f "{{.State.StartedAt}}" "$C")" != "$B" ] || { echo "StartedAt unchanged"; exit 3; }; for i in $(seq 1 30); do curl -fs -m 2 "http://127.0.0.1:$PORT/api/state" >/dev/null && break; sleep 2; done; [ -n "$MSG" ] && curl -s -X POST -H "content-type: application/json" -H "x-factory-ui: 1" -d "$(jq -n --arg t "$MSG" "{text:\$t}")" "http://127.0.0.1:$PORT/api/prompt" >/dev/null; true' >/dev/null \
      || echo "❌ could not start the restarter container"
    sleep 120  # a successful restart takes this process down with the container
    echo "❌ RESTART FAILED $(date -u +%T): $c still running since $(docker inspect -f '{{.State.StartedAt}}' "$c" 2>&1)"
    docker logs "$r" 2>&1 | tail -20
    node "$(dirname "${BASH_SOURCE[0]}")/../../factory/bin/factory.mjs" chief "❌ $PROJECT console restart FAILED: $c StartedAt unchanged ($before); drain removed, console code still unloaded. See the reload log + docker logs $r." >/dev/null 2>&1 || true
    return 1
  else systemctl --user restart "$SERVICE"; fi
}
# Console log, last N lines (either runtime)
af_console_logs() { if [ -n "${AF_CONTAINER:-}" ] || docker inspect "$SERVICE" >/dev/null 2>&1; then docker logs --tail "${1:-100}" "$SERVICE" 2>&1; else journalctl --user -u "$SERVICE" -n "${1:-100}" --no-pager; fi; }
# same formula as previewPort() in factory/lib/project.mjs
af_preview_port() { local id h=0 i c; id=$(echo "$1" | tr '[:upper:]' '[:lower:]'); for ((i = 0; i < ${#id}; i++)); do printf -v c '%d' "'${id:i:1}"; h=$(((h * 31 + c) % 200)); done; echo $((PREVIEW_PORT_BASE + h)); }
af_preview_url() { local id; id=$(echo "$1" | tr '[:upper:]' '[:lower:]'); if [ -n "$PREVIEW_DOMAIN" ]; then echo "https://$id.$PREVIEW_DOMAIN"; else echo "http://${HOST_NAME:-localhost}:$(af_preview_port "$id")"; fi; }
