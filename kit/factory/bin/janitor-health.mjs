#!/usr/bin/env node
// 🩺 Mechanical factory health check — runs on every janitor wake-up (embedded in the wake message) and by hand.
// Prints one line per finding: "❌ …" (act now), "⚠ …" (watch), or "✅ healthy". Cheap: no LLM, ~2 s.
// Born from incidents the janitor missed (stopped DNS, a lane stuck on a shipped card, an idle lane behind a restart
// drain) — all visible in state, none in the wake message.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import { project } from '../lib/project.mjs';
import { pausedUntil } from '../lib/ordered-pause.mjs';
import { recentRestarts, WINDOW, LOOP } from '../lib/restarts.mjs';

const ROOT = process.env.FACTORY_ROOT || project.dirs.team;
const STATE = path.join(ROOT, 'factory/state');
const URL = process.env.FACTORY_URL || `http://127.0.0.1:${project.consolePort}`;
const sh = (c, t = 8000) => { try { return execSync(c, { encoding: 'utf8', timeout: t, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
const bad = [];
const warn = [];
const min = (ms) => Math.round(ms / 60000);

let s = null;
try { s = await (await fetch(`${URL}/api/state`, { signal: AbortSignal.timeout(6000) })).json(); } catch { bad.push('console /api/state unreachable'); }

if (s) {
  const tasks = s.board?.tasks || [];
  const byId = Object.fromEntries(tasks.map((t) => [t.id, t]));
  const now = s.now || Date.now();
  // 1. lanes: stage on a finished card, idle lane while startable work exists
  const lanes = { A: s.runner, B: s.laneB };
  for (const [lane, l] of Object.entries(s.lanes || {})) {
    const t = l.stageTask && byId[l.stageTask];
    if (t && ['done', 'dropped'].includes(t.status)) bad.push(`lane ${lane} stage "${l.stage}" points at ${t.id} which is ${t.status}`);
  }
  const open = tasks.filter((t) => !['done', 'dropped'].includes(t.status));
  const startable = open.filter((t) => ['backlog', 'spec', 'ready'].includes(t.status));
  for (const [lane, r] of Object.entries(lanes)) {
    if (!r) continue;
    const mine = open.filter((t) => (t.lane || 'A') === lane && ['building', 'review', 'changes'].includes(t.status));
    const idle = !r.working && r.status !== 'busy' && !(r.background || []).length;
    // idle WITH its own card in progress (foli 2026-12-30: lane B idle 45 min on T-504 building, nothing woke it)
    const idleMin = r.idleSince ? (now - r.idleSince) / 60000 : 0;
    // …unless that lane's own make ci runs (often queued on the host heavy-step lock): the team loop treats that as work (< 60 min)
    const laneTree = lane === 'A' ? ROOT : lane === 'B' ? project.dirs.laneB : project.dirs.laneUx;
    // its make ci OR a direct test run (docker/flock … artisan test | vendor/bin/pest) in the lane tree = work (same rule as the console's
    // makeCiRunning); ❌ only when nothing runs or the run is older than 120 min (foli 2026-12-30: lock queue → 100-min CIs, false ❌ wakes)
    const ciMin = Number(sh(`for p in $(pgrep -f '^make ci|artisan test|vendor/bin/pest'); do [ "$(readlink /proc/$p/cwd)" = "${laneTree}" ] && ps -o etimes= -p $p; done | sort -n | tail -1`) || 0) / 60;
    // usage-limit pause with an auto-resume scheduled = not stuck; a ❌ here woke the janitor into the same limit (foli 2026-12-30)
    // ordered pause: the card's LAST note says "PAUSED … until HH:MM UTC" → not stuck until then; a ❌ would wake the lane against the order
    const pausedTo = Math.max(0, ...mine.map(pausedUntil));
    if (idle && mine.length && pausedTo > now) warn.push(`FLOW: lane ${lane} paused by order until ${new Date(pausedTo).toISOString().slice(11, 16)} UTC (${mine[0].id}, see its last note)`);
    else if (idle && mine.length && r.resumeAt > now) warn.push(`FLOW: lane ${lane} paused on the usage limit — auto-resume ${new Date(r.resumeAt).toISOString().slice(11, 16)} UTC (${mine[0].id})`);
    else if (idle && mine.length && idleMin > 15 && ciMin > 0 && ciMin < 120) warn.push(`FLOW: lane ${lane} idle ${Math.round(idleMin)} min on ${mine[0].id} while its test run is ${Math.round(ciMin)} min old (heavy-step lock queue / slow host)`);
    else if (idle && mine.length && idleMin > 15) bad.push(`FLOW: lane ${lane} idle ${Math.round(idleMin)} min while its card ${mine[0].id} is ${mine[0].status}${ciMin ? ` and its test run is ${Math.round(ciMin)} min old` : ''} — wake its foreman (continue ${mine[0].id})`);
    if (idle && !mine.length && startable.length) {
      // drop the "🛤 lane B: you work ONLY in …" banner, it hid the verdict from the regex (false ⚠ 16:02 + 17:0x)
      const nx = (sh(`cd ${ROOT} && FACTORY_LANE=${lane} node factory/bin/factory.mjs next 2>&1 | grep -v '^🛤' | head -2`) || '').trim();
      // NOTHING = every backlog card rides behind a car in progress (train) → correct idle; DRAIN has its own ⚠ line below;
      // SHIP = the console is shipping this lane's card right now (lane waits for main to move) → correct idle
      const shippingNow = (s.shipping && s.shipping.now) || '';
      if (!/^(NOTHING|🧯 DRAIN)/.test(nx) && !(shippingNow && nx.startsWith(`SHIP ${shippingNow}`))) warn.push(`lane ${lane} idle with ${startable.length} startable card(s) → next says: ${nx.replace(/\n/g, ' / ').slice(0, 140)}`);
    }
  }
  // 2. cards building for long / too many notes
  for (const t of open.filter((x) => ['building', 'review', 'changes'].includes(x.status))) {
    const age = now - Date.parse(t.updated || t.created);
    if (age > 3 * 3600_000) warn.push(`${t.id} ${t.status} without board update for ${min(age)} min`);
  }
  // 3. API / network errors and stuck alarms in the recent timeline (30 min)
  const recent = (s.timeline || []).filter((e) => now - e.ts < 30 * 60_000);
  // agents' own chat/turn text talks about app features ("Spotify rate limit") — only count runner/system events
  const apiErr = recent.filter((e) => !['chat', 'turn', 'prompt', 'tool'].includes(e.type) && e.agent !== 'janitor' && /API Error|EAI_AGAIN|ECONNRESET|overloaded_error|rate_limit_error|(?<![-\w])529\b/i.test(String(e.detail || e.text || ''))).length;
  if (apiErr) bad.push(`${apiErr} API/network errors in the last 30 min (check DNS / internet first)`);
  // only the console's own alarm (type night) — the janitor's 'woke up: … seems stuck' events re-triggered it every 30 min (05:28 2026-12-24)
  const stuck = recent.filter((e) => e.type === 'night' && e.agent !== 'janitor' && /seems stuck/.test(String(e.detail || ''))).length;
  if (stuck) bad.push(`${stuck} "team seems stuck" alarm(s) in 30 min`);
  // 4. shipping
  if (s.shipping?.now && s.shipping.since && now - s.shipping.since > 40 * 60_000) bad.push(`ship of ${s.shipping.now} running ${min(now - s.shipping.since)} min`);
  else if (s.shipping?.now && s.shipping.since && now - s.shipping.since > 20 * 60_000) warn.push(`FLOW: ship of ${s.shipping.now} running ${min(now - s.shipping.since)} min (> 20: the one ship queue is the bottleneck)`);
  // 4b. FLOW — approved cards that don't ship (foli 2026-12-29: T-509 approved 22:59, held by the train behind an unstarted
  // backlog car for 4 h; the hourly analysis saw only KPIs, the human found it). Approved = the human said go: > 30 min idle is a ⚠.
  for (const t of open.filter((x) => x.status === 'approved' && x.id !== s.shipping?.now)) {
    const age = now - Date.parse(t.updated || t.created);
    if (age > 30 * 60_000) {
      const why = (t.notes || []).slice(-3).map((n) => n.text || '').reverse().find((x) => /⏸|⏳|hold|wait/i.test(x)) || 'no hold note';
      warn.push(`FLOW: ${t.id} approved ${min(age)} min ago and not shipped — ${why.slice(0, 120)}`);
    }
  }
}

// 5. drain / restart waiter / unloaded console code
const drain = path.join(STATE, 'drain');
if (fs.existsSync(drain)) warn.push(`restart drain active for ${min(Date.now() - fs.statSync(drain).mtimeMs)} min (blocks new cards, expires at 20)`);
const waiters = (sh(`pgrep -f '^bash .*restart-when-idle.sh' | wc -l`) || '0').trim();
if (Number(waiters) > 1) warn.push(`${waiters} restart-when-idle waiters running (expect ≤ 1)`);
const consoleSince = process.env.AF_CONTAINER ? sh(`docker inspect -f '{{.State.StartedAt}}' ${process.env.AF_CONTAINER}`) : sh(`systemctl --user show ${project.service} -p ActiveEnterTimestamp --value`);
const runtimeCommit = sh(`git -C ${project.dirs.console} log -1 --format=%ct -- factory/server factory/lib factory/runner`);
if (consoleSince && runtimeCommit && Number(runtimeCommit) * 1000 > Date.parse(consoleSince) + 60_000) warn.push(`console code changed ${min(Date.now() - Number(runtimeCommit) * 1000)} min ago but process runs since ${consoleSince} (restart pending)`);
// ship.sh moves main, never the console tree → console code shipped on main (e.g. Bob's /api/bob) stays unloaded.
// Behind for > 15 min (first seen, kept in state) → ❌ so the 10-min probe wakes the janitor to sync.
const mainConsole = sh(`git -C ${ROOT} log -1 --format=%H main -- factory/server factory/lib factory/runner`);
if (mainConsole && fs.existsSync(project.dirs.console)) {
  const behindFile = path.join(STATE, 'runtime-behind.json');
  const behind = sh(`git -C ${project.dirs.console} merge-base --is-ancestor ${mainConsole} HEAD && echo ok`) !== 'ok';
  let seen = null;
  try { seen = JSON.parse(fs.readFileSync(behindFile, 'utf8')); } catch { /* first run */ }
  if (!behind) { try { fs.rmSync(behindFile, { force: true }); } catch { /* read-only state */ } }
  else {
    if (seen?.sha !== mainConsole) { seen = { sha: mainConsole, since: Date.now() }; try { fs.writeFileSync(behindFile, JSON.stringify(seen)); } catch { /* read-only state */ } }
    const age = Date.now() - seen.since;
    if (age > 15 * 60_000) bad.push(`console runtime behind main on factory/(server|lib|runner) for ${min(age)} min (${mainConsole.slice(0, 8)} not in the console tree) — run scripts/factory-apply.sh 'sync console runtime'`);
    else warn.push(`console runtime behind main on factory/(server|lib|runner) for ${min(age)} min (❌ after 15)`);
  }
}

const ROOT_SMOKE = path.join(path.dirname(new globalThis.URL(import.meta.url).pathname), '../../scripts/prod-smoke.php');
// 6. host: containers of THIS project not running / unhealthy, DNS
const ps = sh(`docker ps -a --format '{{.Names}}|{{.State}}|{{.Status}}'`) || '';
const MINE = new RegExp(`^${project.slug}(-|_)`); // only this project's containers (other factories have their own janitor)
const IGNORE = new RegExp(`^(${project.slug}-pv-|.*-run-)`); // throwaway preview/run containers
// restarts of the last 30 minutes per container, not of its whole life (lib/restarts.mjs)
const SEEN = path.join(ROOT, 'factory/state/restarts.json');
let seen = {}; try { seen = JSON.parse(fs.readFileSync(SEEN, 'utf8')); } catch { /* first run */ }
const inspected = (sh(`docker ps -aq | xargs -r docker inspect --format '{{.Id}}|{{.Name}}|{{.RestartCount}}|{{.Created}}'`) || '').split('\n').filter(Boolean).map((l) => l.split('|'));
const lately = recentRestarts(seen, inspected.map(([id, name, count, created]) => ({ id: id.slice(0, 12), name: name.slice(1), count: Number(count), created: Date.parse(created) })));
if (inspected.length) try { fs.writeFileSync(`${SEEN}.tmp`, JSON.stringify(lately.seen)); fs.renameSync(`${SEEN}.tmp`, SEEN); } catch (e) { warn.push(`cannot remember container restarts (${e.message}) — crash loops of old containers go unseen`); }
for (const line of ps.split('\n').filter(Boolean)) {
  const [name, state, status] = line.split('|');
  if (!MINE.test(name) || IGNORE.test(name)) continue;
  const recent = !/(days?|weeks?|months?|years?) ago/.test(status); // old leftovers are not incidents
  if (state === 'dead' && /^[a-z]+_[a-z]+$/.test(name)) continue; // docker-named `run --rm` one-off (lane/ship test runner) caught mid-removal
  // `compose up` passes every container through Created for a few seconds (preview-up caught mid-start woke the janitor 2026-12-23 21:33)
  // a deploy's recreate renames the old container to <id>_<name> and removes it: gone by inspect time → not an incident (false ❌ 2026-12-27 13:36)
  if (state === 'created') { const born = Date.parse(sh(`docker inspect ${name} --format '{{.Created}}'`) || ''); if (!born || Date.now() - born < 5 * 60e3) continue; }
  // a worker that exits 0 on the deploy's queue:restart shows 'Restarting (0)' for ~1 s; only a loop (exit≠0 or ≥3 restarts) is an incident
  if (state === 'restarting' && /Restarting \(0\)/.test(status) && (lately.recent[name] || 0) < LOOP) { warn.push(`container ${name} restarting after exit 0 (deploy queue:restart?) — recheck next run`); continue; }
  if ((state === 'created' || (['exited', 'dead', 'restarting'].includes(state) && recent)) && !/Exited \(0\)/.test(status)) bad.push(`container ${name} is ${state} (${status})`);
  else if (/unhealthy/.test(status)) {
    const test = sh(`docker inspect ${name} --format '{{json .Config.Healthcheck.Test}}'`) || '';
    const oneOff = sh(`docker inspect ${name} --format '{{.Config.Image}}|{{.HostConfig.AutoRemove}}'`) || '';
    if (oneOff === `${project.slug}-app:dev|true`) continue; // lane/ship one-off `docker run --rm` test runner: inherits the app's HTTP healthcheck, nothing listens
    // an open card already names this container = known + owned → ⚠, not a fresh ❌ wake every check (foli 2026-12-30: z2m → T-554, woke the janitor twice)
    const card = (s?.board?.tasks || []).find((c) => !['done', 'dropped'].includes(c.status) && (c.title || '').includes(name));
    if (card) warn.push(`container ${name} unhealthy — known, card ${card.id} (${card.status}) owns it`);
    else bad.push(`container ${name} unhealthy`);
  }
}
// 7. 🔥 production: same smoke as ship.sh (pending migrations, 5xx on any page, >7k headers) + error rate in the app log
const PX = project.prodSsh ? `ssh -o BatchMode=yes ${project.prodSsh} ` : '';
const PC = project.prodContainer;
if (project.prodUrl) {
  // own timeout: the default 8 s sh() limit killed the 142-request smoke under host load → empty "❌ PROD SMOKE:" false alarm (2026-12-23 13:5x)
  let smoke = sh(`timeout 120 ${PX}docker exec -i ${PC} php < ${ROOT_SMOKE} 2>&1; echo "rc=$?"`, 130000);
  if (smoke === null) smoke = 'probe timed out after 130 s (host overloaded?) rc=124';
  // a ship in its deploy step recreates the prod app container → docker exec fails with empty output (T-219 2026-12-24 12:39 false ❌) → warn only
  if (!/rc=0\s*$/.test(smoke) && s?.shipping?.now) warn.push(`prod smoke skipped/failed while ${s.shipping.now} ships (container recreate) — recheck next run`);
  else if (!/rc=0\s*$/.test(smoke)) bad.push(`PROD SMOKE: ${smoke.replace(/rc=\d+\s*$/, '').trim().split('\n').slice(0, 6).join(' | ').slice(0, 600)}`);
  const errs = Number(sh(`${PX}docker logs ${PC} --since 60m 2>&1 | grep -cE 'production\\.(ERROR|CRITICAL)|\\[error\\].*upstream|" 50[0-24-9] '`) || 0);
  if (errs >= 5) bad.push(`PROD: ${errs} errors in the app/nginx log in the last 60 min — read: ${PX}docker logs ${PC} --since 60m | grep -E 'production.ERROR|[error]'`);
  else if (errs > 0) warn.push(`PROD: ${errs} error line(s) in the last 60 min (${PX}docker logs ${PC} --since 60m)`);
}
// 6b. host capacity (foli 2026-12-29: swap 4/4 GB, load 28→80, two overlapping phpstan runs — no alarm anywhere)
try {
  const mi = Object.fromEntries(fs.readFileSync('/proc/meminfo', 'utf8').split('\n').map((l) => l.split(/:\s+/)).filter((x) => x[1]).map(([k, v]) => [k, parseInt(v, 10)]));
  const swapUsed = mi.SwapTotal ? 1 - mi.SwapFree / mi.SwapTotal : 0;
  const memAvail = mi.MemTotal ? mi.MemAvailable / mi.MemTotal : 1;
  if (swapUsed > 0.9 && memAvail < 0.1) bad.push(`HOST: swap ${Math.round(swapUsed * 100)}% used and only ${Math.round(memAvail * 100)}% RAM free → builds thrash; stop overlapping heavy jobs (make ci / phpstan / e2e) now`);
  else if (swapUsed > 0.75) warn.push(`HOST: swap ${Math.round(swapUsed * 100)}% used (RAM free ${Math.round(memAvail * 100)}%)`);
  const load = os.loadavg()[0], cpus = os.cpus().length;
  if (load > 3 * cpus) warn.push(`HOST: load ${load.toFixed(0)} on ${cpus} CPUs (> 3×) — lanes slow each other down`);
  const heavy = Number(sh(`pgrep -fc 'phpsta[n] analyse|pes[t] --parallel|playwrigh[t] test'`) || 0);
  if (heavy > 2) warn.push(`HOST: ${heavy} heavy test/analysis processes at once (phpstan/pest/playwright) — serialize them`);
} catch { /* no /proc */ }
// 6c. compose limits shipped but not live (foli 2026-12-30: mem_limit shipped, dev containers still unlimited for an hour, swap 97 %).
// main's compose.yaml (the team tree may sit on an older card branch) vs the running dev containers.
try {
  const cfg = JSON.parse(sh(`git -C ${ROOT} show main:compose.yaml | docker compose --project-directory ${ROOT} -f - config --format json 2>/dev/null`) || '{}');
  for (const [svc, def] of Object.entries(cfg.services || {})) {
    if (!def.mem_limit) continue;
    const live = sh(`docker inspect ${cfg.name}-${svc}-1 --format '{{.HostConfig.Memory}}' 2>/dev/null`);
    // live ABOVE main = a hand hotfix while the compose fix card is pending (foli 2026-12-30: vite 768m OOM loop → 1536m, T-562): never recreate down
    if (live && Number(live) > Number(def.mem_limit) && Number(def.mem_limit) > 0) { warn.push(`LIMITS: ${cfg.name}-${svc}-1 runs a hand-raised ${Math.round(Number(live) / 2 ** 20)} MB > main's ${Math.round(Number(def.mem_limit) / 2 ** 20)} MB — do NOT recreate from main until the compose fix card ships`); continue; }
    if (live && Number(live) !== Number(def.mem_limit)) warn.push(`LIMITS NOT LIVE: ${cfg.name}-${svc}-1 memory ${Math.round(Number(live) / 2 ** 20)} MB, main's compose.yaml says ${Math.round(Number(def.mem_limit) / 2 ** 20)} MB → janitor: recreate that dev service from main's compose when no test runs (dev only, no volumes)`);
  }
} catch { /* compose unavailable */ }
// 6d. crash loop behind "Up": restart: unless-stopped hides it from the state checks above (foli 2026-12-30: dev vite OOM at a
// 768m cap, RestartCount 18 in 20 min, full CPU per start — found by the Chief, not by this check)
for (const line of (sh(`docker ps --format '{{.Names}}'`) || '').split('\n').filter(Boolean)) {
  const n = lately.recent[line] || 0;
  if (n >= LOOP) bad.push(`CRASH LOOP: ${line} restarted ${n}× in about ${WINDOW / 60e3} min — docker logs ${line} --tail 30 (OOM at a mem cap? see rules/factory.md 'limits live')`);
}
if (!sh(`getent hosts api.anthropic.com`)) bad.push('host cannot resolve api.anthropic.com (DNS down → every agent fails)');

// 7. foreman context size (latest main-session call)
const proj = path.join(os.homedir(), '.claude/projects', ROOT.replace(/[^A-Za-z0-9]/g, '-'));
try {
  const f = fs.readdirSync(proj).filter((x) => x.endsWith('.jsonl')).map((x) => ({ x, m: fs.statSync(path.join(proj, x)).mtimeMs })).sort((a, b) => b.m - a.m)[0];
  if (f && Date.now() - f.m < 30 * 60_000) {
    const tail = sh(`tail -c 400000 '${path.join(proj, f.x)}' | grep -o '"cache_read_input_tokens":[0-9]*' | tail -1`) || '';
    const ctx = Number(tail.split(':')[1] || 0);
    if (ctx > 200_000) warn.push(`foreman session ${f.x.slice(0, 8)} context ${Math.round(ctx / 1000)}k (> 200k: every call pays it)`);
  }
} catch { /* no transcripts */ }

if (!bad.length && !warn.length) console.log('✅ healthy');
for (const b of bad) console.log(`❌ ${b}`);
for (const w of warn) console.log(`⚠ ${w}`);
