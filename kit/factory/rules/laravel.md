# Laravel / PHP / Pest rules (hard-won in production factories — keep, extend with this repo's own)
Builders Read this before writing PHP. Add new rules as one bullet each (retro-coach/janitor keep it short).

## Tests vs production parity (most prod-only bugs come from here)
- Pest runs on SQLite :memory:, dev/prod on PostgreSQL 17: keep schema and queries DB-agnostic (no NULLS NOT DISTINCT, jsonb operators, ilike without a driver check). Use a canonical non-null key column for uniqueness.
- The Eloquent 'date' cast is not DB-agnostic for lookups (SQLite stores 'Y-m-d 00:00:00'): keep per-day keys as plain 'Y-m-d' strings.
- LIKE with literal %/_: whereLike() has no ESCAPE; use whereRaw("col like ? escape '!'") with !-escaped input.
- Redis cache returns numbers as STRINGS, tests use the array store (ints): never is_int() a Cache::get() value. `make test-redis` runs Pest group 'redis' on a real Redis — put cache-shape tests in that group.
- Seeders must not use factories/fake(): previews run the production image without dev dependencies (no Faker).
- Production runs ONE queue worker with a 60 s timeout: chunk long work (~15–40 s per job, self re-dispatch), never raise the timeout.
- Jobs with WithoutOverlapping(...)->dontRelease() must add ->expireAfter($this->timeout + 10): a worker-timeout kill skips the release and the lock never expires (the job is silently dropped forever). `make lint` checks it.
- The deploy script arrives on stdin (bash -s): every `docker compose exec` inside it must read </dev/null, or it swallows the rest of the script and exits 0 (migrations silently skipped). deploy.sh requires its last marker.
- Behind a shared public IP (proxy/tunnel, office NAT): per-IP rate limits on public routes must allow a whole group.
- Inertia/JSON drop the .0 of whole floats (json_encode(18.0) = 18): assert 18, and pick fixtures whose rounded value is not whole.

## Time
- Tests asserting clock-derived values (age, "x ago", expiry, online/heartbeat) call $this->freezeTime() (or travelTo) BEFORE creating data — a second boundary between setup and assert flakes on CI. travelTo a fixed date FIRST, then create data (`make test-timeshift` runs changed time-travelling tests on a clock shifted +3 days to catch the opposite order).
- Never startOfWeek()/endOfWeek() without an argument (locale-dependent): pass CarbonInterface::MONDAY / SUNDAY.
- Cache::lock()->block() loops forever under freezeTime: busy-lock tests call Sleep::fake(syncWithCarbon: true).
- make:migration stamps real clock time, which can sort BEFORE hand-dated migrations of the same day: check `ls database/migrations | sort | tail` so FK targets are created first.

## HTTP, Inertia, middleware
- Http::preventStrayRequests() is on in TestCase: every outbound call needs Http::fake([...]); end URL-keyed fakes with a catch-all. Stacked fakes: first match wins; in a spread array the LATER duplicate key wins.
- Inertia page tests: SSR is disabled in TestCase (the Vite SSR call would hit Http::fake). Manual partial reloads need X-Inertia-Version = (string) app(HandleInertiaRequests::class)->version(request()) (the ship tree has no build manifest → version null).
- inertia.testing.ensure_pages_exist: a backend slice whose test asserts a component must create a stub Vue page (with defineProps) — the Vue slice takes it over.
- Middleware that may redirect on Inertia PUT/PATCH/DELETE must run AFTER HandleInertiaRequests, else 302→303 conversion is skipped.
- A middleware that logs out and then calls $next() lets auth-only routes run with user()=null: redirect instead.
- Route 'throttle' is priority-sorted ahead of SubstituteBindings: a RateLimiter::for() closure cannot read attributes set by later route middleware.
- Route::redirect()/permanentRedirect() drop the query string: use an invokable controller with redirect()->to(route('x', $request->query()), 301).
- FormRequest validates BEFORE the controller body: abort_if(…404) tests must send a fully valid body. A FormRequest shared by store+update requires create-only fields only when the route model is absent.
- Pest feature tests reuse one app across requests: scoped singletons and Cookie::queue() leak into the next request; actingAs() sticks for the rest of the test.
- Set-Cookie values in test responses are encrypted: decrypt before comparing (comparing getValue() is vacuous).

## Eloquent & data
- HasUuids + #[Fillable] without 'id': create(['id' => $uuid]) silently DROPS the id (factories are unguarded and hide it).
- Attributes not in Fillable: update([...]) silently does nothing — use forceFill()->save() and assert the change.
- Raw DB::table()/join queries over SoftDeletes tables: filter deleted_at IS NULL on EVERY joined table.
- Adding a FK column on SQLite inside a test transaction rebuilds the table and cascades deletes into child tables: test migrations against seeded children.
- Never name a FormRequest helper date()/string()/integer() or an Eloquent relation update()/save()/delete().
- PHP: spreading arrays with numeric-string keys renumbers them — use array_replace().

## Wayfinder & frontend contract
- Run `php artisan wayfinder:generate --with-form` (plain generate breaks vue-tsc .form()). Generated files are never edited by hand.
- Never name a child route url/definition/form/get/head/post/put/patch/delete when its parent is itself a route (children are assigned onto the parent function and overwrite it → 404).

## Security
- Same-origin checks: never startsWith('/') (bypass '/\evil.com'): resolve with new URL(v, origin) and compare .origin.
- Integration URL + secret pairs: saving a new URL alone would send the STORED key to the new host — require the secret in the same request. Outbound API keys in custom headers: ->withoutRedirecting().
- Settings with a role restriction: authorize the WRITE (policy/FormRequest), never per route only; cover it in an authz test dataset.
- Features that need the user to connect something (API key, account, pairing) ship a setup path in the UI: settings field (secrets write-only), step-by-step help, a "not set up" state, a test-connection button. Never a silent .env edit.

## Pest mechanics
- Negative tests ("nothing saved/sent") must assert it (assertDatabaseCount(t, 0), Http::assertNothingSent()); break the code once to prove the test can fail.
- Pest datasets with Closure values: declare ALL dataset params in the test function. Shared helpers live in tests/Pest.php (all test files share one namespace; `make lint` rejects duplicate global helpers). Test doubles live in tests/Fixtures, never inside another *Test.php file.
- Removing a feature: grep the whole repo (settings keys, seeders, config, types, tests, lang) and delete them in the same card.
