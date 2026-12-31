#!/usr/bin/env node
// 🤝 Run one CI step on a REMOTE WORKER (another machine lending CPU to the HQ), or say "run it here" — never wait forever.
//   node factory/bin/remote-run.mjs <step> [project]        (make ci calls it for the steps in CI_REMOTE)
//   node factory/bin/remote-run.mjs <step> [project] [--env KEY=value …] [--timeout min]   any make target, with variables
//     (KEY in capitals; empty values are left out). A step that prints `AF-DECLINE: <why>` and fails ON THE WORKER means "not on this machine" → exit 75, run it here.
// Exit: 0 = passed on a worker · 1 = failed on a worker (a real failure: the log above is the step's own output) ·
//       75 = not done remotely (no worker free, worker lost, HQ down, infra trouble …) → make ci runs the step locally.
// The code goes as a git snapshot commit (tracked + untracked, not ignored files; the tree and its index stay untouched) pushed
// to the HQ's per-factory repo; the worker fetches it from there. AF_REMOTE=0 turns this off; AF_REMOTE_OUT=<file> receives
// the worker's name (make ci shows "step=42s@MacBook").
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const LOCAL = 75;
const argv = process.argv.slice(2); const pos = []; const vars = {}; let timeoutMin = 0;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--env') { const m = String(argv[++i] || '').match(/^([A-Z][A-Z0-9_]{0,40})=(.*)$/s); if (m && m[2] !== '') vars[m[1]] = m[2]; }
  else if (argv[i] === '--timeout') timeoutMin = Number(argv[++i]) || 0;
  else pos.push(argv[i]);
}
const step = pos[0];
const tree = process.cwd();
const project = pos[1] || process.env.PROJECT || path.basename(tree);
const factory = process.env.AF_FACTORY || project;
import { AF_HOME } from '../lib/af-home.mjs';
const HQ = process.env.AF_HQ_URL || `http://127.0.0.1:${process.env.AF_HQ_PORT || 4300}`;
const say = (t) => console.log(t);
let reported = false;
/** Hand the step back (make ci runs it here) — and tell the HQ why, so it can see demand the worker pool did not serve. */
const back = async (why) => {
  say(`↩ ${why}`);
  if (!reported && key && step) { reported = true; try { await fetch(HQ + '/api/workers/local', { method: 'POST', headers: H, body: JSON.stringify({ factory, tree: path.basename(tree), step, reason: why }), signal: AbortSignal.timeout(1500) }); } catch {} }
  process.exit(LOCAL);
};
if (!step || !/^[a-z][a-z0-9-]*$/.test(step)) { say('↩ usage: remote-run.mjs <step> [project]'); process.exit(LOCAL); }
if (process.env.AF_REMOTE === '0') { say('↩ remote workers are off here (AF_REMOTE=0)'); process.exit(LOCAL); }

var key; try { key = fs.readFileSync(path.join(AF_HOME, 'workers', 'submit.key'), 'utf8').trim(); } catch { say('↩ no HQ worker pool on this host'); process.exit(LOCAL); }
var H = { 'content-type': 'application/json', 'x-factory-ui': '1', 'x-af-submit-key': key };
const get = async (p, ms = 8000) => { const r = await fetch(HQ + p, { headers: H, signal: AbortSignal.timeout(ms) }); return { ok: r.ok, status: r.status, j: await r.json().catch(() => ({})) }; };
const post = async (p, b, ms = 15_000) => { const r = await fetch(HQ + p, { method: 'POST', headers: H, body: JSON.stringify(b || {}), signal: AbortSignal.timeout(ms) }); return { ok: r.ok, status: r.status, j: await r.json().catch(() => ({})) }; };
const git = (args, env = {}) => execFileSync('git', args, { cwd: tree, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 }).toString().trim();

async function main() {
  // 1) anyone free? (cheap — no snapshot when nobody can take it)
  // AF_REMOTE_WAIT=<s>: a worker is online but busy → wait that long for a slot.
  const until = Date.now() + (Number(process.env.AF_REMOTE_WAIT) || 0) * 1000;
  for (;;) {
    let a;
    try { a = await get('/api/workers/available', 3000); } catch { return back('HQ not reachable'); }
    if (a.ok && a.j.free) break;
    if (!a.ok || !a.j.online || Date.now() >= until) return back(a.ok ? `no remote worker free (${a.j.online || 0} online)` : `HQ said ${a.status}`);
    await new Promise((r) => setTimeout(r, 5000));
  }

  // 2) snapshot: a commit of the working tree as it is, made with a throwaway index
  const id = `${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
  const ref = `refs/af-jobs/${id}`;
  const idx = path.join(os.tmpdir(), `af-remote-${id}.index`);
  let sha;
  try {
    const env = { GIT_INDEX_FILE: idx, GIT_AUTHOR_NAME: 'lactory', GIT_AUTHOR_EMAIL: 'af@localhost', GIT_COMMITTER_NAME: 'lactory', GIT_COMMITTER_EMAIL: 'af@localhost' };
    git(['read-tree', 'HEAD'], env);
    git(['add', '-A'], env);
    const treeSha = git(['write-tree'], env);
    sha = git(['commit-tree', treeSha, '-p', 'HEAD', '-m', `af remote ${step} ${path.basename(tree)}`], env);
    const bare = path.join(AF_HOME, 'workers', 'git', `${factory}.git`);
    if (!fs.existsSync(path.join(bare, 'HEAD'))) { fs.mkdirSync(bare, { recursive: true }); execFileSync('git', ['init', '-q', '--bare', bare]); }
    const refs = [`${sha}:${ref}`];
    try { git(['rev-parse', '-q', '--verify', 'refs/heads/main']); refs.push('+refs/heads/main:refs/heads/main'); } catch {}
    git(['push', '-q', '--no-verify', bare, ...refs]);
  } catch (e) { return back(`snapshot failed: ${String(e.stderr || e.message).trim().split('\n').pop()}`); }
  finally { fs.rmSync(idx, { force: true }); }

  // 3) the job: what to prepare on the worker (each only when its key files changed there) and the step
  const ls = (dir) => { try { return git(['ls-files', dir]).split('\n').filter(Boolean); } catch { return []; } };
  const prepare = process.env.AF_REMOTE_PREPARE ? JSON.parse(process.env.AF_REMOTE_PREPARE) : [
    { name: 'image', target: 'worker-image', keyFiles: ls('docker/php').slice(0, 10) },
    { name: 'deps', target: 'worker-deps', keyFiles: ['composer.lock', 'package-lock.json'].filter((f) => fs.existsSync(path.join(tree, f))) },
  ];
  let sub;
  try { sub = await post('/api/workers/jobs', { factory, project, tree: path.basename(tree), step, ref, sha, prepare, env: vars, ...(timeoutMin ? { timeoutMin } : {}) }); } catch { return back('HQ not reachable'); }
  if (!sub.ok) return back(`HQ refused the job: ${sub.j.error || sub.status}`);

  // 4) follow it: stream the worker's log; any sign of trouble → hand back (make ci runs it here)
  let offset = 0; let unreachableSince = 0; let announced = false; let done = false;
  const cancel = async (why) => { if (done) return; done = true; try { await post(`/api/workers/jobs/${id}/cancel`, {}, 3000); } catch {} if (why) say(`⏹ ${why}`); };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, async () => { await cancel(`interrupted (${sig})`); process.exit(130); });
  for (;;) {
    await new Promise((r) => setTimeout(r, 1500));
    let s;
    try { s = await get(`/api/workers/jobs/${id}?offset=${offset}`); unreachableSince = 0; }
    catch { unreachableSince ||= Date.now(); if (Date.now() - unreachableSince > 30_000) { await cancel(); return back('HQ unreachable for 30 s'); } continue; }
    if (s.status === 404) return back('the HQ lost the job (restarted?)');
    const j = s.j;
    if (j.log) { process.stdout.write(j.log); offset = j.offset; }
    if (!announced && j.worker && j.status !== 'queued') { announced = true; say(`🤝 ${step} runs on ${j.worker}`); }
    if (j.verdict === 'wait') continue;
    done = true;
    if (j.verdict === 'pass' || j.verdict === 'fail') {
      if (process.env.AF_REMOTE_OUT) fs.writeFileSync(process.env.AF_REMOTE_OUT, String(j.worker || 'remote').replace(/\s+/g, '-'));
      process.exit(j.verdict === 'pass' ? 0 : 1);
    }
    return back(`${j.status} on ${j.worker || 'the pool'}${j.error ? `: ${j.error}` : ''}`);
  }
}
main().catch((e) => back(`remote-run error: ${e.message}`));
