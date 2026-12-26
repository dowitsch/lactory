#!/usr/bin/env bash
# Optional UX library for the UX team: frameworks from awesome-ux-skills (third-party, check its license before redistributing).
# Installs markdown files into factory/ux-skills/<name>.md. They are NOT registered as Claude skills on purpose:
# 20+ skill descriptions would add ~3k tokens to every session of every agent. Agents Read the one they need.
#   scripts/fetch-ux-skills.sh [git-ref]
set -euo pipefail
cd "$(dirname "$0")/.."
REPO=${UX_SKILLS_REPO:-https://github.com/tommyjepsen/awesome-ux-skills}
REF=${1:-4e5d0925e1a0d34894734611b225205aa10e5a2f}   # the commit the factory was tuned with
SKIP=${UX_SKILLS_SKIP:-persuasive-ux}                 # engagement/persuasion patterns: opt in yourself
DEST=factory/ux-skills
TMP=$(mktemp -d "$HOME/.ux-skills.XXXXXX"); trap 'rm -rf "$TMP"' EXIT
git -C "$TMP" init -q && git -C "$TMP" remote add origin "$REPO"
git -C "$TMP" fetch -q --depth 1 origin "$REF" && git -C "$TMP" checkout -q FETCH_HEAD
n=0
while IFS= read -r f; do
  name=$(basename "$(dirname "$f")")
  [[ " $SKIP " == *" $name "* ]] && continue
  # markdown only: refuse anything that is not plain text
  file -b --mime-type "$f" | grep -q '^text/' || continue
  cp "$f" "$DEST/$name.md"; n=$((n + 1))
done < <(find "$TMP" -name SKILL.md -not -path '*/.git/*')
echo "source: $REPO @ $REF — fetched $(date -u +%F) (skipped: $SKIP)" > "$DEST/.source"
echo "✅ $n UX frameworks in $DEST (index: $DEST/README.md, gate: $DEST/gate-checklist.md)"
