#!/usr/bin/env bash
# Does a network design let HQ, consoles, apps and this machine's browser reach each other? Uses only tiny containers
# named af-probe-*, removed at the end.    bash test/mac-net-probe.sh host|shared
#   host    HQ and console use --network host (today's design; Docker Desktop needs "Enable host networking")
#   shared  af-probe-net owns the network and publishes only HQ; HQ and console join it. A forwarder inside it passes the
#           app port to host.docker.internal, so scripts keep using 127.0.0.1. (macOS only: on Linux host works.)
# Prints PASS|FAIL <check> per line. Exit 0 all pass · 1 a check failed · 2 a port is busy (nothing created).
set -euo pipefail
MODE=${1:-}
case "$MODE" in host|shared) ;; *) echo "usage: $0 host|shared" >&2; exit 64 ;; esac
IMG=node:22-trixie-slim HQ=14300 CON=14301 APP=18101

for p in $HQ $CON $APP; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then echo "✖ port $p is already in use" >&2; exit 2; fi
done

cleanup() { docker rm -f af-probe-hq af-probe-console af-probe-app af-probe-net >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup

server() { echo "require('http').createServer((q,r)=>r.end('ok')).listen($1,'$2')"; }
start() { local n=$1; shift; docker run -d --init --name "af-probe-$n" "$@" >/dev/null; }

if [ "$MODE" = shared ]; then
  start net -p "127.0.0.1:$HQ:$HQ" --add-host host.docker.internal:host-gateway "$IMG" node -e \
    "const n=require('net');n.createServer(a=>{const b=n.connect($APP,'host.docker.internal');a.pipe(b).pipe(a);a.on('error',()=>b.destroy());b.on('error',()=>a.destroy())}).listen($APP,'127.0.0.1')"
  NET=container:af-probe-net BIND=0.0.0.0 # the published port arrives on eth0; only the Mac's 127.0.0.1 is published
else
  NET=host BIND=127.0.0.1
fi
start hq --network "$NET" "$IMG" node -e "$(server $HQ $BIND)"
start console --network "$NET" "$IMG" node -e "$(server $CON 127.0.0.1)"
start app -p "127.0.0.1:$APP:8080" "$IMG" node -e "$(server 8080 0.0.0.0)"

from_mac() { [ "$(curl -s -m 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$1/")" = 200 ]; }
from() { docker exec "af-probe-$1" node -e "fetch('http://127.0.0.1:$2/',{signal:AbortSignal.timeout(2000)}).then(r=>process.exit(r.status===200?0:1),()=>process.exit(1))"; }
within() { local end=$((SECONDS + $1)); shift; while :; do "$@" && return 0; [ $SECONDS -lt $end ] || return 1; sleep 0.5; done; }
lan_closed() {
  local ip p; ip=$(ipconfig getifaddr "$(route -n get default 2>/dev/null | awk '/interface:/{print $2}')" 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')
  [ -n "$ip" ] || { echo "  no LAN address to test" >&2; return 1; }
  for p in $HQ $APP; do if (curl -s -m 2 -o /dev/null "http://$ip:$p/"); then echo "  $ip:$p answers" >&2; return 1; fi; done
}
hq_restart() { docker restart -t 1 af-probe-hq >/dev/null && within 15 from_mac $HQ && within 15 from hq $CON; }

# The first four checks don't depend on each other: run them at the same time, report in a fixed order.
OUT=$(mktemp -d); trap 'cleanup; rm -rf "$OUT"' EXIT
rc=0
check() { local n=$1; shift; if "$@"; then echo "PASS $n"; else echo "FAIL $n"; fi > "$OUT/$n" 2>&1; }
check mac-to-hq within 15 from_mac $HQ &
check hq-to-console within 15 from hq $CON &
check console-to-app within 15 from console $APP &
check mac-to-app within 15 from_mac $APP &
wait
check lan-closed lan_closed # after the servers are up, or a closed port would prove nothing
if grep -q '^PASS' "$OUT/mac-to-hq"; then check hq-restart hq_restart; else echo "FAIL hq-restart (HQ was not reachable before it)" > "$OUT/hq-restart"; fi
for n in mac-to-hq hq-to-console console-to-app mac-to-app lan-closed hq-restart; do cat "$OUT/$n"; done
if grep -q '^FAIL' "$OUT"/*; then rc=1; fi
exit $rc
