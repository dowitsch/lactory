#!/usr/bin/env node
// 🧹 Janitor KPI report — numbers the janitor's KPT report is built on.
// Usage: node factory/bin/janitor-report.mjs [--hours 6] [--json]
// Reads factory/state/events*.jsonl + board.json (FACTORY_ROOT or this repo). Read-only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { janitorStats, spendEvents } from '../lib/janitor-stats.mjs';

const ROOT = process.env.FACTORY_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const STATE = path.join(ROOT, 'factory/state');
const args = process.argv.slice(2);
const HOURS = Number(args[args.indexOf('--hours') + 1]) || 6;
const now = Date.now();

const files = fs.readdirSync(STATE).filter((f) => /^events.*\.jsonl$/.test(f)).map((f) => path.join(STATE, f));
const ev = [];
for (const f of files) for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (!l) continue; try { ev.push(JSON.parse(l)); } catch {} }
ev.sort((a, b) => a.ts - b.ts);
// fresh factory: no board.json until the first card exists — report zeros instead of crashing
const BOARD = path.join(STATE, 'board.json');
const board = fs.existsSync(BOARD) ? JSON.parse(fs.readFileSync(BOARD, 'utf8')) : { tasks: [] };
board.tasks ||= [];
const boardBytes = fs.existsSync(BOARD) ? fs.statSync(BOARD).size : 0;

// ---- windows: last N hours vs the N hours before
const W = HOURS * 3600e3;
const win = (e, k) => e.ts > now - (k + 1) * W && e.ts <= now - k * W;

// ---- ships
const shipOk = ev.filter((e) => e.type === 'night' && /^🚀 (T-\d+): ✅ \1 shipped/.test(e.detail || '')); // one line per ship (the smoke ✅ line double-counted every ship until 2026-12-25)
const shipFail = ev.filter((e) => (e.type === 'night' && /^🚀 T-\d+: ✖ (?!train not ready)/.test(e.detail || '')));
const trainSpam = ev.filter((e) => e.type === 'night' && /train not ready/.test(e.detail || ''));

// ---- lead time: first 'building' → first ✅ ship per card
const firstBuild = {}, shipped = {};
for (const e of ev) {
  if (e.type === 'task' && e.action === 'building' && e.task && !firstBuild[e.task]) firstBuild[e.task] = e.ts;
  const m = e.type === 'night' && /^🚀 (T-\d+): ✅ \1 shipped/.exec(e.detail || '');
  if (m && !shipped[m[1]]) shipped[m[1]] = e.ts;
}
const lead = Object.keys(shipped).filter((id) => firstBuild[id]).map((id) => ({ id, min: Math.round((shipped[id] - firstBuild[id]) / 60e3), at: shipped[id] }));

// ---- money: lane turn-cost deltas (main sessions only!) + subagent usage estimates — see spendEvents()
const turns = spendEvents(ev);
const spend = (k) => turns.filter((e) => win(e, k)).reduce((s, e) => s + e.usd, 0);

// ---- tokens per agent / model
const use = ev.filter((e) => e.type === 'usage');
const tok = (e) => (e.input || 0) + (e.output || 0) + (e.cacheWrite || 0) + (e.cacheRead || 0) / 10; // cache reads ≈ 1/10 price
const byAgent = {}, byModel = {};
for (const e of use.filter((e) => win(e, 0))) {
  byAgent[e.agent] = (byAgent[e.agent] || 0) + tok(e);
  const m = (e.model || '?').replace('claude-', '').replace(/-\d.*/, '');
  byModel[m] = (byModel[m] || 0) + tok(e);
}

// ---- stuck: 'team seems stuck' events + janitor wake-ups for stuck loops
// console alarms only — chat/runner/janitor events quoting the alarm inflated it 8x (24 vs 3 real, 2026-12-24)
const stuck = ev.filter((e) => !['chat', 'turn', 'prompt', 'tool', 'runner'].includes(e.type) && e.agent !== 'janitor' && /seems stuck|team loop stuck/.test(e.detail || ''));

// ---- quality: first code-review verdict per card (PASS on first try) + dispatches per builder tier
const firstVerdict = {};
for (const t of board.tasks) for (const n of t.notes || []) { const m = /\b(?:code-)?review:?\s+(PASS|CHANGES|FAIL)/.exec(n.text || ''); if (m && !firstVerdict[t.id]) firstVerdict[t.id] = { v: m[1], at: Date.parse(n.at) }; }
const fv = (kk) => Object.values(firstVerdict).filter((x) => x.at > now - (kk + 1) * W && x.at <= now - kk * W);
const passRate = (kk) => { const a = fv(kk); return a.length ? Math.round((a.filter((x) => x.v === 'PASS').length / a.length) * 100) : null; };
const disp = ev.filter((e) => e.type === 'dispatch' && win(e, 0));
const tier = { senior: 0, junior: 0 };
for (const e of disp) { if (/-junior$/.test(e.target)) tier.junior++; else if (/^(laravel|vue)-engineer$/.test(e.target)) tier.senior++; }
const fixDisp = (kk) => ev.filter((e) => e.type === 'dispatch' && win(e, kk) && /fix|round|escalat/i.test(e.detail || '')).length;

// ---- 🔎 attribution: every usage event → lane (by session) → card + stage active in that lane at that time
const sessLane = {};
for (const e of ev) if (e.session && (e.agent === 'foreman' || e.agent === 'foreman-b') && !e.agentId) sessLane[e.session.slice(0, 8)] = e.agent === 'foreman-b' ? 'B' : 'A';
const stageNow = { A: null, B: null }, spans = []; // spans: {lane, task, stage, from, to}
const attr = { card: {}, cardStage: {}, stage: {}, overhead: {} };
for (const e of ev) {
  if (e.type === 'stage') {
    const ln = e.lane || (e.agent === 'foreman-b' ? 'B' : 'A');
    const prev = stageNow[ln];
    if (prev) spans.push({ ...prev, to: e.ts });
    stageNow[ln] = { lane: ln, task: e.task, stage: e.stage, from: e.ts };
    continue;
  }
  if (e.type !== 'usage' || !win(e, 0)) continue;
  const w = tok(e), ln = sessLane[(e.session || '').slice(0, 8)];
  const cur = ln && stageNow[ln];
  if (!cur || !cur.task || cur.stage === 'idle') { const o = ln ? `lane ${ln} between cards` : e.agent; attr.overhead[o] = (attr.overhead[o] || 0) + w; continue; }
  attr.card[cur.task] = (attr.card[cur.task] || 0) + w;
  attr.stage[cur.stage] = (attr.stage[cur.stage] || 0) + w;
  const cs = (attr.cardStage[cur.task] ||= {}); cs[cur.stage] = (cs[cur.stage] || 0) + w;
}
for (const ln of Object.keys(stageNow)) if (stageNow[ln]) spans.push({ ...stageNow[ln], to: now });
const stageMin = {}; // minutes per stage (spans inside the window, with a card)
for (const sp of spans) { if (!sp.task || sp.stage === 'idle' || sp.to < now - W) continue; const m = (sp.to - Math.max(sp.from, now - W)) / 60e3; (stageMin[sp.stage] ||= []).push(m); }

const k = {
  windowHours: HOURS,
  shippedNow: shipOk.filter((e) => win(e, 0)).length, shippedPrev: shipOk.filter((e) => win(e, 1)).length,
  shipFailNow: shipFail.filter((e) => win(e, 0)).length, shipFailPrev: shipFail.filter((e) => win(e, 1)).length,
  spendNow: spend(0), spendPrev: spend(1),
  stuckNow: stuck.filter((e) => win(e, 0)).length, stuckPrev: stuck.filter((e) => win(e, 1)).length,
  trainSpamTotal: trainSpam.length,
  leadMedianNow: median(lead.filter((l) => l.at > now - W).map((l) => l.min)),
  leadMedianPrev: median(lead.filter((l) => l.at > now - 2 * W && l.at <= now - W).map((l) => l.min)),
  boardKB: Math.round(boardBytes / 1024), maxNotes: Math.max(0, ...board.tasks.map((t) => (t.notes || []).length)),
  open: board.tasks.filter((t) => !['done', 'dropped'].includes(t.status)).length,
  passNow: passRate(0), passPrev: passRate(1), fixNow: fixDisp(0), fixPrev: fixDisp(1), tier,
  lead, byAgent, byModel,
};
k.costPerCardNow = k.shippedNow ? k.spendNow / k.shippedNow : null;
k.costPerCardPrev = k.shippedPrev ? k.spendPrev / k.shippedPrev : null;
if (args.includes('--json')) { console.log(JSON.stringify(k, null, 2)); process.exit(0); }

function median(a) { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; }
const bar = (v, max, w = 24) => '█'.repeat(Math.max(0, Math.round((v / (max || 1)) * w))).padEnd(w, '·');
const d = (now_, prev, lowerIsBetter = false, f = (x) => x) => {
  if (now_ == null) return '—';
  if (prev == null || prev === 0) return `${f(now_)}`;
  const p = Math.round(((now_ - prev) / prev) * 100), good = lowerIsBetter ? p <= 0 : p >= 0;
  return `${f(now_)} (${p >= 0 ? '+' : ''}${p}% ${good ? '✅' : '🔻'} vs ${f(prev)})`;
};
const $ = (x) => (x == null ? '—' : `$${x.toFixed(0)}`);

console.log(`📊 KPIs — last ${HOURS}h vs the ${HOURS}h before`);
console.log(`  shipped cards     ${d(k.shippedNow, k.shippedPrev)}`);
console.log(`  $ / shipped card  ${d(k.costPerCardNow, k.costPerCardPrev, true, $)}`);
console.log(`  spend             ${d(k.spendNow, k.spendPrev, true, $)}  (subagents ${$(turns.filter((e) => e.kind === 'sub' && win(e, 0)).reduce((s, e) => s + e.usd, 0))})`);
console.log(`  lead time median  ${d(k.leadMedianNow, k.leadMedianPrev, true, (x) => `${x} min`)}  (build start → live)`);
console.log(`  ship failures     ${d(k.shipFailNow, k.shipFailPrev, true)}`);
console.log(`  stuck alarms      ${d(k.stuckNow, k.stuckPrev, true)}`);
console.log(`  review 1st-try PASS ${d(k.passNow, k.passPrev, false, (x) => `${x}%`)}  (quality gate: must not drop)`);
console.log(`  fix/escalation dispatches ${d(k.fixNow, k.fixPrev, true)}`);
console.log(`  builder dispatches senior ${tier.senior} · junior ${tier.junior}`);
console.log(`  board.json        ${k.boardKB} KB (max ${k.maxNotes} notes on one card) · open cards ${k.open}`);
// 📐 DX Core 4 (same source as the console Pulse: lib/janitor-stats.mjs) — 🔁 loop releases and 📋 board cards counted apart
try {
  const dx = janitorStats({ state: STATE, hours: HOURS }).dx4;
  const arrow = { better: '✅', worse: '🔻', bad: '❌', flat: '·', none: '·' };
  const f = (m) => (m.now == null ? '—' : `${m.unit === '$' ? '$' : ''}${m.now}${m.unit && m.unit !== '$' ? (m.unit.startsWith('/') ? m.unit : ' ' + m.unit) : ''}`);
  console.log(`\n📐 DX Core 4 (vs previous ${HOURS}h)`);
  for (const p of dx) console.log(`  ${p.label.padEnd(13)} ${arrow[p.headline.verdict]} ${f(p.headline).padEnd(9)} ${p.headline.label} (prev ${p.headline.prev ?? '—'}) · ${p.metrics.slice(0, 3).map((m) => `${m.label.split(' (')[0]}: ${f(m)}`).join(' · ')}`);
} catch (e) { console.log(`  DX Core 4 unavailable: ${e.message}`); }
console.log(`\n⏱ lead time per shipped card (min)`);
const maxL = Math.max(...lead.map((l) => l.min), 1);
for (const l of lead.filter((x) => x.at > now - W).slice(-12)) console.log(`  ${l.id.padEnd(6)} ${bar(l.min, maxL)} ${l.min}`);
console.log(`\n🪙 token weight by agent, last ${HOURS}h (cache reads at 1/10)`);
const ag = Object.entries(byAgent).sort((a, b) => b[1] - a[1]), maxA = ag[0]?.[1] || 1, totA = ag.reduce((s, [, v]) => s + v, 0);
for (const [a, v] of ag.slice(0, 8)) console.log(`  ${a.padEnd(22)} ${bar(v, maxA)} ${Math.round((v / totA) * 100)}%`);
console.log(`\n🧠 by model: ${Object.entries(byModel).map(([m, v]) => `${m} ${Math.round((v / totA) * 100)}%`).join(' · ')}`);

// ---- 🔎 where the money and time go
const totW = Object.values(attr.card).reduce((a, b) => a + b, 0) + Object.values(attr.overhead).reduce((a, b) => a + b, 0) || 1;
const usd = (w) => (k.spendNow * w) / totW; // measured spend, split by token weight
console.log(`\n💸 cost per card, last ${HOURS}h (measured spend split by token weight; stage mix)`);
const cards = Object.entries(attr.card).sort((a, b) => b[1] - a[1]), maxC = cards[0]?.[1] || 1;
for (const [id, w] of cards.slice(0, 10)) {
  const mix = Object.entries(attr.cardStage[id]).sort((a, b) => b[1] - a[1]).map(([st, v]) => `${st} ${Math.round((v / w) * 100)}%`).join(' · ');
  console.log(`  ${id.padEnd(6)} ${bar(w, maxC)} $${usd(w).toFixed(0).padStart(3)}  ${mix}`);
}
console.log(`\n🏭 tokens by stage (all cards)`);
const stg = Object.entries(attr.stage).sort((a, b) => b[1] - a[1]), sumS = stg.reduce((a, [, v]) => a + v, 0) || 1;
for (const [st, w] of stg) {
  const mins = stageMin[st] || [];
  console.log(`  ${st.padEnd(8)} ${bar(w, stg[0][1])} ${String(Math.round((w / sumS) * 100)).padStart(3)}% tokens · ${mins.length ? `median ${Math.round(median(mins))} min/visit` : ''}`);
}
const oh = Object.entries(attr.overhead).sort((a, b) => b[1] - a[1]);
console.log(`\n🧾 overhead (not on a card): ${oh.map(([o, w]) => `${o} $${usd(w).toFixed(0)}`).join(' · ') || 'none'}`);
