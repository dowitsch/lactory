#!/usr/bin/env bash
# Fails when a Vitest file measures wall-clock time (performance.now / Date.now deltas) in a test
# that is not opt-in via it.runIf(import.meta.env.PERF). Wall-clock asserts flake under parallel
# lane CI load. Run them with PERF=1.
set -euo pipefail
cd "${1:-.}"
bad=0
while IFS= read -r f; do
  out=$(awk '
    /^[[:space:]]*(it|test)(\.[a-zA-Z]+)*(\(.*\))?\(/ { gated = ($0 ~ /runIf\(import\.meta\.env\.PERF\)/) }
    /performance\.now\(\)/ && !gated { printf "%s:%d\n", FILENAME, FNR }
  ' "$f")
  if [ -n "$out" ]; then
    for loc in $out; do echo "❌ $loc performance.now() outside a PERF-gated test — use it.runIf(import.meta.env.PERF)(...) or assert op counts"; done
    bad=1
  fi
done < <(grep -rlE --include='*.test.ts' 'performance\.now\(\)' resources/js tv 2>/dev/null || true)
exit $bad
