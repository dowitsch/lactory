---
description: Full quality audit of the current state (code review, security, a11y/perf, browser QA) without building anything
argument-hint: [scope: path, page or "all"]
---
Audit scope: $ARGUMENTS (default: whole app).

`node factory/bin/factory.mjs stage review`. Dispatch IN PARALLEL: code-reviewer, security-auditor, quality-auditor, browser-qa. Merge their findings into one ranked list (max 10), dedupe, then add the 🔴 items as backlog tasks. Report: counts per severity + top 5 + created task ids.
