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
//   node hq/workers.mjs capacity [<w-…> auto|<n> ["why"]]   jobs at once: the HQ's auto tuning log, or pin n (≤ the human's ceiling) / back to auto
//   node hq/workers.mjs probe <w-…> [--factory slug] [--steps types,test-js] [--max n] [--wait]   load test: real CI steps at 1, 2, 3 … at once
//   node hq/workers.mjs refuse|accept <factory> <step…>   keep a step off all workers for one factory (runs locally), or allow it again
//   node hq/workers.mjs probes                     past probes: per level p50, jobs/min, load, where it stopped, the recommendation
//   node hq/workers.mjs offload                    per factory: steps done remotely vs locally (and why locally) in 24 h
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
      if (w.cap || i.slotsMode) console.log(`   📈 ${w.slots} at once · ${i.slotsMode === 'auto' ? `auto (${w.cap?.probeSlots ? 'probing' : w.cap?.pin ? `pinned ${w.cap.pin}` : w.cap?.mode || 'ramping'}) · ceiling ${i.maxSlots}${w.cap?.knee ? ` · knee ${w.cap.knee}` : ''}` : 'fixed by the human'} · mem free ${i.memFreePct ?? '?'}%${w.capLog?.[0] ? ` · last change ${ago(w.capLog[0].ts)}: ${w.capLog[0].why}` : ''}`);
      if (w.day) console.log(`   24 h: ${w.day.jobs} jobs · ✅ ${w.day.passed} ❌ ${w.day.failed} ⚙ infra ${w.day.infra} · lost ${w.day.lost} · busy ${Math.round(w.day.busyMs / 60000)} min · ${Object.entries(w.day.steps).map(([k, v]) => `${k} p50 ${v.p50}s (n ${v.n})`).join(', ')}`);
      for (const r of w.running) console.log(`   ▶ ${r.factory}/${r.tree} ${r.step} · ${r.phase || 'starting'} · ${ago(r.since)} · ${r.id}`);
    }
    if (s.active.filter((j) => j.status === 'queued').length) console.log(`\n⏳ queued: ${s.active.filter((j) => j.status === 'queued').map((j) => `${j.factory}/${j.tree} ${j.step}`).join(', ')}`);
    for (const [f, o] of Object.entries(s.offload || {})) console.log(`\n🏭 ${f}: ${o.share}% of CI steps remote in 24 h (${o.remote} remote, ${o.local} local${Object.keys(o.reasons).length ? ` — local because: ${Object.entries(o.reasons).map(([k, v]) => `${k} ×${v}`).join(', ')}` : ''})`);
    if (s.probing) console.log(`\n🔬 probe running: ${s.probing.id} on ${s.probing.name} — ${s.probing.log.at(-1)?.text || ''}`);
    printIssues(s.issues);
  } else if (cmd === 'capacity') {
    const id = args[1];
    if (/^w-/.test(id || '') && args[2]) {
      const v = args[2]; const why = args.slice(3).join(' ');
      const r = await post(`/api/workers/${id}/capacity`, v === 'auto' ? { auto: true, by: by(), why } : { pin: Number(v), by: by(), why });
      console.log(`→ ${id}: ${r.slots} at once${r.pin ? ` (pinned ${r.pin})` : ' (auto)'}`);
    } else {
      const s = await get('/api/workers');
      for (const w of s.workers.filter((x) => !x.revoked && (!id || x.id === id))) {
        console.log(`\n${w.name} (${w.id}): ${w.slots} at once · ${w.info?.slotsMode} · ceiling ${w.info?.maxSlots} · ${w.cap?.pin ? `pinned ${w.cap.pin}` : w.cap?.mode || ''}${w.cap?.knee ? ` · knee ${w.cap.knee} (${ago(w.cap.kneeAt)})` : ''}`);
        const ld = (w.load || []).slice(-30); if (ld.length) console.log(`   load/CPU last ${Math.round((Date.now() - ld[0].ts) / 60000)} min: ${ld.map((x) => (x.load1 / (w.info?.cpus || 1)).toFixed(1)).join(' ')} · mem free min ${Math.min(...ld.map((x) => x.mem ?? 100))}% · busy ${ld.filter((x) => x.holding >= w.slots).length}/${ld.length}`);
        for (const e of w.capLog || []) console.log(`   ${new Date(e.ts).toISOString().slice(5, 16)} ${e.from}→${e.to} ${e.mode} (${e.by}) — ${e.why}`);
      }
    }
  } else if (cmd === 'probe') {
    const id = args[1]; if (!/^w-/.test(id || '')) throw new Error('usage: probe <w-id> [--factory slug] [--steps types,test-js] [--max n] [--wait]');
    const r = await post(`/api/workers/${id}/probe`, { factory: opt('--factory'), steps: opt('--steps') ? opt('--steps').split(',') : undefined, max: Number(opt('--max', 0)), by: by() });
    console.log(`🔬 probe ${r.id} started — levels ${r.levels.join(', ')}. Each new level warms its workdirs first (not measured). Follow: node hq/workers.mjs status · result: node hq/workers.mjs probes (also lands in the Chief's inbox)`);
    if (args.includes('--wait')) { for (;;) { await new Promise((ok) => setTimeout(ok, 15_000)); const s = await get('/api/workers'); if (!s.probing || s.probing.id !== r.id) { printProbe(s.probes.find((p) => p.id === r.id)); break; } console.log(`… ${s.probing.log.at(-1)?.text || ''}`); } }
  } else if (cmd === 'probes') {
    for (const p of (await get('/api/workers')).probes) printProbe(p);
  } else if (cmd === 'offload') {
    const s = await get('/api/workers');
    for (const [f, o] of Object.entries(s.offload || {})) console.log(`${f}: ${o.share}% remote · ${o.remote} remote · ${o.local} local · ${JSON.stringify(o.reasons)}`);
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
  } else if (cmd === 'refuse' || cmd === 'accept') { // refuse|accept <factory> <step…> — keep a step off all workers for one factory
    const { FILES } = await import('../lib/workers.mjs'); const fs = await import('node:fs');
    const [slug, ...steps] = args.slice(1);
    let c = {}; if (fs.existsSync(FILES.cfg)) c = JSON.parse(fs.readFileSync(FILES.cfg, 'utf8'));
    if (slug && !steps.length) throw new Error(`usage: ${cmd} <factory> <step…>`);
    if (slug) {
      const cur = new Set(c.refuse?.[slug] || []); for (const s of steps) cmd === 'refuse' ? cur.add(s) : cur.delete(s);
      c.refuse = { ...(c.refuse || {}), [slug]: [...cur] }; if (!cur.size) delete c.refuse[slug];
      fs.writeFileSync(`${FILES.cfg}.tmp`, JSON.stringify(c, null, 2)); fs.renameSync(`${FILES.cfg}.tmp`, FILES.cfg);
    }
    console.log(`refused steps (run locally): ${JSON.stringify(c.refuse || {})}`);
  } else if (cmd === 'messages') {
    const id = /^w-/.test(args[1] || '') ? args[1] : '';
    const m = (await get(`/api/workers/messages${id ? `?worker=${id}` : ''}`)).messages;
    for (const x of m.slice(-Number(opt('--n', 20)))) printMsg(x);
  } else {
    const fs = await import('node:fs');
    console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 15).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  }
}
function by() { return process.env.FACTORY_AGENT === 'chief-janitor' ? 'chief' : 'human'; }
function printProbe(p) {
  if (!p) return;
  console.log(`\n🔬 ${p.id} · ${p.name} · ${p.factory} ${p.steps.join('+')} · ${p.status}${p.error ? ` (${p.error})` : ''} · ${new Date(p.startedAt).toISOString().slice(5, 16)} · by ${p.by}`);
  for (const l of p.verdict?.levels || []) console.log(`   ${String(l.k).padStart(2)} at once${l.step ? ` ${l.step}` : ''}: p50 ${l.p50s}s · ${l.perMin} jobs/min · load ${l.maxLoad}/CPU · mem ${l.minMem ?? '?'}%${l.stop ? `  ✋ ${l.stop}` : ''}`);
  if (p.verdict) console.log(`   → recommended ${p.verdict.recommended} at once`);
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
