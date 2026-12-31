#!/usr/bin/env bash
# Move a running factory to its mini factory: mini/cutover.sh <old slug> <old team dir> <mini slug> <title> <port>
# Reads the old factory, never writes into its trees. Its console is only stopped and can come back
# (`lactory recreate <old> --yes`: on the port in projects.json). Archive: AF_HOME/archive/<old>-<date>/ (all branches as a git bundle + its state).
set -euo pipefail
OLD=$1 TEAM=$2 SLUG=$3 TITLE=$4 PORT=$5
HERE=$(cd "$(dirname "$0")" && pwd); HOMEDIR=$HOME/factories/$SLUG; APP=$HOMEDIR/app; CON=$HOMEDIR/console
curl -s -m 5 "http://127.0.0.1:$PORT/api/state" | jq -e '.shipping.now == null and (.shipping.queue | length) == 0' >/dev/null || { echo "✖ $OLD is shipping (or not answering) — wait"; exit 1; } # each container has its own /tmp: no shared ship lock
for l in runner laneB; do
  curl -s -m 5 "http://127.0.0.1:$((PORT + 1))/api/state" | jq -e ".$l.status == \"busy\"" >/dev/null && { echo "✖ a mini builder is busy ($l) — wait"; exit 1; }
done
echo "▶ 1 stop both consoles"; docker stop -t 30 "af-$OLD" >/dev/null; docker stop -t 30 "af-$SLUG" >/dev/null
echo "▶ 2 save the old factory"
A=${AF_HOME:-$HOME/.agent-factory}/archive/$OLD-$(date +%F); mkdir -p "$A"; chmod 700 "$A"
git -C "$TEAM" bundle create -q "$A/repo.bundle" --all
tar -czf "$A/state.tgz" -C "$TEAM/factory" --exclude=state/previews --exclude='*.old.jsonl' state
git -C "$TEAM" rev-parse main | tee "$A/main.txt"; ls -lh "$A" | tail -n +2
echo "▶ 3 newest live code into the mini main"
git -C "$APP" fetch -q origin
cd "$CON"; git checkout -q --detach main
if ! git merge -q --no-edit -m "chore(chief): move from $OLD: newest live code" origin/main >/dev/null; then
  for f in $(git diff --name-only --diff-filter=U); do case "$f" in # the factory layer is the mini one; app code never conflicts here
    factory/*|.claude/*|scripts/*|CLAUDE.md|Makefile|compose.yaml) git checkout -q --ours -- "$f" 2>/dev/null && git add -- "$f" || git rm -q --cached -- "$f"; echo "  kept mini's $f" ;;
    *) echo "✖ conflict in $f"; git merge --abort; exit 1 ;; esac; done
  git commit -q --no-edit
fi
rm -rf .claude/agent-memory; for f in .claude/agents/*.md; do [ "$f" = .claude/agents/qa.md ] || git rm -q -f -- "$f"; done
git add -A; git diff --cached --quiet || git commit -q -m "chore(chief): only the mini agents"
[ -z "$(git diff --name-only origin/main HEAD -- app config database resources routes lang tests public composer.json composer.lock package.json package-lock.json)" ] || { echo "✖ app code differs from what is live"; exit 1; }
git update-ref refs/heads/main HEAD; echo "  main $(git rev-parse --short main), app code identical to $OLD main"
echo "▶ 4 board"
cp "$APP/factory/state/board.json" /tmp/mini-pilot-board.json
node "$HERE/seed.mjs" "$TEAM" "$HOMEDIR" | cut -c1-900
echo "▶ 5 new console on port $PORT"
node "$HERE/register.mjs" "$SLUG" "$TITLE" "$PORT" --from "$OLD" >/dev/null
node --input-type=module -e '
import { find, upsert } from "'"$HERE"'/../lib/registry.mjs";
const o = find("'"$OLD"'"); const port = '"$PORT"' - 1; // keeps its entry (its trees stay read-only), off the live port
upsert({ slug: o.slug, title: "'"$TITLE"' (old factory, backup)", status: "stopped", archived: true, url: null, consolePort: port, api: `http://127.0.0.1:${port}`, run: { ...o.run, env: { ...o.run.env, FACTORY_PORT: String(port) } } });'
echo "✅ ready to start"
