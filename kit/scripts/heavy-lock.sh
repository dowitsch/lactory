#!/usr/bin/env bash
# Run "$@" holding the host-wide heavy-step lock (/tmp/af-ci-heavy.lock, the same one the make ci loop takes).
# For heavy targets run by hand (builders: "make types"). Waits max 30 min, then runs anyway (like the ci loop);
# logs the wait to /tmp/af-ci-heavy-wait.log so lock wait can be told apart from CPU contention. (foli be74aa8d)
exec 9>>"${HEAVY_LOCK_FILE:-/tmp/af-ci-heavy.lock}"
t0=$(date +%s)
AF_YIELD_PID=$$ "$(dirname "$0")/heavy-yield.sh" yield; AF_YIELD_PID=$$ "$(dirname "$0")/heavy-yield.sh" want
command -v flock >/dev/null && flock -w 1800 9
AF_YIELD_PID=$$ "$(dirname "$0")/heavy-yield.sh" got
w=$(( $(date +%s) - t0 ))
[ "$w" -gt 5 ] && echo "⏳ heavy-lock waited ${w}s"
echo "$(date -Is) $(basename "$PWD") $(basename "${*: -1}" | cut -c1-40) waited=${w}s" >> /tmp/af-ci-heavy-wait.log 2>/dev/null
"$@"
