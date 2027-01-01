#!/usr/bin/env bash
# Called by the ship script right before go-live, inside the merged tree: does a migration that is new since <old main>
# remove data (drop, delete, truncate)? Then back up production first. No good backup = exit 1 = nothing goes live.
# Why: a card once dropped tables in production and nobody had taken the backup it asked for.
# Usage: backup-before-drop.sh <old-main-sha>     SHIP_BACKUP_CMD = other backup command (tests)
set -uo pipefail
OLD=${1:?usage: backup-before-drop.sh <old-main-sha>}
HERE=$(cd "$(dirname "$0")" && pwd)
# The backup file is on the production machine: look at it there when that is another host.
on_prod() { if [ -n "${PROD_SSH:-}" ]; then ssh -o BatchMode=yes "$PROD_SSH" "$1" </dev/null; else bash -c "$1"; fi; }
stop() { echo "✖ $1 — nothing deployed"; exit 1; }

# --no-renames: a renamed migration runs again in production, so it counts as new.
LIST=$(git diff --name-only --no-renames --diff-filter=A "$OLD" HEAD -- database/migrations/) || stop "backup check: cannot compare with $OLD"
mapfile -t NEW < <(printf '%s' "$LIST" | grep '\.php$')
[ "${#NEW[@]}" -gt 0 ] || exit 0
LOSS=$(node "$HERE/../factory/lib/data-loss.mjs" "${NEW[@]}") || stop "backup check: cannot read the new migrations"
[ -n "$LOSS" ] || exit 0

echo "💾 removes data, so production is backed up first: $(echo "$LOSS" | xargs -n1 basename | tr '\n' ' ')"
OUT=$(bash -c "${SHIP_BACKUP_CMD:-make -s prod-backup}" 2>&1 </dev/null) || stop "production backup failed: $(echo "$OUT" | tail -3 | tr '\n' ' ')"
FILE=$(echo "$OUT" | grep -oE '[^[:space:]]+\.sql\.gz' | tail -1)
[ -n "$FILE" ] || stop "production backup named no .sql.gz file"
Q=$(printf %q "$FILE")
on_prod "test -f $Q" || stop "production backup file is missing: $FILE"
on_prod "gzip -t $Q" 2>/dev/null || stop "production backup is damaged: $FILE"
# gzip of nothing is still a file of about 20 bytes: look at what is inside.
BYTES=$(on_prod "gzip -dc $Q 2>/dev/null | head -c 1 | wc -c")
[ "$BYTES" -gt 0 ] || stop "production backup is empty: $FILE"
echo "💾 backup: $FILE ($(on_prod "du -h $Q" | cut -f1))"
