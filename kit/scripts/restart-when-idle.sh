#!/usr/bin/env bash
# Restart the factory console (container af-<project>, or a systemd --user unit) only when nothing works:
# when it is SAFE: no background subagents in any lane, no open question, nothing shipping, no git op running — 3 checks in a row, 10 s apart.
# (Waiting for "everyone idle" never happens under 🚀 full send; claude sessions resume mid-task after a restart.)
# Usage: scripts/restart-when-idle.sh ["message to the foreman after restart"]
set -u
MSG=${1:-}
# 🧯 Drain (under full send "everyone idle" never happened: console code waited 12 h unloaded):
# state/drain makes nextWork start no NEW card, so lanes finish their current card and go idle → restart → drain removed.
. "$(dirname "$0")/lib/project.sh"
DRAIN="$DEV/factory/state/drain"
trap 'rm -f "$DRAIN"' EXIT
ok=0
START=${WAIT_START:-$(date +%s)}  # WAIT_START: keep the clock when the janitor replaces a running waiter
for _ in $(seq 1 1440); do
  # /api/state is > 300 KB: pipe it into jq (passing it via --argjson hits "Argument list too long" → never idle)
  # The janitor is NOT a chat for the drain (foli 2026-12-30: janitor busy on Chief orders all night kept the drain off → never
  # all idle → waiter gave up after 4 h, 9 console commits unloaded); the final restart still waits for its turn to end.
  # Drain only while the chat lanes (product/quick/bob) are free: if one of them runs a long subagent, pausing card
  # starts would freeze the builders for nothing (2026-12-22: Product's spec writer held T-140 back for 16 min).
  chat=$(curl -s -m 5 http://127.0.0.1:$CONSOLE_PORT/api/state | jq -r '[.product, .quick, .bob] | map(select(. != null)) | if all(((.pending // [])|length) == 0 and ((.background // [])|length) == 0) then "free" else "busy" end' 2>/dev/null)
  # NO_DRAIN=1: never pause card starts — restart only in a natural idle gap (nights with the 🎨 UX loop running for hours,
  # 2026-12-22: the drain held T-148/T-149 back while the UX round ran)
  # Drain at most 20 min (2026-12-24: re-touching every loop defeated draining()'s 20-min expiry → lane B starved behind
  # hour-long UX runs); after that, restart only in a natural idle gap.
  # Second drain window at 45–65 min (2026-12-24: after the first window lanes + UX kept starting make ci back to back, the
  # waiter starved 40+ min again; a 2nd pause lets running CIs finish while the <2-min sacrifice rule handles fresh ones).
  # 2nd window runs 45–120 min (2026-12-24 02:03: both lanes had just started a card with background builders; a 20-min
  # window ends long before a ~60-min card does → restart starved 2 h+; lanes must both finish their card inside the window).
  # From 45 min on the 2nd window stays open until the restart (2026-12-24 03:05: console code unloaded 4 h 20 min; every
  # window closed just before the lanes went idle and they grabbed the next card at once).
  el=$(( $(date +%s) - START ))
  # A build lane idle under the drain for 5 min → drain off for good (restart waits for a natural gap). Foli 2026-12-30 10:21:
  # a card shipped, lane B sat idle behind the open-ended 2nd window while lane A had hours of work left.
  if [ -e "$DRAIN" ] && curl -s -m 5 http://127.0.0.1:$CONSOLE_PORT/api/state | jq -e '[.lanes // {} | .[] | select(.stage == "idle")] | length > 0' >/dev/null 2>&1; then
    LANE_IDLE=$(( ${LANE_IDLE:-0} + 10 )); [ "$LANE_IDLE" -ge "${DRAIN_IDLE_MAX:-1800}" ] && { NO_DRAIN=1; echo "drain off: a build lane idled ${LANE_IDLE}s"; } # was 300 s: the first lane to finish switched the drain off for good, new console code stayed unloaded for hours
  fi
  if [ "$chat" = free ] && [ "${NO_DRAIN:-0}" != 1 ] && { [ $el -lt 1200 ] || [ $el -ge 2700 ]; }; then touch "$DRAIN"; else rm -f "$DRAIN"; fi
  # After 2 h waiting the 🎨 UX loop's foreground turn no longer blocks (autonomous at night; its background agents still do).
  if [ $el -ge 7200 ]; then UXB='[$s.product]'; else UXB='[$s.product, $s.ux]'; fi
  st=$(curl -s -m 5 http://127.0.0.1:$CONSOLE_PORT/api/state | jq -r '. as $s | [.runner, .product, .janitor, .quick, .laneB, .bob, .ux, ((.teams // {})[])] | map(select(. != null)) | if all(((.pending // [])|length) == 0 and ((.background // [])|length) == 0) and ($s.shipping.now == null) and ('"$UXB"' | map(select(. != null) | .status) | all(. != "busy")) then "idle" else "busy" end' 2>/dev/null)
  # Live human chats (product, 🎨 UX vision) never get cut mid-reply: their foreground turn counts as busy (2026-12-22).
  # sessions resume after a restart (only background subagents and half-done git ops would be lost) → safe = no subagents, no open question, nothing shipping, no git op running
  # "^git …": match real git processes only (a bare pattern also matched claude sessions whose prompt text mentions "git commit")
  pgrep -f "^git (commit|merge|rebase|cherry-pick)" >/dev/null && st=busy
  # A background `make ci|test` (run_in_background; not in .background) dies with the console cgroup and can orphan Pest in
  # the container (2026-12-24: T-187 + lane-ux make ci were running while the waiter counted everyone idle).
  # After 45 min of waiting, a make ci younger than 2 min (still in lint/types, no Pest yet) may be sacrificed: with 2 lanes +
  # UX + ships some make ci always runs (2026-12-24: restart starved 60+ min → the no-nudge fix stayed unloaded, 5 false nudges).
  waited=$(( $(date +%s) - START ))
  for p in $(pgrep -x make); do
    tr '\0' ' ' 2>/dev/null </proc/$p/cmdline | grep -qE '^make (ci|test|--no-print-directory test)' || continue
    age=$(ps -o etimes= -p "$p" 2>/dev/null | tr -d ' '); age=${age:-0}
    # after 2 h any make ci may be sacrificed (the foreman reruns it after the restart message; ~10 min lost vs hours unloaded)
    if [ "$waited" -lt 2700 ] || { [ "$age" -gt 120 ] && [ "$waited" -lt 7200 ]; }; then st=busy; fi
  done
  if [ "$st" = idle ]; then ok=$((ok + 1)); else ok=0; fi
  if [ $ok -ge 3 ]; then
    if [ -n "${AF_CONTAINER:-}" ] && [ -z "${RESTART_CMD:-}" ]; then af_console_restart "$MSG" || exit 1; exit 0; fi  # exit 1 → the EXIT trap removes the drain
    af_console_restart
    sleep 4
    [ -n "$MSG" ] && curl -s -X POST -H 'content-type: application/json' -H 'x-factory-ui: 1' -d "$(jq -n --arg t "$MSG" '{text:$t}')" http://127.0.0.1:$CONSOLE_PORT/api/prompt >/dev/null
    echo "restarted $(date -u +%T)"
    exit 0
  fi
  sleep 10
done
echo "gave up after 4h"
