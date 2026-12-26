#!/usr/bin/env bash
# UX parity e2e suite (tests/e2e) in the official Playwright image, headless Chromium.
#   scripts/e2e.sh <url> [playwright args…]      e.g. scripts/e2e.sh https://base.preview.example.com specs/settings.spec.ts
# Env: E2E_PROJECT=phone (one viewport only), E2E_RESOLVE=off (use normal DNS instead of pinning the host),
#      E2E_NET=host (old mode; default bridge: --network host made Chromium abort with ERR_NETWORK_CHANGED
#      whenever Docker added/removed a network on the shared server, e.g. during a preview build).
# Results + traces/screenshots of failures: tests/e2e/.results/ (gitignored). Prints a one-screen summary.
set -euo pipefail

URL=${1:?usage: scripts/e2e.sh <url> [playwright args]}
shift || true
ROOT=$(cd "$(dirname "$0")/.." && pwd)
VERSION=$(node -p "require('$ROOT/package-lock.json').packages['node_modules/@playwright/test'].version")
CACHE=${E2E_CACHE:-$HOME/.cache/af-e2e}
RESULTS=$ROOT/tests/e2e/.results
mkdir -p "$CACHE/run/.results" "$RESULTS"
rm -rf "$RESULTS"/*

PROJECT_ARGS=()
if [ -n "${E2E_PROJECT:-}" ]; then PROJECT_ARGS=(--project="$E2E_PROJECT"); fi

# Bridge network: the host's Caddy (0.0.0.0:443) answers on the docker bridge gateway.
if [ "${E2E_NET:-bridge}" = host ]; then
  NET_ARGS=(--network host); PIN=127.0.0.1
else
  NET_ARGS=(--network bridge); PIN=$(docker network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}' 2>/dev/null || echo 172.17.0.1)
fi

set +e
docker run --rm "${NET_ARGS[@]}" --ipc=host --init \
  --user "$(id -u):$(id -g)" -e HOME=/tmp -e CI=1 \
  -e E2E_URL="$URL" -e E2E_RESOLVE="${E2E_RESOLVE:-$PIN}" \
  -e CRAWL_MAX="${CRAWL_MAX:-}" -e CRAWL_SEEDS="${CRAWL_SEEDS:-}" \
  -e E2E_EMAIL="${E2E_EMAIL:-}" -e E2E_PASSWORD="${E2E_PASSWORD:-}" \
  -v "$ROOT/tests/e2e":/src:ro -v "$CACHE":/opt/e2e -v "$RESULTS":/opt/e2e/run/.results \
  -w /opt/e2e "mcr.microsoft.com/playwright:v$VERSION-noble" bash -c '
    set -e
    want='"$VERSION"'
    have=$(node -p "require(\"/opt/e2e/node_modules/@playwright/test/package.json\").version" 2>/dev/null || true)
    if [ "$have" != "$want" ]; then
      echo "installing @playwright/test@$want into the e2e cache…"
      npm install --no-save --no-package-lock --no-audit --no-fund --silent "@playwright/test@$want" >/dev/null
    fi
    find /opt/e2e/run -mindepth 1 -maxdepth 1 ! -name .results -exec rm -rf {} +
    (cd /src && find . -mindepth 1 -maxdepth 1 ! -name .results -exec cp -r {} /opt/e2e/run/ \;)
    rm -rf /opt/e2e/run/.results/* 2>/dev/null || true
    cd /opt/e2e/run
    npx playwright test "$@"
  ' e2e "${PROJECT_ARGS[@]}" "$@"
status=$?
set -e

node -e '
const fs = require("fs");
const file = process.argv[1];
if (!fs.existsSync(file)) { console.log("❌ e2e: no report (runner failed before tests)"); process.exit(0); }
const r = JSON.parse(fs.readFileSync(file, "utf8"));
const rows = {};
const failed = [];
const walk = (suite, path) => {
  for (const s of suite.suites ?? []) walk(s, s.title ? [...path, s.title] : path);
  for (const spec of suite.specs ?? []) for (const t of spec.tests) {
    const p = t.projectName; rows[p] ??= { pass: 0, fail: 0, skip: 0 };
    const st = t.status;
    if (st === "expected" || st === "flaky") rows[p].pass++; else if (st === "skipped") rows[p].skip++; else { rows[p].fail++;
      const res = t.results.at(-1) ?? {}; const msg = (res.error?.message ?? "").replace(/\x1b\[[0-9;]*m/g, "").split("\n").filter(Boolean).slice(0, 3).join(" | ");
      failed.push(`  ✗ [${p}] ${[...path, spec.title].join(" › ")}\n      ${msg.slice(0, 300)}`); }
  }
};
walk(r, []);
const s = r.stats ?? {};
console.log(`\n── e2e summary ${process.argv[2]} ──`);
for (const [p, c] of Object.entries(rows)) console.log(`  ${c.fail ? "❌" : "✅"} ${p.padEnd(15)} ${c.pass} passed, ${c.fail} failed, ${c.skip} skipped`);
console.log(`  total: ${s.expected ?? 0} passed, ${s.unexpected ?? 0} failed, ${s.flaky ?? 0} flaky, ${s.skipped ?? 0} skipped in ${Math.round((s.duration ?? 0) / 1000)}s`);
if (failed.length) console.log("failures (traces: tests/e2e/.results):\n" + failed.join("\n"));
' "$RESULTS/report.json" "$URL"
exit $status
