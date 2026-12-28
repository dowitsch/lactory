// 🧹 Janitor state pages — everything the janitor tracks, as one JSON document for the console (GET /api/janitor).
// Read-only over factory/state: events*.jsonl, board.json, janitor-ledger.json (incidents + tunings with numbers),
// health.jsonl (every health probe). Additive API: never change /api/state for this. Schema: docs in SCHEMA below.
import fs from 'node:fs';
import path from 'node:path';

export const SCHEMA = 1;
const tokW = (e) => (e.input || 0) + (e.output || 0) + (e.cacheWrite || 0) + (e.cacheRead || 0) / 10; // cache reads ≈ 1/10 price
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
const modelName = (m) => (m || '?').replace('claude-', '').replace(/-\d.*/, '');
// Subagent $ estimate from usage events (list-price ratios, same as janitor-deep). Needed because a lane turn's
// total_cost_usd covers its MAIN session only: 2026-12-26 r106 turnCost $3.26 vs main $2.78 + subagents $3.20 (est).
const PRICE = { opus: 5, sonnet: 3, haiku: 1 };
export const estUsd = (e) => (((e.input || 0) + 5 * (e.output || 0) + 2 * (e.cacheWrite || 0) + 0.1 * (e.cacheRead || 0)) * PRICE[((e.model || '').match(/opus|sonnet|haiku/) || ['opus'])[0]]) / 1e6;
/** Spend events: turn-cost deltas of lane main sessions + estimated cost of every subagent usage event. */
export function spendEvents(ev) {
  const out = [], lastCost = {}, laneAgents = new Set();
  for (const e of ev) {
    if (e.type !== 'turn' || typeof e.cost !== 'number') continue;
    const lane = e.lane || e.agent, prev = lastCost[lane];
    laneAgents.add(e.agent); laneAgents.add(lane);
    // first turn of a lane in the read window: no baseline → book nothing. turnCost is the SESSION total, not this turn
    // (2026-12-28 foli: a long-lived product session's first turn in 12 h booked $71 → 6h spend $115 instead of ~$44)
    const d = prev == null ? 0 : e.cost >= prev ? e.cost - prev : e.cost;
    lastCost[lane] = e.cost;
    if (d > 0) out.push({ ts: e.ts, usd: d, lane, kind: 'main' });
  }
  for (const e of ev) if (e.type === 'usage' && e.agent && !laneAgents.has(e.agent)) out.push({ ts: e.ts, usd: estUsd(e), lane: e.agent, kind: 'sub' });
  return out;
}

/** Events with ts > since, from events.jsonl + rotated files that can still hold them (name = rotation time). */
export function readEvents(state, since) {
  const out = [];
  for (const f of fs.readdirSync(state)) {
    const m = /^events(?:-(\d+)\.old)?\.jsonl$/.exec(f);
    if (!m || (m[1] && Number(m[1]) < since)) continue;
    for (const l of fs.readFileSync(path.join(state, f), 'utf8').split('\n')) {
      if (!l || l.length < 10) continue;
      try { const e = JSON.parse(l); if (e.ts > since) out.push(e); } catch {}
    }
  }
  return out.sort((a, b) => a.ts - b.ts);
}

const readJ = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

/** One health-probe output → { level: 'bad'|'warn'|'ok', text } lines. */
export function parseHealth(out) {
  return String(out || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => (
    l.startsWith('❌') ? { level: 'bad', text: l.slice(1).trim() } : l.startsWith('⚠') ? { level: 'warn', text: l.replace(/^⚠️?/, '').trim() } : { level: 'ok', text: l.replace(/^✅/, '').trim() }
  ));
}

/** Append one probe result to state/health.jsonl (kept to the last 2000 probes ≈ 2 weeks at 10 min). */
export function recordHealth(state, out, now = Date.now()) {
  const f = path.join(state, 'health.jsonl');
  const lines = parseHealth(out);
  fs.appendFileSync(f, JSON.stringify({ at: now, lines }) + '\n');
  try { const all = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean); if (all.length > 2400) fs.writeFileSync(f, all.slice(-2000).join('\n') + '\n'); } catch {}
}

/** Ship attempts from the shipper's 'night' events: "🚀 T-x: ▶ step (sha)" … "✅ T-x shipped" | "✖ reason". */
export function parseShips(ev) {
  const ships = [], cur = {};
  for (const e of ev) {
    if (e.type !== 'night') continue;
    const m = /^🚀 (T-\d+): (▶|✅|✖) ?(.*)$/s.exec(e.detail || '');
    if (!m) continue;
    const [, id, mark, rest] = m;
    if (mark === '▶') {
      const step = /smoke/.test(rest) ? 'smoke' : /^test/.test(rest) ? 'tests' : (/^(\w+)/.exec(rest) || [])[1] || 'step';
      if (step === 'merge' || !cur[id]) cur[id] = { task: id, sha: null, startedAt: e.ts, endedAt: null, ok: null, failedStep: null, reason: null, steps: {}, _step: null, _at: e.ts };
      const s = cur[id];
      if (step === 'merge') s.sha = (/\(([0-9a-f]{7,40})\)/.exec(rest) || [])[1]?.slice(0, 8) || null;
      if (s._step) s.steps[s._step] = (s.steps[s._step] || 0) + (e.ts - s._at);
      s._step = step; s._at = e.ts;
      continue;
    }
    const s = cur[id];
    if (mark === '✖' && /train not ready/.test(rest)) continue; // queue chatter, not an attempt
    if (mark === '✅' && !/shipped/.test(rest)) continue; // step-level ✅ (smoke)
    const done = s || { task: id, sha: null, startedAt: e.ts, steps: {}, _step: null, _at: e.ts };
    if (done._step) done.steps[done._step] = (done.steps[done._step] || 0) + (e.ts - done._at);
    done.endedAt = e.ts; done.ok = mark === '✅';
    if (!done.ok) { done.failedStep = done._step || (/merge conflict/.test(rest) ? 'merge' : null); done.reason = rest.replace(/\x1b\[[0-9;]*m|\[[0-9;]*m/g, '').replace(/\s+/g, ' ').slice(0, 200); }
    delete done._step; delete done._at;
    ships.push(done); delete cur[id];
  }
  // flake: tests failed, and a later attempt of the same card with the SAME merged commit passed
  for (const [i, s] of ships.entries()) {
    s.flake = !s.ok && s.failedStep === 'tests' && !!s.sha && ships.slice(i + 1).some((t) => t.task === s.task && t.sha === s.sha && t.ok);
    s.durationMs = s.endedAt - s.startedAt;
  }
  return ships;
}

/**
 * Build the janitor state document.
 * @param {{state: string, hours?: number, now?: number}} o
 */
/** ❌ lines in the latest health probe (prod smoke/errors) — 0 = healthy, null = no probe yet. */
function health0Bad(state, now) {
  try { const l = fs.readFileSync(path.join(state, 'health.jsonl'), 'utf8').trim().split('\n').at(-1); const r = JSON.parse(l); return r.at > now - 3 * 3600e3 ? r.lines.filter((x) => x.level === 'bad').length : null; } catch { return null; }
}

export function janitorStats({ state, hours = 24, now = Date.now() }) {
  hours = Math.max(1, Math.min(168, Number(hours) || 24));
  const W = hours * 3600e3, since = now - 2 * W;
  const bucketMs = (hours <= 48 ? 60 : 240) * 60e3;
  const b0 = Math.floor((now - W) / bucketMs) * bucketMs;
  const buckets = []; for (let t = b0; t <= now; t += bucketMs) buckets.push(t);
  const bi = (ts) => Math.floor((ts - b0) / bucketMs);
  const inNow = (ts) => ts > now - W, inPrev = (ts) => ts > now - 2 * W && ts <= now - W;

  const ev = readEvents(state, since);
  const board = readJ(path.join(state, 'board.json'), { tasks: [] });
  const byId = Object.fromEntries(board.tasks.map((t) => [t.id, t]));
  let boardBytes = 0; try { boardBytes = fs.statSync(path.join(state, 'board.json')).size; } catch {}

  // 💵 spend: lane turn-cost deltas (main sessions) + subagent usage estimates
  const spendEv = spendEvents(ev);
  const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const spendNow = sum(spendEv.filter((e) => inNow(e.ts)), (e) => e.usd), spendPrev = sum(spendEv.filter((e) => inPrev(e.ts)), (e) => e.usd);

  // 🪙 usage: per agent + per bucket, context per call
  const use = ev.filter((e) => e.type === 'usage');
  const useNow = use.filter((e) => inNow(e.ts));
  const totW = sum(useNow, tokW) || 1;
  const usdPerW = spendNow / totW; // measured spend split by token weight
  const agents = {};
  for (const e of useNow) {
    const a = (agents[e.agent] ||= { agent: e.agent, models: {}, calls: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, weighted: 0 }, ctx: [], weighted: buckets.map(() => 0) });
    a.calls++; a.models[modelName(e.model)] = (a.models[modelName(e.model)] || 0) + 1;
    for (const k of ['input', 'output', 'cacheRead', 'cacheWrite']) a.tokens[k] += e[k] || 0;
    const w = tokW(e); a.tokens.weighted += w;
    if (e.context) a.ctx.push(e.context);
    const i = bi(e.ts); if (i >= 0 && i < buckets.length) a.weighted[i] += w;
  }
  const agentList = Object.values(agents).sort((x, y) => y.tokens.weighted - x.tokens.weighted).map((a) => ({
    agent: a.agent, model: Object.entries(a.models).sort((x, y) => y[1] - x[1])[0]?.[0] || null, calls: a.calls,
    tokens: { ...a.tokens, weighted: Math.round(a.tokens.weighted) }, share: r2(a.tokens.weighted / totW),
    costUsd: r2(a.tokens.weighted * usdPerW), contextP50: median(a.ctx), contextP90: pct(a.ctx, 0.9), contextMax: a.ctx.length ? Math.max(...a.ctx) : null,
    series: { weighted: a.weighted.map(Math.round), costUsd: a.weighted.map((w) => r2(w * usdPerW)) },
  }));
  const byModel = {};
  for (const e of useNow) byModel[modelName(e.model)] = (byModel[modelName(e.model)] || 0) + tokW(e);

  // 🚀 ships, lead time, fix rounds
  const ships = parseShips(ev);
  const firstBuild = {}, changes = {}, shippedAt = {};
  for (const e of ev) {
    if (e.type !== 'task' || !e.task) continue;
    if (e.action === 'building' && !firstBuild[e.task]) firstBuild[e.task] = e.ts;
    if (e.action === 'changes') changes[e.task] = (changes[e.task] || 0) + 1;
    if (e.action === 'done' && !shippedAt[e.task]) shippedAt[e.task] = e.ts;
  }
  for (const s of ships) if (s.ok && !shippedAt[s.task]) shippedAt[s.task] = s.endedAt;

  // 🔎 card attribution: usage → lane (by foreman session) → card/stage active in that lane
  const sessLane = {};
  for (const e of ev) if (e.session && (e.agent === 'foreman' || e.agent === 'foreman-b') && !e.agentId) sessLane[e.session.slice(0, 8)] = e.agent === 'foreman-b' ? 'B' : 'A';
  for (const e of ev) if (e.session && e.agent === 'ux' && !e.agentId) sessLane[e.session.slice(0, 8)] = 'ux';
  const stageNow = {}, cardW = {}, cardStage = {}, overhead = {};
  for (const e of ev) {
    if (e.type === 'stage') { stageNow[e.lane || (e.agent === 'foreman-b' ? 'B' : 'A')] = { task: e.task, stage: e.stage }; continue; }
    if (e.type !== 'usage' || !inNow(e.ts)) continue;
    const w = tokW(e), ln = sessLane[(e.session || '').slice(0, 8)], cur = ln && stageNow[ln];
    if (!cur || !cur.task || cur.stage === 'idle') { const o = ln ? `lane ${ln} between cards` : e.agent; overhead[o] = (overhead[o] || 0) + w; continue; }
    cardW[cur.task] = (cardW[cur.task] || 0) + w;
    const cs = (cardStage[cur.task] ||= {}); cs[cur.stage] = (cs[cur.stage] || 0) + w;
  }
  const cardIds = new Set([...Object.keys(cardW), ...Object.keys(shippedAt).filter((id) => inNow(shippedAt[id])), ...board.tasks.filter((t) => !['done', 'dropped'].includes(t.status)).map((t) => t.id)]);
  const cards = [...cardIds].map((id) => {
    const t = byId[id] || {}, mine = ships.filter((s) => s.task === id);
    return {
      id, title: t.title || null, status: t.status || null, lane: t.lane || null, size: t.size || null,
      startedAt: firstBuild[id] || null, shippedAt: shippedAt[id] || null,
      leadMin: firstBuild[id] && shippedAt[id] ? Math.round((shippedAt[id] - firstBuild[id]) / 60e3) : null,
      fixRounds: changes[id] || 0, shipAttempts: mine.length, shipFails: mine.filter((s) => !s.ok).length,
      tokensWeighted: Math.round(cardW[id] || 0), costUsd: r2((cardW[id] || 0) * usdPerW),
      stages: Object.fromEntries(Object.entries(cardStage[id] || {}).map(([s, w]) => [s, r2((w * usdPerW))])),
    };
  }).sort((a, b) => (b.shippedAt || b.startedAt || 0) - (a.shippedAt || a.startedAt || 0));

  // 🧯 alarms + quality
  const stuck = ev.filter((e) => !['chat', 'turn', 'prompt', 'tool', 'runner'].includes(e.type) && e.agent !== 'janitor' && /seems stuck|team loop stuck/.test(e.detail || ''));
  const firstVerdict = {};
  for (const t of board.tasks) for (const n of t.notes || []) { const m = /\b(?:code-)?review:?\s+(PASS|CHANGES|FAIL)/.exec(n.text || ''); if (m && !firstVerdict[t.id]) firstVerdict[t.id] = { v: m[1], at: Date.parse(n.at) }; }
  const passPct = (f) => { const a = Object.values(firstVerdict).filter((x) => f(x.at)); return a.length ? Math.round((a.filter((x) => x.v === 'PASS').length / a.length) * 100) : null; };
  const fixDisp = (f) => ev.filter((e) => e.type === 'dispatch' && f(e.ts) && /fix|round|escalat/i.test(e.detail || '')).length;
  const errors = ev.filter((e) => e.type === 'error');
  const guards = ev.filter((e) => e.type === 'guard');

  const shipsIn = (f) => ships.filter((s) => f(s.endedAt));
  const rate = (a, p) => (a.length ? r2(a.filter(p).length / a.length) : null);
  const shippedIn = (f) => Object.values(shippedAt).filter(f).length;
  const leadIn = (f) => median(cards.filter((c) => c.leadMin != null && f(c.shippedAt)).map((c) => c.leadMin));
  const stepMed = (f) => { const o = {}; for (const s of shipsIn(f)) for (const [k, v] of Object.entries(s.steps)) (o[k] ||= []).push(v); return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(median(v) / 1000)])); };
  const kp = (n, p) => ({ now: n, prev: p });
  const kpis = {
    shipped: kp(shippedIn(inNow), shippedIn(inPrev)),
    spendUsd: kp(r2(spendNow), r2(spendPrev)),
    costPerCardUsd: kp(shippedIn(inNow) ? r2(spendNow / shippedIn(inNow)) : null, shippedIn(inPrev) ? r2(spendPrev / shippedIn(inPrev)) : null),
    leadMinMedian: kp(leadIn(inNow), leadIn(inPrev)),
    shipFailures: kp(shipsIn(inNow).filter((s) => !s.ok).length, shipsIn(inPrev).filter((s) => !s.ok).length),
    shipFailRate: kp(rate(shipsIn(inNow), (s) => !s.ok), rate(shipsIn(inPrev), (s) => !s.ok)),
    flakeRate: kp(rate(shipsIn(inNow), (s) => s.flake), rate(shipsIn(inPrev), (s) => s.flake)),
    shipStepSecMedian: kp(stepMed(inNow), stepMed(inPrev)),
    stuckAlarms: kp(stuck.filter((e) => inNow(e.ts)).length, stuck.filter((e) => inPrev(e.ts)).length),
    reviewFirstPassPct: kp(passPct(inNow), passPct(inPrev)),
    fixDispatches: kp(fixDisp(inNow), fixDisp(inPrev)),
    guardBlocks: kp(guards.filter((e) => inNow(e.ts)).length, guards.filter((e) => inPrev(e.ts)).length),
    errors: kp(errors.filter((e) => inNow(e.ts)).length, errors.filter((e) => inPrev(e.ts)).length),
    openCards: board.tasks.filter((t) => !['done', 'dropped'].includes(t.status)).length,
    boardKB: Math.round(boardBytes / 1024),
    modelShare: Object.fromEntries(Object.entries(byModel).map(([m, w]) => [m, r2(w / totW)])),
  };

  // 📐 DX Core 4 for an agent factory (the human, 2026-12-25: "more KPIs … really get to the pulse"). Four pillars, one headline
  // each (+ prev window + a verdict), the rest as drill-down. Speed · Effectiveness · Quality · Impact.
  const perDay = (n) => (n == null ? null : r2((n * 24) / hours));
  const isBug = (t) => /\b(HOTFIX|BUG)\b|🐛/i.test(t.title || '');
  const createdIn = (f) => board.tasks.filter((t) => t.created && f(Date.parse(t.created)));
  const bugsIn = (f) => createdIn(f).filter(isBug).length;
  const cfr = (f) => { const n = shipsIn(f).length; return n ? r2((shipsIn(f).filter((s) => !s.ok).length + bugsIn(f)) / n) : null; };
  const mttr = (f) => median(board.tasks.filter((t) => isBug(t) && shippedAt[t.id] && f(shippedAt[t.id]) && t.created).map((t) => Math.round((shippedAt[t.id] - Date.parse(t.created)) / 60e3)));
  const firstTry = (f) => { const c = Object.entries(shippedAt).filter(([, ts]) => f(ts)).map(([id]) => id); return c.length ? Math.round((c.filter((id) => !changes[id]).length / c.length) * 100) : null; };
  const pipeMin = (f) => { const m = stepMed(f); const t = Object.values(m).reduce((a, b) => a + b, 0); return t ? r2(t / 60) : null; };
  const LANE_KIND = { foreman: 'features', 'foreman-b': 'features', A: 'features', B: 'features', ux: 'ux', janitor: 'factory', product: 'intake', bob: 'intake', quick: 'features' };
  const split = (f) => { const o = { features: 0, ux: 0, factory: 0, intake: 0 }; for (const e of spendEv) if (f(e.ts)) o[LANE_KIND[e.lane] || 'factory'] += e.usd; const tot = Object.values(o).reduce((a, b) => a + b, 0) || 1; return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, r2(v / tot)])); };
  const valuePct = (f) => { const sp = split(f); return Math.round((sp.features + sp.ux) * 100); };
  const verdict = (now, prev, lowerIsBetter, bad) => (now == null ? 'none' : bad != null && (lowerIsBetter ? now > bad : now < bad) ? 'bad' : prev == null || now === prev ? 'flat' : (lowerIsBetter ? now < prev : now > prev) ? 'better' : 'worse');
  const pillar = (id, label, question, headline, metrics) => ({ id, label, question, headline, metrics });
  const H = (key, label, unit, now, prev, lowerIsBetter, bad) => ({ key, label, unit, now, prev, lowerIsBetter, verdict: verdict(now, prev, lowerIsBetter, bad) });
  const loopIds = new Set(board.tasks.filter((t) => ['UX', 'PERF'].includes(t.lane)).map((t) => t.id)); // loop releases ≠ board work
  const shippedSplit = (f) => { const ids = Object.entries(shippedAt).filter(([, ts]) => f(ts)).map(([id]) => id); return { board: ids.filter((id) => !loopIds.has(id)).length, loop: ids.filter((id) => loopIds.has(id)).length }; };
  const dx4 = [
    pillar('speed', 'Speed', 'How fast do wishes go live?', H('shippedPerDay', 'things live / day (board + loops)', '/day', perDay(shippedIn(inNow)), perDay(shippedIn(inPrev)), false), [
      H('boardPerDay', 'board cards live / day', '/day', perDay(shippedSplit(inNow).board), perDay(shippedSplit(inPrev).board), false),
      H('loopPerDay', 'loop releases live / day (UX, perf)', '/day', perDay(shippedSplit(inNow).loop), perDay(shippedSplit(inPrev).loop), false),
      H('leadMin', 'board card lead time (build → live), median', 'min', leadIn(inNow), leadIn(inPrev), true, 240),
      H('pipelineMin', 'ship pipeline (merge+tests+deploy+smoke)', 'min', pipeMin(inNow), pipeMin(inPrev), true, 20),
      H('openCards', 'cards waiting in the queue', '', kpis.openCards, null, true, 15),
    ]),
    pillar('effectiveness', 'Effectiveness', 'How smoothly does the crew work?', H('costPerCard', '$ per shipped card', '$', kpis.costPerCardUsd.now, kpis.costPerCardUsd.prev, true, 15), [
      H('firstTryPct', 'cards live without a fix round', '%', firstTry(inNow), firstTry(inPrev), false, 60),
      H('fixPerCard', 'fix dispatches per card', '', shippedIn(inNow) ? r2(fixDisp(inNow) / shippedIn(inNow)) : null, shippedIn(inPrev) ? r2(fixDisp(inPrev) / shippedIn(inPrev)) : null, true, 2),
      H('stuck', 'stuck alarms', '', kpis.stuckAlarms.now, kpis.stuckAlarms.prev, true, 3),
      H('opusShare', 'big-brain (opus) token share', '%', Math.round((kpis.modelShare.opus || 0) * 100), null, true),
    ]),
    pillar('quality', 'Quality', 'Does what ships keep working?', H('changeFailRate', 'change failure rate (failed ships + bug cards) / ships', '%', cfr(inNow) == null ? null : Math.round(cfr(inNow) * 100), cfr(inPrev) == null ? null : Math.round(cfr(inPrev) * 100), true, 20), [
      H('bugCards', 'new bug/hotfix cards', '', bugsIn(inNow), bugsIn(inPrev), true, 3),
      H('mttrMin', 'bug → fixed live, median', 'min', mttr(inNow), mttr(inPrev), true, 240),
      H('reviewPass', 'review PASS first try', '%', kpis.reviewFirstPassPct.now, kpis.reviewFirstPassPct.prev, false, 60),
      H('prodBad', 'production health ❌ now', '', health0Bad(state, now), null, true, 0),
    ]),
    pillar('impact', 'Impact', 'Where does the money go?', H('valuePct', 'spend on features + UX (vs factory/intake)', '%', valuePct(inNow), valuePct(inPrev), false, 50), [
      H('spendPerDay', 'spend / day', '$', perDay(r2(spendNow)), perDay(r2(spendPrev)), true),
      ...Object.entries(split(inNow)).map(([k, v]) => H(`share_${k}`, `${k} share of spend`, '%', Math.round(v * 100), Math.round((split(inPrev)[k] || 0) * 100), null)),
    ]),
  ];

  // 📈 hourly series (aligned with `buckets`)
  const z = () => buckets.map(() => 0);
  const series = { shipped: z(), spendUsd: z(), shipFails: z(), calls: z(), tokensWeighted: z(), contextP50: [], contextMax: [], stuckAlarms: z(), errors: z() };
  const ctxB = buckets.map(() => []);
  const put = (k, ts, v = 1) => { const i = bi(ts); if (i >= 0 && i < buckets.length) series[k][i] += v; };
  for (const ts of Object.values(shippedAt)) put('shipped', ts);
  for (const e of spendEv) put('spendUsd', e.ts, e.usd);
  for (const s of ships) if (!s.ok) put('shipFails', s.endedAt);
  for (const e of useNow) { put('calls', e.ts); put('tokensWeighted', e.ts, tokW(e)); const i = bi(e.ts); if (e.context && i >= 0 && i < buckets.length) ctxB[i].push(e.context); }
  for (const e of stuck) put('stuckAlarms', e.ts);
  for (const e of errors) put('errors', e.ts);
  series.spendUsd = series.spendUsd.map(r2); series.tokensWeighted = series.tokensWeighted.map(Math.round);
  series.contextP50 = ctxB.map(median); series.contextMax = ctxB.map((a) => (a.length ? Math.max(...a) : null));

  // 📒 ledger (incidents + tunings with before/after, written by the janitor via factory/bin/janitor-ledger.mjs)
  const ledger = readJ(path.join(state, 'janitor-ledger.json'), { incidents: [], tunings: [] });
  const changesLog = ev.filter((e) => e.type === 'janitor' && e.change && inNow(e.ts)).map((e) => ({ at: e.ts, text: String(e.detail || '').replace(/^📋\s*/, '').slice(0, 400) })).reverse();

  // 🩺 health probes
  let health = { last: null, history: [] };
  try {
    const rows = fs.readFileSync(path.join(state, 'health.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((r) => r && r.at > now - W);
    health = { last: rows.at(-1) || null, history: rows.map((r) => ({ at: r.at, bad: r.lines.filter((l) => l.level === 'bad').length, warn: r.lines.filter((l) => l.level === 'warn').length, findings: r.lines.filter((l) => l.level !== 'ok').map((l) => `${l.level === 'bad' ? '❌' : '⚠'} ${l.text}`.slice(0, 160)) })) };
  } catch {}

  return {
    schema: SCHEMA, generatedAt: now, windowHours: hours, bucketMinutes: bucketMs / 60e3, buckets,
    kpis, dx4, series, agents: agentList, cards, ships: ships.filter((s) => inNow(s.endedAt)).reverse(),
    overhead: Object.entries(overhead).sort((a, b) => b[1] - a[1]).map(([who, w]) => ({ who, costUsd: r2(w * usdPerW) })),
    incidents: (ledger.incidents || []).slice().sort((a, b) => (b.at || 0) - (a.at || 0)),
    tunings: (ledger.tunings || []).slice().sort((a, b) => (b.at || 0) - (a.at || 0)),
    changes: changesLog, health,
  };
}
