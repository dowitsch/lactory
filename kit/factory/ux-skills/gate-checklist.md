# UX gate checklist (ux-qa, per touched view)

Use this for every gate; Read the full frameworks (scripts/fetch-ux-skills.sh) only for a release-candidate sweep, a NEW page/flow, or when a check below is unclear for this view.

Severity (Nielsen): 0 none · 1 cosmetic · 2 minor · 3 major (blocks/misleads a user) · 4 catastrophe (data loss, can't finish the task). BLOCK on any 3/4 or more findings than main.

## Heuristics (Nielsen 10)
1. Visibility of status — saving/loading/done feedback, current state visible.
2. Match the real world — the users' words (vision.md language), no tech jargon.
3. User control — undo/cancel/close reachable; no dead ends.
4. Consistency — the same control looks/acts the same everywhere in the app.
5. Error prevention — confirm only destructive/irreversible actions; no accidental taps.
6. Recognition over recall — options visible, nothing to remember across screens.
7. Flexibility — the most frequent action is the shortest path.
8. Minimal design — glance rule: only what's needed at a glance; meta/explainers move to detail.
9. Error recovery — plain-language error with the fix.
10. Help — inline hint only where a user would actually get stuck.

## Cognitive load
- Squint test: the first thing seen = the main action/info.
- 3-second first-time test: obvious what to do.
- Subtraction test: remove an element — if nothing breaks, it is clutter.
- Memory test: the user never carries info between steps.
- Don't cut: confirmations on irreversible actions, honest defaults, real complexity (present it clearly).

## Accessibility (WCAG 2.2 AA, touch)
- Touch targets ≥ 44 px (min-h-11 / size-11 or larger); body text readable on the primary device from vision.md.
- Contrast: text 4.5:1 (large 3:1); icons/borders/focus 3:1. Color is never the only signal.
- Every icon-only control has an accessible name containing the visible label.
- Dialogs/sheets: closable (X, Esc), focus visible, focus returns on close.
- Reflow: phone width without horizontal scroll; 200% text doesn't hide content.
- No action fires on pointer-down; gestures have a tap alternative; moving content can pause.

AI assistant surfaces: confirm or undo before actions → full `ai-governors.md`.
