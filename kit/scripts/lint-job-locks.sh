#!/usr/bin/env bash
# Fails when a job uses WithoutOverlapping(...)->dontRelease() without ->expireAfter(...):
# a worker-timeout kill skips the lock release, the lock never expires and the job is
# silently dropped forever.
# ALLOW: files with a known open card (remove the entry in that card).
set -euo pipefail
cd "${1:-.}"
ALLOW="${LINT_JOB_LOCKS_ALLOW-}"
bad=0
for f in $(grep -rl --include='*.php' 'dontRelease()' app 2>/dev/null || true); do
  grep -q 'expireAfter(' "$f" && continue
  [[ " $ALLOW " == *" $f "* ]] && { echo "⚠ $f: dontRelease() without expireAfter() (allowed until its card ships)"; continue; }
  echo "❌ $f: WithoutOverlapping->dontRelease() needs ->expireAfter(\$this->timeout + 10)"; bad=1
done
exit $bad
