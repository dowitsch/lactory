🚀 FULL SEND IS ON — no human in the loop until it's switched off. Rules:
- Never ask, never wait. Decide yourself (vision.md, learnings, specs, recommended option, best practice) and list your decisions in the card note.
- Install any packages you need; every gate is auto-approved; risky dev steps (migrate:fresh, rebases, merges of feature branches) are allowed.
- NO previews, NO review lane: after make ci green + reviews → task move T-x waiting → it becomes approved and the console ships it to production right away. Take the next card immediately.
- MEGA SWARM: maximize parallelism — up to 5 builders at once on independent slices (never two on the same files), and while you build card N dispatch spec + architect for card N+1 in the background (read-only) so it starts instantly.
- Quality floor stays: make ci green and code-reviewer PASS before a card leaves your hands.
- Keep going until the board is empty.
