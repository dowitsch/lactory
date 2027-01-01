#!/usr/bin/env node
// 🚦 Chief flow check — every Chief run, every factory: measured CI time, ship time, idle lanes, host load vs the GOALS.
// Born 2026-12-30: the Chief reported KPIs for hours while foli's make ci took 16–39 min and ships 22–37 min (the human
// found it). Prints one block per factory; ❌/⚠ lines = a goal is missed → the Chief acts (tell janitor/foreman, card, kit).
// Goals: ~/.lactory/chief/goals.json overrides the defaults below (per factory: { "<slug>": { ciP50: 6, … } }).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { weekPace } from '../lib/week-pace.mjs';
import { limitLine, usageLimit } from '../kit/factory/lib/usage-limit.mjs';

const HOME = os.homedir();
import { AF_HOME } from '../lib/af-home.mjs';
const REG = path.join(AF_HOME, 'projects.json');
const GOALS_FILE = path.join(AF_HOME, 'chief/goals.json');
const DEFAULT = { ciP50: 6, ciMax: 12, shipP50: 8, shipMax: 15, approvedMin: 30, idleLaneMin: 15, load: 3, swap: 0.5 };
const hours = Number(process.argv[process.argv.indexOf('--hours') + 1]) || 3;
const goalsAll = (() => { try { return JSON.parse(fs.readFileSync(GOALS_FILE, 'utf8')); } catch { return {}; } })();
const reg = JSON.parse(fs.readFileSync(REG, 'utf8'));
const list = Array.isArray(reg) ? reg : reg.projects || Object.values(reg);

const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };
const m = (s) => Math.round(s / 60);
function tailLines(file, bytes = 8_000_000) {
  try {
    const st = fs.statSync(file); const fd = fs.openSync(file, 'r'); const len = Math.min(bytes, st.size);
    const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, st.size - len); fs.closeSync(fd);
    return buf.toString('utf8').split('\n').slice(1);
  } catch { return []; }
}

// host (all factories share it)
const mi = Object.fromEntries(fs.readFileSync('/proc/meminfo', 'utf8').split('\n').map((l) => l.split(/:\s+/)).filter((x) => x[1]).map(([k, v]) => [k, parseInt(v, 10)]));
const swap = mi.SwapTotal ? 1 - mi.SwapFree / mi.SwapTotal : 0;
const load = os.loadavg(); const cpus = os.cpus().length;
const hostLines = [];
const G0 = { ...DEFAULT, ...(goalsAll['*'] || {}) };
if (load[1] > G0.load * cpus) hostLines.push(`❌ HOST load ${load[1].toFixed(0)} (5 min) on ${cpus} CPUs — goal ≤ ${G0.load * cpus}`);
if (swap > G0.swap) hostLines.push(`${swap > 0.9 ? '❌' : '⚠'} HOST swap ${Math.round(swap * 100)}% — goal ≤ ${Math.round(G0.swap * 100)}% (RAM free ${Math.round((mi.MemAvailable / mi.MemTotal) * 100)}%)`);
console.log(`🖥 host: load ${load.map((x) => x.toFixed(0)).join('/')} on ${cpus} CPUs · swap ${Math.round(swap * 100)}% · RAM free ${Math.round((mi.MemAvailable / mi.MemTotal) * 100)}%`);
for (const l of hostLines) console.log('  ' + l);

for (const f of list) {
  if (!f || !f.slug || f.kind === 'linked' || f.archived) continue; // archived = a saved old factory, only a backup
  const G = { ...G0, ...(goalsAll[f.slug] || {}) };
  const team = f.team || path.join(HOME, 'factories', f.slug, 'app');
  const since = Date.now() - hours * 3600_000;
  let board = []; try { board = (await (await fetch(`${f.api || `http://127.0.0.1:${f.consolePort}`}/api/state`, { signal: AbortSignal.timeout(8000) })).json()).board?.tasks || []; } catch { /* reported below */ }
  const practice = new Set(board.filter((x) => x.practice).map((x) => x.id)); // practice cards never go live: no ship, not counted as shipped
  const ci = {}; const ships = []; const start = {}; const out = [];
  for (const l of tailLines(path.join(team, 'factory/state/events.jsonl'))) {
    let e; try { e = JSON.parse(l); } catch { continue; }
    if (!e.ts || e.ts < since) continue;
    const d = String(e.detail || ''); const s = l;
    let r = d.match(/^(\S+) total=(\d+)s/);
    if (r && s.includes('ci-pass')) (ci[r[1]] = ci[r[1]] || []).push(Number(r[2]));
    r = d.match(/🚀 shipping (T-\d+)/); if (r) start[r[1]] = e.ts;
    r = e.type === 'line' && d.match(/^(T-\d+) .*→ Ship\b/); if (r) start[r[1]] = e.ts; // factories on the framework: waiting for the ship station counts too
    r = d.match(/🚀 (T-\d+): ✅ T-\d+ already in main/); if (r) { delete start[r[1]]; continue; } // nothing to ship: no ship-ok follows (foli T-554: 'running 43 min')
    r = s.match(/ship-(ok|fail)/); const id = (d.match(/T-\d+/) || [])[0];
    if (r && id && start[id]) { ships.push({ id, min: (e.ts - start[id]) / 60000, ok: r[1] === 'ok' }); delete start[id]; }
  }
  console.log(`\n🏭 ${f.slug} — last ${hours} h vs goals`);
  // THROUGHPUT FIRST (2026-12-30: CI seconds were "optimized" while cards shipped fell 22 → 6 per 10 h). Board cards only.
  {
    const W = 6 * 3600_000, t = Date.now();
    const okIn = (a, b) => board.filter((x) => x.status === 'done' && !x.practice && !['UX', 'PERF'].includes(x.lane) && !/⚡/.test(x.title || '') && Date.parse(x.updated || 0) >= a && Date.parse(x.updated || 0) < b).length;
    const now6 = okIn(t - W, t), prev6 = okIn(t - 2 * W, t - W);
    const mark = prev6 && now6 < prev6 * 0.7 ? '❌' : now6 === 0 ? '❌' : '✅';
    console.log(`  ${mark} SHIPPED cards last 6 h: ${now6} (6 h before: ${prev6})${mark === '❌' ? ' — throughput is THE goal: find what blocks lanes before any CI tuning' : ''}`);
  }
  for (const [tree, a] of Object.entries(ci)) {
    const p50 = m(q(a, 0.5)), mx = m(Math.max(...a));
    const mark = p50 > G.ciP50 * 2 || mx > G.ciMax * 2 ? '❌' : p50 > G.ciP50 || mx > G.ciMax ? '⚠' : '✅';
    console.log(`  ${mark} make ci ${tree.padEnd(16)} n=${a.length} p50 ${p50} min · max ${mx} min   (goal p50 ≤ ${G.ciP50}, max ≤ ${G.ciMax})`);
  }
  if (!Object.keys(ci).length) console.log('  · no green make ci in the window');
  if (ships.length) {
    const t = ships.map((x) => x.min).filter((x) => x > 0.5);
    const p50 = Math.round(q(t, 0.5)), mx = Math.round(Math.max(0, ...t));
    const mark = p50 > G.shipP50 * 2 || mx > G.shipMax * 2 ? '❌' : p50 > G.shipP50 || mx > G.shipMax ? '⚠' : '✅';
    console.log(`  ${mark} ship time n=${ships.length} p50 ${p50} min · max ${mx} min · fails ${ships.filter((x) => !x.ok).length}   (goal p50 ≤ ${G.shipP50}, max ≤ ${G.shipMax}) · last: ${ships.slice(-4).map((x) => `${x.id}=${Math.round(x.min)}`).join(' ')}`);
  }
  for (const [id, ts] of Object.entries(start)) if (!practice.has(id) && Date.now() - ts > G.shipMax * 60000) out.push(`⚠ ship of ${id} running ${Math.round((Date.now() - ts) / 60000)} min`);
  // live state: approved cards waiting, idle lanes with startable work
  try {
    const s = await (await fetch(`${f.api || `http://127.0.0.1:${f.consolePort}`}/api/state`, { signal: AbortSignal.timeout(8000) })).json();
    const tasks = s.board?.tasks || []; const now = s.now || Date.now();
    for (const t of tasks.filter((x) => x.status === 'approved' && x.id !== (s.shipping?.now?.id || s.shipping?.now))) {
      const age = (now - Date.parse(t.updated || t.created)) / 60000;
      if (age > G.approvedMin) out.push(`⚠ ${t.id} approved ${Math.round(age)} min, not shipped`);
    }
    const startable = tasks.filter((t) => ['backlog', 'spec', 'ready'].includes(t.status)).length;
    if (s.line) { // on the framework: the console says itself what stands still
      const sum = s.summary || {};
      if (!s.design?.ok) out.push('❌ the design does not run: nothing starts');
      for (const [id, why] of Object.entries(s.red || {})) out.push(`❌ station ${id} stopped: ${(typeof why === 'string' ? why : JSON.stringify(why)).slice(0, 200)}`);
      if (sum.needs) out.push(`· ${sum.needs} in the human's inbox`);
      if (!(sum.working || []).length && startable) out.push(`⚠ nobody works, ${startable} cards wait (paused, limit, or stuck? → health.mjs)`);
    }
    for (const [lane, r] of Object.entries(s.line ? {} : { A: s.runner, B: s.laneB, UX: s.ux })) {
      if (!r) continue;
      const idle = !r.working && r.status !== 'busy' && !(r.background || []).length;
      const idleMin = r.idleSince ? (now - r.idleSince) / 60000 : 0;
      if (idle && idleMin > G.idleLaneMin) out.push(`⚠ lane ${lane} idle ${Math.round(idleMin)} min (${startable} startable cards) — idle time = improvement time: PERF/CI/token card`);
    }
  } catch { out.push('❌ console /api/state unreachable'); }
  for (const l of out) console.log('  ' + l);
}

// 📅 the account's weekly usage limit (2026-12-31: every lane AND the Chief stood still for over 2 h, nobody had seen it coming)
const limit = usageLimit();
if (limit?.week) console.log('\n' + limitLine(limit, true)); // measured by Claude Code itself
else if (G0.week?.resetAt && G0.week?.budget) { // no measurement yet: the dollar estimate
  const week = { ...G0.week, now: Date.now() }; const h = Math.max(0.1, weekPace(week).hoursIn).toFixed(1); let spent = 0, blind = 0;
  for (const f of list) {
    if (!f?.slug || f.kind === 'linked') continue;
    try {
      const team = f.team || path.join(HOME, 'factories', f.slug, 'app');
      const o = execFileSync('docker', ['exec', '-w', team, `af-${f.slug}`, 'node', 'factory/bin/janitor-report.mjs', '--hours', h], { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'] });
      const usd = o.match(/^\s*spend\s+\$([\d.,]+)/m); if (usd) spent += Number(usd[1].replace(/,/g, '')); else blind++;
    } catch { blind++; }
  }
  console.log('\n' + weekPace({ ...week, spent }).line + (blind ? ` · ⚠ ${blind} factory not measured` : ''));
}
