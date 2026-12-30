// 🚚 Runs a move to a new factory (lib/move.mjs). Every step is code with a time limit; agents only add knowledge, so a
// forgetful one can't block the move. The state is a file: a console restart in the middle carries on where it was.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { appendEvent, board, withLock, writeJSON, paths } from '../lib/store.mjs';
import { project } from '../lib/project.mjs';
import { FILE_DIR, normalize } from '../lib/design.mjs';
import { movePlan, choose, settle, OPEN, RUNNING } from '../lib/move.mjs';
import { readMove, writeMove, activeDesign, checkDesign, saveDesign, applying } from '../lib/design-store.mjs';

const WAIT = 15 * 60_000; const ASK = 5 * 60_000; const SETTLE = 8000;
const same = (a, b) => JSON.stringify({ ...a, layout: 0 }) === JSON.stringify({ ...b, layout: 0 });
const shared = (f) => path.join(project.dirs.team, FILE_DIR, f);
const log = (detail) => appendEvent({ type: 'runner', agent: 'janitor', lane: 'janitor', action: 'move', detail: `🚚 ${detail}` });
export const movingNow = () => { const m = readMove(); return m && RUNNING.includes(m.phase) ? m : null; };

/** Put unfinished code of a leaving team on a branch and free that branch. → { branch, left } */
export function saveWork(dir, id, { isApp = false } = {}) {
  if (!dir || !fs.existsSync(path.join(dir, '.git'))) return {};
  const g = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=Factory move', '-c', 'user.email=move@localhost', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const dirty = !!g('status', '--porcelain'); let branch = g('branch', '--show-current');
  if (isApp && (branch === 'main' || !branch)) return dirty ? { left: 'There are uncommitted changes in the app folder. They stay there.' } : {};
  const ahead = Number(g('rev-list', '--count', 'main..HEAD'));
  if (!branch && !dirty && !ahead) return {};
  if (!branch) { branch = `handover/${id}-${new Date().toISOString().slice(0, 16).replace(/\D/g, '')}`; g('checkout', '-q', '-b', branch); }
  if (dirty) { g('add', '-A'); g('commit', '-q', '--no-verify', '-m', `wip: unfinished work of ${id} (factory move)`); }
  if (isApp) g('checkout', '-q', 'main'); else g('checkout', '-q', '--detach', 'main');
  return dirty || ahead ? { branch } : {};
}

export function createMove({ design, custom, runners, dirs, now = Date.now }) {
  const running = () => Object.keys(runners).filter((id) => runners[id]);
  const plan = (next) => movePlan(design, next, board().tasks, running());
  const idle = (id) => { const r = runners[id]?.snapshot(); return !r || (!r.working && !r.queued && !r.pending?.length); };
  const stop = (id) => { try { runners[id]?.stop(); } catch { /* already gone */ } };
  let saving = false;

  function note(m, id) {
    const name = design.teams.find((t) => t.id === id)?.name || id; const file = `${FILE_DIR}handover-${id}.md`; let work = {};
    try { work = saveWork(dirs[id], id, { isApp: id === 'foreman' }); } catch (e) { work = { left: `Its code could not be put on a branch (${String(e.message).split('\n')[0]}). It is still in ${dirs[id]}.` }; }
    const cards = board().tasks.filter((t) => m.cards.some((c) => c.id === t.id && c.from === id));
    fs.mkdirSync(shared(''), { recursive: true });
    fs.writeFileSync(shared(`handover-${id}.md`), `# Handover: ${name}\n\nThis team left the factory on ${new Date(now()).toISOString().slice(0, 10)}.\n\n## Cards\n${cards.map((t) => `- ${t.id} ${t.title} (${t.status})${t.branch ? `, branch ${t.branch}` : ''}`).join('\n') || '- none open'}\n\n## Code\n${work.branch ? `Unfinished code is on branch ${work.branch}.` : work.left || 'Nothing unfinished.'}\n\n## What the next team should know\n`);
    return { file, ...work };
  }
  function finish(m) { // we are the new factory
    const on = running(); const heir = movePlan(design, design, [], on).heirs[0]?.id || null;
    const n = withLock('board', () => {
      const b = board(); const list = settle(b.tasks, { on, heir, cards: m?.cards, notes: m?.notes });
      for (const x of list) { const t = b.tasks.find((y) => y.id === x.id); Object.assign(t, x.set, { updated: new Date(now()).toISOString() }); (t.notes ||= []).push({ at: t.updated, by: 'console', text: x.note }); }
      if (list.length) writeJSON(paths.board, b); return list.length;
    });
    if (n) log(`${n} card${n === 1 ? '' : 's'} moved from teams that left`);
    if (m) { writeMove({ ...m, phase: 'done', doneAt: now(), target: undefined, base: undefined }); log(`moved to "${design.name}"`); }
  }

  return {
    plan,
    /** Called once at boot. Also catches teams that vanished without a move (an edit by hand, an undo in git). */
    boot() { const m = readMove(); if (m?.phase === 'switching' && same(design, m.target.design)) finish(m); else if (custom && !movingNow()) finish(null); },
    start({ design: next, agents = {}, cards = {}, now: hurry = false }) {
      if (movingNow()) throw new Error('A move is already running.');
      const d = normalize(next); checkDesign(d, agents); const p = plan(d);
      const list = choose(p, cards).map((c) => (hurry && c.do === 'finish' ? { ...c, do: 'board' } : c));
      if (list.some((c) => c.do === 'finish')) for (const c of list) if (c.do === 'finish' && !runners[c.from]) throw new Error(`${c.id}: its team isn't running, so it can't finish the card`);
      for (const f of ['handover-check.md', ...p.leaving.map((t) => `handover-${t.id}.md`)]) fs.rmSync(shared(f), { force: true });
      writeMove({ phase: 'closing', at: now(), name: d.name, hurry, leaving: p.leaving.map((t) => t.id), cards: list, notes: {}, teams: {}, target: { design: d, agents }, base: activeDesign().design });
      log(`closing this factory, "${d.name}" comes next`);
    },
    cancel() { const m = movingNow(); if (!m) throw new Error('No move is running.'); if (saving || applying.busy || same(activeDesign().design, m.target.design)) throw new Error('Too late to cancel: the new factory is being started. Use History to undo it.'); writeMove({ ...m, phase: 'cancelled', target: undefined, base: undefined }); log('move cancelled, everything goes on as before'); },
    /** "Switch now" while closing, or "Switch anyway" after a warning. */
    hurry() {
      const m = movingNow(); if (!m || m.phase === 'switching') throw new Error('Nothing to speed up.');
      if (m.phase === 'closing') Object.assign(m, { hurry: true, phase: 'handover', cards: m.cards.map((c) => (c.do === 'finish' ? { ...c, do: 'board' } : c)) }); else if (m.phase === 'handover') m.hurry = true; else m.phase = 'switching';
      writeMove(m);
    },
    info() {
      const m = readMove(); if (!m || m.phase === 'cancelled') return null; const tasks = m.phase === 'closing' ? board().tasks : [];
      return { phase: m.phase, name: m.name, leaving: m.leaving, problem: m.problem || '', at: m.at, doneAt: m.doneAt || 0, left: m.cards.filter((c) => c.do === 'finish' && OPEN.includes(tasks.find((t) => t.id === c.id)?.status)).map((c) => c.id) };
    },
    tick() {
      const m = movingNow(); if (!m || saving) return false; const t = now(); const before = JSON.stringify(m);
      if (m.phase === 'closing') {
        const tasks = board().tasks;
        if (!m.cards.some((c) => c.do === 'finish' && OPEN.includes(tasks.find((x) => x.id === c.id)?.status))) m.phase = 'handover';
      } else if (m.phase === 'handover') {
        for (const id of m.leaving) {
          const s = (m.teams[id] ||= { at: t, step: 'wait' }); if (s.step === 'done') continue;
          if (!idle(id)) { if (m.hurry || t - s.at > (s.step === 'asked' ? ASK : WAIT)) stop(id); if (s.step === 'asked' && t - s.at > ASK) s.step = 'done'; continue; }
          if (s.step === 'wait') {
            m.notes[id] = note(m, id);
            if (m.hurry || id === 'bob' || !runners[id]?.snapshot().sessionId) { s.step = 'done'; continue; }
            Object.assign(s, { step: 'asked', at: t });
            runners[id].prompt(`Your team leaves this factory: the human is moving to a new one. Start no new work and change no code; it is saved already. Add to the last section of ${shared(`handover-${id}.md`)} what the next team can't see from the cards or the code: decisions, open questions, traps. At most 15 lines, or "nothing to add". Then end.`, { fromHuman: false });
          } else if (t - s.at > SETTLE) s.step = 'done';
        }
        if (m.leaving.every((id) => m.teams[id]?.step === 'done')) {
          const ask = !m.hurry && runners.janitor && !m.leaving.includes('janitor') && (m.cards.length || Object.values(m.notes).some((n) => n.branch || n.left));
          if (ask) {
            runners.janitor.prompt(`The human is moving to a new factory. These teams leave: ${m.leaving.join(', ')}. Read their notes (${m.leaving.map((id) => shared(`handover-${id}.md`)).join(', ')}) and compare with the open cards and the branches named there. Complete a note if something is missing. Change nothing else. Then write ${shared('handover-check.md')}: first line "OK", or "PROBLEM: " and one sentence for the human if work would be lost.`, { fromHuman: false });
            Object.assign(m, { phase: 'check', checkAt: t });
          } else m.phase = 'switching';
        }
      } else if (m.phase === 'check') {
        let word = ''; try { word = fs.readFileSync(shared('handover-check.md'), 'utf8').split('\n')[0].trim(); } catch { /* not written yet */ }
        if ((word && idle('janitor')) || (t - m.checkAt > SETTLE && idle('janitor')) || t - m.checkAt > ASK) { if (/^PROBLEM/i.test(word)) Object.assign(m, { phase: 'held', problem: word.replace(/^PROBLEM:?\s*/i, '').slice(0, 300) }); else m.phase = 'switching'; }
      } else if (m.phase === 'switching') {
        const disk = activeDesign().design;
        if (same(disk, m.target.design)) { if (same(design, disk)) finish(m); return true; } // else: published, the restart is on its way
        if (!same(disk, m.base)) Object.assign(m, { phase: 'failed', problem: 'The factory was changed during the move. Cancel, look at the change, then start the move again.' });
        else {
          saving = true; const fail = (e) => { saving = false; writeMove({ ...m, phase: 'failed', problem: String(e.message || e).split('\n')[0].slice(0, 300) }); };
          try { saveDesign({ ...m.target, note: `Moved to ${m.name}` }).done.then((why) => (why ? fail(why) : (saving = false)), fail); } catch (e) { fail(e); }
          return true;
        }
      }
      if (JSON.stringify(m) === before) return false; writeMove(m); return true;
    },
  };
}
