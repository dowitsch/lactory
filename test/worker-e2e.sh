#!/usr/bin/env bash
# End-to-end: a scratch HQ + a real worker + real jobs through Docker on THIS machine. Proves: pairing, git snapshot (incl.
# untracked files), prepare stamps, containers started from the runner, log streaming, pass / fail verdicts, and the hand-back
# when a worker is stopped mid-job (graceful) or killed (lease). Needs Docker, git, Node 22+. ~1–2 min (first run builds the runner).
#   bash test/worker-e2e.sh            (CI runs it too)
set -euo pipefail
REPO=$(cd "$(dirname "$0")/.." && pwd)
# under $HOME, not /tmp: a snap-confined Docker cannot bind-mount /tmp
E=${AF_E2E_DIR:-$HOME/.af-worker-e2e-run}; PORT=${AF_E2E_PORT:-4398}; WPORT=$((PORT + 1))
rm -rf "$E"; mkdir -p "$E/afhome/chief" "$E/fixture"
echo '{"governor": false}' > "$E/afhome/chief/host.json"; echo '{"enabled": false}' > "$E/afhome/chief.json"; echo '{"projects":[]}' > "$E/afhome/projects.json"
PIDS=()
cleanup() { for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null || true; done; sleep 1; docker ps -aq --filter label=af-job | xargs -r docker rm -f >/dev/null 2>&1 || true; }
trap cleanup EXIT
fail() { echo "✖ $*"; echo "--- hq log"; tail -20 "$E/hq.log"; echo "--- worker log"; tail -30 "$E/worker.log"; exit 1; }
ok() { echo "✅ $*"; }

cd "$E/fixture" && git init -q -b main
cat > Makefile <<'MK'
SHELL := /bin/bash
worker-image:
	@echo "image step"; docker pull -q alpine:3.20 >/dev/null
worker-deps:
	@mkdir -p vendor && echo ok > vendor/marker && echo "deps installed"
lint:
	@test -f vendor/marker && test -f untracked.txt && echo "untracked file arrived"
	docker run --rm --label af-job=$(AF_JOB_ID) alpine:3.20 echo nested-container-ok
fail:
	@echo "about to fail"; exit 3
vars:
	@echo "url=$(URL) spec=$(SPEC) cache=$$AF_CACHE"; test -n "$$AF_CACHE" && mkdir -p "$$AF_CACHE" && touch "$$AF_CACHE/kept"
cached:
	@test -f "$$AF_CACHE/kept" && echo "cache survived"
gitbase:
	@git merge-base HEAD main >/dev/null && echo "git works in the step (merge-base main)"
decline:
	@echo "AF-DECLINE: target not reachable from this machine"; exit 1
slow:
	@echo "slow start"; docker run --rm --label af-job=$(AF_JOB_ID) alpine:3.20 sleep 300
MK
printf 'vendor/\n' > .gitignore; git add -A; git -c user.email=e2e@localhost -c user.name=e2e commit -qm init; echo hi > untracked.txt

cd "$REPO"
AF_HOME="$E/afhome" AF_HQ_PORT=$PORT node hq/server.mjs > "$E/hq.log" 2>&1 & PIDS+=($!)
for _ in $(seq 1 30); do curl -fs "http://127.0.0.1:$PORT/api/workers/available" >/dev/null 2>&1 && break; sleep 0.3; done
KEY=$(curl -fs -X POST -H 'x-factory-ui: 1' -H 'content-type: application/json' -d '{"name":"e2e"}' "http://127.0.0.1:$PORT/api/workers/pair" | node -pe 'JSON.parse(require("fs").readFileSync(0)).code')
start_worker() { AF_WORKER_HOME="$E/wh" node worker/worker.mjs --port $WPORT "$@" >> "$E/worker.log" 2>&1 & WPID=$!; PIDS+=($WPID); for _ in $(seq 1 40); do [ "$(curl -fs "http://127.0.0.1:$PORT/api/workers/available" | node -pe 'JSON.parse(require("fs").readFileSync(0)).free' 2>/dev/null)" = 1 ] && return; sleep 0.5; done; fail "worker did not come online"; }
start_worker --hq "http://127.0.0.1:$PORT" --key "$KEY"
curl -fs -X POST -H 'x-af-worker-ui: 1' -H 'content-type: application/json' -d '{"autoUpdate":false}' "http://127.0.0.1:$WPORT/api/settings" >/dev/null
ok "paired and online"

rr() { local s=$1; shift; (cd "$E/fixture" && AF_HOME="$E/afhome" AF_HQ_URL="http://127.0.0.1:$PORT" AF_REMOTE_OUT="$E/out" AF_REMOTE_PREPARE='[{"name":"image","target":"worker-image","keyFiles":["Makefile"]},{"name":"deps","target":"worker-deps","keyFiles":["Makefile"]}]' node "$REPO/kit/factory/bin/remote-run.mjs" "$s" fixture "$@" > "$E/rr-$s.log" 2>&1); }
rc=0; rr lint || rc=$?; [ $rc = 0 ] || { cat "$E/rr-lint.log"; fail "lint: rc $rc"; }
grep -q 'untracked file arrived' "$E/rr-lint.log" && grep -q 'nested-container-ok' "$E/rr-lint.log" || { cat "$E/rr-lint.log"; fail "lint output"; }
[ "$(cat "$E/out")" = e2e ] || fail "worker name not reported"
ok "lint passed remotely (untracked file + nested container + streamed log)"
rc=0; rr lint || rc=$?; [ $rc = 0 ] && grep -q '♻ deps: unchanged' "$E/rr-lint.log" || fail "warm run did not reuse the prepare stamps"
ok "second run reused image + deps"
rc=0; rr fail || rc=$?; [ $rc = 1 ] || fail "fail: expected rc 1 (real failure), got $rc"
ok "a red step stays red (rc 1)"
rc=0; rr vars --env URL=https://x.example --env SPEC= --env 'SPEC=a b.ts' || rc=$?; [ $rc = 0 ] && grep -q 'url=https://x.example spec=a b.ts cache=/' "$E/rr-vars.log" || { cat "$E/rr-vars.log"; fail "make variables did not arrive"; }
rc=0; rr cached || rc=$?; [ $rc = 0 ] || { cat "$E/rr-cached.log"; fail "AF_CACHE was wiped between jobs"; }
ok "make variables travel with the job; AF_CACHE survives between jobs"
rc=0; rr gitbase || rc=$?; [ $rc = 0 ] && grep -q 'git works in the step' "$E/rr-gitbase.log" || { cat "$E/rr-gitbase.log"; fail "git inside the step (worktree → bare repo) failed"; }
ok "git works inside the step (merge-base main — test-affected needs it)"
rc=0; rr decline || rc=$?; [ $rc = 75 ] && grep -q 'not reachable from this machine' "$E/rr-decline.log" || { cat "$E/rr-decline.log"; fail "decline: expected rc 75"; }
ok "a step that declines (AF-DECLINE) on the worker is handed back (rc 75) — the factory runs it itself"

t0=$(date +%s); (sleep 8; kill -TERM "$WPID") & rc=0; rr slow || rc=$?; t=$(( $(date +%s) - t0 ))
[ $rc = 75 ] && [ $t -lt 20 ] || { cat "$E/rr-slow.log"; fail "graceful stop: expected rc 75 within 20 s, got $rc after ${t}s"; }
ok "worker stopped mid-job → handed back in $((t - 8))s (rc 75)"
for _ in $(seq 1 20); do [ -z "$(docker ps -q --filter label=af-job)" ] && break; sleep 0.5; done
[ -z "$(docker ps -q --filter label=af-job)" ] || fail "job containers left behind after a graceful stop"
ok "no job containers left"

start_worker
t0=$(date +%s); (sleep 8; kill -KILL "$WPID") & rc=0; rr slow || rc=$?; t=$(( $(date +%s) - t0 ))
[ $rc = 75 ] && [ $t -lt 70 ] || { cat "$E/rr-slow.log"; fail "killed worker: expected rc 75 within 70 s, got $rc after ${t}s"; }
ok "worker killed mid-job → lease ran out, handed back after $((t - 8))s (rc 75)"
t0=$(date +%s); rc=0; rr lint || rc=$?; [ $rc = 75 ] && [ $(( $(date +%s) - t0 )) -lt 5 ] || fail "no worker: expected an immediate rc 75"
ok "no worker → the factory runs it locally at once"
echo "🎉 worker e2e passed"
