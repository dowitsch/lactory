#!/usr/bin/env node
// 🤝 Remote workers — the Chief's (and your) command line. Talks to the running HQ (http://127.0.0.1:$AF_HQ_PORT).
//
//   node hq/workers.mjs status                     the pool: who is online, lending, busy; 24 h numbers; open issues
//   node hq/workers.mjs issues                     what the HQ found wrong (offline with jobs lost, infra failures, slow, versions)
//   node hq/workers.mjs jobs [--worker w-…] [--n 30]  recent jobs: step, worker, outcome, phase timings
//   node hq/workers.mjs log <job-id>               the full log of one job (fetch / image / deps / run, as the worker streamed it)
//   node hq/workers.mjs tell <w-…> "text"          message a worker; its own agent answers when the human enabled it there
//   node hq/workers.mjs diag <w-…> [--wait 90]     ask the worker for a diagnostic report (docker, disk, caches, last errors)
//   node hq/workers.mjs messages [<w-…>] [--n 20]  the conversation with a worker (incl. its agent's answers and proposed patches)
//   node hq/workers.mjs update <w-…>               ask the worker to update its agent-factory code from this HQ (when idle)
//
// Patches a worker's agent proposes land in AF_HOME/workers/patches/<id>.patch: review, apply in your kit tree, verify, commit,
// bash hq/chief-apply.sh — the workers then update themselves from the HQ (auto-update) and the issue should disappear.
const PORT = process.env.AF_HQ_PORT || 4300;
const BASE = process.env.AF_HQ_URL || `http://127.0.0.1:${PORT}`;
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const get = async (p) => { const r = await fetch(BASE + p, { signal: AbortSignal.timeout(10_000) }); if (!r.ok) throw new Error(`${p}: HTTP ${r.status} ${await r.text()}`); return r.json(); };
const post = async (p, b) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-factory-ui': '1' }, body: JSON.stringify(b || {}), signal: AbortSignal.timeout(10_000) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); return j; };
const ago = (ts) => { if (!ts) return 'never'; const s = Math.round((Date.now() - ts) / 1000); return s < 90 ? `${s}s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };
const sec = (ms) => (ms == null ? '—' : `${Math.round(ms / 1000)}s`);

async function main() {
  const cmd = args[0] || 'status';
  if (cmd === 'status') {
    const s = await get('/api/workers');
    const live = s.workers.filter((w) => !w.revoked);
    console.log(`🤝 ${live.length} worker(s) · HQ ${String(s.hqVersion).slice(0, 8)} · 24 h: ${s.totals.jobs} jobs, ${s.totals.passed} passed, ${s.totals.failed} failed, ${s.totals.handedBack} handed back to the factories, ${s.totals.busyMin} min of work done remotely`);
    for (const w of live) {
      const i = w.info || {};
      console.log(`\n${w.online ? (w.reason ? '🟡' : '🟢') : '⚪'} ${w.name} (${w.id}) — ${w.online ? (w.reason || 'free') : `offline, last seen ${ago(w.lastSeen)}`}`);
      console.log(`   ${i.os || '?'} ${i.arch || ''} · ${i.cpus || '?'} CPUs · ${i.memGB || '?'} GB · load ${i.load1 ?? '?'} · disk free ${i.diskFreeGB ?? '?'} GB · power ${i.power || '?'} · slots ${i.slots} · docker ${i.docker?.ok ? i.docker.version : `✖ ${i.docker?.error || '?'}`} · worker ${String(i.version || '?').slice(0, 8)}${i.autoUpdate ? ' (auto-update)' : ''} · agent ${i.agent ? 'on' : 'off'} · connects 24h ${w.connects}`);
      if (w.day) console.log(`   24 h: ${w.day.jobs} jobs · ✅ ${w.day.passed} ❌ ${w.day.failed} ⚙ infra ${w.day.infra} · lost ${w.day.lost} · busy ${Math.round(w.day.busyMs / 60000)} min · ${Object.entries(w.day.steps).map(([k, v]) => `${k} p50 ${v.p50}s (n ${v.n})`).join(', ')}`);
      for (const r of w.running) console.log(`   ▶ ${r.factory}/${r.tree} ${r.step} · ${r.phase || 'starting'} · ${ago(r.since)} · ${r.id}`);
    }
    if (s.active.filter((j) => j.status === 'queued').length) console.log(`\n⏳ queued: ${s.active.filter((j) => j.status === 'queued').map((j) => `${j.factory}/${j.tree} ${j.step}`).join(', ')}`);
    printIssues(s.issues);
  } else if (cmd === 'issues') {
    printIssues((await get('/api/workers')).issues, true);
  } else if (cmd === 'jobs') {
    const s = await get('/api/workers');
    const w = opt('--worker'); const n = Number(opt('--n', 30));
    for (const j of s.recent.filter((x) => !w || x.workerId === w || (x.lostOn || []).includes(w)).slice(0, n)) {
      const ph = Object.entries(j.phases || {}).map(([k, v]) => `${k} ${sec(v)}`).join(' · ');
      console.log(`${new Date(j.endedAt).toISOString().slice(5, 19)} ${j.status.padEnd(9)} ${j.factory}/${j.tree} ${j.step.padEnd(14)} ${String(j.workerName || '—').padEnd(14)} ${ph}${j.error ? ` · ${String(j.error).slice(0, 120)}` : ''}  ${j.id}`);
    }
  } else if (cmd === 'log') {
    const id = args[1]; if (!id) throw new Error('usage: log <job-id>');
    const s = await get(`/api/workers/jobs/${id}`);
    console.log(`${s.status} · worker ${s.worker || '—'} · phase ${s.phase || '—'} · exit ${s.exitCode ?? '—'}${s.error ? ` · ${s.error}` : ''}`);
    console.log(s.events.map((e) => `  ${new Date(e.ts).toISOString().slice(11, 19)} ${e.text}`).join('\n'));
    process.stdout.write(s.log);
  } else if (cmd === 'tell' || cmd === 'diag' || cmd === 'update') {
    const id = args[1]; if (!/^w-/.test(id || '')) throw new Error(`usage: ${cmd} <w-id> ${cmd === 'tell' ? '"text"' : ''}`);
    const text = cmd === 'tell' ? args.slice(2).filter((a) => a !== '--wait' && !/^\d+$/.test(a)).join(' ') : cmd === 'diag' ? 'run diagnostics' : 'update from the HQ when idle';
    if (!text) throw new Error('nothing to say');
    const from = process.env.FACTORY_AGENT === 'chief-janitor' ? 'chief' : 'human';
    const since = Date.now();
    const r = await post(`/api/workers/${id}/message`, { text, kind: cmd === 'tell' ? 'chat' : cmd, from });
    console.log(`→ sent (${r.id}) as ${from}`);
    const wait = Number(opt('--wait', cmd === 'diag' ? 90 : cmd === 'tell' ? 0 : 0));
    if (wait > 0) {
      const until = Date.now() + wait * 1000;
      while (Date.now() < until) {
        await new Promise((ok) => setTimeout(ok, 3000));
        const m = (await get(`/api/workers/messages?worker=${id}&since=${since}`)).messages.filter((x) => x.from.startsWith('worker'));
        if (m.length) { for (const x of m) printMsg(x); return; }
      }
      console.log(`… no answer within ${wait}s (offline? check: node hq/workers.mjs status). Answers also arrive in your inbox.`);
    }
  } else if (cmd === 'messages') {
    const id = /^w-/.test(args[1] || '') ? args[1] : '';
    const m = (await get(`/api/workers/messages${id ? `?worker=${id}` : ''}`)).messages;
    for (const x of m.slice(-Number(opt('--n', 20)))) printMsg(x);
  } else {
    const fs = await import('node:fs');
    console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 14).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  }
}
function printIssues(issues, verbose = false) {
  if (!issues.length) { console.log('\n✅ no worker issues'); return; }
  console.log(`\n${issues.length} issue(s):`);
  for (const i of issues) console.log(`${i.severity === 'bad' ? '🔴' : i.severity === 'warn' ? '🟡' : 'ℹ'} ${i.text}${verbose || i.severity !== 'info' ? `\n   → ${i.hint}` : ''}`);
}
function printMsg(x) {
  console.log(`\n[${new Date(x.ts).toISOString().slice(5, 16)}] ${x.from}${x.kind !== 'chat' ? ` (${x.kind})` : ''}:\n${x.text}${x.data?.file ? `\n   patch: ${x.data.file} (${x.data.lines} lines)` : ''}`);
}
main().catch((e) => { console.error(`✖ ${e.message}`); process.exit(1); });
