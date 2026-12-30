#!/usr/bin/env bash
# 🚚 Move a factory console from a systemd --user unit into its container af-<slug>, with automatic rollback.
# Runs on the HOST (it needs systemctl). The factory must be registered first (lactory new … or lactory adopt …).
#
#   ./lactory migrate <slug> <unit>                       switch now (running agents are interrupted, sessions resume)
#   ./lactory migrate <slug> <unit> --when-idle <tree>    let <tree>/scripts/restart-when-idle.sh pick a moment when nobody
#                                                    works, in its own transient unit (survives the console stop)
#
# Switch = stop + disable the unit → start the container → console must answer /api/state within 90 s from INSIDE the
# container → otherwise remove the container and start the unit again. Nothing else changes (files, DB, worktrees).
set -uo pipefail
SELF=$(readlink -f "$0")
REPO=$(cd "$(dirname "$SELF")/.." && pwd)
SLUG=${1:?usage: ./lactory migrate <slug> <systemd-unit> [--when-idle <team tree>] [--msg "text for the foreman after the switch"]}
UNIT=${2:?usage: ./lactory migrate <slug> <systemd-unit> [--when-idle <team tree>]}
shift 2
TREE="" MSG=""
while [ $# -gt 0 ]; do case "$1" in --when-idle) TREE=$2; shift 2;; --msg) MSG=$2; shift 2;; *) echo "unknown option $1"; exit 2;; esac; done

. "$(dirname "$SELF")/../lib/host-env.sh"
AF_HOME=${AF_HOME:-$(af_state_dir "$HOME")}
REG="$AF_HOME/projects.json"
PORT=$(jq -r --arg s "$SLUG" '.projects[] | select(.slug == $s) | .consolePort // empty' "$REG" 2>/dev/null)
[ -n "$PORT" ] || { echo "✖ $SLUG is not registered (or has no consolePort) — lactory adopt / lactory new first"; exit 1; }
mkdir -p "$AF_HOME/logs"
LOG="$AF_HOME/logs/migrate-$SLUG.log"

if [ -n "$TREE" ]; then
  [ -x "$TREE/scripts/restart-when-idle.sh" ] || { echo "✖ $TREE/scripts/restart-when-idle.sh not found"; exit 1; }
  grep -q 'RESTART_CMD' "$TREE/scripts/restart-when-idle.sh" || { echo "✖ $TREE/scripts/restart-when-idle.sh does not support RESTART_CMD yet"; exit 1; }
  systemctl --user reset-failed "af-migrate-$SLUG" 2>/dev/null
  systemd-run --user --unit "af-migrate-$SLUG" --collect --working-directory "$TREE" \
    --setenv=RESTART_CMD="$SELF $SLUG $UNIT >> $LOG 2>&1" --setenv=PATH="$PATH" --setenv=AF_HOME="$AF_HOME" \
    bash scripts/restart-when-idle.sh "$MSG" >/dev/null || exit 1
  echo "⏳ switch of $SLUG scheduled for the next idle moment (unit af-migrate-$SLUG · log $LOG · cancel: systemctl --user stop af-migrate-$SLUG)"
  exit 0
fi

say() { echo "$(date -u +%FT%TZ) $*" | tee -a "$LOG"; }
in_hq() { docker exec -w "$REPO" af-hq node "$REPO/bin/lactory" "$@"; }
[ "$(docker inspect -f '{{.State.Running}}' af-hq 2>/dev/null)" = true ] || { say "✖ HQ not running (./lactory up) — nothing changed"; exit 1; }

say "▶ $SLUG: stopping systemd unit $UNIT"
systemctl --user stop "$UNIT"
for _ in $(seq 1 20); do curl -fs -m 1 "http://127.0.0.1:$PORT/api/state" >/dev/null 2>&1 || break; sleep 1; done
say "▶ $SLUG: starting container af-$SLUG"
in_hq start "$SLUG" >>"$LOG" 2>&1
ok=0
for _ in $(seq 1 90); do
  if [ "$(docker inspect -f '{{.State.Running}}' "af-$SLUG" 2>/dev/null)" = true ] && docker exec "af-$SLUG" curl -fs -m 2 "http://127.0.0.1:$PORT/api/state" >/dev/null 2>&1; then ok=1; break; fi
  sleep 1
done
if [ $ok = 1 ]; then
  systemctl --user disable "$UNIT" >/dev/null 2>&1
  say "✅ $SLUG now runs in container af-$SLUG (unit $UNIT stopped + disabled; back: docker rm -f af-$SLUG && systemctl --user enable --now $UNIT)"
  exit 0
fi
say "✖ $SLUG: console in the container did not answer within 90 s — rolling back"
docker logs --tail 40 "af-$SLUG" >>"$LOG" 2>&1
docker rm -f "af-$SLUG" >/dev/null 2>&1
jq --arg s "$SLUG" '(.projects[] | select(.slug == $s) | .status) = "registered"' "$REG" > "$REG.tmp" && mv "$REG.tmp" "$REG"
systemctl --user start "$UNIT"
say "↩ $SLUG: back on systemd unit $UNIT"
exit 1
