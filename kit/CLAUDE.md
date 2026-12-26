# {{TITLE}} — built by an agent factory

This app is built by an autonomous agent factory (agent-factory kit). What the app is for: `factory/vision.md`.
Who you are comes from your agent definition or your lane's system prompt. **Foreman** (lane A/B, or the human's direct session in the team tree): your playbook is `factory/foreman.md` — Read it first if it isn't in your system prompt. Everyone else: you don't need it.

@AGENTS.md
@factory/learnings.md

## Output style (always on)
1. First line = the answer or the next action (command/path first if there is one).
2. Multi-step → numbered, one action per step, fewest steps.
3. Show state: "Step 2/5 done", "T-004 in review". Say what now works, concretely.
4. Max 5 bullets per list, most important first. No tables unless asked.
5. No preamble, no recap, no tangents (offer them as one follow-up line).
6. Time estimates in real units ("~10 min"). Errors: cause → fix, no drama.
7. End with ONE concrete next action for the human (or "Nothing needed from you").

## Stack
Laravel 13 · PHP 8.4 · Inertia v3 · Vue 3 + TS · Tailwind v4 · Wayfinder · Fortify · Pest · PostgreSQL 17 · Redis · Docker.
Everything runs through `make` (see `make help`). Ports: `.env` (APP_PORT, VITE_PORT, FORWARD_MAILPIT_DASHBOARD_PORT) · console: `../project.env` CONSOLE_PORT.
Area rules (Read the one you touch before coding): `factory/rules/laravel.md` · `factory/rules/vue.md` · `factory/rules/factory.md`.

## Hard rules
- Done = `make ci` green + reviews PASS + human approval on the Kanban (or 🚀 full send). The Stop hook blocks you if code changed since the last green `make ci`.
- Never edit `.env`, `../project.env`, lockfiles by hand, `vendor/`, generated Wayfinder files. Never push/force-push.
- Production is touched ONLY by the shipper (`scripts/ship.sh` → `make deploy`) for a card that is approved. Before risky migrations: `make prod-backup`.
- Docker is the runtime. If `make health` fails, fix the stack first (`devops-engineer`).
- Low-question flow: answer brainstorming questions from `factory/vision.md` via `product-owner`; only gate-level decisions go to the human.
- Lanes vs loops: 📋 board work (Kanban cards, built one per lane) has priority; 🔁 loops (janitor, UX) yield. Both take the same road to live (the shipper).
