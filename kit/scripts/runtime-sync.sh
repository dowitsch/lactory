#!/usr/bin/env bash
# After a successful ship: bring the console runtime tree (PROJECT_HOME/console) up to main and schedule an idle restart
# if console code changed. Quiet (no report). Janitor 2026-12-25: every UX ship left the runtime ~20-50 min behind
# until the health alarm woke the janitor (T-276, T-278, T-281, T-282).
set -euo pipefail
. "$(dirname "$0")/lib/project.sh"
RT=$RUNTIME_TREE
cd "$RT"
exec 8>"$SHIP_LOCK"
flock -n 8 || { echo "ship running — skip"; exit 0; }
OLD=$(git rev-parse HEAD); NEW=$(git rev-parse main)
[ "$OLD" = "$NEW" ] && { echo "runtime = main"; exit 0; }
git merge-base --is-ancestor "$OLD" "$NEW" || { echo "runtime not an ancestor of main — leave it to the janitor"; exit 0; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "runtime has local edits — leave it to the janitor"; exit 0; }
git checkout -q --detach main
exec 8>&-
echo "runtime $(git rev-parse --short "$OLD") → $(git rev-parse --short "$NEW")"
if git diff --name-only "$OLD" "$NEW" | grep -qE '^factory/(server|runner|lib)/' && ! pgrep -f "^bash $RT/scripts/[r]estart-when-idle" >/dev/null; then
  setsid nohup bash "$RT/scripts/restart-when-idle.sh" "Console restarted after a ship to load factory changes. Continue where you were." >"$RELOAD_LOG" 2>&1 </dev/null &
  echo "restart scheduled when idle"
fi
