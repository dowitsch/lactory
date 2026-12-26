#!/usr/bin/env node
// 🔬 Janitor deep tracking — reads the raw Claude Code transcripts of every factory session and subagent run
// and finds token leaks: start-context bloat, long-lived contexts, re-reads, exploration before the first edit,
// repeated CI runs, expensive agents per card.
// Usage: node factory/bin/janitor-deep.mjs [--hours 6] [--json] [--runs 15]
// Read-only. Est $ = list-price ratios (input 1 · output 5 · cache write 2 (1-hour TTL, this harness) · cache read 0.1) × $/MTok input (opus 5 · sonnet 3 · haiku 1).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const HOURS = Number(opt('hours', 6));
const SHOW = Number(opt('runs', 15));
const since = Date.now() - HOURS * 3600e3;
const PROJ = path.join(os.homedir(), '.claude/projects');
const { project } = await import('../lib/project.mjs');
const mine = project.home.replace(/[^A-Za-z0-9]/g, '-') + '-'; // transcripts of every tree of THIS project
const dirs = fs.readdirSync(PROJ).filter((d) => d.startsWith(mine)).map((d) => path.join(PROJ, d));

const PRICE = { opus: 5, sonnet: 3, haiku: 1 };
const fam = (m = '') => (m.match(/opus|sonnet|haiku/) || ['opus'])[0];
const cost = (u, model) => ((u.input + 5 * u.output + 2 * u.cacheWrite + 0.1 * u.cacheRead) * PRICE[fam(model)]) / 1e6;
const tokOf = (x) => Math.round(x / 1000) + 'k';

function readLines(f) { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } }

/** Analyse one transcript (main session or subagent run). */
function analyse(file, meta = {}) {
  const L = readLines(file);
  const calls = new Map(); // msg id → {usage, ts, model}
  const tools = {}, reads = {}, bash = {};
  let firstEdit = null, explore = 0, first = null, last = null, prompt = '';
  for (const e of L) {
    const ts = Date.parse(e.timestamp || '') || null;
    if (ts) { first ??= ts; last = ts; }
    if (e.type === 'user' && !prompt && typeof e.message?.content === 'string') prompt = e.message.content;
    if (e.type !== 'assistant' || !e.message) continue;
    const m = e.message;
    if (m.id && m.usage) calls.set(m.id, { u: m.usage, ts, model: m.model });
    for (const c of m.content || []) {
      if (c.type !== 'tool_use') continue;
      tools[c.name] = (tools[c.name] || 0) + 1;
      const inp = c.input || {};
      if (c.name === 'Read' && inp.file_path) reads[inp.file_path] = (reads[inp.file_path] || 0) + 1;
      if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(c.name)) firstEdit ??= ts;
      else if (!firstEdit && /^(Read|Grep|Glob|Bash)$/.test(c.name)) explore++;
      if (c.name === 'Bash' && inp.command) {
        const k = (inp.command.match(/make [a-z-]+|php artisan test|vendor\/bin\/\w+|npm run [\w:-]+|git \w+|cat |sed -n|grep /) || ['other'])[0].trim();
        bash[k] = (bash[k] || 0) + 1;
      }
    }
  }
  const u = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let startCtx = 0, maxCtx = 0, model = meta.model || null, inWin = false;
  let n = 0;
  for (const { u: x, ts, model: mm } of calls.values()) {
    // main sessions live for days: count only calls inside the window (245830a5 showed 300 calls/$45 for 31 real calls, 2026-12-26)
    if (meta.window && !(ts && ts >= since)) continue;
    n++;
    u.input += x.input_tokens || 0; u.output += x.output_tokens || 0;
    u.cacheRead += x.cache_read_input_tokens || 0; u.cacheWrite += x.cache_creation_input_tokens || 0;
    const ctx = (x.input_tokens || 0) + (x.cache_read_input_tokens || 0) + (x.cache_creation_input_tokens || 0);
    if (!startCtx) startCtx = ctx;
    maxCtx = Math.max(maxCtx, ctx);
    model = mm || model;
    if (ts && ts >= since) inWin = true;
  }
  const dupReads = Object.values(reads).reduce((s, n) => s + Math.max(0, n - 1), 0);
  const task = (meta.description || prompt).match(/T-\d{3}/)?.[0] || null;
  return { file, type: meta.agentType || 'main', model, task, desc: (meta.description || prompt.split('\n')[0]).slice(0, 50),
    calls: n, u, est: cost(u, model || ''), startCtx, maxCtx, avgCtx: n ? Math.round((u.input + u.cacheRead + u.cacheWrite) / n) : 0,
    tools, dupReads, readFiles: Object.keys(reads).length, explore, bash, first, last, inWin };
}

// ---- collect runs (subagents) and main sessions touched in the window
const runs = [], mains = [];
for (const d of dirs) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (f.endsWith('.jsonl') && fs.statSync(p).mtimeMs >= since) { const a = analyse(p, { window: true }); a.lane = path.basename(d).replace(/^-home-[^-]+-/, ''); if (a.inWin) mains.push(a); }
    const sub = path.join(d, f, 'subagents');
    if (!fs.existsSync(sub) || !fs.statSync(sub).isDirectory()) continue;
    for (const g of fs.readdirSync(sub)) {
      if (!g.endsWith('.jsonl')) continue;
      const q = path.join(sub, g);
      if (fs.statSync(q).mtimeMs < since) continue;
      let meta = {}; try { meta = JSON.parse(fs.readFileSync(q.replace(/\.jsonl$/, '.meta.json'), 'utf8')); } catch {}
      const a = analyse(q, meta);
      if (a.inWin && a.calls) runs.push(a);
    }
  }
}

// ---- static start-context drivers (loaded into EVERY session + subagent)
const ROOT = process.env.FACTORY_ROOT || project.dirs.team;
const sizeTok = (f) => { try { return Math.round(fs.statSync(path.join(ROOT, f)).size / 4); } catch { return 0; } };
const always = { 'CLAUDE.md': sizeTok('CLAUDE.md'), 'AGENTS.md': sizeTok('AGENTS.md'), 'factory/learnings.md': sizeTok('factory/learnings.md') };

// ---- aggregate by agent type
const byType = {};
for (const r of runs) {
  const t = (byType[r.type] ||= { runs: 0, est: 0, calls: 0, startCtx: 0, maxCtx: 0, dup: 0, explore: 0, ci: 0, model: r.model });
  t.runs++; t.est += r.est; t.calls += r.calls; t.startCtx += r.startCtx; t.maxCtx = Math.max(t.maxCtx, r.maxCtx); t.dup += r.dupReads; t.explore += r.explore;
  t.ci += (r.bash['make ci'] || 0);
}
const totalRuns = runs.reduce((s, r) => s + r.est, 0), totalMain = mains.reduce((s, m) => s + m.est, 0);
const out = { hours: HOURS, totalEst: totalRuns + totalMain, subagentsEst: totalRuns, mainEst: totalMain, always, byType, mains: mains.map(({ tools, bash, ...m }) => m), runs: runs.sort((a, b) => b.est - a.est).slice(0, SHOW).map(({ tools, ...r }) => r) };
if (args.includes('--json')) { console.log(JSON.stringify(out, null, 2)); process.exit(0); }

const bar = (v, max, w = 20) => '█'.repeat(Math.max(0, Math.round((v / (max || 1)) * w))).padEnd(w, '·');
console.log(`🔬 Deep tracking — last ${HOURS}h · est $${out.totalEst.toFixed(0)} (subagents $${totalRuns.toFixed(0)} · main sessions $${totalMain.toFixed(0)}) · ${runs.length} subagent runs`);
console.log(`\n📦 loaded into EVERY session/subagent: ${Object.entries(always).map(([f, t]) => `${f} ~${tokOf(t)}`).join(' · ')} (+ system prompt, tools, agent prompt, skills)`);

console.log(`\n🤖 by agent type        runs   est$   $/run  calls/run  start ctx  max ctx  dup reads/run  explore/run  make ci/run`);
const types = Object.entries(byType).sort((a, b) => b[1].est - a[1].est), maxT = types[0]?.[1].est || 1;
for (const [n, t] of types) {
  console.log(`  ${n.padEnd(22)} ${String(t.runs).padStart(4)} ${('$' + t.est.toFixed(0)).padStart(6)} ${('$' + (t.est / t.runs).toFixed(2)).padStart(7)} ${String(Math.round(t.calls / t.runs)).padStart(10)} ${tokOf(t.startCtx / t.runs).padStart(10)} ${tokOf(t.maxCtx).padStart(8)} ${(t.dup / t.runs).toFixed(1).padStart(14)} ${(t.explore / t.runs).toFixed(0).padStart(12)} ${(t.ci / t.runs).toFixed(1).padStart(12)}  ${bar(t.est, maxT, 12)} ${fam(t.model)}`);
}

console.log(`\n🧠 main sessions (each API call re-reads the whole context)`);
for (const m of mains.sort((a, b) => b.est - a.est)) console.log(`  ${m.lane.padEnd(14)} ${m.file.split('/').pop().slice(0, 8)}  ${String(m.calls).padStart(5)} calls · avg ctx ${tokOf(m.avgCtx).padStart(5)} · max ${tokOf(m.maxCtx).padStart(5)} · est $${m.est.toFixed(0)}  ${fam(m.model)}`);

console.log(`\n💸 most expensive subagent runs`);
for (const r of out.runs) console.log(`  ${('$' + r.est.toFixed(2)).padStart(7)} ${r.type.padEnd(22)} ${String(r.task || '').padEnd(6)} ${String(r.calls).padStart(4)} calls · ctx ${tokOf(r.startCtx)}→${tokOf(r.maxCtx)} · ${r.dupReads} re-reads · ${r.explore} explore · ci×${r.bash['make ci'] || 0}  "${r.desc}"`);

// ---- leak signals
const leaks = [];
const startAvg = runs.reduce((s, r) => s + r.startCtx, 0) / (runs.length || 1);
leaks.push(`start context avg ${tokOf(startAvg)}/subagent × ${runs.length} runs = ${tokOf(startAvg * runs.length)} tokens just to boot`);
const dup = runs.reduce((s, r) => s + r.dupReads, 0); if (dup) leaks.push(`${dup} re-reads of files already in context`);
const ciRuns = runs.reduce((s, r) => s + (r.bash['make ci'] || 0), 0); if (ciRuns) leaks.push(`${ciRuns} make ci runs inside subagents (${(ciRuns / (runs.length || 1)).toFixed(1)}/run)`);
for (const m of mains) if (m.maxCtx > 150e3) leaks.push(`${m.lane} session ${m.file.split('/').pop().slice(0, 8)} context peaked at ${tokOf(m.maxCtx)} — every call pays it`);
console.log(`\n🚰 leak signals\n${leaks.map((l) => `  • ${l}`).join('\n')}`);
