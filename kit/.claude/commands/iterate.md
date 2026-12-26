---
description: Self-improvement loop — critique the live site, pick top improvements, build them, repeat
argument-hint: [cycles, default from config] [focus, e.g. "onboarding" or "mobile"]
---
Run the IMPROVEMENT LOOP from factory/foreman.md (Read it first). Arguments: $ARGUMENTS

Per cycle: `node factory/bin/factory.mjs cycle start` → ux-critic (+ quality-auditor in parallel) proposes → product-owner ranks → one gate for the human to pick/approve the batch (unless autonomy=autopilot) → FEATURE PIPELINE per approved task → retro-coach → `cycle end`.
Stop when cycles are done, the human says stop, or two cycles in a row bring no score improvement.
