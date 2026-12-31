#!/usr/bin/env node
// Factory CLI — the foreman and agents use this to drive the board, gates, stages and learnings.
// Every command also emits an event so the dashboard updates live.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { hostPressure } from '../lib/hq-link.mjs';
import {
  appendEvent, board, readJSON, writeJSON, withLock, paths, STATUSES, gates, config, session, updateSession, ensureState, nextWork, draining, claimLane, trainBefore, baseFor, autoApprove, autoApprovePath, fullSend, ROOT, avengerState, avengerReportPath,
} from '../lib/store.mjs';
import * as bobStore from '../lib/bob.mjs';
import { project, previewUrl, chiefInbox } from '../lib/project.mjs';
import { runningDesign, readMove } from '../lib/design-store.mjs';
import { RUNNING } from '../lib/move.mjs';
import { boardRight, linkRight, customTeams, BUILTIN } from '../lib/design.mjs';

const [cmd, sub, ...rest] = process.argv.slice(2);
const args = [sub, ...rest].filter((a) => a !== undefined);

function flags(list) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < list.length; i++) {
    if (list[i]?.startsWith('--')) {
      const key = list[i].slice(2);
      const next = list[i + 1];
      opt[key] = next && !next.startsWith('--') ? (i++, next) : true;
    } else pos.push(list[i]);
  }
  return { pos, opt };
}

const agent = process.env.FACTORY_AGENT || 'foreman';
// 🧩 rights from the factory design: only for sessions the console started, and only once a design was saved
const ROLE = process.env.FACTORY_ROLE || '';
const ACTIVE = ROLE ? runningDesign() : { custom: false };
const mayBoard = (right, what) => { if (ACTIVE.custom && !boardRight(ACTIVE.design, ROLE, right)) die(`the factory design doesn't let ${ROLE} ${what}`); };
const die = (msg) => { console.error(`✖ ${msg}`); process.exit(1); };
// 🛤 thrown inside the board lock (finally releases it), reported by the top-level catch below
const laneTaken = (id, task) => { throw Object.assign(new Error(`🛤 ${id} is lane ${task.lane}'s card (${task.status}) — not yours. Leave it and run: node factory/bin/factory.mjs next`), { laneTaken: true }); };
const now = () => new Date().toISOString();

function saveBoard(fn) {
  return withLock('board', () => {
    const b = board();
    const result = fn(b);
    writeJSON(paths.board, b);
    return result;
  });
}

function findTask(b, id) {
  const t = b.tasks.find((x) => x.id.toLowerCase() === String(id).toLowerCase());
  if (!t) die(`no task ${id}`);
  return t;
}

/** Create a card (task add, and Bob's foreman handoff). `bob` links the card to a Bob ticket (the console reports done/dropped back). */
function addTask({ title, why = '', size = 'M', status = 'backlog', owner = null, top = false, specFile = null, bob = null, note = null, skipLink = false }) {
  const t = saveBoard((b) => {
    b.seq += 1;
    const ranks = b.tasks.map((x) => x.rank);
    const task = {
      id: `T-${String(b.seq).padStart(3, '0')}`,
      title,
      why: why || '',
      size: String(size || 'M').toUpperCase(),
      status: status || 'backlog',
      owner: owner || null,
      created: now(),
      updated: now(),
      notes: note ? [{ at: now(), by: agent, text: note }] : [],
      feedback: [],
      rank: top ? Math.min(0, ...ranks) - 10 : Math.max(0, ...ranks) + 10,
    };
    if (bob) task.bob = String(bob).toUpperCase();
    if (specFile) {
      fs.mkdirSync(paths.specs, { recursive: true });
      const dest = `${paths.specs}/${task.id}.md`;
      fs.copyFileSync(specFile, dest);
      task.spec = dest;
    }
    b.tasks.push(task);
    return task;
  });
  appendEvent({ type: 'task', agent, action: 'added', task: t.id, detail: t.title });
  if (t.bob && !skipLink) bobStore.linkCard(t.bob, t.id); // handoff() links inside its own lock (no nested withLock)
  return t;
}

const commands = {
  task() {
    const { pos, opt } = flags(rest);
    switch (sub) {
      case 'add': {
        mayBoard('add', 'add cards');
        const title = pos.join(' ');
        if (!title) die('usage: task add "title" [--size S|M|L] [--why "..."] [--status backlog] [--spec-file path] [--top] [--bob B-n]');
        if (opt.bob !== undefined && !bobStore.TICKET_ID.test(String(opt.bob).toUpperCase())) die('--bob needs a ticket id like B-7');
        const t = addTask({ title, why: opt.why, size: opt.size, status: opt.status, owner: opt.owner, top: !!opt.top, specFile: opt['spec-file'], bob: opt.bob });
        console.log(t.id);
        break;
      }
      case 'move': {
        let [id, status] = pos;
        if (!STATUSES.includes(status)) die(`status must be one of: ${STATUSES.join(', ')}`);
        if (status === 'approved') mayBoard('approve', 'approve cards');
        else if (status === 'changes') { if (ACTIVE.custom && !['return', 'take'].some((r) => boardRight(ACTIVE.design, ROLE, r))) mayBoard('return', 'send cards back'); } else mayBoard('take', 'move cards');
        if (ROLE && ['building', 'review'].includes(status) && RUNNING.includes(readMove()?.phase) && ['backlog', 'spec', 'ready'].includes(findTask(board(), id).status)) die('the factory is closing for a move to a new one: start no new cards. End your turn');
        const bounce = status === 'changes' && opt.note && !/^foreman/.test(agent) && ACTIVE.custom; // sent back by another team: the note is the feedback the builder works through
        // 🎨 manualApprove cards (the UX release candidate) always wait for the human's Approve, even under full send
        // 🎨 UX orders never ship on their own: finished = delivered to the UX branch (the UX lead merges it next round)
        if (status === 'waiting' && findTask(board(), id).uxOrder) {
          const d = saveBoard((b) => {
            const task = findTask(b, id);
            Object.assign(task, { status: 'done', delivered: 'ux', updated: now() });
            for (const f of task.feedback || []) f.done ??= now();
            task.notes.push({ at: now(), by: agent, text: `🎨 delivered to UX: ${task.branch || `feat/${task.id}`} (built on ux/main) — the UX lead merges it next round; it ships with the UX release candidate${opt.note ? `. ${opt.note}` : ''}` });
            return task;
          });
          appendEvent({ type: 'task', agent, action: 'done', task: d.id, detail: `🎨 delivered to UX: ${d.title}` });
          console.log(`${d.id} → delivered to the UX team (no preview, no ship). End your turn.`);
          break;
        }
        // A branch that conflicts with main is a sure ship-fail (foli 2026-12-30: 6 ship-fails in 3 h, all merge conflicts in one
        // area three lanes worked in). Cars riding in a train (after=) are checked by the ship itself; standalone cards must merge cleanly.
        if (status === 'waiting' && !process.env.AF_SKIP_CONFLICT_CHECK) {
          const t0 = findTask(board(), id);
          const br = t0.branch || `feat/${t0.id}`;
          if (!t0.after && !t0.uxOrder) {
            try { execFileSync('git', ['merge-tree', '--write-tree', '--name-only', 'main', br], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) {
              if (e.status === 1) {
                const files = String(e.stdout || '').split('\n').slice(1).filter((x) => x && !/^(Auto-merging|CONFLICT)/.test(x)).slice(0, 8);
                die(`${br} conflicts with main in: ${files.join(' ') || '(git merge-tree main ' + br + ')'} — rebase onto main, resolve, make ci, then move it to waiting (it would fail at ship)`);
              }
            }
          }
        }
        const full = status === 'waiting' && fullSend() && !findTask(board(), id).manualApprove;
        if (full) status = 'approved'; // 🚀 FULL SEND: nobody reviews — finished = approved = ships now
        const lane = process.env.FACTORY_LANE || 'A';
        const claims = ['building', 'review', 'changes'].includes(status) && (/^foreman/.test(agent) || (ROLE && !BUILTIN.includes(ROLE) && status !== 'changes')); // 🛤 a foreman starting/continuing a card owns it
        const t = saveBoard((b) => {
          const task = findTask(b, id);
          if (claims) {
            if (task.lane && task.lane !== lane && ['building', 'review', 'changes'].includes(task.status)) laneTaken(id, task);
            task.lane = lane;
          }
          if (full) for (const f of task.feedback || []) f.done ??= now();
          if (full) task.notes.push({ at: now(), by: 'console', text: '🚀 FULL SEND: auto-approved, no review' });
          task.status = status;
          task.updated = now();
          if (status === 'waiting') for (const f of task.feedback || []) f.done ??= now(); // feedback addressed
          if (opt.note) task.notes.push({ at: now(), by: agent, text: opt.note });
          if (bounce) (task.feedback ||= []).push({ at: now(), by: ROLE, text: String(opt.note) });
          return task;
        });
        appendEvent({ type: 'task', agent, action: status, task: t.id, detail: t.title });
        console.log(`${t.id} → ${status}${full ? ' (🚀 FULL SEND: no review)' : ''}`);
        if (status === 'approved') console.log('🚀 the console ships it now: merge → tests → deploy. Take the next card.');
        break;
      }
      case 'assign': {
        const [id, owner] = pos;
        const t = saveBoard((b) => Object.assign(findTask(b, id), { owner, updated: now() }));
        appendEvent({ type: 'task', agent, action: 'assigned', task: t.id, detail: `${owner}: ${t.title}` });
        console.log(`${t.id} → ${owner}`);
        break;
      }
      case 'note': {
        const [id, ...text] = pos;
        const t = saveBoard((b) => {
          const task = findTask(b, id);
          task.notes.push({ at: now(), by: agent, text: text.join(' ') });
          task.updated = now();
          return task;
        });
        appendEvent({ type: 'task', agent, action: 'note', task: t.id, detail: text.join(' ') });
        console.log('ok');
        break;
      }
      case 'set': { // task set T-004 --branch feat/T-004 --preview https://… --base feat/T-002
        const [id] = pos;
        const allowed = ['branch', 'preview', 'base', 'commit', 'size', 'title', 'why', 'train', 'after', 'model'];
        if (opt.model !== undefined && !['fable', 'opus', 'sonnet', 'none'].includes(opt.model)) die('--model must be fable|opus|sonnet|none (none = default)');
        const t = saveBoard((b) => {
          const task = findTask(b, id);
          if (opt.branch && opt.branch !== 'none' && (/^foreman/.test(agent) || (ROLE && !BUILTIN.includes(ROLE)))) { // 🛤 setting the branch = this lane owns the card
            const lane = process.env.FACTORY_LANE || 'A';
            if (task.lane && task.lane !== lane && ['building', 'review', 'changes'].includes(task.status)) laneTaken(id, task);
            task.lane = lane;
          }
          for (const k of allowed) if (opt[k] !== undefined) task[k] = opt[k] === 'none' ? null : opt[k];
          task.updated = now();
          return task;
        });
        appendEvent({ type: 'task', agent, action: 'updated', task: t.id, detail: allowed.filter((k) => opt[k] !== undefined).map((k) => `${k}=${opt[k]}`).join(' ') });
        console.log(`${t.id} updated`);
        break;
      }
      case 'show': {
        console.log(JSON.stringify(findTask(board(), pos[0]), null, 2));
        break;
      }
      default:
        die('task add|move|assign|note|set|show');
    }
  },

  /** 🎨 UX lane: ux run on|off · ux status · ux candidate "<title>" --note "…" (UX lead only: its release-candidate card). */
  ux() {
    const { pos, opt } = flags(rest);
    const arg = pos[0];
    if (sub === 'run') {
      if (!['on', 'off'].includes(arg)) die('usage: ux run on|off');
      writeJSON(path.join(path.dirname(paths.board), 'ux.json'), { run: arg === 'on', since: now() }); // state/ (untracked)
      appendEvent({ type: 'night', agent, loop: true, detail: arg === 'on' ? '🎨 UX night loop ON — the UX team works round after round on ux/main' : '🎨 UX night loop OFF' });
      return console.log(`🎨 UX night loop ${arg}`);
    }
    if (sub === 'status') return console.log(JSON.stringify({ ...(config().ux || {}), ...readJSON(path.join(path.dirname(paths.board), 'ux.json'), {}), card: board().tasks.find((t) => t.lane === 'UX' && !['done', 'dropped'].includes(t.status)) || null }, null, 2));
    if (sub === 'candidate') {
      const title = pos.join(' ');
      if (!title) die('usage: ux candidate "<title>" --note "<what changed, where to look, sweep result>"');
      // Same rule as ship.sh 1b, checked BEFORE the ship (foli T-382 + T-460: each ship failed on 'tests shrank', cost a ship
      // cycle): the lane's own commits (merge-base with main → HEAD) must not lower Pest tests or assertions.
      // Merge conflict with main = a sure ship-fail (foli 2026-12-30: T-550 13:26, ux/main vs main in app/House/Automations/*):
      // refuse the candidate until main is merged into the UX branch, so the repair happens before the ship slot, not after.
      try { execFileSync('git', ['merge-tree', '--write-tree', '--name-only', 'main', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) {
        if (e.status === 1) {
          const files = String(e.stdout || '').split('\n').slice(1).filter((x) => x && !/^(Auto-merging|CONFLICT)/.test(x)).slice(0, 8);
          die(`ux/main conflicts with main in: ${files.join(' ') || '(see git merge-tree main HEAD)'} — git merge main, resolve, make ci + gate again, then ux candidate`);
        }
      }
      if (!/tests-removed:/i.test(opt.note || '')) {
        const g = (args) => { try { return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 }); } catch { return ''; } };
        // Count on the MERGE RESULT vs main, exactly like ship.sh 1b (foli T-515: the branch grew vs its old merge-base, but the
        // merge into a newer main lost 2 of main's assertions → ship failed). Fallback (merge conflict): merge-base vs HEAD.
        const merged = g(['merge-tree', '--write-tree', 'main', 'HEAD']).split('\n')[0].trim();
        const base = merged ? 'main' : g(['merge-base', 'HEAD', 'main']).trim();
        const count = (rev, re) => g(['grep', '-hoE', re, rev, '--', 'tests']).split('\n').filter(Boolean).length;
        const T_RE = '^\\s*(test|it)\\(', A_RE = 'expect\\(|->assert[A-Z][A-Za-z]*\\(';
        if (base) {
          const tip = merged || 'HEAD';
          const [t0, t1, a0, a1] = [count(base, T_RE), count(tip, T_RE), count(base, A_RE), count(tip, A_RE)];
          if (t1 < t0 || a1 < a0) die(`tests shrank on this branch: tests ${t0} → ${t1}, assertions ${a0} → ${a1} (git diff ${merged ? `main ${merged.slice(0, 8)}` : `${base.slice(0, 8)} HEAD`} -- tests = what the merge into main changes). The ship would refuse it: rewrite the removed test/assertion for the new UI — or, if a feature was really removed, pass --note "tests-removed: <why> …"`);
        }
      }
      const preview = previewUrl('ux');
      const open = board().tasks.find((t) => t.lane === 'UX' && !['done', 'dropped'].includes(t.status));
      const auto = !!config().ux?.autoShip; // 🎨 the human (2026-12-23): UX ships straight to production
      if (auto && open && ['approved', 'shipping'].includes(open.status)) die(`${open.id} is already shipping ux/main: end your round, run ux candidate again once it is done`);
      const id = open?.id || addTask({ title: `🎨 UX: ${title}`, why: auto ? 'UX lane release (ux/main): ships straight to production (ux.autoShip).' : 'UX lane release candidate (ux/main) — ships only on the human\'s Approve.', size: 'L', status: 'waiting' }).id;
      const status = auto ? 'approved' : 'waiting';
      const t = saveBoard((b) => {
        const task = findTask(b, id);
        Object.assign(task, { lane: 'UX', branch: 'ux/main', manualApprove: !auto, preview, status, updated: now() });
        if (auto) task.notes.push({ at: now(), by: 'console', text: '🎨 UX autoShip: approved at once, ships now' });
        if (open) task.title = `🎨 UX: ${title}`;
        for (const f of task.feedback || []) f.done ??= now();
        task.notes.push({ at: now(), by: agent, text: opt.note || 'release candidate refreshed' });
        return task;
      });
      appendEvent({ type: 'task', agent, action: status, task: t.id, detail: t.title });
      return console.log(auto ? `${t.id} → approved: the console ships ux/main now (merge → tests → deploy → smoke). End your round.` : `${t.id} → waiting for the human (preview ${preview}). Full send does NOT ship it.`);
    }
    if (sub === 'order') {
      // 🎨 rent a lane: full-stack work (backend + its frontend, e.g. merging two services) built by a free build lane
      // on top of ux/main through the normal pipeline, delivered back to ux/main — never shipped to main on its own.
      const title = pos.join(' ');
      if (!title || !opt['spec-file']) die('usage: ux order "<title>" --spec-file docs/ux/backend/<slug>.md [--size S|M|L]');
      const t0 = addTask({ title: `🎨 UX order: ${title}`, why: 'Ordered by the UX team: build on top of ux/main (base ux/main), full stack, normal tests + reviews; finishing it (task move waiting) delivers it to the UX branch — no preview, no ship.', size: opt.size || 'M', top: true, specFile: opt['spec-file'] });
      saveBoard((b) => { Object.assign(findTask(b, t0.id), { uxOrder: true, base: 'ux/main', train: 'ux-orders' }); });
      appendEvent({ type: 'task', agent, action: 'add', task: t0.id, detail: `🎨 UX order → a free lane builds it on ux/main` });
      return console.log(`${t0.id} ordered — a free lane builds it on top of ux/main and delivers it back (check: ux orders)`);
    }
    if (sub === 'orders') {
      const os = board().tasks.filter((t) => t.uxOrder && t.status !== 'dropped');
      if (opt.delivered) return console.log(os.filter((t) => t.delivered === 'ux').map((t) => t.branch || `feat/${t.id}`).join('\n'));
      return console.log(os.map((t) => `${t.id} ${t.delivered ? '✅ delivered' : t.status} ${t.branch || ''} ${t.title}`).join('\n') || 'no UX orders');
    }
    die('ux run on|off · ux status · ux candidate "<title>" --note "…" · ux order "<title>" --spec-file f · ux orders [--delivered]');
  },

  /** 🛟 Bob tickets (T-122): new (manual/testing) · show · answer (Bob) · handoff (Bob) · reply (handed-to lane). */
  bob() {
    const { pos, opt } = flags(rest);
    const fail = (e) => die(e?.code ? `bob ${sub}: ${e.code}` : e?.message || String(e));
    const id = String(pos[0] || '').toUpperCase();
    const needId = () => { if (!bobStore.TICKET_ID.test(id)) die(`bob ${sub}: ticket id like B-7 required`); };
    try {
      switch (sub) {
        case 'new': {
          const [memberId, name, ...text] = pos;
          const t = bobStore.postMessage({ id: Number(memberId), name }, text.join(' '));
          console.log(t.id);
          break;
        }
        case 'show': {
          if (pos[0]) {
            needId();
            const t = bobStore.load().tickets.find((x) => x.id === id);
            if (!t) die(`no ticket ${id}`);
            const { outbox, wake, ...rest2 } = t;
            console.log(JSON.stringify(rest2, null, 2));
            break;
          }
          const all = bobStore.load().tickets;
          const open = all.filter(bobStore.isOpen);
          const closed = all.filter((t) => !bobStore.isOpen(t)).slice(-10);
          for (const t of [...open, ...closed]) {
            const last = t.messages.at(-1);
            console.log(`${t.id} [${t.status}] ${t.member?.name}${t.handedTo ? ` → ${t.handedTo}${t.card ? ` ${t.card}` : ''}` : ''} · ${last ? `${last.by}: ${last.text.split('\n')[0].slice(0, 80)}` : ''}`);
          }
          if (!all.length) console.log('No Bob tickets.');
          break;
        }
        case 'answer': {
          needId();
          const text = pos.slice(1).join(' ');
          if (!text || (opt.status === undefined && opt.confirm === undefined)) die(`usage: bob answer B-n "<German text>" --status <${bobStore.TICKET_STATUSES.filter((s) => s !== 'new').join('|')}> [--confirm "<question>"]`);
          const t = bobStore.answer(id, text, { status: opt.status, confirm: typeof opt.confirm === 'string' ? opt.confirm : undefined });
          console.log(`${t.id} → ${t.status}`);
          break;
        }
        case 'handoff': {
          needId();
          const [, lane, ...brief] = pos;
          if (!bobStore.HANDOFF_LANES.includes(lane) || !brief.length) die(`usage: bob handoff B-n <${bobStore.HANDOFF_LANES.join('|')}> "<brief: diagnosis + cited T-x/spec>"`);
          const t = bobStore.handoff(id, lane, brief.join(' '), {
            createCard: ({ title, why, note, bob }) => addTask({ title, why, size: 'S', top: true, bob, note, skipLink: true }).id,
          });
          console.log(`${t.id} → ${lane}${t.card && lane === 'foreman' ? ` (bug card ${t.card} at the top of the backlog)` : ' (the console delivers it)'}`);
          break;
        }
        case 'reply': {
          needId();
          const text = pos.slice(1).join(' ');
          if (!text) die('usage: bob reply B-n "<1-3 lines: what you found/did, no secrets/logs>" [--failed]');
          const t = bobStore.reply(id, agent, text, { failed: opt.failed === true });
          console.log(`${t.id}: reply logged — Bob tells the user`);
          break;
        }
        default:
          die('bob new <memberId> <name> "text" | bob show [B-n] | bob answer B-n "text" --status <s> [--confirm "q"] | bob handoff B-n <janitor|quick|foreman> "brief" | bob reply B-n "text" [--failed]');
      }
    } catch (e) {
      if (e?.laneTaken) throw e;
      fail(e);
    }
  },

  /** Message another agent's chat through the console: tell foreman "…" (janitor → foreman, etc.) */
  async tell() {
    const kind = args.includes('--work') ? 'work' : args.includes('--return') ? 'return' : 'talk';
    const [lane, ...words] = args.filter((a) => a !== '--work' && a !== '--return');
    const text = words.join(' ').trim();
    const lanes = ['foreman', 'foreman-b', 'product', 'janitor', 'ux', 'quick', ...customTeams(runningDesign().design).map((t) => t.id)];
    if (!lanes.includes(lane) || !text) die(`usage: tell [--work|--return] <${lanes.join('|')}> "text"`);
    if (ACTIVE.custom && !linkRight(ACTIVE.design, ROLE, lane, kind)) die(`the factory design doesn't let ${ROLE} ${{ talk: 'message', work: 'give work to', return: 'send work back to' }[kind]} ${lane}`);
    const head = { talk: `[from ${agent}]`, work: `[WORK from ${agent}: do this]`, return: `[SENT BACK by ${agent}: fix this]` }[kind];
    const url = process.env.FACTORY_URL || `http://127.0.0.1:${process.env.FACTORY_PORT || project.consolePort}`;
    const res = await fetch(`${url}/api/prompt`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-factory-ui': '1' }, body: JSON.stringify({ lane, text: `${head} ${text}`, from: ROLE || agent, kind }) }).catch((e) => ({ ok: false, statusText: e.message }));
    if (!res.ok) die(`console not reachable: ${res.statusText}`);
    console.log(`→ ${lane}`);
  },

  /** Janitor's speech bubble in the UI. */
  chief() { // 🧹 message to the Chief Janitor (HQ): generic learnings, cross-factory fixes, help requests
    const text = args.join(' ').trim();
    if (!text) die('usage: chief "<what + commit, why it matters for other factories>"');
    chiefInbox(process.env.FACTORY_AGENT || process.env.FACTORY_ROLE || 'janitor', text);
    appendEvent({ type: 'janitor', agent: 'janitor', detail: `📨 to the Chief: ${text.slice(0, 140)}` });
    console.log('📨 sent to the Chief Janitor (HQ picks it up on its next run)');
  },
  say() {
    const text = args.join(' ').trim();
    if (!text) die('usage: say "text"');
    appendEvent({ type: 'janitor', agent, detail: text.slice(0, 280) });
    console.log('said');
  },

  /** report "text": the janitor tells the human what it changed in the factory (notification + log). */
  report() {
    const text = args.join(' ').trim();
    if (!text) die('usage: report "what changed and why"');
    appendEvent({ type: 'janitor', agent, change: true, detail: `📋 ${text.slice(0, 1200)}` });
    fs.appendFileSync(path.join(path.dirname(paths.board), "janitor-reports.md"), `\n## ${now()}\n${text}\n`);
    console.log('reported');
  },

  next() {
    const lane = process.env.FACTORY_LANE || 'A';
    const n = nextWork();
    if (!n && draining()) return console.log(`🧯 DRAIN for lane ${lane}: a console restart is pending — start NO new card. End your turn now (the console resumes you after the restart).`);
    if (!n) return console.log(`NOTHING for lane ${lane} — backlog empty or every startable card's train is busy in another lane. Idle.`);
    const t = n.task;
    if (n.action === 'build') claimLane(t.id, lane);
    if (lane !== 'A') console.log(`🛤 lane ${lane}: you work ONLY in ${process.cwd()} (never the team tree); builders you dispatch work there too.`);
    const what = { ship: 'APPROVED by the human → merge branch into main, make ci, make deploy, preview down, task done.', fix: 'FEEDBACK from the human → apply it on the task branch, re-verify, refresh preview, back to waiting.', continue: 'IN PROGRESS → finish it.', build: 'NEW → branch, spec, plan, build, verify, review, preview, move to waiting.' }[n.action];
    console.log(`${n.action.toUpperCase()} ${t.id}: ${t.title}\n${what}`);
    if (t.branch) console.log(`branch: ${t.branch}`);
    const b0 = board();
    if (n.action === 'build' && t.uxOrder) console.log('🎨 UX ORDER: rented by the UX team. Branch from ux/main (base below), build FULL STACK per the spec (normal TDD, make ci, reviews). NO preview, NO ship: finish with task move ' + t.id + ' waiting → it is delivered to the UX branch.');
    if (n.action === 'build') console.log(`base: ${baseFor(b0, t)}${t.train ? `  (🚆 ${t.train}${t.after ? `, rides behind ${t.after}` : ', first car'})` : '  (no train decided yet → dispatch release-manager first)'}`);
    if (n.action === 'build' && /^[ML]/i.test(String(t.size || '')) && !t.uxOrder) {
      // T-165/T-166 (M) skipped the architect: builder explored alone, $21 + 62 min for T-165 (janitor 2026-12-23)
      const hasPlan = (() => { try { return fs.readdirSync('docs/plans').some((f) => f.startsWith(`${t.id}-`) || f === `${t.id}.md`); } catch { return false; } })();
      if (!hasPlan) console.log(`📐 PLAN REQUIRED (size ${t.size}): dispatch architect FIRST → docs/plans/${t.id}-<slug>.md with slices, tier per slice and a context pack each. No builder before the plan exists.`);
    }
    if (fullSend() && !t?.uxOrder) console.log('🚀 FULL SEND is ON: no human, no preview. After make ci + reviews → task move <id> waiting (it becomes approved and ships immediately). Install packages freely. ' + (() => { const h = hostPressure(); return h && h.pressure !== 'ok'
      // foli 2026-12-30 19:00: 9-slice swarm on 4 CPUs → swap 100 %, load 22, RAM free 18 % — every builder slowed down
      ? `🖥 HOST PRESSURE ${h.pressure} (load ${Math.round(h.load1)} on ${h.cpus} CPUs): max 2 builders at once, never two running tests in one tree; no background prep.`
      : 'MEGA SWARM: max parallel builders; prep the next card (spec/plan) in the background.'; })());
    if (t.spec) console.log(`spec (from intake): ${t.spec}`);
    for (const f of t.feedback || []) if (!f.done) console.log(`feedback (${f.at}): ${f.text}`);
  },

  /** dep composer|npm <pkg>: popular, maintained packages are auto-approved (day + night); others need a dependency gate. */
  async dep() {
    const [mgr, raw] = args;
    if (!['composer', 'npm'].includes(mgr) || !raw) return console.log('usage: dep composer|npm <package>');
    const name = mgr === 'npm' ? raw.replace(/(.)@.*$/, '$1') : raw.replace(/[:@].*$/, '').toLowerCase();
    const rule = { composerMonthly: 50000, npmWeekly: 50000, ...(config().dependencies || {}) };
    let popular = false, why = '';
    try {
      if (mgr === 'composer') {
        const p = (await (await fetch(`https://packagist.org/packages/${name}.json`)).json()).package;
        const monthly = p?.downloads?.monthly || 0;
        popular = !!p && !p.abandoned && monthly >= rule.composerMonthly;
        why = !p ? 'not on Packagist' : p.abandoned ? 'abandoned' : `${monthly.toLocaleString('en')} downloads/month (min ${rule.composerMonthly.toLocaleString('en')})`;
      } else {
        const [dl, meta] = await Promise.all([
          fetch(`https://api.npmjs.org/downloads/point/last-week/${name}`).then((r) => r.json()),
          fetch(`https://registry.npmjs.org/${name}/latest`).then((r) => r.json()),
        ]);
        const weekly = dl?.downloads || 0;
        popular = !meta?.deprecated && weekly >= rule.npmWeekly;
        why = meta?.deprecated ? 'deprecated' : `${weekly.toLocaleString('en')} downloads/week (min ${rule.npmWeekly.toLocaleString('en')})`;
      }
    } catch (e) { why = `registry check failed: ${e.message}`; }
    if (!popular) {
      console.log(`✋ ${mgr} ${name}: NOT auto-approved (${why}). Open a dependency gate: gate open "Add ${mgr} package ${name}? ${why}" --kind dependency --task <id> — then park the card and move on.`);
      process.exitCode = 2;
      return;
    }
    const file = path.join(path.dirname(paths.board), "dep-allow.json");
    const allow = readJSON(file, {});
    allow[`${mgr}:${name}`] = { until: Date.now() + 6 * 3600 * 1000, why, by: agent };
    writeJSON(file, allow);
    appendEvent({ type: 'night', agent, loop: true, detail: `📦 auto-approved ${mgr} package ${name} (${why})` });
    console.log(`✅ ${mgr} ${name} auto-approved (${why}). Install it now (allowed for 6h): ${mgr === 'composer' ? `make composer ARGS="require ${raw}"` : `make npm ARGS="install ${raw}"`}`);
  },

  trains() {
    const b = board();
    const open = b.tasks.filter((t) => !['done', 'dropped'].includes(t.status));
    const trains = {};
    for (const t of open) (trains[t.train || '(none)'] ||= []).push(t);
    for (const [name, list] of Object.entries(trains)) {
      const order = list.sort((x, y) => trainBefore(b, x.id).length - trainBefore(b, y.id).length || x.rank - y.rank);
      console.log(`🚆 ${name}: ${order.map((t) => `${t.id}[${t.status}]`).join(' → ')}`);
    }
    if (!open.length) console.log('No open cards.');
  },

  async fullsend() {
    const v = args[0];
    if (v === 'on' || v === 'off') {
      const r = await fetch(`http://127.0.0.1:${process.env.FACTORY_PORT || project.consolePort}/api/fullsend`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-factory-ui': '1' }, body: JSON.stringify({ on: v === 'on' }) }).catch(() => null);
      if (!r?.ok) writeJSON(autoApprovePath(), { on: v === 'on', since: Date.now() });
    }
    console.log(`full send: ${fullSend() ? 'ON 🚀 — no human in the loop, everything ships' : 'OFF — finished cards wait in "Your review" with a preview'}`);
  },
  autoapprove() { return commands.fullsend(); },
  avenger() { // 🦸 read-only: Avenger mode is the human's switch (console → Settings), never an agent's
    const st = avengerState();
    console.log(st.on ? `🦸 AVENGER MODE ON since ${new Date(st.since).toISOString().slice(11, 16)} UTC — only the Avengers work; every other lane and the Chief pause. Report: ${avengerReportPath()}`
      : `normal mode — every lane works; the Avengers answer only the human${fs.existsSync(avengerReportPath()) ? ` · unread avenger report: ${avengerReportPath()}` : ''}`);
  },

  board() {
    const b = board();
    const open = STATUSES.filter((s) => s !== 'dropped');
    for (const s of open) {
      const ts = b.tasks.filter((t) => t.status === s);
      if (!ts.length) continue;
      console.log(`\n${s.toUpperCase()} (${ts.length})`);
      for (const t of ts.slice(-8)) console.log(`  ${t.id} [${t.size}] ${t.title}${t.owner ? `  @${t.owner}` : ''}`);
    }
    if (!b.tasks.length) console.log('Board is empty.');
  },

  stage() {
    const { pos, opt } = flags(args);
    const stage = pos[0];
    if (!stage) die('usage: stage <intake|spec|plan|build|verify|review|approve|ship|retro|iterate|idle> [--task T-001]');
    const lane = process.env.FACTORY_LANE || 'A';
    const cur = { stage, stageTask: opt.task || null, stageAt: Date.now() };
    updateSession({ ...(lane === 'A' ? cur : {}), lanes: { ...(session().lanes || {}), [lane]: cur } });
    appendEvent({ type: 'stage', agent, lane, stage, task: opt.task || null, detail: opt.note || '' });
    console.log(`stage → ${stage}`);
  },

  gate() {
    const { pos, opt } = flags(rest);
    if (sub === 'open') {
      const question = pos.join(' ');
      if (!question) die('usage: gate open "question" [--task T-001] [--kind spec|merge|agent-change|dependency|destructive|question]');
      const g = withLock('gates', () => {
        const all = gates();
        all.seq += 1;
        const item = { id: `G-${all.seq}`, question, kind: opt.kind || 'decision', task: opt.task || null, status: 'open', opened: now(), by: agent };
        all.items.push(item);
        writeJSON(paths.gates, all);
        return item;
      });
      appendEvent({ type: 'gate', agent, action: 'open', gate: g.id, task: g.task, detail: g.question });
      console.log(g.id);
    } else if (sub === 'close') {
      const [id, verdict = 'approved'] = pos;
      const g = withLock('gates', () => {
        const all = gates();
        const item = all.items.find((x) => x.id === id) || all.items.filter((x) => x.status === 'open').at(-1);
        if (!item) die('no open gate');
        Object.assign(item, { status: verdict, closed: now(), note: opt.note || '' });
        writeJSON(paths.gates, all);
        return item;
      });
      appendEvent({ type: 'gate', agent, action: verdict, gate: g.id, task: g.task, detail: g.question });
      console.log(`${g.id} → ${verdict}`);
    } else {
      const open = gates().items.filter((g) => g.status === 'open');
      console.log(open.length ? open.map((g) => `${g.id} ${g.question}`).join('\n') : 'No open gates.');
    }
  },

  learn() {
    const { pos, opt } = flags(args);
    const lesson = pos.join(' ');
    if (!lesson) die('usage: learn "lesson" [--agent name] [--applied "where"]');
    const who = opt.agent || agent;
    const date = now().slice(0, 10);
    const line = `- ${date} · **${who}** · ${lesson}${opt.applied ? ` → applied in \`${opt.applied}\`` : ''}\n`;
    withLock('learnings', () => fs.appendFileSync(paths.learnings, line));
    appendEvent({ type: 'learn', agent, detail: lesson, target: who });
    console.log('learned');
  },

  event() {
    const [name, ...detail] = args;
    if (!name) die('usage: event <name> [detail]');
    if (name === 'ci-pass') updateSession({ lastCiPass: Date.now() });
    if (name === 'ci-fail') updateSession({ lastCiFail: Date.now() });
    appendEvent({ type: 'signal', agent, signal: name, detail: detail.join(' ') });
  },

  cycle() {
    const s = session();
    if (sub === 'start') {
      const n = (s.cycle || 0) + 1;
      updateSession({ cycle: n, cycleStarted: Date.now() });
      appendEvent({ type: 'cycle', agent, action: 'start', detail: `Improvement cycle ${n}` });
      console.log(`cycle ${n}`);
    } else if (sub === 'end') {
      appendEvent({ type: 'cycle', agent, action: 'end', detail: `Improvement cycle ${s.cycle || 0} done` });
      console.log('ok');
    } else die('cycle start|end');
  },

  status() {
    const b = board();
    const count = (st) => b.tasks.filter((t) => t.status === st).length;
    const open = gates().items.filter((g) => g.status === 'open').length;
    const s = session();
    console.log(
      `stage=${s.stage || 'idle'} · building=${count('building')} review=${count('review')} backlog=${count('backlog')} done=${count('done')} · gates open=${open} · cycle=${s.cycle || 0} · autonomy=${config().autonomy}`,
    );
  },

  reset() {
    ensureState();
    for (const f of [paths.events, paths.session]) fs.rmSync(f, { force: true });
    appendEvent({ type: 'signal', agent, signal: 'reset', detail: 'Factory activity cleared' });
    console.log('Activity cleared. Board and learnings kept.');
  },

  help() {
    console.log(`factory <command>
  task add "title" [--size S|M|L] [--why ".."]   add to backlog, prints id
  task move <id> <${STATUSES.join('|')}> [--note ".."]
  task assign <id> <agent> | task note <id> "text" | task show <id>
  task add … --bob B-n                           link the card to a Bob ticket (reported back on done/dropped)
  bob show [B-n]                                 Bob tickets (first-level user support)
  bob answer B-n "text" --status <s> [--confirm "q"]   Bob writes to the user
  bob handoff B-n <janitor|quick|foreman> "brief"      Bob hands a ticket to a lane (foreman → bug card)
  bob reply B-n "text" [--failed]                a handed-to lane reports back to Bob
  bob new <memberId> <name> "text"               open/append a ticket by hand (testing)
  board                                          print board
  stage <name> [--task id]                       set pipeline stage (dashboard)
  gate open "question" [--kind ..] [--task id]   human decision needed (dashboard turns red)
  gate close <id> approved|rejected [--note ..]
  gate                                           list open gates
  chief "text"                                   message the Chief Janitor (HQ): generic learnings, cross-factory fixes
  learn "lesson" [--agent name] [--applied file] append to factory/learnings.md  (cross-cutting only; area rules go to factory/rules/<area>.md)
  dep composer|npm <package>                     popular packages auto-approved, else gate
  event <ci-pass|ci-fail|name> [detail]          emit a signal
  cycle start|end                                improvement-loop counter
  status | reset
Set FACTORY_AGENT=<name> to attribute actions to an agent.`);
  },
};

try {
  await (commands[cmd] || commands.help)();
} catch (e) {
  if (e?.laneTaken) die(e.message);
  throw e;
}
