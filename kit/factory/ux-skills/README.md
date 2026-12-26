# 🎨 UX skill library (UX team only)

`gate-checklist.md` ships with the kit. The full frameworks are optional: `scripts/fetch-ux-skills.sh` installs them
from awesome-ux-skills (third-party). They are **not** registered as Claude skills on purpose — 20+ skill descriptions
would add ~3k tokens to every session of every agent. The UX team Reads the one it needs: `Read factory/ux-skills/<name>.md`.

**Goal: the app must be NICE TO USE** — calm, obvious, fast for the people in factory/vision.md.

| When | Read |
|---|---|
| Vision / who uses what | `ux-personas`, `journey-mapping`, `empathy-mapping`, `ux-storyboard`, `double-diamond` |
| Choosing what to fix next | `low-effort-high-reward`, `feature-prioritization` |
| **Usability gate on every item (mandatory)** | `gate-checklist` (always); full `ux-heuristics-review`, `cognitive-load-conversion`, `accessibility` for new flows / release candidates |
| Visual craft / "looks generic" | `craft`, `dieter-rams-principles`, `design-analysis` |
| AI assistant surfaces | `ai-governors`, `ai-trust-builders`, `ai-inputs`, `ai-wayfinders` |
| Release-candidate review | `general-design-review`, `like-wish-what-if` (feedback format for the human) |
