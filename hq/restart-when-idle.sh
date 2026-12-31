#!/usr/bin/env bash
# Restart the HQ (container af-hq) once the Chief is idle and no message waits, from a container of its own so it outlives the
# Chief's run:  bash hq/restart-when-idle.sh          log: docker logs af-hq-reload
# Always stops by itself: after the restart, when the HQ stops answering for 5 min, or after 6 h; a failure raises an alarm.
set -euo pipefail
if [ "${1:-}" != --wait ]; then
  . "$(dirname "$0")/../lib/host-env.sh"
  AF_HOME=${AF_HOME:-$(af_state_dir "$HOME")}
  [ "$(docker inspect -f '{{.State.Running}}' af-hq-reload 2>/dev/null)" != true ] || { echo "ℹ a restart is already waiting"; exit 0; }
  docker rm af-hq-reload >/dev/null 2>&1 || true
  docker run -d --name af-hq-reload --network host --entrypoint bash -e AF_HOME="$AF_HOME" -v "$AF_HOME:$AF_HOME" \
    -v /var/run/docker.sock:/var/run/docker.sock -v "$(realpath "$0"):/restart.sh:ro" --user "$(id -u):$(stat -c %g /var/run/docker.sock)" \
    "$(docker inspect -f '{{.Config.Image}}' af-hq)" /restart.sh --wait >/dev/null
  echo "✅ the HQ restarts when the Chief is idle (docker logs af-hq-reload)"; exit 0
fi
URL=${HQ_URL:-http://127.0.0.1:4300}/api/chief
alarm() { echo "✖ $1"; printf '{"ts":"%s","project":"hq","from":"console","text":"⚠ HQ restart: %s"}\n' "$(date -u +%FT%TZ)" "$1" >> "$AF_HOME/chief-inbox.jsonl"; exit 1; }
idle=0; down=0; end=$((SECONDS + 6 * 3600))
while [ $SECONDS -lt $end ]; do
  if s=$(curl -fsS -m 10 "$URL?limit=1" 2>/dev/null); then
    down=0
    if node -e 'const s=JSON.parse(process.argv[1]);process.exit(!s.working&&!s.queued?0:1)' "$s"; then idle=$((idle + 1)); else idle=0; fi
  else idle=0; down=$((down + 1)); [ $down -lt 20 ] || alarm "the HQ has not answered for 5 minutes"; fi
  if [ $idle -ge 3 ]; then
    echo "$(date -u +%T) idle → restart"; docker restart af-hq >/dev/null || alarm "docker restart failed"
    for _ in $(seq 30); do sleep 2; if curl -fsS -m 5 "$URL?limit=1" >/dev/null 2>&1; then echo "✅ $(date -u +%T) HQ is back"; exit 0; fi; done
    alarm "the HQ does not answer after its restart"
  fi
  sleep 15
done
alarm "the Chief was never idle for 6 hours, the new code is not loaded"
