# Foli
The family's home app (private, self-hosted). Laravel 13 · PHP 8.4 · Inertia v3 · Vue 3 + TS · Tailwind v4 · Wayfinder · Pest · PostgreSQL · Redis. Screens: iPad on the wall first, then phones. German UI, light theme only, big type, touch targets ≥ 44 px.

## Code
- Copy the pattern of the nearest sibling file. No new base folders, no abstraction for one use, no comments that repeat the code.
- PHP: typed parameters and returns, constructor promotion, FormRequests for validation, policies for access. New tables and columns get a migration that works on SQLite (tests) and PostgreSQL (live).
- This app's hard-won rules are skills. Load the ones your card needs with the Skill tool before you write code: `laravel` (backend), `vue` (frontend and design), `testing`, `floorplan` (house plan), `tv`. Stuck on something odd: `grep -i <word> factory/learnings.md`.
- Tests: Pest for behaviour, Vitest for pure TS logic. Cover what the card changes and how it can fail, nothing more. Never delete or weaken a test to get green.

## Commands (everything runs through make, in containers)
`make ci` full gate, runs only affected tests · `make test ARGS="tests/Feature/X.php"` · `make fix` format · `make types` · `make artisan ARGS="…"` · `make deps-add MGR=composer|npm PKG=x` new package.

## Never
Production, `make deploy`, `make prod-*`, `.env`, `git push`, lockfiles or generated Wayfinder files by hand, other folders than your own tree.
