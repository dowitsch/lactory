#!/usr/bin/env bash
# Content key for a `make ci` step: the step is skipped when its inputs are byte-identical to
# the last time it passed in THIS tree (fix rounds that only touch Vue no longer re-run the
# 10-20 min Pest suite). Prints nothing → no caching. ship.sh always runs the full suite, so
# this is a cache, never a skip of the merge gate. Disable: CI_NOCACHE=1.
set -euo pipefail
[ -n "${CI_NOCACHE:-}" ] && exit 0
step=$1
files() { git ls-files -co --exclude-standard -z; }
hash_list() { xargs -0 -r sha1sum 2>&1; }
case "$step" in
  test|test-redis)
    # everything except frontend sources/docs/agent memory/Playwright specs (Pest reads none of
    # them; ux-qa writing its memory + e2e spec used to force a 2nd 10-min Pest run per UX round);
    # plus page names (inertia ensure_pages_exist)
    # and any resources/js file a PHP test reads by literal path.
    { files | grep -zvE '^(resources/(js|css)|docs|\.claude|tests/e2e)/' | hash_list
      git ls-files -co --exclude-standard 'resources/js/pages'
      grep -rhoE "resources/js/[A-Za-z0-9_./-]+\.[a-z]+" tests --include=*.php 2>/dev/null | sort -u | tr '\n' '\0' | hash_list
      docker image inspect -f '{{.Id}}' "${COMPOSE_PROJECT_NAME:-$(basename "$PWD")}-app:dev" 2>/dev/null || true
    } | sha1sum | cut -c1-40 ;;
  test-js)
    { files | grep -zE '^(resources/(js|css)/|tests/|package(-lock)?\.json$|vite[^/]*\.config\.|tsconfig)' | hash_list
    } | sha1sum | cut -c1-40 ;;
  *) exit 0 ;;
esac
