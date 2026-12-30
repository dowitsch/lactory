#!/usr/bin/env bash
# Chief Janitor: publish a committed kit change from the chief's worktree to the lactory repo's main.
#   bash hq/chief-apply.sh "why + what changed"     (inside the chief tree, after git commit)
# Refuses red tests. Fast-forwards the human's checkout too when it is clean and on main; otherwise main moves and the
# human's checkout is told to `git pull --ff-only` (never touches uncommitted work).
set -euo pipefail
WHY=${1:?usage: chief-apply.sh "report"}
TREE=$(git rev-parse --show-toplevel)
cd "$TREE"
[ -z "$(git status --porcelain)" ] || { echo "✖ uncommitted changes — commit first"; exit 1; }
if ! git diff --quiet main HEAD -- kit/factory lib hq test; then
  (cd kit && env -i HOME="$HOME" PATH="$PATH" FACTORY_PROJECT_HOME=/tmp/af-chief-selftest node --test 'factory/test/*.test.mjs' >/tmp/af-chief-selftest.log 2>&1) || { grep -E '^not ok' /tmp/af-chief-selftest.log | head; echo "✖ kit selftests red (log /tmp/af-chief-selftest.log)"; exit 1; }
  node --test 'test/*.test.mjs' >/tmp/af-chief-test.log 2>&1 || { grep -E '^not ok' /tmp/af-chief-test.log | head; echo "✖ HQ tests red (log /tmp/af-chief-test.log)"; exit 1; }
fi
for f in $(git diff --name-only main HEAD -- '*.sh'); do bash -n "$f" || { echo "✖ bash -n $f"; exit 1; }; done
OLD=$(git rev-parse main)
git rebase -q main || { git rebase --abort; echo "✖ conflict with main — redo the change on a fresh main"; exit 1; }
[ "$(git rev-parse HEAD)" != "$OLD" ] || { echo "nothing to apply"; exit 0; }
# The human's checkout (the repo this worktree belongs to)
MAIN_TREE=$(git worktree list --porcelain | awk '/^worktree /{print $2; exit}')
if [ "$(git -C "$MAIN_TREE" branch --show-current)" = main ] && [ -z "$(git -C "$MAIN_TREE" status --porcelain)" ]; then
  git -C "$MAIN_TREE" merge -q --ff-only "$(git rev-parse HEAD)" || { echo "✖ main moved meanwhile — retry"; exit 1; }
else
  git update-ref refs/heads/main HEAD "$OLD"
  echo "ℹ main moved; your checkout $MAIN_TREE is not clean/on main — run: git -C $MAIN_TREE pull --ff-only . main (or merge main) when ready"
fi
. lib/host-env.sh
AF_HOME=${AF_HOME:-$(af_state_dir "$HOME")}
mkdir -p "$AF_HOME/chief"
printf '\n## %s · %s\n%s\n' "$(date -Is)" "$(git rev-parse --short HEAD)" "$WHY" >> "$AF_HOME/chief/changes.md"
echo "✅ kit main = $(git rev-parse --short HEAD) — next: lactory sync --all"
