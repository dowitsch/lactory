#!/usr/bin/env bash
# A make step run by hand: on a remote worker when one is free (waits up to 60 s for a busy one), else here. Called by the Makefile
# (REMOTE_FIRST) for lint types test test-js; ARGS comes from the make command line through the environment.
# 0 = passed there, 1 = failed there (a real failure), 130 = interrupted; anything else = no verdict → the normal recipe here.
STEP=${1:?usage: remote-first.sh <step> <project>}
if [ -f factory/bin/remote-run.mjs ]; then
  AF_REMOTE_WAIT=${AF_REMOTE_WAIT:-60} node factory/bin/remote-run.mjs "$STEP" "${2:-}" ${ARGS:+--env "ARGS=$ARGS"}; rc=$?
  case $rc in 0|1|130) exit $rc ;; esac
fi
export AF_LOCAL=1 # never back to the worker from here
exec "${MAKE:-make}" --no-print-directory "$STEP"
