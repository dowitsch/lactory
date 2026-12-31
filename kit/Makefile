# One interface for humans and agents (lactory kit). Run `make` or `make help` to list everything.
# Pass extra arguments with ARGS="..."  e.g.  make artisan ARGS="route:list"
# Project identity (name, ports, production) comes from ../project.env (PROJECT_HOME/project.env, written by `lactory new`).

.DEFAULT_GOAL := help
SHELL := /bin/bash

-include ../project.env
envval = $(or $(shell grep -E '^$(1)=' .env 2>/dev/null | tail -1 | cut -d= -f2),$(2))
PROJECT ?= $(call envval,COMPOSE_PROJECT_NAME,$(notdir $(CURDIR)))
IMAGE   := $(PROJECT)-app:dev
APP_PORT     ?= $(call envval,APP_PORT,8080)
VITE_PORT    ?= $(call envval,VITE_PORT,5173)
MAIL_PORT    ?= $(call envval,FORWARD_MAILPIT_DASHBOARD_PORT,8025)
CONSOLE_PORT ?= 4321
DB_NAME := $(call envval,DB_DATABASE,$(PROJECT))
DB_USER := $(call envval,DB_USERNAME,$(PROJECT))

export UID := $(shell id -u)
TTY  := $(shell [ -t 0 ] || echo -T)
DC   := docker compose
EXEC := $(DC) exec $(TTY) app
# 🛤 Lane mode: in a parallel lane worktree (PROJECT_HOME/lane-*) there is no dev stack → run each step in a one-off
# dev-image container on THIS tree, with vendor/node_modules + .env read-only from the team tree (PROJECT_HOME/app).
ifneq ($(filter lane-%,$(notdir $(CURDIR))),)
TEAM := $(abspath $(CURDIR)/../app)
TESTRUN := docker run --rm --no-healthcheck --cpu-shares 128 -e HOME=/tmp -v $(TEAM)/.env:/var/www/html/.env:ro --user $(UID):$(shell id -g) -v $(CURDIR):/var/www/html \
        -v $(TEAM)/vendor:/var/www/html/vendor:ro -v $(PROJECT)_node_modules:/var/www/html/node_modules:ro \
        --tmpfs /var/www/html/node_modules/.vite-temp:uid=$(UID) --tmpfs /var/www/html/node_modules/.vite:uid=$(UID) --tmpfs /var/www/html/node_modules/.cache:uid=$(UID) \
        -w /var/www/html --entrypoint=
EXEC := $(TESTRUN) $(IMAGE)
NO_STACK := 1
LANE_PREP := $(EXEC) php artisan wayfinder:generate --with-form --ansi >/dev/null # generated routes are gitignored
CI_STEPS  := lint types assets smoke-built test test-timeshift test-redis test-js factory-selftest # no vite dev server here → tests need the built manifest
endif
# 🤝 Worker mode: this tree is a checkout on a REMOTE WORKER (./lactory worker on another machine). make runs inside the worker's
# runner container; every step is a one-off dev-image container with vendor/node_modules INSIDE the tree (make worker-deps),
# no dev stack, no host locks (the worker's own slots limit it). Containers carry the job label so a cancel removes them all.
ifdef AF_WORKER
TESTRUN := docker run --rm --no-healthcheck --label af-job=$(AF_JOB_ID) $(if $(AF_WORKER_CPUS),--cpus $(AF_WORKER_CPUS)) -e HOME=/tmp -e COMPOSER_ALLOW_SUPERUSER=1 \
        --user $(UID):$(shell id -g) -v $(CURDIR):/var/www/html -w /var/www/html --entrypoint=
EXEC := $(TESTRUN) $(IMAGE)
NO_STACK := 1
LANE_PREP := $(EXEC) php artisan wayfinder:generate --with-form --ansi >/dev/null
PEST_LOCK :=
export AF_HEAVY_HELD := 1
endif
CI_STEPS ?= lint types test test-timeshift test-redis test-js assets smoke-built factory-selftest
# Steps make ci may send to a remote worker (HQ → 🤝 Workers). Each falls back to running here when no worker is free, the
# worker vanishes, or anything else goes wrong (remote-run exit 75) — CI never waits on a machine that is gone. AF_REMOTE=0: off.
CI_REMOTE ?= lint types test test-affected test-timeshift test-redis test-js
# Bare steps (builders: "make types", "make test ARGS=…") try the worker first too, then run here (foli 2026-12-31: host load 15-20 on
# 4 CPUs from hand-run checks while the worker was idle). Off on a worker (AF_WORKER), with AF_REMOTE=0, in a fallback (AF_LOCAL=1).
# `make -n <step>` keeps printing the real recipe (builders read the lane EXEC from it).
REMOTE_FIRST := $(if $(AF_WORKER)$(AF_LOCAL)$(filter 0,$(AF_REMOTE))$(findstring n,$(filter-out --%,$(firstword -$(MAKEFLAGS)))),,1)
PEST_LOCK ?= scripts/pest-lock.sh
# Host-wide: one heavy step (PHPStan / Pest) at a time across all lanes + loops (foli 2026-12-29: 2 overlapping phpstan
# 1.3+1.0 GB, swap 4/4 GB, load 80 on 4 CPUs — every run got slower). Waiters queue on the lock (max 30 min, then run anyway).
CI_HEAVY ?= types test test-timeshift test-redis
# Heavy targets run by hand (builders: "make lint && make types") take the same lock; the ci loop already holds it → AF_HEAVY_HELD=1
# (foli 2026-12-30: two builders ran vue-tsc 2.1 GB + PHPStan 1.5 GB outside the lock → swap 100 %).
HEAVY_LOCK = $(if $(AF_HEAVY_HELD),,scripts/heavy-lock.sh)
# One-off dev-image container on this tree (docker run options only — append the image + command).
TESTRUN ?= docker run --rm --no-healthcheck --cpu-shares 128 -e HOME=/tmp --user $(UID):$(shell id -g) -v $(CURDIR):/var/www/html \
        -v $(PROJECT)_node_modules:/var/www/html/node_modules -w /var/www/html --entrypoint=
REDIS_TEST := $(PROJECT)-test-redis-$(notdir $(CURDIR))
DBX  := $(DC) exec $(TTY) pgsql psql -U $(DB_USER) -d $(DB_NAME)
FACTORY := node factory/bin/factory.mjs

##@ Lifecycle
setup: ## First run: build images, install deps, key, migrate, build assets
	@test -f .env || cp .env.example .env
	$(DC) build
	$(DC) up -d pgsql redis mailpit app
	$(EXEC) composer install
	$(DC) run --rm --no-deps $(TTY) vite npm ci
	@grep -q '^APP_KEY=base64' .env || $(EXEC) php artisan key:generate --ansi --no-interaction
	$(EXEC) php artisan migrate --force
	$(EXEC) php artisan storage:link --no-interaction
	$(DC) up -d
	@echo "✅ App: http://localhost:$(APP_PORT)   Console: http://localhost:$(CONSOLE_PORT)"

up: ## Start the dev stack (app, vite, queue, scheduler, db, redis, mailpit)
	$(DC) up -d
	@echo "✅ App: http://localhost:$(APP_PORT)   Mail: http://localhost:$(MAIL_PORT)   Console: http://localhost:$(CONSOLE_PORT)"

down: ## Stop everything (data is kept)
	$(DC) down

restart: ## Restart all services
	$(DC) restart

rebuild: ## Rebuild images and restart
	$(DC) build --pull
	$(DC) up -d --force-recreate

ps: ## Show running services
	$(DC) ps

logs: ## Follow logs (S=service to filter, e.g. S=app)
	$(DC) logs -f --tail=100 $(S)

health: ## Quick check: are app, db, vite and the console answering?
	@curl -s -o /dev/null -w "app     %{http_code}\n" http://localhost:$(APP_PORT)/up || echo "app     down"
	@curl -s -o /dev/null -w "vite    %{http_code}\n" http://localhost:$(VITE_PORT)/@vite/client || echo "vite    down"
	@curl -s -o /dev/null -w "console %{http_code}\n" http://localhost:$(CONSOLE_PORT)/api/state || echo "console down"
	@$(DC) exec -T pgsql pg_isready -U $(DB_USER) -d $(DB_NAME)

##@ Shells
sh: ## Shell in the app container
	$(DC) exec app bash

tinker: ## Laravel Tinker
	$(DC) exec app php artisan tinker

##@ Laravel
artisan: ## Run artisan: make artisan ARGS="make:model Post -mf"
	$(EXEC) php artisan $(ARGS)

composer: ## Run composer: make composer ARGS="require foo/bar"
	$(EXEC) composer $(ARGS)

npm: ## Run npm: make npm ARGS="install foo"
	$(EXEC) npm $(ARGS)

migrate: ## Run migrations
	$(EXEC) php artisan migrate

rollback: ## Roll back last migration batch
	$(EXEC) php artisan migrate:rollback

fresh: ## Drop all tables, migrate and seed (dev DB only)
	$(EXEC) php artisan migrate:fresh --seed

seed: ## Run seeders
	$(EXEC) php artisan db:seed

routes: ## List routes (ARGS="--path=api")
	$(EXEC) php artisan route:list --except-vendor $(ARGS)

clear: ## Clear all caches
	$(EXEC) php artisan optimize:clear

pail: ## Tail application logs
	$(DC) exec app php artisan pail

assets: ## Production asset build
	$(EXEC) nice -n 15 npm run build

##@ Quality
test-js: ## Run JS unit tests if the project has them (npm run test:js)
ifdef REMOTE_FIRST
	@scripts/remote-first.sh $@ $(PROJECT)
else
	@if grep -q '"test:js"' package.json; then $(EXEC) nice -n 15 npm run test:js -- --run; else echo "⏭ test-js: no test:js script"; fi
endif

# Worker workdirs never have public/build (gitignored build output) → every HTTP test died on 'Vite manifest not found'
# (foli 2026-12-30: 1413 false reds). public/hot makes @vite emit dev-server tags, no manifest needed (= ship.sh). Local: no-op.
WORKER_VITE := $(if $(AF_WORKER),[ -f public/build/manifest.json ] || [ -f public/hot ] || echo http://127.0.0.1:5173 > public/hot,:)

test: ## Run Pest (ARGS="--filter=Login")
ifdef REMOTE_FIRST
	@scripts/remote-first.sh $@ $(PROJECT)
else
	@$(WORKER_VITE)
	$(EXEC) php artisan config:clear --ansi >/dev/null
	$(if $(ARGS),,$(PEST_LOCK)) $(EXEC) nice -n 15 php artisan test --compact $(if $(AF_WORKER),$(if $(ARGS),,--parallel --processes=4)) $(ARGS) # a worker has its own CPUs: 4 processes (509 s -> 224 s); full suite here: one lane at a time (parallel suites on few cores are slower than serial)
endif

test-redis: ## Pest group 'redis' against a throwaway real Redis — string read-backs like prod (part of make ci)
	@$(WORKER_VITE)
	@if ! grep -rqE "group\(['\"]redis" tests 2>/dev/null; then echo "⏭ test-redis: no test in group 'redis'"; exit 0; fi; \
	docker rm -f $(REDIS_TEST) >/dev/null 2>&1 || true; \
	trap 'docker rm -f $(REDIS_TEST) >/dev/null 2>&1' EXIT; \
	docker run -d --rm --name $(REDIS_TEST) redis:7-alpine >/dev/null || exit 1; \
	for i in $$(seq 1 50); do docker exec $(REDIS_TEST) redis-cli ping 2>/dev/null | grep -q PONG && break; sleep 0.2; done; \
	$(TESTRUN) --network container:$(REDIS_TEST) -e CACHE_STORE=redis -e REDIS_HOST=127.0.0.1 -e REDIS_PORT=6379 \
	  -e REDIS_PASSWORD=null -e REDIS_CACHE_DB=0 $(IMAGE) \
	  sh -c 'php artisan config:clear --ansi >/dev/null && php artisan test --compact --group=redis $(ARGS)'

test-timeshift: ## Pest on a clock shifted +3 days (time bombs: data created at now() before travelTo). Default: changed travelling test files; ALL=1 every one; SHIFT="+200 days"
	@$(WORKER_VITE)
	@files=$$( { if [ -n "$(ALL)" ]; then git ls-files tests; else git diff --name-only main -- tests 2>/dev/null; git ls-files -o --exclude-standard tests; fi; } | sort -u | grep -E '\.php$$' | while read -r f; do [ -f "$$f" ] && grep -lE 'travelTo|travel\(|freezeTime|freezeSecond|setTestNow' "$$f"; done | grep -v '^tests/TestCase.php$$' | tr '\n' ' '); \
	if [ -z "$$files" ]; then echo "⏭ test-timeshift: no changed test file travels in time"; exit 0; fi; \
	$(EXEC) php artisan config:clear --ansi >/dev/null; \
	$(if $(ALL),$(PEST_LOCK)) $(EXEC) env TEST_CLOCK_SHIFT="$(or $(SHIFT),+3 days)" nice -n 15 php -d memory_limit=1G vendor/bin/pest --compact $$files

smoke-built: ## Built-asset smoke on the dev stack: migrate (PG17) + every page as guest/user, no 5xx, headers < 7 KB (part of make ci)
	@if [ -n "$(NO_STACK)" ] || [ -z "$$($(DC) ps --status running -q app 2>/dev/null)" ]; then echo "⏭ smoke-built skipped (no dev stack here)"; exit 0; fi; \
	$(DC) exec -T app php artisan migrate --force --ansi && $(DC) exec -T -e SMOKE_NO_HOT=1 app php < scripts/prod-smoke.php

lint: ## Check PHP (Pint) and JS/Vue (npm run check) + factory lints
ifdef REMOTE_FIRST
	@scripts/remote-first.sh $@ $(PROJECT)
else
	@bash scripts/lint-perf-tests.sh
	@d=$$(grep -rhoE '^function [A-Za-z_0-9]+' tests | sort | uniq -d); if [ -n "$$d" ]; then echo "❌ duplicate global Pest helper(s) — Pest loads all test files into one namespace; rename or move to tests/Pest.php:"; for f in $$d; do [ "$$f" = function ] || grep -rnE "^function $$f\b" tests; done; exit 1; fi
	@bash scripts/lint-test-classes.sh
	@bash scripts/lint-job-locks.sh
	@# Pint's cache lives in the system temp dir: lane EXEC is docker run --rm → lost every run (foli 2026-12-30: lint 108–229 s in
	@# lanes vs 10 s in the team tree's long-lived container). Same TMPDIR trick as PHPStan.
	$(EXEC) env TMPDIR=/var/www/html/storage/framework/cache nice -n 15 vendor/bin/pint --test --parallel
	$(EXEC) nice -n 15 npm run check
endif

fix: ## Auto-fix PHP and JS/Vue formatting
	@# same Pint cache as lint: without it every lane run formatted all files again
	$(EXEC) env TMPDIR=/var/www/html/storage/framework/cache nice -n 15 vendor/bin/pint --parallel
	$(EXEC) npm run check:fix

types: ## Static analysis: PHPStan + vue-tsc
ifdef REMOTE_FIRST
	@scripts/remote-first.sh $@ $(PROJECT)
else
	$(LANE_PREP)
	@# result cache in the tree's storage (gitignored): lane EXEC is a docker run --rm, whose /tmp/phpstan dies with it → every
	@# lane run was a cold full analysis (foli 2026-12-30: types step 15–30 min). TMPDIR moves PHPStan's default tmpDir.
	$(HEAVY_LOCK) $(EXEC) env TMPDIR=/var/www/html/storage/framework/cache nice -n 15 vendor/bin/phpstan analyse --memory-limit=1G --no-progress
	@# vue-tsc incremental, buildinfo in the same gitignored storage cache (foli 2026-12-30: cold 175 s → warm 66 s)
	$(HEAVY_LOCK) $(EXEC) $(if $(AF_WORKER),env NODE_OPTIONS=--max-old-space-size=4096) nice -n 15 npx vue-tsc --noEmit --incremental --tsBuildInfoFile storage/framework/cache/vue-tsc.tsbuildinfo
endif

ci: ## Full gate: lint + types + tests + build. Agents must pass this. Quiet: 1 line per step; full log only on failure (CI_VERBOSE=1 for everything).
	@if [ -n "$(CI_VERBOSE)" ]; then $(MAKE) --no-print-directory $(CI_STEPS) && $(FACTORY) event ci-pass || ($(FACTORY) event ci-fail; exit 1); exit $$?; fi; \
	t0=$$(date +%s); steps=""; \
	for step in $(CI_STEPS); do \
	  log=/tmp/af-ci-$(PROJECT)-$(notdir $(CURDIR))-$$step.log; s=$$(date +%s); w=0; \
	  key=$$(scripts/ci-cache-key.sh $$step 2>/dev/null || true); stamp=/tmp/af-ci-$(PROJECT)-$(notdir $(CURDIR))-$$step.ok; \
	  if [ -n "$$key" ] && [ "$$(cat $$stamp 2>/dev/null)" = "$$key" ]; then echo "♻ $$step (inputs unchanged since its last green run here — cached; CI_NOCACHE=1 forces)"; steps="$$steps $$step=cached"; continue; fi; \
	  rc=75; where=""; \
	  case " $(CI_REMOTE) " in *" $$step "*) if [ -z "$(AF_WORKER)" ] && [ "$${AF_REMOTE:-1}" != 0 ] && [ -f factory/bin/remote-run.mjs ]; then \
	    rm -f $$log.worker; AF_REMOTE_OUT=$$log.worker node factory/bin/remote-run.mjs $$step $(PROJECT) > $$log 2>&1; rc=$$?; \
	    if [ $$rc = 75 ]; then grep -q '^↩ no remote worker free\|^↩ no HQ worker pool\|^↩ remote workers are off' $$log || echo "↩ $$step back from the worker pool: $$(grep '^↩' $$log | tail -1 | cut -c3-160) — running it here"; else where="@$$(cat $$log.worker 2>/dev/null || echo remote)"; fi; \
	  fi;; esac; \
	  heavy=""; \
	  if [ $$rc = 75 ]; then \
	    case " $(CI_HEAVY) " in *" $$step "*) heavy=1;; esac; \
	    if [ -n "$$heavy" ] && command -v flock >/dev/null; then exec 9>>/tmp/af-ci-heavy.lock; w=$$(date +%s); AF_YIELD_PID=$$$$ scripts/heavy-yield.sh yield; AF_YIELD_PID=$$$$ scripts/heavy-yield.sh want; flock -w 1800 9 || true; AF_YIELD_PID=$$$$ scripts/heavy-yield.sh got; w=$$(( $$(date +%s) - w )); [ $$w -gt 5 ] && echo "⏳ $$step waited $${w}s for the host's heavy-step lock"; fi; \
	    AF_LOCAL=1 AF_HEAVY_HELD=$$heavy $(MAKE) --no-print-directory $$step > $$log 2>&1; rc=$$?; [ -n "$$heavy" ] && flock -u 9 2>/dev/null; \
	  fi; \
	  if [ $$rc = 0 ]; then \
	    [ -n "$$key" ] && echo "$$key" > $$stamp; \
	    steps="$$steps $$step=$$(( $$(date +%s) - s ))s$$where$$( [ $$w -gt 5 ] && echo "(lock $${w}s)")"; echo "✅ $$step ($$(( $$(date +%s) - s ))s$$( [ -n "$$where" ] && echo " on $${where#@}")) $$(sed 's/\x1b\[[0-9;]*[A-Za-z]//g' $$log | grep -E '^\s*Tests:|^⏭' | tail -1 | xargs)"; \
	  else \
	    echo "❌ $$step failed — last 80 relevant lines (full log: $$log):"; \
	    sed 's/\x1b\[[0-9;]*[A-Za-z]//g' $$log | grep -vE '^\s*$$|public/build/assets/|^\s+#[0-9]+ /var/www/html/vendor/|^\s*[.⨯!sx]+\s*$$|^docker (run|compose)|test-run-history' | tail -80; \
	    $(FACTORY) event ci-fail "$(notdir $(CURDIR)) $$step failed after $$(( $$(date +%s) - t0 ))s"; exit 1; \
	  fi; \
	done; $(FACTORY) event ci-pass "$(notdir $(CURDIR)) total=$$(( $$(date +%s) - t0 ))s$$steps"

##@ Remote worker (run by ./lactory worker on another machine — not by hand)
worker-image: ## (worker) build this project's dev image natively on the worker
	docker build -q -t $(IMAGE) --build-arg USER_ID=$(if $(filter 0,$(UID)),1000,$(UID)) --build-arg GROUP_ID=1000 -f docker/php/Dockerfile .

worker-deps: ## (worker) .env from .env.example, vendor + node_modules inside the tree
	@[ -f .env ] || cp .env.example .env
	$(EXEC) composer install --no-interaction --prefer-dist --no-progress
	$(EXEC) npm ci --no-audit --no-fund --loglevel=error
	@grep -q '^APP_KEY=base64' .env || $(EXEC) php artisan key:generate --ansi --no-interaction

##@ Database
db: ## Interactive psql shell
	$(DC) exec pgsql psql -U $(DB_USER) -d $(DB_NAME)

sql: ## Run one query: make sql Q="select * from users limit 5"
	@$(DBX) -c "$(Q)"

tables: ## List tables
	@$(DBX) -c "\dt"

describe: ## Describe a table: make describe T=users
	@$(DBX) -c "\d+ $(T)"

db-dump: ## Dump dev DB to storage/dumps/
	@mkdir -p storage/dumps
	$(DC) exec -T pgsql pg_dump -U $(DB_USER) -d $(DB_NAME) > storage/dumps/$(PROJECT)-$$(date +%Y%m%d-%H%M%S).sql
	@ls -1t storage/dumps | head -1

db-restore: ## Restore a dump: make db-restore F=storage/dumps/x.sql
	$(DC) exec -T pgsql psql -U $(DB_USER) -d $(DB_NAME) < $(F)

redis: ## redis-cli
	$(DC) exec redis redis-cli

##@ Production (PROD_URL / PROD_SSH / PROD_DIR in ../project.env; empty PROD_URL = no production)
PROD_DIR ?= $(abspath $(CURDIR)/../prod)
ON_SERVER := $(if $(PROD_SSH),ssh -o BatchMode=yes $(PROD_SSH),sh -c)
PRODDC := cd $(PROD_DIR)/src && docker compose -p $(PROJECT)-prod -f compose.prod.yaml

deploy: ## Deploy the LOCAL working tree to production (ship, build, migrate, health check)
	@./scripts/deploy.sh

prod-ps: ## Production: running services + deployed revision
	@$(ON_SERVER) 'cat $(PROD_DIR)/src/REVISION; $(PRODDC) ps --format "table {{.Service}}\t{{.Status}}"'

prod-logs: ## Production: follow logs (S=app|queue|scheduler|pgsql)
	$(ON_SERVER) '$(PRODDC) logs -f --tail=100 $(S)'

prod-artisan: ## Production: artisan (ARGS="about")
	$(ON_SERVER) '$(PRODDC) exec -T app php artisan $(ARGS)'

prod-sql: ## Production: one query (Q="select count(*) from users")
	@$(ON_SERVER) '$(PRODDC) exec -T pgsql sh -c "psql -U \$$POSTGRES_USER -d \$$POSTGRES_DB -c \"$(Q)\""'

prod-backup: ## Production: dump DB + archive uploads (storage/app) to $(PROD_DIR)/backups
	@$(ON_SERVER) 'set -e; mkdir -p $(PROD_DIR)/backups; ts=$$(date +%Y%m%d-%H%M%S); db=$(PROD_DIR)/backups/$(PROJECT)-$$ts.sql.gz; st=$(PROD_DIR)/backups/$(PROJECT)-storage-$$ts.tar.gz; \
	trap "rc=\$$?; [ \$$rc -eq 0 ] || { rm -f \$$db \$$db.tmp \$$st; echo backup FAILED, partial files removed >&2; }" EXIT; \
	( $(PRODDC) exec -T pgsql sh -c "pg_dump -U \$$POSTGRES_USER \$$POSTGRES_DB" > $$db.tmp; gzip -c $$db.tmp > $$db; rm -f $$db.tmp ); \
	( $(PRODDC) exec -T app tar czf - -C /var/www/html/storage app > $$st ); \
	ls -1 $$db $$st'

##@ Factory
preview-up: ## Preview deployment of a feature branch (ID=T-004 [BRANCH=feat/T-004])
	@PREVIEW_FORCE=$(PREVIEW_FORCE) scripts/preview.sh up $(ID) $(BRANCH)

preview-down: ## Remove a preview (ID=T-004)
	@scripts/preview.sh down $(ID)

previews: ## List running previews
	@scripts/preview.sh list

# PROJECT= on the command line is the Playwright viewport here; without it PROJECT is the compose project, never a viewport.
E2E_VIEW := $(if $(filter command line,$(origin PROJECT)),$(PROJECT))
e2e: ## Playwright e2e suite (headless) against a preview: make e2e URL=<preview url> [SPEC=specs/x.spec.ts] [PROJECT=phone] — on a remote worker when one is free, else here
	@test -n "$(URL)" || { echo "usage: make e2e URL=<preview url> [SPEC=…] [PROJECT=…]"; exit 2; }
ifndef AF_WORKER
	@if [ "$${AF_REMOTE:-1}" != 0 ] && [ -f factory/bin/remote-run.mjs ]; then rc=0; node factory/bin/remote-run.mjs e2e $(call envval,COMPOSE_PROJECT_NAME,$(notdir $(CURDIR))) --timeout 60 --env URL="$(URL)" --env SPEC="$(SPEC)" --env E2E_PROJECT="$(E2E_VIEW)" --env E2E_PIN="$$(hostname -I | awk '{print $$1}')" || rc=$$?; [ $$rc = 75 ] || { [ $$rc = 0 ] || echo "(ran on a remote worker — traces stay there; for traces rerun this call with AF_REMOTE=0)"; exit $$rc; }; fi; \
	E2E_PROJECT=$(E2E_VIEW) scripts/e2e.sh $(URL) $(SPEC)
else
	@host=$$(echo "$(URL)" | sed -E 's#^https?://([^/:]+).*#\1#'); curl -sk -o /dev/null --max-time 8 --resolve "$$host:443:$(E2E_PIN)" "$(URL)" || { echo "AF-DECLINE: $$host not reachable from this machine via $(E2E_PIN)"; exit 1; }; \
	E2E_PROJECT=$(E2E_PROJECT) E2E_RESOLVE=$(E2E_PIN) E2E_CACHE=$(AF_CACHE)/e2e scripts/e2e.sh $(URL) $(SPEC)
endif

factory-reload: ## Restart the console once nobody is working (safe for running agents), in the background
	@nohup scripts/restart-when-idle.sh > factory/state/reload.log 2>&1 & echo "⏳ reload scheduled — happens when the team is idle (log: factory/state/reload.log)"

factory-logs: ## Follow factory console logs (container af-<project>, or systemd on older installs)
	@if docker inspect af-$(PROJECT) >/dev/null 2>&1; then docker logs -f --tail 50 af-$(PROJECT); else journalctl --user -u af-$(PROJECT) -f -n 50; fi

console-logs: ## Last 100 lines of the console log (N=200 for more)
	@bash -c '. scripts/lib/project.sh; af_console_logs $(or $(N),100)'

factory-selftest: ## Console unit tests (node:test, part of make ci, ~1 s)
	@node --test 'factory/test/*.test.mjs' > /tmp/factory-selftest.$$$$.log 2>&1 && { grep -E '^# (pass|fail)' /tmp/factory-selftest.$$$$.log | tr '\n' ' '; echo; rm -f /tmp/factory-selftest.$$$$.log; } || { cat /tmp/factory-selftest.$$$$.log; rm -f /tmp/factory-selftest.$$$$.log; exit 1; }

board: ## Print the task board
	@$(FACTORY) board

factory-status: ## One-line factory status (agents, tasks, gates)
	@$(FACTORY) status

learnings: ## Show what the factory has learned
	@cat factory/learnings.md

##@ Help
help: ## Show this help
	@awk 'BEGIN {FS = ":.*##"; printf "\nUsage: make \033[36m<target>\033[0m [ARGS=...]\n"} /^[a-zA-Z_-]+:.*?##/ { printf "  \033[36m%-15s\033[0m %s\n", $$1, $$2 } /^##@/ { printf "\n\033[1m%s\033[0m\n", substr($$0, 5) }' $(MAKEFILE_LIST)

.PHONY: setup up down restart rebuild ps logs health sh tinker artisan composer npm migrate rollback fresh seed routes clear pail assets test-js test test-redis test-timeshift smoke-built lint fix types ci db sql tables describe db-dump db-restore redis deploy prod-ps prod-logs prod-artisan prod-sql prod-backup preview-up preview-down previews e2e factory-reload factory-logs factory-selftest board factory-status learnings help
