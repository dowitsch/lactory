// 🤝 Remote workers — the HQ side. Other machines (a laptop, a desktop) run `./af worker`, pair with a one-time key and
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
import { T, ACTIVE, online, unavailableReason, pick, sweep, verdict, classify, stats, diagnose, holding, normalizeSpec, TOKEN_RE } from './workers-logic.mjs';

export const DIR = path.join(AF_HOME, 'workers');
const F = {
  workers: path.join(DIR, 'workers.json'), pairing: path.join(DIR, 'pairing.json'), history: path.join(DIR, 'jobs.jsonl'),
  logs: path.join(DIR, 'jobs'), msgs: path.join(DIR, 'messages.jsonl'), patches: path.join(DIR, 'patches'), git: path.join(DIR, 'git'),
  submitKey: path.join(DIR, 'submit.key'), status: path.join(DIR, 'status.json'), cfg: path.join(DIR, 'config.json'),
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
    return { ok: true, workerId: w.id, name: w.name, cancel, hqVersion: W.hqVersion, messages: W.messages(w.id, since).filter((m) => m.from !== 'worker' && m.from !== 'worker-agent'),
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
    const h = { id: j.id, factory: j.factory, tree: j.tree, step: j.step, workerId: j.workerId, workerName: j.workerName, attempts: j.attempts, submittedAt: j.submittedAt, startedAt: j.startedAt, phases: j.phases, lostOn: j.lostOn, phase: j.phase, ...set, endedAt: set.endedAt || Date.now() };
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
    if (W.dirty) save();
    try { writeJSON(F.status, W.brief()); } catch {}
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
      workers: W.workers.map((w) => ({ id: w.id, name: w.name, createdAt: w.createdAt, lastSeen: w.lastSeen, revoked: w.revoked || null, online: online(w, now), reason: unavailableReason(w, W.jobs, now), info: w.info, warm: w.warm || [], connects: (w.connects || []).filter((t) => now - t < 24 * 3600_000).length, day: st[w.id] || null,
        running: holding(w, W.jobs).map((j) => ({ id: j.id, factory: j.factory, tree: j.tree, step: j.step, phase: j.phase, since: j.startedAt || j.leasedAt, tail: (j.tail || []).slice(-3) })) })),
      active: W.jobs.filter((j) => ACTIVE.includes(j.status)).map((j) => ({ id: j.id, factory: j.factory, tree: j.tree, step: j.step, status: j.status, worker: j.workerName || null, phase: j.phase || null, since: j.startedAt || j.queuedAt })),
      recent: W.history.slice(-60).reverse(),
      totals: { jobs: finals.length, passed: day.filter((j) => j.status === 'passed').length, failed: day.filter((j) => j.status === 'failed').length, handedBack: day.filter((j) => ['lost', 'nowork', 'infra'].includes(j.status)).length, busyMin: Math.round(Object.values(st).reduce((a, s) => a + s.busyMs, 0) / 60000) },
      issues: W.issues,
      messages: W.messages(null, now - 3 * 24 * 3600_000, 300),
      pairingOpen: readJSON(F.pairing, { keys: [] }).keys.filter((k) => k.expires > now).length,
      baseline: W.baseline,
    };
  };

  // ---------- git over HTTP (read only): job snapshots per factory + the agent-factory repo itself (worker updates) ----------
  W.git = (req, res, name, rest, search) => {
    let root; let pathInfo;
    if (name === 'agent-factory') { root = repo; pathInfo = `/.git${rest}`; }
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
    paused: !!i.paused, blocked: s(i.blocked, 120) || '', autoUpdate: !!i.autoUpdate, agent: !!i.agent,
    lend: { ci: i.lend?.ci !== false, agents: !!i.lend?.agents },
    docker: i.docker ? { ok: !!i.docker.ok, version: s(i.docker.version, 30), error: s(i.docker.error, 200) } : null,
    policy: { onlyOnPower: !!i.policy?.onlyOnPower, onlyWhenIdle: !!i.policy?.onlyWhenIdle },
  };
}
