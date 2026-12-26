#!/usr/bin/env bash
# Fails when a *Test.php file uses a class that is declared inside ANOTHER *Test.php file.
# Such tests pass in a full serial run (Pest requires every file first) but fail with --filter,
# a single file or --parallel.
# Shared test doubles belong in tests/Fixtures (autoloaded) or in the file that uses them.
set -euo pipefail
cd "${1:-.}"
bad=0
while IFS=: read -r file cls; do
  hits=$(grep -rlwE --include='*Test.php' "$cls" tests | grep -vxF "$file" || true)
  for h in $hits; do
    grep -qE "^(final |abstract |readonly )*(class|enum|interface) $cls\b" "$h" && continue
    echo "❌ $h uses $cls, declared in test file $file — move it to tests/Fixtures or into $h"; bad=1
  done
done < <(grep -rHoE --include='*Test.php' '^(final |abstract |readonly )*(class|enum|interface) [A-Za-z_0-9]+' tests | sed -E 's/:.* ([A-Za-z_0-9]+)$/:\1/')
exit $bad
