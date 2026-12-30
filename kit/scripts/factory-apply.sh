#!/usr/bin/env bash
# Janitor: publish committed factory changes from the janitor tree to main and make them live, without killing anyone.
# Usage (inside PROJECT_HOME/janitor, after git commit): scripts/factory-apply.sh "why + what changed (1-3 lines)"
set -euo pipefail
export PATH="/snap/bin:$PATH"
WHY=${1:?usage: factory-apply.sh "report"}
. "$(dirname "$0")/lib/project.sh"
CLI="node $DEV/factory/bin/factory.mjs"
cd "$(git rev-parse --show-toplevel)"
[ -z "$(git status --porcelain)" ] || { echo "✖ uncommitted changes — commit first"; exit 1; }
# Console selftests must stay green: they are part of make ci, so a red one blocks every lane . Cheap (~1 s), runs only when console code/tests changed.
if ! git diff --quiet main HEAD -- factory/lib factory/server factory/bin factory/test 2>/dev/null; then
  node --test 'factory/test/*.test.mjs' >/tmp/factory-apply-selftest.log 2>&1 || { grep -E 'not ok|expected|actual' /tmp/factory-apply-selftest.log | head -12; echo "✖ factory selftest red — fix it before applying (log: /tmp/factory-apply-selftest.log)"; exit 1; }
fi
# Never move main while a ship runs: ship.sh merges onto the main it saw at start and deploys that tree
#.
PINNED=$(git rev-parse HEAD) # the commit this apply was started for
exec 8>"$SHIP_LOCK"
flock -n 8 || { echo "⏳ a ship is running — waiting for it (max 30 min) before moving main"; flock -w 1800 8 || { echo "✖ ship lock not free after 30 min"; exit 1; }; }
[ "$(git rev-parse HEAD)" = "$PINNED" ] || { echo "↺ worktree moved while waiting ($(git rev-parse --short HEAD)) — applying the pinned $(git rev-parse --short "$PINNED")"; git checkout -q --detach "$PINNED"; }
for _ in 1 2 3; do
  OLD=$(git rev-parse main)
  git rebase -q main || { git rebase --abort; echo "✖ conflict with main — redo your change on a fresh main"; exit 1; }
  if [ "$(git rev-parse HEAD)" = "$OLD" ]; then
    # main already has the change (e.g. a card shipped by ship.sh) — the runtime tree may still lag behind main:
    # then sync the console tree (+ restart-when-idle) from its current commit instead of exiting.
    RUNTIME=$(git -C "$RUNTIME_TREE" rev-parse HEAD 2>/dev/null || true)
    if [ -z "$RUNTIME" ] || [ "$RUNTIME" = "$OLD" ]; then echo "nothing to apply"; exit 0; fi
    echo "↻ main already has it — syncing the console runtime $(git rev-parse --short "$RUNTIME") → $(git rev-parse --short "$OLD")"
    OLD=$RUNTIME
    break
  fi
  git update-ref refs/heads/main HEAD "$OLD" && break
  sleep 2
done
FILES=$(git diff --name-only "$OLD" HEAD)
# 1) Console runtime + shipper use the console tree
# hot-patches in the runtime tree that main already contains would block the checkout forever → drop them; real diffs stop loudly
for f in $(git -C "$RUNTIME_TREE" diff --name-only); do
  if diff -q <(git show "main:$f" 2>/dev/null) "$RUNTIME_TREE/$f" >/dev/null; then git -C "$RUNTIME_TREE" checkout -q -- "$f"
  else echo "✖ the console tree has a local edit to $f that main doesn't have — commit it to main first"; $CLI say "Runtime tree has an uncommitted hot-patch in $f — janitor needs to fold it into main" >/dev/null 2>&1; exit 1; fi
done
git -C "$RUNTIME_TREE" checkout -q --detach main || { echo "✖ could not update the console tree"; exit 1; }
exec 8>&-  # main moved and the runtime tree follows it → release the ship lock (children must not inherit it)
# 2) The team's trees (foreman app/ + lane worktrees): bring factory files over where nobody has local edits.
#    Lanes read .claude/agents from THEIR worktree — without this a prompt fix only reaches them at their next
#    "git merge main".
SYNCED=""; SKIPPED=""
for T in "$DEV" "$PROJECT_HOME"/lane-*; do
  [ -d "$T/.git" ] || [ -f "$T/.git" ] || continue
  for f in $FILES; do
    case "$f" in
      CLAUDE.md|AGENTS.md|.claude/*|factory/*|scripts/*|Makefile|compose.preview.yaml)
        clean=0; git -C "$T" diff --quiet -- "$f" 2>/dev/null && git -C "$T" diff --cached --quiet -- "$f" 2>/dev/null && clean=1
        ok=0
        if [ "$T" = "$DEV" ]; then
          # "no local edits" = clean vs the branch, OR exactly the previous main version (an earlier janitor sync)
          { [ $clean = 1 ] || { git -C "$T" diff --quiet -- "$f" 2>/dev/null && cmp -s <(git show "$OLD:$f" 2>/dev/null) "$T/$f"; }; } && ok=1
        else
          # lanes get only what agents READ at runtime (prompts, rules); console/bin/scripts run from the console tree.
          # Syncing those staged copies into lane trees mid-round.
          case "$f" in CLAUDE.md|AGENTS.md|.claude/agents/*|factory/rules/*|factory/learnings.md|factory/foreman.md) ;; *) continue ;; esac
          # lanes: never clobber a lane's own committed change — only if the file equals the previous main version
          git -C "$T" diff --quiet -- "$f" 2>/dev/null && cmp -s <(git show "$OLD:$f" 2>/dev/null) "$T/$f" && ok=1
          [ ! -e "$T/$f" ] && ! git cat-file -e "$OLD:$f" 2>/dev/null && ok=1
        fi
        if [ $ok = 1 ]; then
          if git cat-file -e "HEAD:$f" 2>/dev/null; then git -C "$T" checkout -q main -- "$f"; else rm -f "$T/$f"; fi
          SYNCED="$SYNCED ${T##*/}:$f"
        elif [ "$T" = "$DEV" ]; then SKIPPED="$SKIPPED $f"; fi ;;
    esac
  done
done
[ -n "$SKIPPED" ] && $CLI tell foreman "Janitor changed factory files you have local edits in:$SKIPPED — after your current step run: git checkout main -- <those files> (keep your edits if they are app work)." >/dev/null || true
# 3) Console code changed → restart once everybody is idle (never mid-work)
if echo "$FILES" | grep -qE '^factory/((server|runner|lib)/|design\.json$)'; then
  if ! pgrep -f '^bash .*restart-when-idle\.sh' >/dev/null; then  # anchored: a bare pattern matched shells whose text mentions the script
    MSG="Console restarted by the janitor to load factory changes. Continue where you were."
    [[ "$(git log -1 --format=%s "$PINNED")" =~ ^design: ]] && MSG="" # a design save: every idle restart message would cost the human a Builder turn (busy lanes resume by themselves)
    setsid nohup bash "$RUNTIME_TREE/scripts/restart-when-idle.sh" "$MSG" >"$RELOAD_LOG" 2>&1 < /dev/null &
  fi
  RESTART=" · console restarts when everyone is idle"
fi
# 4) Upstream: every factory change goes through the Chief Janitor (HQ). It ports the generic part into the kit and
#    `lactory sync --all` carries it to every factory. Kit syncs themselves are not re-proposed (no loops).
SUBJ=$(git log -1 --format=%s HEAD)
UP=$(echo "$FILES" | tr ' ' '\n' | grep -vE '^(factory/state/|factory/vision\.md$|factory/kit\.json$|CLAUDE\.md$)' | tr '\n' ' ' || true)
if [ -n "${UP// }" ] && ! [[ "$SUBJ" =~ ^(chore\(chief\)|design:) ]]; then
  node -e 'import(process.argv[1]).then(m=>m.chiefInbox("janitor", process.argv[2]))' "$DEV/factory/lib/project.mjs" \
    "KIT CANDIDATE $(git rev-parse --short HEAD) in $PROJECT ($DEV): $SUBJ · files: $(echo $UP | tr ' ' ',' | cut -c1-300) · why: $(echo "$WHY" | head -c 600) — port the generic part into the kit (git -C $DEV show $(git rev-parse --short HEAD)), then lactory sync --all" >/dev/null 2>&1 || true
fi
# 5) Report to the human
$CLI report "$WHY
Files: $(echo $FILES | tr ' ' ',' | cut -c1-300)${RESTART:-}" >/dev/null
echo "✅ applied $(git rev-parse --short HEAD) → main · synced to team tree:${SYNCED:- none}${RESTART:-}"
