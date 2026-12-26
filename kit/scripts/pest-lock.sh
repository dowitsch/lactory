#!/usr/bin/env bash
# Run "$@" holding the cross-lane Pest suite lock; log how long we queued so CI timings
# can tell lock wait (harmless) from CPU contention (janitor metric, 2026-12-24).
t0=$(date +%s)
exec flock /tmp/af-pest-suite.lock bash -c 'w=$(( $(date +%s) - $0 )); echo "⏳ pest-lock waited ${w}s"; echo "$(date -Is) $(basename "$PWD") waited=${w}s" >> /tmp/af-pest-lock.log; exec "$@"' "$t0" "$@"
