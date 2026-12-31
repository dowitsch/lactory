// 🤝 Remote workers — pure logic (no fs, no network): who is online, who gets a job, what happens when a worker vanishes,
// and what is wrong with the pool. The HQ (lib/workers.mjs) owns the state and calls these; test/workers.test.mjs tests them.
//
// The contract that keeps factories safe: a remote step is never something to wait for. Every job carries a LEASE that only
// the worker's heartbeats renew. A worker that stops (Ctrl+C, lid closed, Wi-Fi gone, crash) stops renewing → the lease runs
// out → the job goes to another worker or comes back to the factory as `lost`, and the factory runs the step locally.

export const T = {
  heartbeatMs: 10_000,     // worker → HQ heartbeat
  onlineMs: 35_000,        // no heartbeat for this long = offline
  leaseMs: 45_000,         // a job's lease; renewed by the running worker's job heartbeats (~every 5 s)
  queueWaitMs: 20_000,     // a queued job no worker took within this → `nowork` (the factory runs it locally)
  submitterGoneMs: 90_000, // the factory stopped asking about its job (its make was killed) → cancel it on the worker
  maxAttempts: 2,          // a job whose worker vanished is tried on one other worker, then handed back
};

export const ACTIVE = ['queued', 'leased', 'running'];
export const DONE = ['passed', 'failed', 'infra', 'lost', 'nowork', 'cancelled'];

export const online = (w, now = Date.now()) => !!w && !w.revoked && now - (w.lastSeen || 0) < T.onlineMs;

/** Jobs a worker holds right now. */
export const holding = (w, jobs) => jobs.filter((j) => j.workerId === w.id && (j.status === 'leased' || j.status === 'running'));

/** Why a worker takes no job right now ('' = it can). Pure. */
export function unavailableReason(w, jobs, now = Date.now()) {
  if (!w) return 'unknown worker';
  if (w.revoked) return 'revoked';
  if (!online(w, now)) return 'offline';
  const i = w.info || {};
  if (i.paused) return 'paused on the worker';
  if (i.lend && i.lend.ci === false) return 'not lending CPU';
  if (i.blocked) return i.blocked; // the worker's own policy said no (on battery, in use, docker down …)
  if (holding(w, jobs).length >= slotsOf(w)) return 'all slots busy';
  return '';
}

/** Health score 0..1 from recent history: infra failures and lost jobs push a worker to the back of the line. Pure. */
export function health(workerId, history, now = Date.now()) {
  const recent = history.filter((j) => j.workerId === workerId && now - (j.endedAt || 0) < 3600_000);
  if (!recent.length) return 1;
  const bad = recent.filter((j) => j.status === 'infra' || j.status === 'lost').length;
  return Math.max(0, 1 - bad / Math.max(3, recent.length));
}

/** The best worker for a job, or null. Prefers healthy, idle, many-core workers; never one the job already lost. Pure. */
export function pick(job, workers, jobs, history = [], now = Date.now()) {
  const tried = new Set(job.tried || []);
  // every worker builds the images natively from the job's own tree, so any CPU architecture can take any job
  const ok = workers.filter((w) => !tried.has(w.id) && !unavailableReason(w, jobs, now));
  if (!ok.length) return null;
  const score = (w) => {
    const i = w.info || {};
    const cpus = Math.max(1, Number(i.cpus) || 1);
    const free = Math.max(0, 1 - (Number(i.load1) || 0) / cpus);
    const slotsFree = slotsOf(w) - holding(w, jobs).length;
    const warm = (w.warm || []).includes(`${job.factory}/${job.tree}`) ? 1.5 : 1; // caches of this tree already there
    return cpus * (0.3 + free) * slotsFree * warm * (0.2 + health(w.id, history, now));
  };
  return ok.sort((a, b) => score(b) - score(a))[0];
}

/**
 * One sweep over the active jobs: expire leases, requeue or give back, time out queued jobs, cancel orphans.
 * Returns the changes as [{ id, set: {…}, event }] — the caller applies them (so this stays pure and testable).
 */
export function sweep(jobs, workers, history = [], now = Date.now()) {
  const out = [];
  const byId = Object.fromEntries(workers.map((w) => [w.id, w]));
  for (const j of jobs) {
    if (!ACTIVE.includes(j.status)) continue;
    if (!j.probe && now - (j.submitterSeen || j.submittedAt) > T.submitterGoneMs) {
      out.push({ id: j.id, set: { status: 'cancelled', endedAt: now, error: 'the factory stopped waiting for it' }, event: 'cancelled (factory gone)' });
      continue;
    }
    if (j.status === 'queued') {
      if (now - (j.queuedAt || j.submittedAt) > (j.queueWaitMs || T.queueWaitMs)) out.push({ id: j.id, set: { status: 'nowork', endedAt: now, error: 'no worker took it in time' }, event: 'no worker free — factory runs it locally' });
      continue;
    }
    const w = byId[j.workerId];
    const gone = !w || !online(w, now) || w.revoked;
    if (now > (j.leaseUntil || 0) || gone) {
      const why = !w ? 'worker unknown' : w.revoked ? 'worker revoked' : !online(w, now) ? `worker ${w.name} went offline` : `lease expired on ${w.name}`;
      const tried = [...new Set([...(j.tried || []), j.workerId])];
      const another = (j.attempts || 1) < T.maxAttempts && pick({ ...j, tried }, workers, jobs.filter((x) => x.id !== j.id), history, now);
      if (another) out.push({ id: j.id, set: { status: 'queued', workerId: null, leaseUntil: 0, queuedAt: now, tried, lostOn: [...(j.lostOn || []), j.workerId] }, event: `${why} — requeued for another worker` });
      else out.push({ id: j.id, set: { status: 'lost', endedAt: now, tried, error: why, lostOn: [...(j.lostOn || []), j.workerId] }, event: `${why} — handed back to the factory` });
    }
  }
  return out;
}

/** What the factory's step runner should do for a job status. Pure. 'wait' | 'pass' | 'fail' | 'local'. */
export function verdict(status) {
  if (status === 'passed') return 'pass';
  if (status === 'failed') return 'fail';
  if (ACTIVE.includes(status)) return 'wait';
  return 'local'; // infra, lost, nowork, cancelled, unknown → never block: run it here
}

/** Classify a worker-side failure: a real test/lint failure (exit of the step) vs the worker's own trouble. Pure. */
export function classify({ phase, exitCode, error = '', tail = '' }) {
  if (phase && phase !== 'run') return 'infra'; // fetch / image / deps broke: not the code's fault
  if (exitCode === 0) return 'passed';
  const t = `${error}\n${tail}`;
  // the step itself says "not on this machine" (e.g. what it tests is unreachable from here): it prints `AF-DECLINE: <why>` and fails (make turns every failure into exit 2) → the factory runs it
  if (exitCode === 75 || /^AF-DECLINE:/m.test(t)) return 'nowork';
  if ([125, 126, 127, 137].includes(exitCode) || /Cannot connect to the Docker daemon|no space left on device|pull access denied|OCI runtime|Killed\b|out of memory/i.test(t)) return 'infra';
  return 'failed';
}

/** Per worker numbers for the UI and the Chief: jobs, outcomes, minutes of work done, step durations. Pure. */
export function stats(history, now = Date.now(), windowMs = 24 * 3600_000) {
  const out = {};
  for (const j of history) {
    if (!j.workerId || now - (j.endedAt || 0) > windowMs) continue;
    const s = (out[j.workerId] ||= { jobs: 0, passed: 0, failed: 0, infra: 0, lost: 0, busyMs: 0, steps: {} });
    s.jobs++;
    if (s[j.status] != null) s[j.status]++;
    if (j.startedAt && j.endedAt) s.busyMs += j.endedAt - j.startedAt;
    if (j.status === 'passed' || j.status === 'failed') {
      const k = j.step; const d = (j.endedAt - (j.startedAt || j.endedAt)) / 1000;
      (s.steps[k] ||= []).push(Math.round(d));
    }
  }
  for (const s of Object.values(out)) for (const k of Object.keys(s.steps)) { const a = s.steps[k].sort((x, y) => x - y); s.steps[k] = { n: a.length, p50: a[Math.floor(a.length / 2)], max: a.at(-1) }; }
  return out;
}

/**
 * What is wrong with the pool — the Chief's and the UI's problem list. Pure.
 * Each issue: { key (stable, for dedupe), worker, severity: 'bad'|'warn'|'info', kind, text, hint }.
 * `local` = { '<factory>/<step>': p50 seconds when run on the host } (from the factories' ci-pass events) for the speed check.
 */
export function diagnose({ workers, history, jobs = [], hqVersion = '', local = {}, now = Date.now() }) {
  const issues = [];
  const add = (w, severity, kind, text, hint) => issues.push({ key: `${w?.id || 'pool'}:${kind}`, worker: w?.id || null, name: w?.name || null, severity, kind, text, hint });
  const hour = (j) => now - (j.endedAt || 0) < 3600_000;
  for (const w of workers.filter((x) => !x.revoked)) {
    const i = w.info || {};
    const mine = history.filter((j) => j.workerId === w.id || (j.lostOn || []).includes(w.id));
    const lost = mine.filter((j) => hour(j) && (j.lostOn || []).includes(w.id)).length;
    const infra = mine.filter((j) => hour(j) && j.workerId === w.id && j.status === 'infra');
    if (!online(w, now)) {
      if (now - (w.lastSeen || 0) < 6 * 3600_000 && lost) add(w, 'warn', 'vanished', `${w.name} went offline ${Math.round((now - w.lastSeen) / 60000)} min ago and dropped ${lost} job(s) — factories ran them locally`, 'expected when the laptop sleeps; if it should be on, check the worker page on that machine');
      continue;
    }
    if (i.docker && i.docker.ok === false) add(w, 'bad', 'docker', `${w.name}: Docker is not usable (${i.docker.error || 'unknown'})`, 'start Docker / OrbStack on that machine');
    if (infra.length >= 2) {
      const last = infra.at(-1);
      add(w, 'bad', 'infra', `${w.name}: ${infra.length} infra failures in the last hour (last: ${last.phase || 'run'} — ${String(last.error || '').slice(0, 160)})`, 'ask it: node hq/workers.mjs diag ' + w.id);
    }
    if (lost >= 3) add(w, 'warn', 'flaky', `${w.name}: ${lost} jobs lost in the last hour while it was online most of the time — network or sleep flapping`, 'check its connection; consider slots=1');
    if (hqVersion && i.version && i.version !== hqVersion) add(w, 'info', 'version', `${w.name} runs worker ${String(i.version).slice(0, 8)}, HQ is at ${hqVersion.slice(0, 8)}`, i.autoUpdate ? 'it updates itself when idle' : 'enable auto-update on the worker page, or git pull there');
    const setup = mine.filter((j) => hour(j) && j.phases && ((j.phases.image || 0) + (j.phases.deps || 0)) > 300_000);
    if (setup.length >= 2) add(w, 'warn', 'cold', `${w.name}: setup (image + dependencies) took > 5 min in ${setup.length} jobs this hour — its caches are not being reused`, 'check the job logs (phase timings) and the worker\'s work dir');
    const st = stats(history, now, 6 * 3600_000)[w.id];
    for (const [k, v] of Object.entries(st?.steps || {})) {
      const base = local[`${(history.find((j) => j.workerId === w.id && j.step === k) || {}).factory}/${k}`];
      if (base && v.n >= 3 && v.p50 > base * 1.25 + 10) add(w, 'warn', `slow-${k}`, `${w.name}: ${k} p50 ${v.p50}s remote vs ${base}s on the host — lending makes this step slower`, 'more CPUs/slots on the worker, or leave this step local (factory CI_REMOTE)');
    }
  }
  const nowork = history.filter((j) => hour(j) && j.status === 'nowork' && !j.declined).length;
  const onlineCi = workers.filter((w) => online(w, now) && !unavailableReason(w, jobs, now));
  if (nowork >= 3 && workers.some((w) => online(w, now))) add(null, 'info', 'saturated', `${nowork} jobs found no free worker in the last hour (online + free now: ${onlineCi.length})`, 'more slots on a worker, or another worker');
  const order = { bad: 0, warn: 1, info: 2 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity]);
}

/** Pairing/worker tokens: random, prefixed so a leaked one is recognisable. */
export const TOKEN_RE = /^af[pw]_[A-Za-z0-9_-]{20,}$/;

/** A job spec from a factory, validated and normalised. Throws on garbage. Pure. */
export function normalizeSpec(b) {
  const id = (s, re, what) => { const v = String(s || ''); if (!re.test(v)) throw new Error(`${what}: invalid`); return v; };
  return {
    factory: id(b.factory, /^[a-z][a-z0-9-]{1,40}$/, 'factory'),
    tree: id(b.tree, /^[A-Za-z0-9._-]{1,80}$/, 'tree'),
    step: id(b.step, /^[a-z][a-z0-9-]{0,40}$/, 'step'),
    ref: id(b.ref, /^refs\/af-jobs\/[A-Za-z0-9_-]{4,64}$/, 'ref'),
    sha: id(b.sha, /^[0-9a-f]{40}$/, 'sha'),
    project: id(b.project || b.factory, /^[a-z0-9][a-z0-9_-]{0,40}$/, 'project'),
    prepare: (Array.isArray(b.prepare) ? b.prepare : []).slice(0, 5).map((p) => ({
      name: id(p.name, /^[a-z][a-z0-9-]{0,30}$/, 'prepare.name'),
      target: id(p.target, /^[a-z][a-z0-9-]{0,40}$/, 'prepare.target'),
      keyFiles: (Array.isArray(p.keyFiles) ? p.keyFiles : []).slice(0, 10).map((f) => id(f, /^[A-Za-z0-9._/-]{1,120}$/, 'keyFiles')).filter((f) => !f.includes('..')),
    })),
    env: Object.fromEntries(Object.entries(b.env || {}).filter(([k, v]) => /^[A-Z][A-Z0-9_]{0,40}$/.test(k) && String(v).length < 500).slice(0, 20).map(([k, v]) => [k, String(v)])),
    timeoutMin: Math.min(120, Math.max(1, Number(b.timeoutMin) || 45)),
  };
}

// ---------- 📈 capacity: how many jobs at once a worker takes — tuned by the HQ, bounded by the human ----------
// The human sets a CEILING on the worker page (maxSlots; default half its cores). Inside it the HQ ramps slots up while there
// is demand and the machine stays healthy, backs off at the first sign of trouble, and remembers the knee it found. The Chief
// sees every decision (capacity.jsonl) and can pin a value or start a load probe (`node hq/workers.mjs probe <w>`).
export const CAP = { holdMs: 5 * 60_000, stableMs: 30 * 60_000, kneeMemoryMs: 2 * 3600_000, loadHigh: 1.25, loadOk: 0.75, memLow: 12, memOk: 25, busyFrac: 0.5, degrade: 1.5, minJobsAtLevel: 2, kneeMinMs: 20_000 };

/** CPUs the jobs can really use: the machine's, or fewer when Docker runs in a VM with a CPU limit (Docker Desktop). Pure. */
export function effCpus(info = {}) {
  const c = Math.max(1, Number(info.cpus) || 1); const d = Number(info.docker?.cpus) || 0;
  return d ? Math.min(c, d) : c;
}

/** Slots the HQ schedules against: probe override > pin > auto value > what the worker reports. Pure. */
export function slotsOf(w) {
  const i = w?.info || {}; const c = w?.cap || {};
  const ceil = Math.max(1, Number(i.maxSlots) || Number(i.slots) || 1);
  if (i.slotsMode !== 'auto') return Math.max(1, Number(i.slots) || 1);
  const v = c.probeSlots || c.pin || c.slots || 1;
  return Math.max(1, Math.min(ceil, v));
}

const p50 = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const runMs = (j) => (j.phases && j.phases.run) || 0;

/**
 * One controller step for a worker in auto mode. Returns null (no change) or { slots, mode, why, evidence }. Pure.
 * samples: [{ ts, load1, memFreePct, holding }] from heartbeats/ticks · history: finished jobs (with `concurrent`, `phases.run`).
 */
export function capacityStep({ w, samples = [], history = [], now = Date.now(), baseline = {} }) {
  const i = w.info || {}; const c = w.cap || {};
  if (i.slotsMode !== 'auto' || c.pin || c.probeSlots) return null;
  const cpus = effCpus(i);
  const ceil = Math.max(1, Number(i.maxSlots) || 1);
  const slots = Math.max(1, Math.min(ceil, c.slots || 1));
  const since = c.changedAt || 0;
  const recent = samples.filter((s) => now - s.ts < 3 * 60_000);
  const window = samples.filter((s) => now - s.ts < 10 * 60_000);
  const load = recent.length ? recent.reduce((a, s) => a + (Number(s.load1) || 0), 0) / recent.length / cpus : 0;
  const mem = recent.length ? Math.min(...recent.map((s) => (s.memFreePct == null ? 100 : s.memFreePct))) : 100;
  const busy = window.length ? window.filter((s) => s.holding >= slots).length / window.length : 0;
  const mine = history.filter((j) => j.workerId === w.id && (j.endedAt || 0) > since);
  const bad = mine.filter((j) => j.status === 'infra' || (j.status === 'lost' && !/released|stopped|paused|battery|lending/.test(j.error || ''))).length;
  const done = mine.filter((j) => (j.status === 'passed' || j.status === 'failed') && runMs(j));
  const evidence = { slots, ceil, load: Math.round(load * 100) / 100, mem: Math.round(mem), busy: Math.round(busy * 100) / 100, jobs: done.length, bad };
  const down = (why) => (slots > 1 ? { slots: slots - 1, mode: 'backoff', why, evidence } : (c.mode !== 'backoff' ? { slots: 1, mode: 'backoff', why, evidence } : null));
  // 1) trouble → back off at once (no hold time)
  if (bad) return down(`${bad} infra/lost job(s) since the last change`);
  if (recent.length >= 3 && load > CAP.loadHigh) return down(`load ${evidence.load}/CPU > ${CAP.loadHigh}`);
  if (recent.length >= 3 && mem < CAP.memLow) return down(`free memory ${evidence.mem}% < ${CAP.memLow}%`);
  if (slots > ceil) return { slots: ceil, mode: 'backoff', why: `the human lowered the ceiling to ${ceil}`, evidence };
  if (now - since < CAP.holdMs) return null;
  // 2) slower per job at this level than one level below → the knee: step back and remember it
  const at = (k) => history.filter((j) => j.workerId === w.id && (j.concurrent || 1) === k && runMs(j) && (j.status === 'passed' || j.status === 'failed') && now - (j.endedAt || 0) < 6 * 3600_000);
  if (slots > 1) {
    const steps = [...new Set(at(slots).map((j) => j.step))];
    for (const st of steps) {
      const hi = at(slots).filter((j) => j.step === st).map(runMs); const lo = history.filter((j) => j.workerId === w.id && (j.concurrent || 1) < slots && j.step === st && runMs(j) && (j.status === 'passed' || j.status === 'failed')).map(runMs);
      // same rule as the probe: slower than below is fine while still clearly faster than the host (a job without a slot runs there)
      const host = (at(slots).find((j) => j.step === st && baseline[`${j.factory}/${st}`]) || {}).factory; const hostMs = host ? baseline[`${host}/${st}`] * 1000 : 0;
      // a step of a few seconds measures start-up noise, not capacity: lint-php 13 s vs 7 s cut the MacBook to 1 slot three times
      // while its load was 0.3/CPU, and the full suites then ran on the host (load 18, 2026-12-31)
      if (p50(lo) < CAP.kneeMinMs) continue;
      if (hi.length >= CAP.minJobsAtLevel && lo.length >= CAP.minJobsAtLevel && p50(hi) > p50(lo) * CAP.degrade && !(hostMs && p50(hi) < hostMs * 0.7)) {
        return { slots: slots - 1, mode: 'stable', knee: slots, why: `${st} p50 ${Math.round(p50(hi) / 1000)}s at ${slots} at once vs ${Math.round(p50(lo) / 1000)}s below — knee found`, evidence };
      }
    }
  }
  // 3) demand + headroom → one more slot (never past a knee found in the last 2 h)
  const kneeCap = c.knee && now - (c.kneeAt || 0) < CAP.kneeMemoryMs ? c.knee - 1 : ceil;
  if (slots < Math.min(ceil, kneeCap) && busy >= CAP.busyFrac && load < CAP.loadOk && mem > CAP.memOk && done.length >= CAP.minJobsAtLevel) {
    return { slots: slots + 1, mode: 'ramping', why: `busy ${Math.round(busy * 100)}% of the last 10 min at ${slots}, load ${evidence.load}/CPU, ${evidence.mem}% memory free, ${done.length} jobs clean`, evidence };
  }
  if (c.mode !== 'stable' && now - since > CAP.stableMs) return { slots, mode: 'stable', why: `held ${Math.round((now - since) / 60000)} min without trouble`, evidence };
  return null;
}

/**
 * Load probe verdict: levels = [{ k, runMs: [...], maxLoad (per CPU), minMem, failed }] measured with k jobs at once.
 * Recommended = the highest k that still adds throughput (≥ 10 % more jobs per minute) without p50 > 1.6× level 1,
 * without failures and without overload. A slowdown past 1.6× is still accepted while p50 < 0.7× the host's time for
 * the step (hostMs), because a job that finds no free slot falls back to the host. Pure.
 */
export function probeVerdict(levels, hostMs = 0) {
  let best = null; let prevTput = 0; const out = [];
  const base = levels[0] ? p50(levels[0].runMs) : 0;
  for (const l of levels) {
    const med = p50(l.runMs); const tput = med ? (l.k / med) * 60_000 : 0;
    let stop = '';
    if (l.failed) stop = `${l.failed} job(s) failed or infra`;
    // same sha passed alone but fails with k at once = a timing-sensitive test (e.g. a 5 s vitest timeout) — more slots would make the factory's CI red
    else if (l.testFailed && levels[0] && !levels[0].testFailed) stop = `${l.testFailed} test run(s) failed only with ${l.k} at once`;
    else if (l.maxLoad > 1.5) stop = `load ${l.maxLoad.toFixed(2)}/CPU`;
    else if (l.minMem != null && l.minMem < 10) stop = `memory ${l.minMem}% free`;
    // slower than alone is fine while it is still clearly faster than the host — a job without a slot here runs on the host instead
    else if (base && med > base * 1.6 && !(hostMs && med < hostMs * 0.7)) stop = `p50 ${Math.round(med / 1000)}s vs ${Math.round(base / 1000)}s alone${hostMs ? ` (host ${Math.round(hostMs / 1000)}s)` : ''}`;
    else if (prevTput && tput < prevTput * 1.1) stop = `throughput +${Math.round((tput / prevTput - 1) * 100)}% only`;
    out.push({ k: l.k, p50s: Math.round(med / 1000), perMin: Math.round(tput * 100) / 100, maxLoad: l.maxLoad, minMem: l.minMem, stop: stop || null });
    if (stop) break;
    best = l.k; prevTput = tput;
  }
  return { recommended: best || 1, levels: out };
}

/** probeVerdict per step (levels carry `step`): recommended = the lowest of the steps' recommendations, so no step gets slower than allowed. Pure. */
export function probeVerdictSteps(levels, hostMs = {}) {
  const by = {}; for (const l of levels) (by[l.step || '*'] ||= []).push(l);
  const per = Object.entries(by).map(([step, ls]) => ({ step, ...probeVerdict(ls, hostMs[step] || 0) }));
  if (!per.length) return { recommended: 1, levels: [] };
  return { recommended: Math.min(...per.map((p) => p.recommended)), levels: per.flatMap((p) => p.levels.map((l) => ({ ...l, step: p.step === '*' ? null : p.step }))).sort((a, b) => a.k - b.k) };
}

/** Remote share per factory: steps done on workers vs steps that ran locally (and why). Pure. */
export function offload(history, local, now = Date.now(), windowMs = 24 * 3600_000) {
  const out = {};
  for (const j of history) if (now - (j.endedAt || 0) < windowMs && (j.status === 'passed' || j.status === 'failed') && !j.probe) { const f = (out[j.factory] ||= { remote: 0, local: 0, reasons: {} }); f.remote++; }
  for (const l of local) if (now - l.ts < windowMs) { const f = (out[l.factory] ||= { remote: 0, local: 0, reasons: {} }); f.local++; const r = String(l.reason || '?').replace(/\(.*\)|on \S+|: .*/g, '').trim().slice(0, 40); f.reasons[r] = (f.reasons[r] || 0) + 1; }
  for (const f of Object.values(out)) f.share = f.remote + f.local ? Math.round((f.remote / (f.remote + f.local)) * 100) : 0;
  return out;
}
