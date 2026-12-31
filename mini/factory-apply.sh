#!/usr/bin/env bash
# Janitor: publish the committed factory change of this worktree to main and load it when the builders are idle.
# Usage (inside the janitor's folder, after git commit): bash scripts/factory-apply.sh "why"
set -euo pipefail
WHY=${1:?usage: factory-apply.sh "why"}
cd "$(git rev-parse --show-toplevel)"
[ -z "$(git status --porcelain)" ] || { echo "✖ uncommitted changes, commit first"; exit 1; }
BAD=$(git diff --name-only main...HEAD | grep -vE '^(factory/|scripts/|CLAUDE\.md$|Makefile$|\.claude/(agents|skills)/)' || true)
[ -z "$BAD" ] || { echo "✖ not the janitor's files (app code = a card, hooks and settings = the Chief): $BAD"; exit 1; }
for f in $(git diff --name-only --diff-filter=d main...HEAD -- '*.sh'); do bash -n "$f"; done
# a ship merges onto the main it saw at its start: never move main under it
exec 8>/tmp/foli-ship.lock
flock -w 480 8 || { echo "✖ a ship is still running after 8 min, apply again later"; exit 1; }
git rebase -q main || { git rebase --abort; echo "✖ conflict with main, redo the change on a fresh main"; exit 1; }
OLD=$(git rev-parse main); NEW=$(git rev-parse HEAD)
[ "$OLD" != "$NEW" ] || { echo "nothing to apply"; exit 0; }
node --test 'factory/test/*.test.mjs' >/tmp/factory-apply-selftest.log 2>&1 || { grep -E '^ *not ok' /tmp/factory-apply-selftest.log | head; echo "✖ selftest red (log /tmp/factory-apply-selftest.log)"; exit 1; }
git update-ref refs/heads/main "$NEW" "$OLD"
exec 8>&-
bash scripts/runtime-sync.sh # console tree follows main, restart when idle if console code changed
node factory/bin/factory.mjs chief "FACTORY CHANGE $(git rev-parse --short HEAD): $(git log -1 --format=%s) · why: $WHY" >/dev/null || true
echo "✅ applied $(git rev-parse --short HEAD)"
