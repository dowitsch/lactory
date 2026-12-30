// 🤝 Remote workers — the HQ side. Other machines (a laptop, a desktop) run `./lactory worker`, pair with a one-time key and
// then PULL work over HTTPS: they long-poll for CI steps, fetch the code with git from the HQ, run the step in Docker and
// stream the log back. Nothing ever connects INTO a worker, so it works from anywhere and a sleeping laptop is harmless.
//
// State (AF_HOME/workers/):
//   workers.json        paired workers (token hashes only), their last heartbeat info, settings
//   pairing.json        open one-time pairing keys (hashed, 30 min)
//   jobs.jsonl          finished jobs (history: status, phases, timings) · jobs/<id>.log = full log
//   messages.jsonl      the channel between HQ/Chief/human and each worker (+ the worker's own agent)
//   patches/<id>.patch  code fixes a worker's agent proposed (the Chief reviews them into the repo)
//   git/<slug>.git      bare repo per factory: the factories push job snapshots here, workers fetch them
//   submit.key          shared secret of the factories on this host (only they may queue jobs)
//   status.json         summary + open issues for the Chief's wake message and factory consoles
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { AF_HOME } from './registry.mjs';
import { T, ACTIVE, online, unavailableReason, pick, sweep, verdict, classify, stats, diagnose, holding, normalizeSpec, TOKEN_RE, slotsOf, capacityStep, probeVerdict, probeVerdictSteps, effCpus, offload } from './workers-logic.mjs';

export const DIR = path.join(AF_HOME, 'workers');
const F = {
  workers: path.join(DIR, 'workers.json'), pairing: path.join(DIR, 'pairing.json'), history: path.join(DIR, 'jobs.jsonl'),
  logs: path.join(DIR, 'jobs'), msgs: path.join(DIR, 'messages.jsonl'), patches: path.join(DIR, 'patches'), git: path.join(DIR, 'git'),
  submitKey: path.join(DIR, 'submit.key'), status: path.join(DIR, 'status.json'), cfg: path.join(DIR, 'config.json'),
  capacity: path.join(DIR, 'capacity.jsonl'), probes: path.join(DIR, 'probes.jsonl'), local: path.join(DIR, 'local.jsonl'),
};
export const FILES = F;
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const rnd = (n = 24) => crypto.randomBytes(n).toString('base64url');
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
function writeJSON(f, v, mode) { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = `${f}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(v, null, 2) + '\n', mode ? { mode } : undefined); fs.renameSync(t, f); }
const readLines = (f, max = 2000) => { try { return fs.readFileSync(f, 'utf8').trim().split('\n').slice(-max).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
const git = (args, cwd) => new Promise((resolve) => execFile('git', args, { cwd, timeout: 30_000 }, (e, out) => resolve(e ? null : String(out).trim())));

export const cfg = () => ({ wakeChief: true, wakeEveryMin: 60, ...readJSON(F.cfg, {}) });

/** The factories' shared secret (created on first use, mode 600). */
export function submitKey() {
  try { return fs.readFileSync(F.submitKey, 'utf8').trim(); } catch {}
  fs.mkdirSync(DIR, { recursive: true });
  const k = rnd(32); fs.writeFileSync(F.submitKey, k + '\n', { mode: 0o600 }); return k;
}

/** Local p50 seconds per factory/step from the factories' ci-pass events (remote steps are marked "@worker" and skipped). */
export function localBaseline(projects) {
  const out = {};
  for (const p of projects) {
    const team = p.team || (p.home ? path.join(p.home, 'app') : null); if (!team) continue;
    const f = path.join(team, 'factory/state/events.jsonl');
    let lines = []; try { const st = fs.statSync(f); const fd = fs.openSync(f, 'r'); const len = Math.min(st.size, 3_000_000); const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, st.size - len); fs.closeSync(fd); lines = b.toString('utf8').split('\n'); } catch { continue; }
    const per = {};
    for (const l of lines) {
      if (!l.includes('ci-pass')) continue;
      for (const m of l.matchAll(/\b([a-z][a-z0-9-]*)=(\d+)s(?![\w@(]*@)/g)) if (m[1] !== 'total') (per[m[1]] ||= []).push(Number(m[2]));
    }
    for (const [k, a] of Object.entries(per)) { const s = a.slice(-30).sort((x, y) => x - y); out[`${p.slug}/${k}`] = s[Math.floor(s.length / 2)]; }
  }
  return out;
}

export function createWorkers({ repo, projects = () => [], log = () => {}, wake = () => {}, inbox = () => {} } = {}) {
  fs.mkdirSync(F.logs, { recursive: true });
  const W = {
    workers: readJSON(F.workers, { workers: [] }).workers,
    jobs: [],                                  // active (queued/leased/running) — in memory; an HQ restart hands them back (factories run them locally)
    history: readLines(F.history, 3000),
    waiters: [],                               // long-polling workers: { w, resolve, timer }
    hqVersion: '', baseline: {}, issues: [], seenIssues: {}, lastWake: 0, dirty: false,
    samples: {},                               // worker id → [{ ts, load1, memFreePct, holding }] (last ~40 min)
    capLog: readLines(F.capacity, 500), probes: readLines(F.probes, 50), local: readLines(F.local, 5000).filter((l) => Date.now() - l.ts < 24 * 3600_000), probing: null,
  };
  const save = () => { writeJSON(F.workers, { workers: W.workers }, 0o600); W.dirty = false; };
  const byId = (id) => W.workers.find((w) => w.id === id);
  const job = (id) => W.jobs.find((j) => j.id === id);
  const event = (j, text) => { j.events = [...(j.events || []), { ts: Date.now(), text }].slice(-30); };
  const appendLog = (j, text) => { try { fs.appendFileSync(path.join(F.logs, `${j.id}.log`), text); } catch {} };
  const refresh = async () => { W.hqVersion = (await git(['rev-parse', 'main'], repo)) || (await git(['rev-parse', 'HEAD'], repo)) || ''; };
  refresh(); setInterval(refresh, 60_000).unref();
  const rebase = () => { try { W.baseline = localBaseline(projects()); } catch {} };
  rebase(); setInterval(rebase, 10 * 60_000).unref();

  // ---------- pairing + auth ----------
  W.pairNew = (name = '') => {
    const code = `afp_${rnd(18)}`;
    const db = readJSON(F.pairing, { keys: [] });
    db.keys = db.keys.filter((k) => k.expires > Date.now());
    db.keys.push({ hash: sha256(code), name: String(name).slice(0, 40), expires: Date.now() + 30 * 60_000 });
    writeJSON(F.pairing, db, 0o600);
    log(`🤝 pairing key created${name ? ` for "${name}"` : ''} (valid 30 min)`);
    return { code, expires: Date.now() + 30 * 60_000 };
  };
  W.pairUse = (code, info = {}) => {
    if (!TOKEN_RE.test(String(code))) throw new Error('not a pairing key');
    const db = readJSON(F.pairing, { keys: [] });
    const k = db.keys.find((x) => x.hash === sha256(code) && x.expires > Date.now());
    if (!k) throw new Error('pairing key unknown or expired — create a new one in the HQ (Workers → ＋ Add worker)');
    db.keys = db.keys.filter((x) => x !== k); writeJSON(F.pairing, db, 0o600);
    const token = `afw_${rnd(32)}`;
    const name = String(info.name || k.name || String(info.hostname || '').replace(/\.local$/, '') || 'worker').replace(/[^\w .@-]/g, '').slice(0, 40) || 'worker';
    const w = { id: `w-${rnd(4).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`, name, tokenHash: sha256(token), createdAt: Date.now(), lastSeen: Date.now(), info: sanitizeInfo(info), warm: [], connects: [Date.now()] };
    W.workers.push(w); save();
    log(`🤝 worker paired: ${name} (${w.info.os || '?'} ${w.info.arch || ''}, ${w.info.cpus || '?'} CPUs)`);
    W.post({ worker: w.id, from: 'hq', text: `Welcome ${name} — paired with this HQ. You get CI steps when you are lending CPU.` });
    return { workerId: w.id, name, token };
  };
  W.auth = (token) => { if (!TOKEN_RE.test(String(token || ''))) return null; const h = sha256(token); return W.workers.find((w) => w.tokenHash === h && !w.revoked) || null; };
  W.revoke = (id) => { const w = byId(id); if (!w) throw new Error('no such worker'); w.revoked = Date.now(); save(); log(`🚫 worker ${w.name} revoked`); W.tick(); return true; };
  W.forget = (id) => { const w = byId(id); if (!w) throw new Error('no such worker'); if (!w.revoked) throw new Error('revoke it first'); W.workers = W.workers.filter((x) => x !== w); save(); return true; };

  // ---------- heartbeat + long poll ----------
  W.heartbeat = (w, body = {}) => {
    const wasOnline = online(w, Date.now());
    w.lastSeen = Date.now();
    w.info = sanitizeInfo(body.info || w.info);
    if (!wasOnline) { w.connects = [...(w.connects || []), Date.now()].slice(-20); log(`🟢 worker ${w.name} online (${w.info.cpus || '?'} CPUs${w.info.blocked ? ` · not taking work: ${w.info.blocked}` : ''})`); }
    W.dirty = true;
    if (!w.cap) w.cap = { slots: 1, mode: 'ramping', changedAt: Date.now() };
    if (w.wantSettings && Object.entries(w.wantSettings.policy || {}).every(([k, v]) => w.info.policy?.[k] === v)) { log(`⚙ ${w.name} applied ${JSON.stringify(w.wantSettings.policy)}`); w.wantSettings = null; save(); }
    (W.samples[w.id] ||= []).push({ ts: Date.now(), load1: w.info.load1, memFreePct: w.info.memFreePct, holding: holding(w, W.jobs).length });
    W.samples[w.id] = W.samples[w.id].filter((x) => Date.now() - x.ts < 40 * 60_000);
    const running = new Set((body.running || []).map((r) => r.id));
    const cancel = [];
    for (const r of body.running || []) {
      const j = job(r.id);
      if (!j || j.workerId !== w.id || !ACTIVE.includes(j.status)) { cancel.push(r.id); continue; }
      j.leaseUntil = Date.now() + T.leaseMs;
    }
    // jobs the HQ thinks this worker holds but the worker no longer knows (it restarted) → hand back now, don't wait for the lease
    for (const j of holding(w, W.jobs)) if (!running.has(j.id) && Date.now() - (j.leasedAt || 0) > 15_000) W.release(w, j.id, 'the worker no longer has it (restarted?)');
    if (body.bye) { w.lastSeen = Date.now() - T.onlineMs; log(`⚪ worker ${w.name} signed off`); save(); return { ok: true }; }
    W.dispatch();
    const since = Number(body.msgSince) || 0;
    return { ok: true, workerId: w.id, name: w.name, cancel, hqVersion: W.hqVersion, settings: w.wantSettings || null, slots: slotsOf(w), capMode: w.cap?.probeSlots ? 'probe' : w.cap?.pin ? 'pinned' : w.cap?.mode, messages: W.messages(w.id, since).filter((m) => m.from !== 'worker' && m.from !== 'worker-agent'),
      issues: W.issues.filter((i) => i.worker === w.id), timing: T };
  };
  /** Long poll: resolves with a job, or null after waitMs. */
  W.next = (w, waitMs = 25_000) => new Promise((resolve) => {
    W.waiters = W.waiters.filter((x) => x.w.id !== w.id || (x.resolve(null), clearTimeout(x.timer), false));
    const entry = { w, resolve, timer: setTimeout(() => { W.waiters = W.waiters.filter((x) => x !== entry); resolve(null); }, waitMs) };
    W.waiters.push(entry);
    W.dispatch();
  });
  W.dispatch = () => {
    for (const j of W.jobs.filter((x) => x.status === 'queued').sort((a, b) => a.queuedAt - b.queuedAt)) {
      const free = W.waiters.map((x) => x.w);
      const w = pick(j, free, W.jobs, W.history);
      if (!w) continue;
      const entry = W.waiters.find((x) => x.w.id === w.id);
      W.waiters = W.waiters.filter((x) => x !== entry); clearTimeout(entry.timer);
      j.concurrent = holding(w, W.jobs).length + 1;
      Object.assign(j, { status: 'leased', workerId: w.id, workerName: w.name, leasedAt: Date.now(), leaseUntil: Date.now() + T.leaseMs, attempts: (j.attempts || 0) + 1 });
      event(j, `leased to ${w.name}`);
      appendLog(j, `\n── ${new Date().toISOString()} leased to ${w.name} (attempt ${j.attempts}) ──\n`);
      entry.resolve(W.payload(j));
    }
  };
  W.payload = (j) => ({ id: j.id, factory: j.factory, project: j.project, tree: j.tree, step: j.step, ref: j.ref, sha: j.sha, prepare: j.prepare, env: j.env, timeoutMin: j.timeoutMin, git: `/worker/git/${j.factory}.git` });

  // ---------- job lifecycle ----------
  W.submit = (spec) => {
    const s = normalizeSpec(spec);
    const id = s.ref.split('/').pop();
    if (job(id)) throw new Error('job exists');
    // config.json refuse: { "<factory>": ["test"] } — one switch for every tree of a factory: the step runs locally again at once,
    // also from branches whose Makefile still lists it in CI_REMOTE (foli 2026-12-30: false reds from a step a worker could not run)
    if ((cfg().refuse?.[s.factory] || []).includes(s.step)) throw new Error(`${s.factory}/${s.step} is refused by the Chief — run it locally`);
    const j = { id, ...s, status: 'queued', submittedAt: Date.now(), queuedAt: Date.now(), submitterSeen: Date.now(), attempts: 0, tail: [], logBytes: 0 };
    W.jobs.push(j); event(j, 'queued');
    const avail = W.workers.filter((w) => !unavailableReason(w, W.jobs)).length;
    W.dispatch();
    return { id, status: j.status, workersFree: avail };
  };
  W.status = (id, { offset = 0, submitter = false } = {}) => {
    const j = job(id) || W.history.find((x) => x.id === id);
    if (!j) return null;
    if (submitter && ACTIVE.includes(j.status)) j.submitterSeen = Date.now();
    let text = '';
    try { const fd = fs.openSync(path.join(F.logs, `${id}.log`), 'r'); const st = fs.fstatSync(fd); const len = Math.min(256 * 1024, Math.max(0, st.size - offset)); const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, offset); fs.closeSync(fd); text = b.toString('utf8'); offset += len; } catch {}
    return { id, status: j.status, verdict: verdict(j.status), worker: j.workerName || null, phase: j.phase || null, exitCode: j.exitCode ?? null, error: j.error || null, events: j.events || [], log: text, offset, durationMs: j.startedAt && j.endedAt ? j.endedAt - j.startedAt : null };
  };
  W.cancel = (id, why = 'cancelled') => { const j = job(id); if (!j) return false; W.finish(j, { status: 'cancelled', error: why }); return true; };
  /** A worker reports progress for a job it holds. Returns { cancel: true } when it should stop. */
  W.jobEvent = (w, id, ev = {}) => {
    const j = job(id);
    if (!j || j.workerId !== w.id || !ACTIVE.includes(j.status)) return { cancel: true };
    j.leaseUntil = Date.now() + T.leaseMs; w.lastSeen = Date.now();
    if (ev.type === 'phase') {
      const now = Date.now();
      if (j.phase && j.phaseAt) j.phases = { ...(j.phases || {}), [j.phase]: now - j.phaseAt };
      j.phase = String(ev.phase || '').slice(0, 20); j.phaseAt = now;
      if (j.status === 'leased') { j.status = 'running'; j.startedAt = now; }
      event(j, `${w.name}: ${j.phase}${ev.note ? ` — ${String(ev.note).slice(0, 200)}` : ''}`);
      appendLog(j, `── ${j.phase}${ev.note ? `: ${ev.note}` : ''} ──\n`);
    }
    if (ev.type === 'log' && ev.text) {
      const t = String(ev.text).slice(0, 512 * 1024);
      appendLog(j, t); j.logBytes += t.length;
      j.tail = [...j.tail, ...t.split('\n').filter(Boolean)].slice(-40);
    }
    if (ev.type === 'done') {
      const now = Date.now();
      if (j.phase && j.phaseAt) j.phases = { ...(j.phases || {}), [j.phase]: now - j.phaseAt };
      const status = classify({ phase: j.phase, exitCode: Number(ev.exitCode), error: ev.error || '', tail: j.tail.join('\n') });
      if (status === 'passed' || status === 'failed') { const key = `${j.factory}/${j.tree}`; w.warm = [key, ...(w.warm || []).filter((x) => x !== key)].slice(0, 20); }
      appendLog(j, `\n── ${status} (exit ${ev.exitCode}) on ${w.name} after ${Math.round((now - (j.startedAt || now)) / 1000)}s${ev.error ? ` — ${ev.error}` : ''} ──\n`);
      if (status === 'infra') {
        // the worker's own trouble: another worker may still make it, else the factory runs it here
        const tried = [...new Set([...(j.tried || []), w.id])];
        const another = (j.attempts || 1) < T.maxAttempts && pick({ ...j, tried }, W.workers, W.jobs.filter((x) => x.id !== j.id), W.history);
        if (another) { W.record(j, { status: 'infra', exitCode: Number(ev.exitCode), error: String(ev.error || '').slice(0, 500), endedAt: now }); Object.assign(j, { status: 'queued', workerId: null, queuedAt: now, tried, phase: null, phases: {} }); event(j, `infra failure on ${w.name} — requeued`); W.dispatch(); }
        else W.finish(j, { status: 'infra', exitCode: Number(ev.exitCode), error: String(ev.error || '').slice(0, 500) });
      } else if (status === 'nowork') {
        // the step said "not on this machine" (exit 75): the last line it printed says why; the factory runs it itself
        const lines = j.tail.join('\n').split('\n').map((l) => l.trim()).filter(Boolean); const why = ((lines.findLast((l) => l.startsWith('AF-DECLINE:')) || lines.pop() || 'not runnable here').replace(/^AF-DECLINE:\s*/, '')).slice(0, 300);
        W.finish(j, { status: 'nowork', exitCode: Number(ev.exitCode), error: `step on ${w.name}: ${why}`, declined: true });
      } else W.finish(j, { status, exitCode: Number(ev.exitCode), error: ev.error ? String(ev.error).slice(0, 500) : null });
    }
    if (ev.type === 'release') W.release(w, id, String(ev.reason || 'released by the worker').slice(0, 200));
    return { ok: true };
  };
  /** The worker gives a job back (paused, unplugged, shutting down): requeue it NOW instead of waiting for the lease. */
  W.release = (w, id, why) => {
    const j = job(id); if (!j || j.workerId !== w.id) return;
    const tried = [...new Set([...(j.tried || []), w.id])];
    const others = W.workers.filter((x) => x.id !== w.id);
    const another = (j.attempts || 1) < T.maxAttempts && pick({ ...j, tried }, others, W.jobs.filter((x) => x.id !== j.id), W.history);
    appendLog(j, `\n── released by ${w.name}: ${why} ──\n`);
    if (another) { W.record(j, { status: 'lost', error: `released: ${why}`, lostOn: [...(j.lostOn || []), w.id] }); Object.assign(j, { status: 'queued', workerId: null, queuedAt: Date.now(), tried, lostOn: [...(j.lostOn || []), w.id] }); event(j, `${w.name} released it (${why}) — requeued`); W.dispatch(); }
    else W.finish(j, { status: 'lost', error: `${w.name} released it: ${why}`, tried, lostOn: [...(j.lostOn || []), w.id] });
  };
  /** One finished attempt into the history (also for attempts that are retried elsewhere). */
  W.record = (j, set) => {
    if (j.phase && j.phaseAt && !(j.phases || {})[j.phase]) j.phases = { ...(j.phases || {}), [j.phase]: Date.now() - j.phaseAt }; // the phase it ended in
    const h = { id: j.id, factory: j.factory, tree: j.tree, step: j.step, workerId: j.workerId, workerName: j.workerName, attempts: j.attempts, submittedAt: j.submittedAt, startedAt: j.startedAt, phases: j.phases, lostOn: j.lostOn, phase: j.phase, concurrent: j.concurrent, probe: j.probe || undefined, ...set, endedAt: set.endedAt || Date.now() };
    W.history.push(h); W.history = W.history.slice(-3000);
    try { fs.appendFileSync(F.history, JSON.stringify(h) + '\n'); } catch {}
    return h;
  };
  W.finish = (j, set) => {
    Object.assign(j, set, { endedAt: Date.now() });
    event(j, set.status + (set.error ? ` — ${set.error}` : ''));
    W.record(j, set);
    // keep it findable for the submitter for a while (status polls after the end), then drop it from memory
    setTimeout(() => { W.jobs = W.jobs.filter((x) => x !== j); }, 10 * 60_000).unref?.();
    const bare = path.join(F.git, `${j.factory}.git`);
    if (fs.existsSync(bare)) git(['update-ref', '-d', j.ref], bare);
  };

  // ---------- messages (HQ / Chief / human ⇄ worker + its agent) ----------
  W.post = ({ worker, from, text, kind = 'chat', data = null, replyTo = null }) => {
    const m = { id: `m-${Date.now().toString(36)}${rnd(3)}`, ts: Date.now(), worker, from, kind, text: String(text || '').slice(0, 20_000), data, replyTo };
    if (kind === 'patch' && data?.diff) {
      fs.mkdirSync(F.patches, { recursive: true });
      const f = path.join(F.patches, `${m.id}.patch`);
      fs.writeFileSync(f, String(data.diff).slice(0, 2_000_000));
      m.data = { ...data, diff: undefined, file: f, lines: String(data.diff).split('\n').length };
    }
    fs.mkdirSync(DIR, { recursive: true });
    fs.appendFileSync(F.msgs, JSON.stringify(m) + '\n');
    if (from === 'worker' || from === 'worker-agent') {
      const w = byId(worker);
      inbox({ ts: new Date().toISOString(), project: 'workers', from: `${from}:${w?.name || worker}`, text: `${kind === 'patch' ? `PATCH proposed (${m.data.lines} lines) → ${m.data.file} — ` : kind === 'diag-result' ? 'DIAG RESULT — ' : ''}${m.text}`.slice(0, 4000) });
      log(`💬 ${w?.name || worker}${from === 'worker-agent' ? ' (agent)' : ''}: ${m.text.split('\n')[0].slice(0, 140)}`);
    }
    return m;
  };
  W.messages = (worker, since = 0, limit = 200) => readLines(F.msgs, 5000).filter((m) => (!worker || m.worker === worker) && m.ts > since).slice(-limit);

  // ---------- the loop: leases, queue timeouts, issues ----------
  W.tick = () => {
    const now = Date.now();
    for (const c of sweep(W.jobs, W.workers, W.history, now)) {
      const j = job(c.id); if (!j) continue;
      if (c.set.status === 'queued') { W.record(j, { status: 'lost', error: c.event, endedAt: now, lostOn: c.set.lostOn }); Object.assign(j, c.set); event(j, c.event); appendLog(j, `\n── ${c.event} ──\n`); }
      else { appendLog(j, `\n── ${c.event} ──\n`); W.finish(j, c.set); }
      if (/offline|expired/.test(c.event)) log(`⚠ job ${j.factory}/${j.tree} ${j.step}: ${c.event}`);
    }
    W.dispatch();
    W.issues = diagnose({ workers: W.workers, history: W.history, jobs: W.jobs, hqVersion: W.hqVersion, local: W.baseline, now });
    for (const i of W.issues) {
      if (W.seenIssues[i.key] && now - W.seenIssues[i.key] < 6 * 3600_000) continue;
      W.seenIssues[i.key] = now;
      if (i.severity !== 'info') log(`${i.severity === 'bad' ? '🔴' : '🟡'} worker issue: ${i.text}`);
      const c = cfg();
      if (i.severity === 'bad' && c.wakeChief && now - W.lastWake > c.wakeEveryMin * 60_000) {
        W.lastWake = now;
        wake(`WORKER ISSUE (the HQ found it): ${i.text}\nHint: ${i.hint}\nInvestigate with node hq/workers.mjs status | issues | jobs --worker ${i.worker} | log <job> | diag ${i.worker}, talk to the worker (node hq/workers.mjs tell ${i.worker} "…" — its own agent answers if enabled), fix the cause in the repo if it is ours (lib/workers*.mjs, worker/, kit/factory/bin/remote-run.mjs, kit/Makefile worker mode) and log what you did.`);
      }
    }
    if (now - (W.lastCap || 0) >= 60_000) { W.lastCap = now; W.capacityTick(now); }
    if (W.dirty) save();
    try { writeJSON(F.status, W.brief()); } catch {}
  };

  // ---------- 📈 capacity: the HQ tunes how many jobs at once each worker takes (inside the human's ceiling) ----------
  W.capLogAdd = (w, entry) => {
    const e = { ts: Date.now(), worker: w.id, name: w.name, ...entry };
    W.capLog.push(e); W.capLog = W.capLog.slice(-500);
    try { fs.appendFileSync(F.capacity, JSON.stringify(e) + '\n'); } catch {}
    log(`📈 ${w.name}: ${entry.from ?? '?'} → ${entry.to} at once (${entry.mode}${entry.by && entry.by !== 'hq' ? `, by ${entry.by}` : ''}) — ${entry.why}`);
  };
  W.capacityTick = (now = Date.now()) => {
    for (const w of W.workers) {
      if (!online(w, now) || w.info?.slotsMode !== 'auto' || W.probing?.worker === w.id) continue;
      if (!w.cap) w.cap = { slots: 1, mode: 'ramping', changedAt: now };
      const st = capacityStep({ w, samples: W.samples[w.id] || [], history: W.history, now, baseline: W.baseline || {} });
      if (!st) continue;
      const from = w.cap.slots;
      w.cap = { ...w.cap, slots: st.slots, mode: st.mode, changedAt: now, ...(st.knee ? { knee: st.knee, kneeAt: now } : {}) };
      W.capLogAdd(w, { from, to: st.slots, mode: st.mode, why: st.why, evidence: st.evidence, by: 'hq' });
      save();
    }
  };
  /** The human (HQ UI only — never the Chief): change a lending rule on the worker; it applies it at its next heartbeat and saves it there. */
  W.setSettings = (id, { onlyOnPower } = {}) => {
    const w = byId(id); if (!w) throw new Error('no such worker');
    const policy = {}; if (onlyOnPower != null) policy.onlyOnPower = !!onlyOnPower;
    if (!Object.keys(policy).length) throw new Error('nothing to change');
    w.wantSettings = { policy, ts: Date.now() };
    log(`⚙ ${w.name}: human set ${JSON.stringify(policy)} — applied at its next heartbeat`);
    save();
    return { ok: true, pending: w.wantSettings };
  };
  /** The Chief or the human: pin N jobs at once (≤ the worker's ceiling), or hand it back to the HQ's auto tuning. */
  W.setCapacity = (id, { pin = null, by = 'human', why = '' } = {}) => {
    const w = byId(id); if (!w) throw new Error('no such worker');
    const ceil = Math.max(1, Number(w.info?.maxSlots) || 1);
    if (pin != null && (!Number.isInteger(Number(pin)) || Number(pin) < 1)) throw new Error('pin: a whole number ≥ 1');
    if (pin != null && Number(pin) > ceil) throw new Error(`the human allows at most ${ceil} at once on ${w.name} (worker page → ceiling)`);
    const from = slotsOf(w);
    w.cap = { ...(w.cap || {}), pin: pin == null ? null : Number(pin), pinBy: pin == null ? null : by, ...(pin == null ? { slots: from, changedAt: Date.now(), mode: 'ramping' } : {}) };
    W.capLogAdd(w, { from, to: slotsOf(w), mode: pin == null ? 'auto' : 'pinned', why: why || (pin == null ? 'back to auto tuning' : `pinned to ${pin}`), by });
    save(); W.dispatch();
    return { slots: slotsOf(w), pin: w.cap.pin };
  };

  // ---------- 🔬 load probe: real CI steps of a factory at 1, 2, 3 … at once on one worker → where is the knee? ----------
  W.probe = async (id, { factory, steps = ['types', 'test-js'], max = 0, by = 'human' } = {}) => {
    if (W.probing) throw new Error(`a probe is already running (${W.probing.id} on ${W.probing.name})`);
    const w = byId(id);
    if (!w || !online(w)) throw new Error('worker offline');
    if (w.info?.slotsMode !== 'auto') throw new Error(`${w.name} is in fixed mode (the human set "jobs at the same time" on the worker page) — a probe needs auto`);
    const p = projects().find((x) => x.slug === factory) || projects().find((x) => x.kind !== 'linked');
    if (!p) throw new Error('no factory to take the steps from');
    const team = p.team || (p.home ? path.join(p.home, 'app') : null);
    const sha = await git(['rev-parse', 'main'], team);
    if (!sha) throw new Error(`cannot read main of ${p.slug} (${team})`);
    const ceil = Math.max(1, Number(w.info.maxSlots) || 1);
    const levels = [1, 2, 3, 4, 6, 8, 12].filter((k) => k <= Math.min(ceil, Number(max) || ceil));
    const bare = path.join(F.git, `${p.slug}.git`);
    if (!fs.existsSync(path.join(bare, 'HEAD'))) { fs.mkdirSync(bare, { recursive: true }); await git(['init', '-q', '--bare', bare]); }
    await git(['push', '-q', '--no-verify', bare, '+refs/heads/main:refs/heads/main'], team);
    const ls = ((await git(['ls-files', 'docker/php'], team)) || '').split('\n').filter(Boolean).slice(0, 10);
    const prepare = [{ name: 'image', target: 'worker-image', keyFiles: ls }, { name: 'deps', target: 'worker-deps', keyFiles: ['composer.lock', 'package-lock.json'].filter((f) => fs.existsSync(path.join(team, f))) }];
    const pr = { id: `pr-${Date.now().toString(36)}`, worker: w.id, name: w.name, factory: p.slug, steps, sha, by, startedAt: Date.now(), status: 'running', levels: [], log: [] };
    W.probing = pr;
    const say = (t) => { pr.log.push({ ts: Date.now(), text: t }); log(`🔬 probe ${w.name}: ${t}`); };
    say(`start — ${p.slug}@${sha.slice(0, 8)} steps ${steps.join(', ')} · levels ${levels.join(', ')} (ceiling ${ceil})`);
    const pass = async (k, warm, si = 0) => {
      w.cap = { ...(w.cap || {}), probeSlots: k }; W.dispatch();
      const ids = [];
      for (let n = 0; n < k; n++) {
        const jid = `${pr.id}-${k}${warm ? 'w' : 'm'}${si}${n}`.replace(/[^A-Za-z0-9_-]/g, '');
        const ref = `refs/af-jobs/${jid}`;
        await git(['push', '-q', '--no-verify', bare, `${sha}:${ref}`], team);
        W.submit({ factory: p.slug, project: p.slug, tree: 'probe', step: steps[si], ref, sha, prepare, timeoutMin: 60 });
        const j = job(jid); j.probe = pr.id; j.queueWaitMs = 5 * 60_000;
        ids.push(jid);
      }
      W.dispatch();
      const t0 = Date.now();
      for (;;) {
        await new Promise((r) => setTimeout(r, 2000));
        const js = ids.map((x) => job(x) || W.history.find((h) => h.id === x));
        if (js.every((j) => j && !ACTIVE.includes(j.status))) {
          const smp = (W.samples[w.id] || []).filter((x) => x.ts >= t0);
          const cpus = effCpus(w.info);
          return { k, step: steps[si], runMs: js.filter((j) => j.status === 'passed' || j.status === 'failed').map((j) => (j.phases && j.phases.run) || 0).filter(Boolean),
            failed: js.filter((j) => !['passed', 'failed'].includes(j.status)).length, testFailed: js.filter((j) => j.status === 'failed').length, maxLoad: smp.length ? Math.round((Math.max(...smp.map((x) => Number(x.load1) || 0)) / cpus) * 100) / 100 : 0,
            minMem: smp.length ? Math.min(...smp.map((x) => (x.memFreePct == null ? 100 : x.memFreePct))) : null, wallMs: Date.now() - t0, statuses: js.map((j) => j.status),
            gone: (js.find((j) => j.status === 'lost' && /released|stopped|paused|battery|lending/.test(j.error || '')) || {}).error || null };
        }
        if (Date.now() - t0 > 60 * 60_000) { for (const x of ids) W.cancel(x, 'probe timeout'); throw new Error(`level ${k} did not finish in 60 min`); }
        if (!online(w)) throw new Error(`${w.name} went offline during level ${k}`);
      }
    };
    (async () => {
      const base = W.baseline || {}; const hostMs = Object.fromEntries(steps.map((st) => [st, (base[`${p.slug}/${st}`] || 0) * 1000]));
      say(`host baseline: ${steps.map((st) => `${st} ${hostMs[st] ? `${hostMs[st] / 1000}s` : '?'}`).join(' · ')}`);
      let warmed = 0; let verdict = { recommended: 1, levels: [] };
      try {
        for (const k of levels) {
          if (k > warmed) {
            // every step once in every workdir (k at once of the same step = k different workdirs): caches (PHPStan, Vite, …) are warm before we measure
            say(`level ${k}: warming ${k - warmed} new workdir(s) with ${steps.join(' + ')} (not measured)`);
            for (let si = 0; si < steps.length; si++) {
              const wr = await pass(k, true, si);
              if (wr.gone) throw new Error(`${w.name} stopped lending during level ${k} (${wr.gone}) — no verdict, slots unchanged`);
              if (wr.failed) { pr.levels.push({ ...wr, warm: true }); say(`level ${k}: warm-up ${steps[si]} failed (${wr.statuses.join(', ')}) → stop, the verdict comes from the levels below`); break; }
            }
            if (pr.levels.at(-1)?.warm) { if (verdict.levels.length) verdict.levels.push({ k, step: null, p50s: 0, perMin: 0, maxLoad: 0, minMem: null, stop: 'warm-up failed' }); break; }
            warmed = k;
          }
          for (let si = 0; si < steps.length; si++) {
            const r = await pass(k, false, si);
            if (r.gone) throw new Error(`${w.name} stopped lending during level ${k} (${r.gone}) — no verdict, slots unchanged`);
            pr.levels.push(r);
          }
          verdict = probeVerdictSteps(pr.levels.filter((x) => !x.warm), hostMs);
          const now = verdict.levels.filter((l) => l.k === k);
          say(`level ${k}: ${now.map((l) => `${l.step} p50 ${l.p50s}s`).join(' · ')} · ${now.reduce((a, l) => a + l.perMin, 0).toFixed(1)} jobs/min · load ${Math.max(...now.map((l) => l.maxLoad))}/CPU (of ${effCpus(w.info)} usable) · ${Math.min(...now.map((l) => l.minMem ?? 100))}% mem free${now.some((l) => l.stop) ? ` → stop: ${now.filter((l) => l.stop).map((l) => `${l.step}: ${l.stop}`).join('; ')}` : ''}`);
          if (now.some((l) => l.stop)) break;
        }
        pr.status = 'done';
      } catch (e) { pr.status = 'failed'; pr.error = e.message; say(`✖ ${e.message}`); }
      finally {
        const from = w.cap?.slots ?? 1;
        if (pr.status !== 'done') verdict = { ...verdict, levels: [], measured: verdict.levels };
        if (!verdict.levels.length) { w.cap = { ...(w.cap || {}), probeSlots: null }; verdict.recommended = from; }
        const stopLevel = verdict.levels.find((l) => l.stop);
        if (verdict.levels.length) w.cap = { ...(w.cap || {}), probeSlots: null, slots: verdict.recommended, mode: 'stable', changedAt: Date.now(), ...(stopLevel ? { knee: stopLevel.k, kneeAt: Date.now() } : {}) };
        pr.verdict = verdict; pr.endedAt = Date.now();
        if (pr.status === 'done') W.capLogAdd(w, { from, to: verdict.recommended, mode: 'stable', why: `probe ${pr.id}: ${verdict.levels.map((l) => `${l.step ? `${l.step} ` : ''}${l.k}×→${l.perMin}/min`).join(' ')}${stopLevel ? ` · knee at ${stopLevel.k} (${stopLevel.stop})` : ' · no knee up to the ceiling'}`, by: `probe/${by}` });
        W.probes.push(pr); W.probes = W.probes.slice(-50);
        try { fs.appendFileSync(F.probes, JSON.stringify(pr) + '\n'); } catch {}
        save(); W.probing = null;
        inbox({ ts: new Date().toISOString(), project: 'workers', from: 'hq:probe', text: `PROBE ${pr.id} on ${w.name} ${pr.status}${pr.error ? ` (${pr.error})` : ''}${pr.status === 'done' ? `: recommended ${verdict.recommended} at once` : ' — nothing changed; re-run when the worker is idle and lending'} — ${(verdict.measured || verdict.levels).map((l) => `${l.step ? `${l.step} ` : ''}${l.k}×: p50 ${l.p50s}s, ${l.perMin}/min, load ${l.maxLoad}${l.stop ? ` [stop: ${l.stop}]` : ''}`).join(' | ')}` });
      }
    })();
    return { id: pr.id, levels };
  };

  // ---------- local fallbacks: every step a factory ran itself, and why (the other half of "how much did we offload") ----------
  W.localRun = (b = {}) => {
    const l = { ts: Date.now(), factory: String(b.factory || '').slice(0, 40), tree: String(b.tree || '').slice(0, 80), step: String(b.step || '').slice(0, 40), reason: String(b.reason || '').slice(0, 160) };
    W.local.push(l); W.local = W.local.filter((x) => Date.now() - x.ts < 24 * 3600_000);
    try { fs.appendFileSync(F.local, JSON.stringify(l) + '\n'); } catch {}
  };
  setInterval(() => { try { W.tick(); } catch (e) { log(`⚠ workers tick: ${e.message}`); } }, 5000).unref();

  /** Compact summary: the Chief's wake message and factory consoles read it from status.json. */
  W.brief = () => {
    const now = Date.now();
    const st = stats(W.history, now);
    return {
      ts: now,
      workers: W.workers.filter((w) => !w.revoked).map((w) => ({ id: w.id, name: w.name, online: online(w, now), available: !unavailableReason(w, W.jobs, now), reason: unavailableReason(w, W.jobs, now), cpus: w.info?.cpus, arch: w.info?.arch, running: holding(w, W.jobs).length, day: st[w.id] || null })),
      active: W.jobs.filter((j) => ACTIVE.includes(j.status)).length,
      issues: W.issues,
      capacity: W.workers.filter((w) => !w.revoked && online(w, now)).map((w) => ({ name: w.name, slots: slotsOf(w), ceiling: w.info?.maxSlots || null, mode: w.info?.slotsMode === 'auto' ? (w.cap?.probeSlots ? 'probe' : w.cap?.pin ? 'pinned' : w.cap?.mode || 'ramping') : 'fixed', knee: w.cap?.knee || null })),
      remoteSlots: W.workers.filter((w) => !w.revoked && online(w, now) && !unavailableReason({ ...w, info: { ...w.info } }, [], now)).reduce((a, w) => a + slotsOf(w), 0),
      offload: offload(W.history, W.local, now),
      probing: W.probing ? { id: W.probing.id, name: W.probing.name, levels: W.probing.levels.length } : null,
    };
  };
  /** Everything the HQ UI shows. */
  W.snapshot = () => {
    const now = Date.now();
    const st = stats(W.history, now);
    const day = W.history.filter((j) => now - (j.endedAt || 0) < 24 * 3600_000);
    const finals = day.filter((j) => !['infra'].includes(j.status) || !W.history.some((x) => x.id === j.id && x !== j && x.endedAt > j.endedAt));
    return {
      now, hqVersion: W.hqVersion, timing: T,
      workers: W.workers.map((w) => ({ id: w.id, name: w.name, createdAt: w.createdAt, slots: slotsOf(w), wantSettings: w.wantSettings || null, cap: w.cap || null, capLog: W.capLog.filter((e) => e.worker === w.id).slice(-12).reverse(),
        load: (W.samples[w.id] || []).slice(-120).map((x) => ({ ts: x.ts, load1: x.load1, mem: x.memFreePct, holding: x.holding })), lastSeen: w.lastSeen, revoked: w.revoked || null, online: online(w, now), reason: unavailableReason(w, W.jobs, now), info: w.info, warm: w.warm || [], connects: (w.connects || []).filter((t) => now - t < 24 * 3600_000).length, day: st[w.id] || null,
        running: holding(w, W.jobs).map((j) => ({ id: j.id, factory: j.factory, tree: j.tree, step: j.step, phase: j.phase, since: j.startedAt || j.leasedAt, tail: (j.tail || []).slice(-3) })) })),
      active: W.jobs.filter((j) => ACTIVE.includes(j.status)).map((j) => ({ id: j.id, factory: j.factory, tree: j.tree, step: j.step, status: j.status, worker: j.workerName || null, phase: j.phase || null, since: j.startedAt || j.queuedAt })),
      recent: W.history.slice(-60).reverse(),
      totals: { jobs: finals.length, passed: day.filter((j) => j.status === 'passed').length, failed: day.filter((j) => j.status === 'failed').length, handedBack: day.filter((j) => ['lost', 'nowork', 'infra'].includes(j.status)).length, busyMin: Math.round(Object.values(st).reduce((a, s) => a + s.busyMs, 0) / 60000) },
      issues: W.issues,
      messages: W.messages(null, now - 3 * 24 * 3600_000, 300),
      pairingOpen: readJSON(F.pairing, { keys: [] }).keys.filter((k) => k.expires > now).length,
      baseline: W.baseline,
      offload: offload(W.history, W.local, now),
      probes: W.probes.slice(-10).reverse(), probing: W.probing,
    };
  };

  // ---------- git over HTTP (read only): job snapshots per factory + the lactory repo itself (worker updates) ----------
  W.git = (req, res, name, rest, search) => {
    let root; let pathInfo;
    if (name === 'lactory' || name === 'agent-factory') { root = repo; pathInfo = `/.git${rest}`; }
    else if (/^[a-z][a-z0-9-]{1,40}$/.test(name) && fs.existsSync(path.join(F.git, `${name}.git`))) { root = F.git; pathInfo = `/${name}.git${rest}`; }
    else { res.writeHead(404); return res.end('no such repo'); }
    const service = new URLSearchParams(search).get('service');
    if (/receive-pack/.test(rest) || (service && service !== 'git-upload-pack')) { res.writeHead(403); return res.end('read only'); }
    const env = { ...process.env, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: '1', PATH_INFO: pathInfo, REQUEST_METHOD: req.method, QUERY_STRING: search.replace(/^\?/, ''), CONTENT_TYPE: req.headers['content-type'] || '', REMOTE_ADDR: req.socket.remoteAddress || '', GIT_PROTOCOL: req.headers['git-protocol'] || '' };
    if (req.headers['content-encoding']) env.HTTP_CONTENT_ENCODING = req.headers['content-encoding'];
    const p = spawn('git', ['-c', `safe.directory=*`, 'http-backend'], { env });
    let head = Buffer.alloc(0); let sent = false;
    p.stdout.on('data', (d) => {
      if (sent) return res.write(d);
      head = Buffer.concat([head, d]);
      const i = head.indexOf('\r\n\r\n'); if (i < 0) return;
      const headers = {}; let code = 200;
      for (const l of head.slice(0, i).toString().split('\r\n')) { const k = l.indexOf(':'); if (k < 0) continue; const key = l.slice(0, k).trim(); const v = l.slice(k + 1).trim(); if (/^status$/i.test(key)) code = parseInt(v, 10) || 200; else headers[key] = v; }
      res.writeHead(code, headers); sent = true; res.write(head.slice(i + 4));
    });
    p.stdout.on('end', () => res.end());
    p.on('error', () => { if (!sent) { res.writeHead(500); res.end('git http-backend failed'); } });
    req.pipe(p.stdin);
    res.on('close', () => p.kill());
  };
  return W;
}

/** Only what we know how to show; a worker can't stuff arbitrary data into the HQ. Pure. */
export function sanitizeInfo(i = {}) {
  const s = (v, n = 80) => (v == null ? null : String(v).slice(0, n));
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
  return {
    hostname: s(i.hostname, 60), os: s(i.os, 20), arch: s(i.arch, 12), cpus: num(i.cpus), memGB: num(i.memGB), load1: num(i.load1), diskFreeGB: num(i.diskFreeGB),
    power: s(i.power, 20), userIdleMin: num(i.userIdleMin), version: s(i.version, 40), node: s(i.node, 20), slots: Math.max(1, Math.min(16, num(i.slots) || 1)), maxCpus: num(i.maxCpus),
    slotsMode: i.slotsMode === 'auto' ? 'auto' : 'fixed', maxSlots: Math.max(1, Math.min(32, num(i.maxSlots) || num(i.slots) || 1)), memFreePct: num(i.memFreePct),
    paused: !!i.paused, blocked: s(i.blocked, 120) || '', autoUpdate: !!i.autoUpdate, agent: !!i.agent,
    lend: { ci: i.lend?.ci !== false, agents: !!i.lend?.agents },
    docker: i.docker ? { ok: !!i.docker.ok, version: s(i.docker.version, 30), error: s(i.docker.error, 200), cpus: Number(i.docker.cpus) || null, memGB: Number(i.docker.memGB) || null } : null,
    policy: { onlyOnPower: !!i.policy?.onlyOnPower, onlyWhenIdle: !!i.policy?.onlyWhenIdle },
  };
}
