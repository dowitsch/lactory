#!/usr/bin/env node
// 🎯 Directives — the human's hard goals for the Chief layer, enforced top-down through every factory.
// Born 2026-12-30: the human told the janitor what to do in the next 8 hours; it was forgotten by the next session. A directive
// lives OUTSIDE any agent session: AF_HOME/chief/directives.json (+ append-only steps in directive-steps.jsonl). The HQ
//   - measures progress mechanically (scoped cards done on each factory's board), every minute;
//   - wakes the Chief for a directive check every `checkEveryMinutes` and whenever progress stalls or falls behind pace;
//   - puts every active directive into each Chief wake message, and factory consoles put it into every foreman/janitor prompt
//     (kit factory/lib/hq-link.mjs) — so no session can "forget" it.
// The Chief records what it did (plan, checks, enforcement) with this CLI; the HQ UI shows it as the directive's tracker.
//
// CLI (the Chief's tool; run from the agent-factory repo):
//   node hq/directives.mjs list | show D-1
//   node hq/directives.mjs scope D-1 --factory foli --open            all open cards of foli right now
//   node hq/directives.mjs scope D-1 --factory foli --cards T-1,T-2   exactly these cards (replaces that factory's scope)
//   node hq/directives.mjs add D-1 --factory foli T-9 T-10  |  remove D-1 --factory foli T-9
//   node hq/directives.mjs manual D-1 <done> <total> "what is counted"   (a goal that is not cards)
//   node hq/directives.mjs plan D-1 "how it will be reached"
//   node hq/directives.mjs step D-1 check|enforce|plan|note|risk "what you saw / did"
//   node hq/directives.mjs achieved|missed|cancel D-1 "one-line summary"
//   node hq/directives.mjs priorities "1st" "2nd" …        the Chief's current priority list (HQ shows it)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AF_HOME = process.env.AF_HOME || path.join(process.env.HOME || '/tmp', '.agent-factory');
export const DIR = path.join(AF_HOME, 'chief');
export const FILE = path.join(DIR, 'directives.json');
export const STEPS = path.join(DIR, 'directive-steps.jsonl');
export const FOCUS = path.join(DIR, 'focus.json');
const OPEN = (t) => !['done', 'dropped'].includes(t.status);
export const STEP_KINDS = ['plan', 'check', 'enforce', 'note', 'risk', 'progress', 'system', 'result'];

const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
function writeAtomic(f, v) { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = `${f}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(v, null, 2) + '\n'); fs.renameSync(t, f); }
/** Read-modify-write under a lock dir (HQ server and the Chief's CLI both write). */
export function mutate(fn) {
  const lock = `${FILE}.lock`;
  fs.mkdirSync(DIR, { recursive: true });
  for (let i = 0; ; i++) {
    try { fs.mkdirSync(lock); break; } catch {
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 10_000) { fs.rmdirSync(lock); continue; } } catch {}
      if (i > 200) throw new Error('directives.json is locked');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try {
    const db = readJSON(FILE, { seq: 0, directives: [] });
    const out = fn(db);
    writeAtomic(FILE, db);
    return out;
  } finally { try { fs.rmdirSync(lock); } catch {} }
}
export const all = () => readJSON(FILE, { seq: 0, directives: [] }).directives;
export const get = (id) => all().find((d) => d.id === id) || null;
export const active = () => all().filter((d) => ['scoping', 'active'].includes(d.status));

export function step(id, kind, text, by = 'chief') {
  const s = { ts: Date.now(), id, kind: STEP_KINDS.includes(kind) ? kind : 'note', text: String(text).slice(0, 2000), by };
  fs.mkdirSync(DIR, { recursive: true });
  fs.appendFileSync(STEPS, JSON.stringify(s) + '\n');
  return s;
}
export function steps(id, limit = 200) {
  try {
    return fs.readFileSync(STEPS, 'utf8').trim().split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter((s) => s && (!id || s.id === id)).slice(-limit);
  } catch { return []; }
}

/** "in 8 hours", "next 8h", "by 18:00" → deadline ms (null if none). Pure. */
export function parseDeadline(text, now = Date.now()) {
  const s = String(text || '').toLowerCase();
  let m = s.match(/(\d+(?:[.,]\d+)?)\s*(h|hrs?|hours?|stunden?|std)\b/);
  if (m) return now + Number(m[1].replace(',', '.')) * 3600_000;
  m = s.match(/(\d+)\s*(m|min|mins|minutes?|minuten?)\b/);
  if (m) return now + Number(m[1]) * 60_000;
  m = s.match(/(\d+)\s*(d|days?|tage?n?)\b/);
  if (m) return now + Number(m[1]) * 86400_000;
  m = s.match(/\b(?:by|until|bis)\s+(\d{1,2})[:.](\d{2})\b/);
  if (m) { const d = new Date(now); d.setHours(Number(m[1]), Number(m[2]), 0, 0); if (d.getTime() <= now) d.setDate(d.getDate() + 1); return d.getTime(); }
  return null;
}
/** Does the text ask for "all open work"? → the HQ scopes it to every open card at once (the Chief can refine). Pure. */
export const wantsAllOpen = (text) => /\b(backlog|all (open |the )?(cards|tasks|tickets)|every (card|task)|everything|alle(s)? (karten|tasks|aufgaben)?)\b/i.test(String(text || ''));

/** Create a directive. boards: { slug: tasks[] } for the auto-scope. Pure except the write. */
export function create({ text, hours, factories = ['*'], boards = {}, now = Date.now() }) {
  const t = String(text || '').trim();
  if (!t) throw new Error('empty directive');
  const deadline = hours ? now + Number(hours) * 3600_000 : parseDeadline(t, now);
  return mutate((db) => {
    db.seq = (db.seq || 0) + 1;
    const d = { id: `D-${db.seq}`, text: t.slice(0, 2000), createdAt: now, deadline, factories, status: 'scoping', scope: null, plan: '', lastCheckAt: 0, progress: { done: 0, total: 0, dropped: 0 }, checkEveryMinutes: 20 };
    if (wantsAllOpen(t)) {
      const cards = [];
      for (const [slug, tasks] of Object.entries(boards)) if (factories.includes('*') || factories.includes(slug)) for (const x of tasks.filter(OPEN)) cards.push({ factory: slug, id: x.id });
      if (cards.length) { d.scope = { kind: 'cards', cards, auto: true }; d.status = 'active'; }
    }
    db.directives.push(d);
    return d;
  });
}

/** Progress of a card-scoped directive against live boards. Pure. */
export function progressOf(d, boards) {
  if (!d.scope) return { done: 0, total: 0, dropped: 0, open: [] };
  if (d.scope.kind === 'manual') return { done: d.scope.done || 0, total: d.scope.total || 0, dropped: 0, open: [], what: d.scope.what };
  let done = 0, dropped = 0; const open = []; const doneIds = [];
  for (const c of d.scope.cards || []) {
    const t = (boards[c.factory] || []).find((x) => x.id === c.id);
    if (!boards[c.factory]) { open.push({ ...c, status: '?' }); continue; } // factory unreachable: not done, not dropped
    if (!t || t.status === 'dropped') dropped++;
    else if (t.status === 'done') { done++; doneIds.push(c.id); }
    else open.push({ ...c, status: t.status, title: t.title });
  }
  return { done, total: (d.scope.cards || []).length - dropped, dropped, open, doneIds };
}

/** Where it should be by now if work were spread evenly up to the deadline. Pure. */
export function pace(d, p = d.progress, now = Date.now()) {
  if (!d.deadline || !p.total) return { expected: null, state: d.deadline ? 'unscoped' : 'no deadline', leftMs: d.deadline ? d.deadline - now : null };
  const span = Math.max(1, d.deadline - d.createdAt);
  const frac = Math.min(1, Math.max(0, (now - d.createdAt) / span));
  const expected = Math.round(p.total * frac * 10) / 10;
  const slack = Math.max(1, p.total * 0.1);
  const state = p.done >= p.total ? 'achieved' : now > d.deadline ? 'overdue' : p.done + slack < expected ? 'behind' : 'on track';
  return { expected, state, leftMs: d.deadline - now, frac };
}

/** The block every Chief wake + every factory prompt carries. Pure. */
export function brief(list, now = Date.now(), slug = null) {
  const ds = list.filter((d) => ['scoping', 'active'].includes(d.status) && (!slug || d.factories.includes('*') || d.factories.includes(slug)));
  if (!ds.length) return '';
  return ds.map((d) => {
    const p = d.progress || { done: 0, total: 0 };
    const pc = pace(d, p, now);
    const left = d.deadline ? `${Math.max(0, Math.round((d.deadline - now) / 60000))} min left` : 'no deadline';
    const openCards = (d.openCards || []).filter((c) => !slug || c.factory === slug).slice(0, 25).map((c) => `${c.id}(${c.status})`).join(' ');
    return `🎯 ${d.id} [${d.status}] "${d.text.replace(/\s+/g, ' ').slice(0, 300)}" — ${p.done}/${p.total || '?'} done · ${left} · ${pc.state}${pc.expected != null ? ` (expected ${pc.expected} by now)` : ''}${openCards ? ` · open: ${openCards}` : ''}`;
  }).join('\n');
}

export function focus() { return readJSON(FOCUS, { priorities: [], updatedAt: 0 }); }

// ---------- CLI ----------
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [cmd, id, ...rest] = process.argv.slice(2);
  const flag = (n) => { const i = rest.indexOf(`--${n}`); return i >= 0 ? rest[i + 1] : undefined; };
  const plain = rest.filter((x, i) => !x.startsWith('--') && !(i > 0 && rest[i - 1].startsWith('--') && !['--open'].includes(rest[i - 1])));
  const need = () => { if (!get(id)) { console.error(`no directive ${id} — node hq/directives.mjs list`); process.exit(1); } };
  const boardOf = async (slug) => {
    const reg = readJSON(path.join(AF_HOME, 'projects.json'), { projects: [] });
    const p = reg.projects.find((x) => x.slug === slug);
    if (!p) throw new Error(`no factory ${slug}`);
    const r = await fetch(`${p.api || `http://127.0.0.1:${p.consolePort}`}/api/state`, { signal: AbortSignal.timeout(8000) });
    return (await r.json()).board?.tasks || [];
  };
  try {
    if (!cmd || cmd === 'list') {
      for (const d of all()) console.log(`${d.id} [${d.status}] ${d.progress?.done ?? 0}/${d.progress?.total ?? '?'} · deadline ${d.deadline ? new Date(d.deadline).toISOString() : '—'} · "${d.text.slice(0, 120)}"`);
      if (!all().length) console.log('no directives');
    } else if (cmd === 'show') {
      need(); const d = get(id);
      console.log(JSON.stringify({ ...d, pace: pace(d) }, null, 2));
      for (const s of steps(id, 30)) console.log(`${new Date(s.ts).toISOString().slice(5, 16)} ${s.kind.padEnd(8)} ${s.by}: ${s.text.replace(/\s+/g, ' ').slice(0, 200)}`);
    } else if (cmd === 'scope') {
      need(); const slug = flag('factory'); if (!slug) throw new Error('--factory <slug> required');
      const tasks = await boardOf(slug);
      const ids = rest.includes('--open') ? tasks.filter(OPEN).map((t) => t.id) : String(flag('cards') || '').split(',').map((s) => s.trim()).filter(Boolean);
      if (!ids.length) throw new Error('no cards: --open or --cards T-1,T-2');
      mutate((db) => { const d = db.directives.find((x) => x.id === id); const keep = d.scope?.kind === 'cards' ? d.scope.cards.filter((c) => c.factory !== slug) : []; d.scope = { kind: 'cards', cards: [...keep, ...ids.map((x) => ({ factory: slug, id: x }))] }; if (d.status === 'scoping') d.status = 'active'; });
      step(id, 'plan', `scope set: ${ids.length} cards in ${slug} (${ids.slice(0, 30).join(', ')}${ids.length > 30 ? ' …' : ''})`);
      console.log(`✅ ${id}: ${ids.length} cards of ${slug} in scope`);
    } else if (cmd === 'add' || cmd === 'remove') {
      need(); const slug = flag('factory'); const ids = plain.filter((x) => /^[A-Z]+-\d+$/.test(x));
      if (!slug || !ids.length) throw new Error(`${cmd} D-1 --factory <slug> T-1 T-2`);
      mutate((db) => {
        const d = db.directives.find((x) => x.id === id);
        const cards = d.scope?.kind === 'cards' ? d.scope.cards : [];
        d.scope = { kind: 'cards', cards: cmd === 'add' ? [...cards, ...ids.filter((x) => !cards.some((c) => c.factory === slug && c.id === x)).map((x) => ({ factory: slug, id: x }))] : cards.filter((c) => !(c.factory === slug && ids.includes(c.id))) };
        if (d.status === 'scoping') d.status = 'active';
      });
      step(id, 'plan', `${cmd === 'add' ? 'added to' : 'removed from'} scope (${slug}): ${ids.join(', ')}${plain.find((x) => !ids.includes(x)) ? ` — ${plain.filter((x) => !ids.includes(x)).join(' ')}` : ''}`);
      console.log(`✅ ${id}: ${cmd} ${ids.join(', ')}`);
    } else if (cmd === 'manual') {
      need(); const [done, total, ...what] = plain;
      mutate((db) => { const d = db.directives.find((x) => x.id === id); d.scope = { kind: 'manual', done: Number(done) || 0, total: Number(total) || 0, what: what.join(' ') }; if (d.status === 'scoping') d.status = 'active'; });
      step(id, 'progress', `${done}/${total} ${what.join(' ')}`);
      console.log(`✅ ${id}: ${done}/${total}`);
    } else if (cmd === 'plan') {
      need(); const text = plain.join(' ');
      mutate((db) => { db.directives.find((x) => x.id === id).plan = text; });
      step(id, 'plan', text);
      console.log(`✅ ${id}: plan saved`);
    } else if (cmd === 'step') {
      need(); const [kind, ...words] = plain;
      const s = step(id, kind, words.join(' '));
      console.log(`✅ ${id}: ${s.kind} logged`);
    } else if (['achieved', 'missed', 'cancel'].includes(cmd)) {
      need(); const st = cmd === 'cancel' ? 'cancelled' : cmd;
      mutate((db) => { const d = db.directives.find((x) => x.id === id); d.status = st; d.closedAt = Date.now(); d.summary = plain.join(' '); });
      step(id, 'result', `${st}: ${plain.join(' ')}`);
      console.log(`✅ ${id}: ${st}`);
    } else if (cmd === 'priorities') {
      const list = [id, ...plain].filter(Boolean);
      writeAtomic(FOCUS, { priorities: list.map((x) => String(x).slice(0, 300)), updatedAt: Date.now() });
      console.log(`✅ ${list.length} priorities saved`);
    } else {
      console.error('usage: see the header of hq/directives.mjs'); process.exit(2);
    }
  } catch (e) { console.error(`✖ ${e.message}`); process.exit(1); }
}
