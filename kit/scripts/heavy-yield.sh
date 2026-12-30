#!/usr/bin/env bash
# Board work has priority over the loops on the host-wide heavy-step lock (CLAUDE.md "loops yield").
#   heavy-yield.sh want   → board tree: mark "a board lane waits" (/tmp/af-heavy-board.<ppid>)
#   heavy-yield.sh got    → board tree: drop the mark once the lock is held
#   heavy-yield.sh yield  → loop tree (lane-ux, perf): wait while any live board mark exists (max 15 min)
# Loop tree = dir name matches *-ux* / *perf* or AF_LOOP=1. (foli 2026-12-30: UX ci took the lock between
# board steps; lane B ci 949 s incl. 222 s lock wait; 6 cards shipped in 10 h.)
d=/tmp; tree=$(basename "$PWD"); loop=""
case "$tree" in *-ux*|*perf*) loop=1;; esac; [ -n "$AF_LOOP" ] && loop=1
pid=${AF_YIELD_PID:-$PPID}
case "$1" in
  want)  [ -z "$loop" ] && echo "$tree" > "$d/af-heavy-board.$pid" 2>/dev/null ;;
  got)   rm -f "$d/af-heavy-board.$pid" ;;
  yield) [ -z "$loop" ] && exit 0
         t0=$(date +%s)
         while [ $(( $(date +%s) - t0 )) -lt 900 ]; do
           live=""
           for f in "$d"/af-heavy-board.*; do
             [ -e "$f" ] || continue; p=${f##*.}
             if kill -0 "$p" 2>/dev/null; then live=1; else rm -f "$f"; fi
           done
           [ -z "$live" ] && break; sleep 5
         done
         w=$(( $(date +%s) - t0 )); [ "$w" -gt 5 ] && echo "⏸ $tree yielded ${w}s to board work on the heavy lock"
         echo "$(date -Is) $tree yield waited=${w}s" >> /tmp/af-ci-heavy-wait.log 2>/dev/null ;;
esac
exit 0
