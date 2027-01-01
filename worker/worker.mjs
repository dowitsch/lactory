#!/usr/bin/env node
// 🤝 lactory WORKER — lend this machine's CPU to a factory HQ somewhere else.
//
//   ./lactory worker                       opens the worker page on http://127.0.0.1:4400 — paste the HQ URL + a pairing key
//   ./lactory worker --hq https://… --key afp_… [--name "MacBook"] [--header "CF-Access-Client-Id: …"]   pair from the shell
//
// It only ever calls OUT to the HQ (HTTPS): long-polls for CI steps, fetches the code with git, runs the step in Docker
// (the factory's own dev image, built natively here), streams the log back. A heartbeat renews the lease of every job it
// holds — stop it, close the lid or lose Wi-Fi and the HQ gives the job back to the factory within a minute. Needs: Node 22+,
// git, Docker (Docker Desktop / OrbStack on macOS). Nothing to open on your router.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { blockedReason, parsePmset, parseIoregIdle, linuxPower, parseHq, parseHeaders, workdirName, takeHqCode } from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
import { stateDir } from '../lib/af-home.mjs';
const HOME = process.env.AF_WORKER_HOME || stateDir(os.homedir(), '.lactory-worker', '.agent-factory-worker', 'config.json');
const CFG = path.join(HOME, 'config.json');
const MAC = process.platform === 'darwin';
const args = process.argv.slice(2);
const flag = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const flags = (k) => args.flatMap((a, i) => (a === k ? [args[i + 1]] : [])).filter(Boolean);
const PORT = Number(flag('--port') || process.env.AF_WORKER_PORT || 4400);
fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });

const DEFAULTS = { hq: '', token: '', workerId: '', name: os.hostname().replace(/\.local$/, ''), headers: {}, slots: 1, slotsMode: 'auto', maxSlots: Math.max(1, Math.floor(os.cpus().length / 2)), maxCpus: null,
  lend: { ci: true, agents: false }, policy: { onlyOnPower: MAC, onlyWhenIdle: false, idleMin: 5 }, autoUpdate: true, agent: { enabled: false, model: 'sonnet' }, paused: false };
let cfg = (() => { try { const c = JSON.parse(fs.readFileSync(CFG, 'utf8')); return { ...DEFAULTS, ...c, lend: { ...DEFAULTS.lend, ...c.lend }, policy: { ...DEFAULTS.policy, ...c.policy }, agent: { ...DEFAULTS.agent, ...c.agent } }; } catch { return { ...DEFAULTS }; } })();
const saveCfg = () => { const t = `${CFG}.tmp`; fs.writeFileSync(t, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 }); fs.renameSync(t, CFG); };

const S = { // live state for the local page
  conn: { ok: false, error: cfg.token ? 'connecting…' : 'not paired', lastOk: 0 }, hqVersion: '', issues: [], info: {}, blocked: '',
  hqSlots: 1, capMode: '', running: new Map(), recent: [], log: [], msgSince: Number(cfg.msgSince) || 0, agentBusy: false, seen: new Set(), wantUpdate: false, updateNote: '', stopping: false,
};
const note = (text, kind = 'info') => { S.log.push({ ts: Date.now(), kind, text }); S.log = S.log.slice(-200); console.log(`${new Date().toISOString().slice(11, 19)} ${text}`); };
const run = (cmd, a, o = {}) => new Promise((resolve) => execFile(cmd, a, { timeout: o.timeout || 30_000, maxBuffer: 16 << 20, cwd: o.cwd, env: o.env || process.env }, (e, out, err) => resolve({ ok: !e, out: String(out || '').trim(), err: String(err || e?.message || '').trim(), code: e?.code ?? 0 })));

// ---------- talking to the HQ ----------
function hqConn() { const h = parseHq(cfg.hq); return { ...h, headers: { ...(h.auth ? { authorization: h.auth } : {}), ...cfg.headers, ...(cfg.token ? { 'x-af-worker-token': cfg.token } : {}) } }; }
async function hq(p, body, timeoutMs = 20_000) {
  const c = hqConn();
  const r = await fetch(c.base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...c.headers }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(timeoutMs) });
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { throw new Error(`HQ answered HTTP ${r.status} with non-JSON (${text.slice(0, 80).replace(/\s+/g, ' ')}…) — a login page in front of it? Add the proxy's headers (e.g. a Cloudflare Access service token) on the worker page`); }
  if (r.status === 401) { S.conn = { ok: false, error: 'the HQ does not know this worker (revoked?) — pair again', lastOk: S.conn.lastOk }; throw Object.assign(new Error(j.error || 'unauthorized'), { auth: true }); }
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
const gitAuth = () => Object.entries(hqConn().headers).flatMap(([k, v]) => ['-c', `http.extraHeader=${k}: ${v}`]);

// ---------- this machine ----------
let dockerCache = { at: 0, v: null };
async function docker() {
  if (Date.now() - dockerCache.at < 60_000 && dockerCache.v) return dockerCache.v;
  const r = await run('docker', ['info', '--format', '{{.ServerVersion}}|{{.NCPU}}|{{.MemTotal}}'], { timeout: 15_000 });
  const [ver, ncpu, memB] = r.ok ? r.out.trim().split('|') : [];
  dockerCache = { at: Date.now(), v: r.ok && ver ? { ok: true, version: ver, cpus: Number(ncpu) || null, memGB: memB ? Math.round(Number(memB) / 2 ** 30) : null } : { ok: false, error: (r.err.split('\n').find((l) => /error|cannot|not/i.test(l)) || r.err || 'docker not found').slice(0, 180) } };
  return dockerCache.v;
}
async function power() {
  if (MAC) return parsePmset((await run('pmset', ['-g', 'batt'])).out);
  try { const d = '/sys/class/power_supply'; return linuxPower(fs.readdirSync(d).map((n) => ({ type: fs.readFileSync(path.join(d, n, 'type'), 'utf8').trim(), online: (() => { try { return fs.readFileSync(path.join(d, n, 'online'), 'utf8'); } catch { return '0'; } })() }))); } catch { return 'ac'; }
}
/** Free memory % — on macOS from vm_stat (free + inactive + speculative; os.freemem() counts the file cache as used). */
async function memFreePct() {
  if (!MAC) { try { const m = Object.fromEntries(fs.readFileSync('/proc/meminfo', 'utf8').split('\n').map((l) => l.split(/:\s+/)).filter((x) => x[1]).map(([k, v]) => [k, parseInt(v, 10)])); return Math.round((m.MemAvailable / m.MemTotal) * 100); } catch { return Math.round((os.freemem() / os.totalmem()) * 100); } }
  const out = (await run('vm_stat', [])).out;
  const page = Number((out.match(/page size of (\d+)/) || [])[1]) || 16384;
  const n = (k) => Number((out.match(new RegExp(`${k}:\\s+(\\d+)`)) || [])[1]) || 0;
  return Math.round(((n('Pages free') + n('Pages inactive') + n('Pages speculative')) * page / os.totalmem()) * 100);
}
/** How many jobs at once right now: the HQ's value in auto mode (inside the human's ceiling), else the human's fixed number. */
const slotsNow = () => (cfg.slotsMode === 'auto' ? Math.max(1, Math.min(cfg.maxSlots, S.hqSlots || 1)) : cfg.slots);
async function idleMin() { return MAC ? parseIoregIdle((await run('ioreg', ['-c', 'IOHIDSystem', '-d', '4'])).out) : null; }
let versionCache = '';
async function version() { const r = await run('git', ['-C', REPO, 'rev-parse', 'HEAD']); versionCache = r.ok ? r.out : ''; return versionCache; }
async function info() {
  const [d, p, idle, v, mem] = await Promise.all([docker(), power(), idleMin(), version(), memFreePct()]);
  let disk = null; try { const s = fs.statfsSync(HOME); disk = Math.round((s.bavail * s.bsize) / 1e9); } catch {}
  const i = { hostname: os.hostname(), os: process.platform, arch: process.arch, cpus: os.cpus().length, memGB: Math.round(os.totalmem() / 1e9), load1: Math.round(os.loadavg()[0] * 10) / 10, diskFreeGB: disk,
    power: p, userIdleMin: idle == null ? null : Math.round(idle * 10) / 10, version: v, node: process.version, slots: slotsNow(), slotsMode: cfg.slotsMode, maxSlots: cfg.slotsMode === 'auto' ? cfg.maxSlots : cfg.slots, memFreePct: mem, maxCpus: cfg.maxCpus, paused: cfg.paused, autoUpdate: cfg.autoUpdate,
    agent: cfg.agent.enabled, lend: cfg.lend, docker: d, policy: cfg.policy };
  i.blocked = S.stopping ? 'shutting down' : blockedReason({ ...i, paused: cfg.paused });
  S.info = i; S.blocked = i.blocked;
  return i;
}
const runningList = () => [...S.running.values()].map((r) => ({ id: r.job.id, phase: r.phase }));

// ---------- heartbeat + work loop ----------
async function heartbeat() {
  if (!cfg.token) return;
  try {
    const i = await info();
    // policy flipped while working (unplugged, paused, docker died) → give the jobs back NOW so the factory doesn't wait
    if (i.blocked && S.running.size) for (const r of S.running.values()) abort(r, `this machine stopped lending: ${i.blocked}`, true);
    const res = await hq('/worker/api/heartbeat', { info: i, running: runningList(), msgSince: S.msgSince });
    S.conn = { ok: true, error: '', lastOk: Date.now() }; S.hqVersion = res.hqVersion; S.issues = res.issues || [];
    if (versionCache && versionCache === S.hqVersion && cfg.hqCommit !== versionCache) { cfg.hqCommit = versionCache; saveCfg(); } // this checkout is exactly the HQ's code (see takeHqCode)
    if (res.slots && res.slots !== S.hqSlots && cfg.slotsMode === 'auto') note(`📈 the HQ sets ${Math.min(res.slots, cfg.maxSlots)} job(s) at once (${res.capMode || 'auto'}; your ceiling ${cfg.maxSlots})`);
    if (res.settings?.policy) {
      const ch = Object.entries(res.settings.policy).filter(([k, v]) => ['onlyOnPower'].includes(k) && cfg.policy[k] !== !!v);
      if (ch.length) { for (const [k, v] of ch) cfg.policy[k] = !!v; saveCfg(); note(`⚙ the HQ changed: ${ch.map(([k, v]) => `${k} = ${!!v}`).join(', ')} (saved here; change it back on this page or in the HQ)`); setTimeout(heartbeat, 200); }
    }
    if (res.slots) S.hqSlots = res.slots; S.capMode = res.capMode || '';
    if (res.name && res.name !== cfg.name) { cfg.name = res.name; saveCfg(); }
    for (const id of res.cancel || []) { const r = S.running.get(id); if (r) abort(r, 'the HQ cancelled it (the factory stopped waiting or it was reassigned)'); }
    for (const m of res.messages || []) { S.msgSince = Math.max(S.msgSince, m.ts); if (S.seen.has(m.id)) continue; S.seen.add(m.id); onMessage(m); }
    if (res.messages?.length) { cfg.msgSince = S.msgSince; saveCfg(); }
    maybeUpdate();
  } catch (e) { if (!e.auth) S.conn = { ok: false, error: e.message, lastOk: S.conn.lastOk }; }
}
async function pollLoop() {
  for (;;) {
    if (S.stopping) return;
    if (!cfg.token || S.blocked || S.running.size >= slotsNow() || S.wantUpdate || !S.conn.ok) { await sleep(2000); continue; }
    try {
      const res = await hq('/worker/api/next', { info: S.info, running: runningList(), waitMs: 25_000 }, 40_000);
      S.conn = { ok: true, error: '', lastOk: Date.now() };
      if (res.job) startJob(res.job);
    } catch (e) { if (!e.auth) S.conn = { ok: false, error: e.message, lastOk: S.conn.lastOk }; await sleep(5000); }
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- running one job ----------
const RUNNER_DOCKERFILE = path.join(REPO, 'docker', 'runner.Dockerfile');
async function runnerImage() {
  const h = crypto.createHash('sha256').update(fs.readFileSync(RUNNER_DOCKERFILE)).digest('hex').slice(0, 12);
  const tag = `af-runner:${h}`;
  if ((await run('docker', ['image', 'inspect', tag], { timeout: 15_000 })).ok) return tag;
  return tag + '|build';
}
function startJob(job) {
  const busy = new Set([...S.running.values()].map((r) => r.wd));
  const r = { job, wd: workdirName(job, busy), phase: 'fetch', started: Date.now(), procs: new Set(), buf: '', aborted: null, released: false };
  S.running.set(job.id, r);
  note(`▶ ${job.factory}/${job.tree} ${job.step} (${job.id})`);
  execute(r).catch((e) => finish(r, 1, e.message));
}
async function send(r, ev) { try { const res = await hq(`/worker/api/jobs/${r.job.id}`, ev, 30_000); if (res.cancel && !r.aborted) abort(r, 'the HQ no longer wants it'); return res; } catch { return null; } }
async function phase(r, name, noteText = '') { await flush(r); r.phase = name; r.phaseAt = Date.now(); await send(r, { type: 'phase', phase: name, note: noteText }); if (r.aborted) throw new Error(r.aborted); }
function spawnLogged(r, cmd, a, o = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, a, { cwd: o.cwd, env: o.env || process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    r.procs.add(p);
    const add = (d) => { r.buf += d; if (r.buf.length > 2 << 20) r.buf = r.buf.slice(-(1 << 20)); };
    p.stdout.on('data', add); p.stderr.on('data', add);
    p.on('close', (code, sig) => { r.procs.delete(p); resolve(code ?? (sig ? 137 : 1)); });
    p.on('error', (e) => { add(`\n${e.message}\n`); r.procs.delete(p); resolve(127); });
  });
}
async function flush(r) { if (!r.buf) return send(r, { type: 'log' }); const t = r.buf; r.buf = ''; return send(r, { type: 'log', text: t }); }
const sockGid = () => { try { return fs.statSync('/var/run/docker.sock').gid; } catch { return 0; } };
function runnerArgs(r, image, target, extraEnv = {}) {
  const user = MAC ? ['--user', '0:0', '-e', 'COMPOSER_ALLOW_SUPERUSER=1'] : ['--user', `${process.getuid()}:${process.getgid()}`, '--group-add', String(sockGid())];
  const env = { ...r.job.env, AF_WORKER: '1', AF_JOB_ID: r.job.id, PROJECT: r.job.project, HOME: '/tmp', AF_CACHE: path.join(r.dir, '.af-cache'), ...(cfg.maxCpus ? { AF_WORKER_CPUS: String(cfg.maxCpus) } : {}), ...extraEnv };
  return ['run', '--rm', '--name', `af-job-${r.job.id}-${target}`.slice(0, 120), '--label', `af-job=${r.job.id}`, ...user,
    '-v', '/var/run/docker.sock:/var/run/docker.sock', '-v', `${r.dir}:${r.dir}`, ...(r.bare ? ['-v', `${r.bare}:${r.bare}`] : []), '-w', r.dir, // the workdir is a git worktree: its .git points into the bare repo — without it git (merge-base main, diff) fails inside the step
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), image, 'make', '--no-print-directory', target];
}
async function execute(r) {
  const { job } = r;
  const ticker = setInterval(() => flush(r), 3000); // log + lease renewal
  const timer = setTimeout(() => abort(r, `timeout after ${job.timeoutMin} min`), job.timeoutMin * 60_000);
  try {
    // 1) code: fetch the job's snapshot commit from the HQ into a bare cache, check it out into this tree's warm workdir
    await phase(r, 'fetch');
    const bare = path.join(HOME, 'repos', `${job.factory}.git`); r.bare = bare;
    if (!fs.existsSync(bare)) { fs.mkdirSync(bare, { recursive: true }); await run('git', ['init', '-q', '--bare', bare]); }
    const url = hqConn().base + job.git;
    let f = await run('git', [...gitAuth(), '-C', bare, 'fetch', '-q', '--no-tags', '--force', url, `+${job.ref}:${job.ref}`], { timeout: 300_000 });
    if (!f.ok) throw Object.assign(new Error(`git fetch failed: ${f.err.slice(-300)}`), { code: 128 });
    await run('git', [...gitAuth(), '-C', bare, 'fetch', '-q', '--no-tags', '--force', url, '+refs/heads/main:refs/heads/main'], { timeout: 300_000 }); // base for "changed since main" checks
    r.dir = path.join(HOME, 'work', r.wd);
    if (!fs.existsSync(path.join(r.dir, '.git'))) {
      fs.mkdirSync(path.dirname(r.dir), { recursive: true });
      await run('git', ['-C', bare, 'worktree', 'prune']);
      f = await run('git', ['-C', bare, 'worktree', 'add', '-f', '--detach', r.dir, job.sha], { timeout: 120_000 });
    } else {
      f = await run('git', ['-C', r.dir, 'checkout', '-q', '-f', '--detach', job.sha], { timeout: 120_000 });
      if (f.ok) await run('git', ['-C', r.dir, 'clean', '-fdq', '-e', '/.af-cache/'], { timeout: 120_000 }); // ignored files (vendor, node_modules, caches) and .af-cache/ stay warm
    }
    if (!f.ok) throw new Error(`checkout failed: ${f.err.slice(-300)}`);
    // 2) the runner image (make + docker CLI) — built here once, natively for this CPU
    await phase(r, 'image');
    let img = await runnerImage();
    if (img.endsWith('|build')) {
      img = img.slice(0, -6);
      r.buf += `building ${img} (once)…\n`;
      const code = await spawnLogged(r, 'docker', ['build', '-q', '-t', img, '-f', RUNNER_DOCKERFILE, path.dirname(RUNNER_DOCKERFILE)]);
      if (code) throw new Error(`runner image build failed (exit ${code})`);
    }
    // 3) dependencies + the factory's dev image: each prepare target runs only when its key files changed
    await phase(r, 'deps');
    for (const p of job.prepare || []) {
      const h = crypto.createHash('sha256').update(img);
      for (const k of p.keyFiles) { try { h.update(k).update(fs.readFileSync(path.join(r.dir, k))); } catch { h.update(`${k}:missing`); } }
      const key = h.digest('hex');
      const stamp = path.join(HOME, 'stamps', r.wd, p.name);
      let had = ''; try { had = fs.readFileSync(stamp, 'utf8').trim(); } catch {}
      if (had === key) { r.buf += `♻ ${p.name}: unchanged\n`; continue; }
      r.buf += `▶ ${p.name}: make ${p.target}\n`;
      const code = await spawnLogged(r, 'docker', runnerArgs(r, img, p.target));
      if (r.aborted) throw new Error(r.aborted);
      if (code) throw new Error(`prepare ${p.name} (make ${p.target}) failed with exit ${code}`);
      fs.mkdirSync(path.dirname(stamp), { recursive: true }); fs.writeFileSync(stamp, key);
    }
    // 4) the step itself
    await phase(r, 'run', `make ${job.step}`);
    const code = await spawnLogged(r, 'docker', runnerArgs(r, img, job.step));
    if (r.aborted) throw new Error(r.aborted);
    await finish(r, code, code ? `make ${job.step} exited ${code}` : '');
  } catch (e) {
    if (r.released) return;
    await finish(r, r.aborted ? (/timeout/.test(r.aborted) ? 124 : 130) : (e.code || 1), e.message);
  } finally { clearInterval(ticker); clearTimeout(timer); }
}
async function finish(r, exitCode, error = '') {
  if (r.done) return; r.done = true;
  if (r.cleanup) await r.cleanup;
  await flush(r);
  if (!r.released) await send(r, { type: 'done', exitCode, error });
  S.running.delete(r.job.id);
  const ms = Date.now() - r.started;
  S.recent.unshift({ id: r.job.id, factory: r.job.factory, tree: r.job.tree, step: r.job.step, exitCode, error: r.released ? `released: ${r.aborted}` : error, phase: r.phase, ms, ts: Date.now() });
  S.recent = S.recent.slice(0, 40);
  try { fs.appendFileSync(path.join(HOME, 'jobs.jsonl'), JSON.stringify(S.recent[0]) + '\n'); } catch {}
  note(`${r.released ? '↩' : exitCode ? '❌' : '✅'} ${r.job.factory}/${r.job.tree} ${r.job.step} ${Math.round(ms / 1000)}s${error ? ` — ${error}` : ''}`);
  maybeUpdate();
}
/** Stop a job: kill our processes and every container of it. release=true → tell the HQ to requeue it right away. */
function abort(r, why, release = false) {
  if (r.aborted) return; r.aborted = why;
  note(`⏹ ${r.job.step} (${r.job.id}): ${why}`);
  for (const p of r.procs) p.kill('SIGTERM');
  r.cleanup = removeContainers(r.job.id);
  if (release) { r.released = true; send(r, { type: 'release', reason: why }).finally(() => finish(r, 130, why)); }
}

/** Every container of a job: the runner (named af-job-<id>-…) and what make started inside it (label af-job=<id>). */
async function removeContainers(id) {
  const ids = new Set();
  for (const f of [`label=af-job=${id}`, `name=af-job-${id}`]) for (const c of (await run('docker', ['ps', '-aq', '--filter', f])).out.split('\n').filter(Boolean)) ids.add(c);
  if (ids.size) await run('docker', ['rm', '-f', ...ids]);
}

// ---------- messages: the HQ / Chief / human talk to this worker (and its agent) ----------
async function onMessage(m) {
  note(`💬 ${m.from}: ${m.text.split('\n')[0].slice(0, 160)}`, 'msg');
  S.log.at(-1).full = m.text;
  if (m.kind === 'diag') return reply(await diagnostics(), 'diag-result', m.id);
  if (m.kind === 'update') { S.wantUpdate = true; S.updateNote = `asked by ${m.from}`; return maybeUpdate(); }
  if (m.from === 'hq') return;
  if (!cfg.agent.enabled) return reply(`My agent is switched off on this machine (the human can enable it on the worker page). Here is my diagnostic report instead:\n\n${await diagnostics()}`, 'diag-result', m.id);
  runAgent(m);
}
async function reply(text, kind = 'chat', replyTo = null, from = 'worker', data = null) {
  try { await hq('/worker/api/messages', { text, kind, replyTo, from, data }, 60_000); note(`↗ ${from} ${kind}: ${String(text).split('\n')[0].slice(0, 120)}`, 'msg'); } catch (e) { note(`⚠ could not send message: ${e.message}`, 'warn'); }
}
async function diagnostics() {
  dockerCache.at = 0;
  const i = await info();
  const [imgs, df, gitv, st, prune, dctx] = await Promise.all([
    run('docker', ['images', '--format', '{{.Repository}}:{{.Tag}} {{.Size}}']), run('docker', ['system', 'df']), run('git', ['--version']),
    run('git', ['-C', REPO, 'status', '--porcelain']), run('du', ['-sh', path.join(HOME, 'work')]),
    run('docker', ['context', 'show']),
  ]);
  const fails = S.recent.filter((x) => x.exitCode).slice(0, 3);
  return [
    `WORKER ${cfg.name} · ${i.os} ${i.arch} · ${i.cpus} CPUs · ${i.memGB} GB · load ${i.load1} · disk free ${i.diskFreeGB} GB · power ${i.power} · idle ${i.userIdleMin ?? '?'} min`,
    `blocked: ${i.blocked || 'no'} · paused ${cfg.paused} · slots ${slotsNow()} (${cfg.slotsMode}${cfg.slotsMode === 'auto' ? `, HQ ${S.hqSlots} ${S.capMode}, ceiling ${cfg.maxSlots}` : ''}) · mem free ${i.memFreePct}% · maxCpus ${cfg.maxCpus || 'all'} · policy ${JSON.stringify(cfg.policy)} · autoUpdate ${cfg.autoUpdate} · agent ${cfg.agent.enabled}`,
    `docker: ${i.docker?.ok ? i.docker.version : `✖ ${i.docker?.error}`} · context ${dctx.out.trim() || '?'} · ${gitv.out} · node ${process.version} · worker code ${String(i.version).slice(0, 8)}${st.out ? ' (local changes!)' : ''} · HQ ${String(S.hqVersion).slice(0, 8)}`,
    `connection: ${S.conn.ok ? 'ok' : `✖ ${S.conn.error}`} · running ${S.running.size} · work dir ${prune.out.split('\t')[0] || '?'}`,
    `images:\n${imgs.out.split('\n').filter((l) => /af-runner|-app:dev/.test(l)).join('\n') || '(none of ours yet)'}`,
    `docker df:\n${df.out}`,
    `last jobs:\n${S.recent.slice(0, 8).map((x) => `${new Date(x.ts).toISOString().slice(5, 16)} ${x.exitCode ? '❌' : '✅'} ${x.factory}/${x.tree} ${x.step} ${Math.round(x.ms / 1000)}s phase=${x.phase}${x.error ? ` — ${x.error}` : ''}`).join('\n') || '(none)'}`,
    fails.length ? `recent failures: ${fails.map((x) => x.id).join(', ')} (full logs on the HQ: node hq/workers.mjs log <id>)` : '',
    `local events:\n${S.log.slice(-15).map((l) => `${new Date(l.ts).toISOString().slice(11, 19)} ${l.text}`).join('\n')}`,
  ].filter(Boolean).join('\n');
}

// The worker's own agent (opt-in, needs `claude` logged in on this machine): answers the Chief, diagnoses this machine,
// may fix local problems, and may edit the worker code in this checkout — that edit is sent to the HQ as a PATCH (the
// Chief reviews it into the repo) and reverted here, so this checkout stays a clean copy that auto-updates from the HQ.
async function runAgent(m) {
  if (S.agentBusy) return reply('My agent is busy with an earlier message — I will answer that one first. Ask again in a few minutes.', 'chat', m.id);
  S.agentBusy = true;
  try {
    const claude = (await run('sh', ['-c', 'command -v claude || ls ~/.local/bin/claude 2>/dev/null'])).out.split('\n')[0];
    if (!claude) return reply(`My agent is enabled but Claude Code is not installed on this machine (npm i -g @anthropic-ai/claude-code, then claude login).\n\n${await diagnostics()}`, 'diag-result', m.id);
    const dirtyBefore = (await run('git', ['-C', REPO, 'status', '--porcelain'])).out;
    const prompt = [fs.readFileSync(path.join(HERE, 'agent.md'), 'utf8'), '', '## Diagnostics right now', await diagnostics(), '', `## Message from ${m.from}`, m.text].join('\n');
    const tools = ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash(docker:*)', 'Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(ls:*)', 'Bash(df:*)', 'Bash(du:*)', 'Bash(cat:*)', 'Bash(tail:*)', 'Bash(node --check:*)', 'Bash(node --test:*)', 'Bash(pmset:*)', 'Bash(uname:*)'];
    note('🤖 agent is working on the message…');
    const p = await run(claude, ['-p', prompt, '--model', cfg.agent.model || 'sonnet', '--permission-mode', 'acceptEdits', '--allowedTools', tools.join(','), '--add-dir', HOME], { cwd: REPO, timeout: 15 * 60_000 });
    const answer = p.out || `(agent failed: ${p.err.slice(-500)})`;
    await reply(answer, 'chat', m.id, 'worker-agent');
    if (!dirtyBefore) {
      const diff = (await run('git', ['-C', REPO, 'diff'])).out;
      const untracked = (await run('git', ['-C', REPO, 'ls-files', '-o', '--exclude-standard'])).out;
      if (diff || untracked) {
        await run('git', ['-C', REPO, 'add', '-N', '.']);
        const full = (await run('git', ['-C', REPO, 'diff'])).out;
        // run() trims its output; a patch needs its final newline or git calls it corrupt
        await reply(`My agent changed the worker code to fix this. Please review and apply it to the repo; I reverted it here and will pick it up with the next update from the HQ.\n\nFiles: ${(await run('git', ['-C', REPO, 'diff', '--stat'])).out}`, 'patch', m.id, 'worker-agent', { diff: `${full}\n`, base: versionCache });
        await run('git', ['-C', REPO, 'checkout', '--', '.']); await run('git', ['-C', REPO, 'clean', '-fdq']);
      }
    }
  } finally { S.agentBusy = false; }
}

// ---------- self-update from the HQ (the Chief's fixes reach every worker) ----------
async function maybeUpdate() {
  if (!cfg.token || S.running.size || S.updating) return;
  if (!S.wantUpdate && !(cfg.autoUpdate && S.hqVersion && versionCache && S.hqVersion !== versionCache)) return;
  S.updating = true;
  try {
    if ((await run('git', ['-C', REPO, 'status', '--porcelain', '--untracked-files=no'])).out) { S.updateNote = 'update skipped: local changes in the worker checkout'; S.wantUpdate = false; return; }
    const fetchFrom = (name) => run('git', [...gitAuth(), '-C', REPO, 'fetch', '-q', `${hqConn().base}/worker/git/${name}`, 'main'], { timeout: 120_000 });
    let f = await fetchFrom('lactory');
    if (!f.ok) f = await fetchFrom('agent-factory'); // an HQ from before the rename
    if (!f.ok) { S.updateNote = `update fetch failed: ${f.err.slice(-200)}`; S.wantUpdate = false; return; }
    const before = versionCache;
    const mg = await takeHqCode((...a) => run('git', ['-C', REPO, ...a]), cfg.hqCommit);
    if (!mg.ok) { if (S.updateNote !== 'update blocked') reply(/unrelated histories/.test(mg.err) ? `I cannot update: my checkout and the HQ's repo share no history (was the HQ's history rewritten, e.g. for publishing?). Fix: re-clone this worker from the same repo the HQ runs, then ./lactory worker again (pairing survives in ${HOME}).` : `I cannot fast-forward to the HQ's code (my checkout has commits the HQ doesn't): ${mg.err.slice(-200)}`, 'report'); S.updateNote = 'update blocked'; S.wantUpdate = false; return; }
    const after = await version();
    if (cfg.hqCommit !== after && after === S.hqVersion) { cfg.hqCommit = after; saveCfg(); }
    S.wantUpdate = false;
    if (after !== before) {
      await reply(`Updated worker code ${before.slice(0, 8)} → ${after.slice(0, 8)}; restarting.`, 'report');
      note(`⬆ updated ${before.slice(0, 8)} → ${after.slice(0, 8)} — restarting`);
      setTimeout(() => process.exit(75), 500); // ./lactory worker restarts on 75
    }
  } finally { S.updating = false; }
}

// ---------- pairing ----------
async function pair({ hq: url, key, name, headers }) {
  const c = parseHq(url);
  cfg.hq = c.base; cfg.headers = parseHeaders(headers); cfg.token = '';
  if (name) cfg.name = String(name).slice(0, 40);
  const i = await info();
  const r = await hq('/worker/api/pair', { key: String(key || '').trim(), info: { ...i, name: name ? cfg.name : '' } }); // no name given → the one set in the HQ, else the hostname
  cfg.token = r.token; cfg.workerId = r.workerId; cfg.name = r.name; cfg.msgSince = Date.now() - 60_000; S.msgSince = cfg.msgSince;
  if (c.auth) cfg.hq = url.trim().replace(/\/+$/, ''); // keep the credentials in the stored URL (file is mode 600)
  saveCfg();
  note(`🤝 paired with ${c.base} as ${r.name} (${r.workerId})${c.warning ? ` · ⚠ ${c.warning}` : ''}`);
  heartbeat();
  return { ok: true, name: r.name, workerId: r.workerId, warning: c.warning };
}

// ---------- the local page (127.0.0.1 only) ----------
const PUBLIC = path.join(HERE, 'public');
const json = (res, code, b) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(b)); };
const body = (req) => new Promise((ok, no) => { let b = ''; req.on('data', (d) => { b += d; if (b.length > 1e6) req.destroy(); }); req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch (e) { no(e); } }); });
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://w');
  try {
    if (url.pathname === '/api/state') {
      const { token, ...safe } = cfg;
      return json(res, 200, { paired: !!token, cfg: { ...safe, hq: safe.hq.replace(/\/\/[^@/]+@/, '//•••@'), headers: Object.fromEntries(Object.keys(safe.headers || {}).map((k) => [k, '•••'])) }, conn: S.conn, info: S.info, blocked: S.blocked, hqVersion: S.hqVersion, issues: S.issues,
        running: [...S.running.values()].map((r) => ({ id: r.job.id, factory: r.job.factory, tree: r.job.tree, step: r.job.step, phase: r.phase, since: r.started, tail: r.buf.split('\n').filter(Boolean).slice(-4) })),
        recent: S.recent, log: S.log.slice(-80), agentBusy: S.agentBusy, slotsNow: slotsNow(), hqSlots: S.hqSlots, capMode: S.capMode, updateNote: S.updateNote, repo: REPO, home: HOME });
    }
    if (req.method === 'POST') {
      if (req.headers['x-af-worker-ui'] !== '1') return json(res, 403, { error: 'missing ui header' });
      const b = await body(req);
      if (url.pathname === '/api/pair') return json(res, 200, await pair(b));
      if (url.pathname === '/api/settings') {
        if (b.slots != null) cfg.slots = Math.max(1, Math.min(16, Number(b.slots) || 1));
        if (b.slotsMode != null) cfg.slotsMode = b.slotsMode === 'fixed' ? 'fixed' : 'auto';
        if (b.maxSlots != null) cfg.maxSlots = Math.max(1, Math.min(os.cpus().length, Number(b.maxSlots) || 1));
        if (b.maxCpus !== undefined) cfg.maxCpus = Number(b.maxCpus) > 0 ? Math.min(os.cpus().length, Number(b.maxCpus)) : null;
        if (b.lendCi != null) cfg.lend.ci = !!b.lendCi;
        if (b.onlyOnPower != null) cfg.policy.onlyOnPower = !!b.onlyOnPower;
        if (b.onlyWhenIdle != null) cfg.policy.onlyWhenIdle = !!b.onlyWhenIdle;
        if (b.autoUpdate != null) cfg.autoUpdate = !!b.autoUpdate;
        if (b.agent != null) cfg.agent.enabled = !!b.agent;
        if (b.name) cfg.name = String(b.name).slice(0, 40);
        saveCfg(); heartbeat(); return json(res, 200, { ok: true });
      }
      if (url.pathname === '/api/pause') { cfg.paused = !!b.paused; saveCfg(); await heartbeat(); note(cfg.paused ? '⏸ paused — running jobs went back to the HQ' : '▶ lending again'); return json(res, 200, { ok: true }); }
      if (url.pathname === '/api/unpair') { for (const r of S.running.values()) abort(r, 'unpaired', true); cfg.token = ''; cfg.workerId = ''; saveCfg(); S.conn = { ok: false, error: 'not paired', lastOk: 0 }; return json(res, 200, { ok: true }); }
      if (url.pathname === '/api/message') { await reply(String(b.text || '').slice(0, 4000), 'chat'); return json(res, 200, { ok: true }); }
      if (url.pathname === '/api/diag') return json(res, 200, { text: await diagnostics() });
      return json(res, 404, { error: 'not found' });
    }
    const f = url.pathname === '/' ? 'index.html' : path.basename(url.pathname);
    const file = path.join(PUBLIC, f);
    if (!fs.existsSync(file)) return json(res, 404, { error: 'not found' });
    res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html; charset=utf-8' : f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'image/svg+xml', 'cache-control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  } catch (e) { json(res, 400, { error: e.message }); }
});

// ---------- start / stop ----------
async function main() {
  if (flag('--hq') && flag('--key')) {
    try { const r = await pair({ hq: flag('--hq'), key: flag('--key'), name: flag('--name'), headers: flags('--header') }); console.log(`✅ paired as ${r.name}${r.warning ? ` — ⚠ ${r.warning}` : ''}`); }
    catch (e) { console.error(`✖ pairing failed: ${e.message}`); process.exit(1); }
  }
  if (!args.includes('--no-ui')) {
    server.on('error', (e) => { console.error(`✖ worker page: ${e.message} (another worker running? --port N)`); process.exit(1); });
    server.listen(PORT, '127.0.0.1', () => console.log(`🤝 lactory worker — page: http://127.0.0.1:${PORT}${cfg.token ? ` · paired with ${parseHq(cfg.hq).base} as ${cfg.name}` : ' · not paired yet: open the page'}`));
  }
  await info();
  // containers of jobs from a previous run of this worker (crash, kill -9, reboot) — the HQ gave those jobs away long ago
  if (S.info.docker?.ok) { const old = (await run('docker', ['ps', '-aq', '--filter', 'label=af-job'])).out.split('\n').filter(Boolean); const named = (await run('docker', ['ps', '-aq', '--filter', 'name=af-job-'])).out.split('\n').filter(Boolean); const all = [...new Set([...old, ...named])]; if (all.length) { await run('docker', ['rm', '-f', ...all]); note(`🧹 removed ${all.length} leftover job container(s) from an earlier run`); } }
  if (S.info.docker?.ok === false) console.log(`⚠ ${S.info.docker.error} — start Docker Desktop / OrbStack; the worker waits for it`);
  heartbeat();
  setInterval(heartbeat, 10_000);
  pollLoop();
}
// Ctrl+C / kill: hand every running job back right away, so no factory waits for a lease to run out
let stopping = false;
async function shutdown(sig) {
  if (stopping) process.exit(130); stopping = true; S.stopping = true;
  console.log(`\n⏹ ${sig}: giving ${S.running.size} running job(s) back to the HQ…`);
  for (const r of S.running.values()) abort(r, `the worker was stopped (${sig})`, true);
  const t = Date.now(); while (S.running.size && Date.now() - t < 8000) await sleep(200);
  try { if (cfg.token) await hq('/worker/api/heartbeat', { info: { ...S.info, paused: true, blocked: 'shutting down' }, running: [], bye: true }, 5000); } catch {}
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
main();
