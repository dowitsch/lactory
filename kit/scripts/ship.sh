#!/usr/bin/env bash
# Ship an approved Kanban card WITHOUT touching the team's working tree (PROJECT_HOME/app):
#   merge feat/T-x into main in a separate worktree → tests → deploy to production (if PROD_URL is set) → move main → preview down → done.
# Run by the console automatically when the human clicks Approve. Exit codes: 0 shipped · 3 merge conflict · 4 tests failed · 5 deploy failed · 8 merge failed without a conflict · 9 no backup before a migration that removes data.
set -uo pipefail
. "$(dirname "$0")/lib/project.sh" # DEV = the team's tree; PROD_URL empty = no production (ship = merge to main)
# Sibling scripts come from HERE (this runtime tree, follows main), never $DEV/scripts: the team tree sits on a card branch
# that may lack helpers merged since (foli 2026-12-30: T-504 ship "pest-parallel.sh: No such file", nightly red after 0 s).
HERE=$(cd "$(dirname "$0")" && pwd)
cd "$DEV"
ID=${1:?usage: ship.sh T-004}
CLI="node $DEV/factory/bin/factory.mjs"
export FACTORY_AGENT=shipper
SHIP=${SHIP_DIR:-$PROJECT_HOME/ship}
export PATH="$PATH:/snap/bin:/usr/local/bin:/usr/bin"
command -v docker >/dev/null || { echo "✖ docker not found in PATH ($PATH)"; exit 1; }
# One ship at a time (console + auto-approve may both trigger).
exec 9>"$SHIP_LOCK"; flock 9
TASK=$($CLI task show "$ID") || exit 1
STATUS=$(echo "$TASK" | jq -r .status)
[ "$STATUS" = done ] && { echo "✅ $ID already shipped"; exit 0; }
# Merge train: every card in front must be approved (or waiting → approving this card approves them too) or shipped.
BLOCK=$(node -e 'import(process.argv[1]).then(({board,trainBefore})=>{const b=board();const bad=trainBefore(b,process.argv[2]).filter(t=>!["waiting","approved","done","dropped"].includes(t.status));console.log(bad.map(t=>t.id+"("+t.status+")").join(" "))})' "$DEV/factory/lib/store.mjs" "$ID")
[ -n "$BLOCK" ] && { [ "$STATUS" = waiting ] || $CLI task move "$ID" waiting --note "Not shipped yet: cards in front of it in the train are not ready: $BLOCK" >/dev/null; echo "✖ train not ready: $BLOCK"; exit 6; }
BR=$(echo "$TASK" | jq -r '.branch // empty'); BR=${BR:-feat/$ID}
TITLE=$(echo "$TASK" | jq -r .title)
# ⏱ step timings in every ship log (foli 2026-12-30: tests were 90–96 % of a 20–46 min ship — the split shows the lever)
SHIP_T0=$(date +%s); ST=""; STT=$SHIP_T0; STEPS=""  # not T0: the test-count check below reuses T0 (foli T-542: total=<epoch>s)
step_end() { [ -n "$ST" ] && { d=$(( $(date +%s) - STT )); STEPS="$STEPS $ST=${d}s"; echo "⏱ $ST ${d}s"; }; }
log() { step_end; ST=$(echo "$1" | awk '{print $1}'); STT=$(date +%s); echo "▶ $*"; }
trap 'rc=$?; step_end; echo "⏱ ship $ID total=$(( $(date +%s) - SHIP_T0 ))s ·$STEPS · exit $rc"' EXIT
back() { # card goes back to the team with the reason
  $CLI task move "$ID" changes --note "Ship failed: $1" >/dev/null
  node -e 'import("'"$DEV"'/factory/lib/store.mjs").then(({withLock,board,writeJSON,paths})=>withLock("board",()=>{const b=board();const t=b.tasks.find(x=>x.id===process.argv[1]);t.feedback.push({at:new Date().toISOString(),text:process.argv[2]});writeJSON(paths.board,b)}))' "$ID" "SHIP FAILED (console): $1" 2>/dev/null
  $CLI event ship-fail "$ID: $1" >/dev/null; echo "✖ $1"; exit "$2"
}
git rev-parse -q --verify "$BR" >/dev/null || back "branch $BR does not exist" 1

# 1) clean detached worktree at main
if [ ! -d "$SHIP/.git" ] && [ ! -f "$SHIP/.git" ]; then git worktree add -q --detach "$SHIP" main; fi
cd "$SHIP"
git checkout -q --detach main && git reset -q --hard main && git clean -qfdx -e vendor -e node_modules
OLD=$(git rev-parse main)
if git merge-base --is-ancestor "$BR" main; then # already in main (shipped as part of a later train car)
  $CLI task move "$ID" done --note "Already in main (shipped with its train)" >/dev/null; echo "✅ $ID already in main"; exit 0
fi
# Restack: a car built on an older version of an already-shipped card (it was amended after this car was stacked)
# carries a stale copy of it → replant only the commits after that stale copy onto main.
DONE_RE=$(jq -r '[.tasks[] | select(.status=="done") | .id] | join("|")' "$DEV/factory/state/board.json")
STALE=$([ -n "$DONE_RE" ] && git log --format='%H %s' "main..$BR" | grep -E "^[0-9a-f]+ feat\((${DONE_RE})\)" | head -1 | cut -d' ' -f1)
if [ -n "$STALE" ]; then
  git branch -q -f ship-tmp "$BR"
  if git rebase -q --onto main "$STALE" ship-tmp >/dev/null 2>&1; then
    echo "↻ restacked $BR onto main (dropped stale copy of an already-shipped card)"; BR_SRC=$BR; BR=ship-tmp
  else git rebase --abort 2>/dev/null; fi
  git checkout -q --detach main
fi
log "merge $BR into main ($OLD)"
if ! MERGE_OUT=$(git merge -q --no-ff -m "feat($ID): $TITLE" "$BR" 2>&1); then
  # Factory infrastructure belongs to main (console, hooks, scripts, playbook): main's version wins.
  for f in $(git diff --name-only --diff-filter=U); do
    case "$f" in
      factory/*|.claude/hooks/*|.claude/settings.json|scripts/*.sh|scripts/lib/*|CLAUDE.md|compose.preview.yaml)
        git checkout -q --ours -- "$f" 2>/dev/null || git rm -q -- "$f"; git add -- "$f"; echo "⚠ $f: conflict in factory file → kept main's version" ;;
    esac
  done
  FILES=$(git diff --name-only --diff-filter=U | tr '\n' ' ')
  if [ -n "$FILES" ]; then
    git merge --abort
    back "merge conflict with main in: $FILES— rebase $BR onto main, resolve, re-test, back to waiting." 3
  fi
  MERGE_OUT=$(git commit -q --no-edit 2>&1)
fi
# A merge can also fail without a conflict (no git identity, a hook, a full disk). Never test + deploy the old main as this card:
# the card would be "done" and its branch deleted without the change being anywhere (Mac test 2026-12-30).
if ! git merge-base --is-ancestor "$BR" HEAD; then
  git merge --abort 2>/dev/null
  WHY=$(echo "$MERGE_OUT" | grep -m1 -E '^(fatal|error):' || echo "$MERGE_OUT" | head -1)
  $CLI event ship-fail "$ID: merge failed without a conflict: $WHY" >/dev/null
  echo "✖ merge failed: $WHY — nothing deployed, card stays approved"; exit 8
fi

# 1b) tests must not shrink (janitor 2026-12-25, "Rethinking Claude Code best practices": a builder must never make CI green by
#     deleting or weakening tests). Counts Pest test()/it() and expect()/->assert*() in tests/ before vs after the merge.
#     Legit removal (feature removed, tests merged): a note on the card containing "tests-removed: <why>" (reviewer/foreman).
tcount() { git grep -hoE "$2" "$1" -- tests 2>/dev/null | wc -l; }
T_RE='^\s*(test|it)\('; A_RE='expect\(|->assert[A-Z][A-Za-z]*\('
T0=$(tcount "$OLD" "$T_RE"); T1=$(tcount HEAD "$T_RE"); A0=$(tcount "$OLD" "$A_RE"); A1=$(tcount HEAD "$A_RE")
if { [ "$T1" -lt "$T0" ] || [ "$A1" -lt "$A0" ]; } && ! echo "$TASK" | jq -e '[.notes[]?.text // empty] | any(test("tests-removed:"; "i"))' >/dev/null; then
  back "tests shrank after merging into main: tests $T0 → $T1, assertions $A0 → $A1. Restore them (fix the code, not the test) — or, if the removal is legit (feature removed), add a card note 'tests-removed: <why>' and move back to waiting." 4
fi
echo "🧪 tests $T0 → $T1 · assertions $A0 → $A1"

# 2) tests on the merged result (dev image, deps from the dev tree, sqlite in memory)
cp "$DEV/.env" .env; cp "$DEV/public/hot" public/hot 2>/dev/null || true
log "tests"
# node_modules (typescript for scripts/page-props.mjs) lives in the dev stack's named volume, not on the host.
NM_VOL=$(docker compose --project-directory "$DEV" config --format json 2>/dev/null | jq -r '.name // empty')_node_modules
# cpu-shares 512 (lane CIs 128, prod default 1024): the ship queue is serial, lane CIs are parallel.
if ! OUT=$(docker run --rm --no-healthcheck --cpu-shares 512 -v "$SHIP":/var/www/html -v "$DEV/vendor":/var/www/html/vendor:ro -v "$NM_VOL":/var/www/html/node_modules:ro -w /var/www/html --entrypoint nice "$PROJECT-app:dev" -n 10 php artisan test --compact 2>&1); then
  SUMMARY=$(echo "$OUT" | grep -E 'FAILED|Tests:|Error' | head -6 | tr '\n' ' ')
  back "tests fail after merging into main: ${SUMMARY:-$(echo "$OUT" | tail -3 | tr '\n' ' ')}" 4
fi
echo "$OUT" | tail -2

# 3) deploy exactly this tree
if [ -z "$PROD_URL" ]; then log "deploy skipped (no PROD_URL in project.env: shipping = merge to main)"
else
# 2b) a new migration removes data → production backup first; no good backup = nothing goes live
log "backup check"
if ! PROD_SSH="$PROD_SSH" "$HERE/backup-before-drop.sh" "$OLD"; then
  $CLI event ship-fail "$ID: no production backup before a migration that removes data, nothing deployed" >/dev/null
  exit 9
fi
log "deploy"
if ! make -s deploy 2>&1 | tee /tmp/ship-$ID.log | tail -4 | grep -q '✅'; then
  $CLI event ship-fail "$ID: deploy failed (log /tmp/ship-$ID.log)" >/dev/null
  echo "✖ deploy failed — card stays approved; log /tmp/ship-$ID.log"; exit 5
fi
fi

# 4) move main (only if nobody else moved it meanwhile), clean up
# main must end up containing what was just deployed. If main moved meanwhile (it shouldn't: factory-apply waits for the
# ship lock), fold the new main in and retry — never leave a deployed commit outside main.
if ! git update-ref refs/heads/main HEAD "$OLD"; then
  for _ in 1 2 3; do
    NEW=$(git rev-parse main)
    if ! git merge -q --no-edit "$NEW" >/dev/null 2>&1; then
      git merge --abort 2>/dev/null
      $CLI event ship-fail "$ID: DEPLOYED $(git rev-parse --short HEAD) but main moved to ${NEW:0:7} and the merge conflicts — main lacks this card, fix before the next ship" >/dev/null
      echo "✖ deployed but NOT in main (conflict with moved main) — card stays approved"; exit 7
    fi
    git update-ref refs/heads/main HEAD "$NEW" && { echo "↻ main had moved — folded ${NEW:0:7} in, main = $(git rev-parse --short HEAD)"; break; }
  done
  git merge-base --is-ancestor HEAD main || { $CLI event ship-fail "$ID: deployed commit not in main" >/dev/null; echo "✖ deployed commit not in main"; exit 7; }
fi
[ -n "${BR_SRC:-}" ] && { git branch -q -D ship-tmp 2>/dev/null; BR=$BR_SRC; }
case "$BR" in ux/*) ;; *) [ "$(git -C "$DEV" branch --show-current)" = "$BR" ] || git -C "$DEV" branch -q -D "$BR" 2>/dev/null || true ;; esac  # 🎨 ux/main is long-lived (UX lane)
"$HERE/preview.sh" down "$ID" >/dev/null 2>&1 || true
# 6) 🔥 production smoke (most prod-only bugs: skipped migrations, 8k nginx header limit,
#    redis types). Read-only in-process GET of every page as guest + user, pending migrations, header size.
#    A failure never rolls back: the card is done, a HOTFIX card goes to the TOP of the board at once.
SMOKENOTE=""; SMOKE="(no production)"
PX=""; [ -n "$PROD_SSH" ] && PX="ssh -o BatchMode=yes $PROD_SSH"
if [ -n "$PROD_URL" ]; then log "prod smoke"; fi
if [ -n "$PROD_URL" ] && ! SMOKE=$(timeout 180 $PX docker exec -i "$PROJECT-prod-app-1" php < "$HERE/prod-smoke.php" 2>&1); then
  SMOKENOTE=" · 🔥 PROD SMOKE FAILED → hotfix card"
  $CLI event ship-fail "$ID: prod smoke failed after deploy: $(echo "$SMOKE" | sed -n 2p | cut -c1-200)" >/dev/null
  $CLI task add "HOTFIX prod smoke after $ID: $(echo "$SMOKE" | sed -n 2p | sed 's/^ - //' | cut -c1-90)" --top --size S \
    --why "scripts/prod-smoke.php failed right after shipping $ID (deployed $(git rev-parse --short HEAD)). Output: $(echo "$SMOKE" | tr '\n' ' ' | cut -c1-900). Reproduce on dev: docker exec -i -e SMOKE_NO_HOT=1 $PROJECT-app-1 php < scripts/prod-smoke.php" >/dev/null || true
fi
echo "$SMOKE" | tail -16
$CLI task move "$ID" done --note "Shipped $(git rev-parse --short HEAD) → ${PROD_URL:-main}${SMOKENOTE}" >/dev/null
# Cards in front of it in the train rode along in this merge → done too.
for T in $(node -e 'import(process.argv[1]).then(({board,trainBefore})=>console.log(trainBefore(board(),process.argv[2]).filter(t=>t.status!=="done"&&t.status!=="dropped").map(t=>t.id+":"+(t.branch||"feat/"+t.id)).join(" ")))' "$DEV/factory/lib/store.mjs" "$ID"); do
  TID=${T%%:*}; TB=${T#*:}
  if git merge-base --is-ancestor "$TB" HEAD 2>/dev/null || { [ -n "${BR_SRC:-}" ] && git merge-base --is-ancestor "$TB" "$BR_SRC" 2>/dev/null; }; then
    $CLI task move "$TID" done --note "Shipped with its train ($ID)" >/dev/null
    "$HERE/preview.sh" down "$TID" >/dev/null 2>&1 || true
    [ "$(git -C "$DEV" branch --show-current)" = "$TB" ] || git -C "$DEV" branch -q -D "$TB" 2>/dev/null || true
    echo "✅ $TID shipped with the train"; SHIPPED_IDS="${SHIPPED_IDS:-} $TID"
  fi
done
$CLI event ship-ok "$ID" >/dev/null
# 🔧 Setup the human must do (human rule): under full send nobody reads the waiting note → push every
# "SETUP: …" note of the shipped cards as a 📋 notification.
SETUP=$(node -e 'import(process.argv[1]).then(({board})=>{const b=board();const ids=process.argv.slice(2);console.log(b.tasks.filter(t=>ids.includes(t.id)).flatMap(t=>(t.notes||[]).filter(n=>/^SETUP:/i.test(n.text||"")).map(n=>`${t.id} ${t.title}: ${n.text.replace(/^SETUP:\s*/i,"")}`)).join(" | "))})' "$DEV/factory/lib/store.mjs" "$ID" ${SHIPPED_IDS:-} 2>/dev/null || true)
[ -n "$SETUP" ] && $CLI report "🔧 Live now, needs YOU to set up: $SETUP" >/dev/null || true
echo "✅ $ID shipped → ${PROD_URL:-main}"
