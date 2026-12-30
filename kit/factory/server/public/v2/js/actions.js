// Action cards (gate / permission / question) — inline at the bottom of the asking lane AND in the Inbox.
// POST payloads are v1's (needs.js): /api/gate {id, verdict, note} · /api/permission/:id {behavior, message?}
// · questions: /api/permission/:id {behavior:'allow', updatedInput:{...input, answers}}.
// Containers redraw only when their item set changes → never wipes what the human is typing.
import { esc, describeTool } from '../../js/model.js';
import { LANE_NAME, capLines, receiptText } from './logic.js';
import { avatar } from './shell.js';
import { icon } from './icons.js';

const ANSWERS = {}; // request id → { question: answer } (multi-question asks, survive redraws)
const QIDX = {}; // request id → question index shown
const showAll = new Set(); // permission keys with the full command expanded
const done = new Set(); // keys answered here (hidden until the state drops them)
const sigs = new WeakMap();

const K = { gate: ['gate', 'Your OK'], permission: ['shield', 'Permission'], question: ['help', 'Question'] };

function laneChip(ctx, i, inInbox) {
  if (!inInbox || !i.lane) return '';
  return `<button type="button" class="card__lane" data-goto-lane="${esc(i.lane)}" aria-label="Open ${esc(LANE_NAME[i.lane])}">${avatar(ctx, i.lane, { sm: true })}<span>${esc(LANE_NAME[i.lane])}</span></button>`;
}
/** Who asks: plain name in the lane's own conversation, a link to that lane in the Inbox. */
function who(ctx, i, inInbox) {
  const name = esc(LANE_NAME[i.lane] || i.lane);
  return inInbox && i.lane ? `<button type="button" class="card__who" data-goto-lane="${esc(i.lane)}" aria-label="Open ${name}">${avatar(ctx, i.lane, { sm: true })}<b>${name}</b></button>` : `<b>${name}</b>`;
}

function gateCard(ctx, i, dis, inInbox) {
  const meta = [i.task, i.gateKind && i.gateKind !== 'decision' ? i.gateKind : ''].filter(Boolean).map((x) => `<span class="sep">·</span><span>${esc(x)}</span>`).join('');
  return `<p class="card__kind">${icon('gate', 16)}<b title="${esc(i.id)}">Needs your OK</b>${meta}${laneChip(ctx, i, inInbox)}</p>
    <p class="card__q" id="q-${esc(i.key)}">${esc(i.question)}</p>
    ${i.preview ? `<a class="card__preview" href="${esc(i.preview)}" target="_blank" rel="noopener">Open preview ${icon('external', 14)}</a>` : ''}
    <div class="card__row">
      <button type="button" class="btn btn--primary" data-do="approve"${dis}>${icon('check', 16)}Approve</button>
      <button type="button" class="btn btn--ghost" data-do="reject"${dis}>Reject</button>
    </div>
    <details class="note"><summary>Add a note</summary>
      <label class="sr-only" for="note-${esc(i.key)}">Note for the foreman</label>
      <input class="field" id="note-${esc(i.key)}" data-note placeholder="Note for the foreman (sent with your answer)"${dis}>
    </details>`;
}

function permissionCard(ctx, i, dis, inInbox) {
  const full = describeTool(i.tool, i.input);
  const cap = capLines(full, 6);
  const all = showAll.has(i.key);
  const verb = i.tool === 'Bash' ? 'wants to run' : i.tool === 'Edit' || i.tool === 'Write' ? 'wants to change a file with' : 'wants to use';
  return `<p class="card__kind">${icon('shield', 16)}${who(ctx, i, inInbox)}<span>${verb}</span><b>${esc(i.tool)}</b></p>
    <pre class="cmd${all ? ' is-all' : ''}" id="q-${esc(i.key)}" tabindex="0">${esc(all ? full : cap.text)}</pre>
    ${cap.more ? `<button type="button" class="linkish" data-do="showall" aria-expanded="${all}">${all ? 'Show less' : `Show all (${cap.more} more line${cap.more === 1 ? '' : 's'})`}</button>` : ''}
    <div class="card__row">
      <button type="button" class="btn btn--primary" data-do="allow"${dis}>${icon('check', 16)}Allow</button>
      <button type="button" class="btn btn--ghost" data-do="deny"${dis}>Deny</button>
    </div>
    <details class="note"><summary>Add a reason</summary>
      <label class="sr-only" for="note-${esc(i.key)}">Reason or what to do instead (sent with Deny)</label>
      <input class="field" id="note-${esc(i.key)}" data-reason placeholder="Reason / do this instead… (sent with Deny)"${dis}>
    </details>`;
}

function questionCard(ctx, i, dis, inInbox) {
  const qs = i.input?.questions || [];
  const qi = Math.min(QIDX[i.id] || 0, Math.max(0, qs.length - 1));
  const q = qs[qi] || { question: 'Question', options: [] };
  const picked = ANSWERS[i.id]?.[q.question];
  const progress = qs.length > 1
    ? `<span class="card__progress" role="img" aria-label="Question ${qi + 1} of ${qs.length}">${qs.map((_, n) => `<i class="${n <= qi ? 'on' : ''}"></i>`).join('')}</span>` : '';
  return `<p class="card__kind">${icon('help', 16)}${who(ctx, i, inInbox)}<span>asks${qs.length > 1 ? ` · ${qi + 1} of ${qs.length}` : ''}</span>${progress}</p>
    <p class="card__q" id="q-${esc(i.key)}">${esc(q.question)}</p>
    ${q.header ? `<p class="card__qhead">${esc(q.header)}</p>` : ''}
    <div class="opts">${(q.options || []).map((o) => `<button type="button" class="opt" data-answer="${esc(o.label)}" aria-pressed="${picked === o.label}"${dis}><span>${esc(o.label)}</span>${o.description ? `<small>${esc(o.description)}</small>` : ''}</button>`).join('')}</div>
    <div class="other">
      <label class="sr-only" for="other-${esc(i.key)}">Other answer</label>
      <input class="field" id="other-${esc(i.key)}" data-other placeholder="Other…"${dis}>
      <button type="button" class="btn" data-do="other"${dis}>Send</button>
    </div>
    ${qi > 0 ? '<button type="button" class="linkish" data-do="back">Back to the previous question</button>' : ''}`;
}

function cardHTML(ctx, i, inInbox) {
  const dis = ctx.S.readOnly ? ' disabled' : '';
  const body = i.kind === 'gate' ? gateCard(ctx, i, dis, inInbox) : i.kind === 'permission' ? permissionCard(ctx, i, dis, inInbox) : questionCard(ctx, i, dis, inInbox);
  return `<article class="card card--${i.kind}" data-key="${esc(i.key)}" aria-labelledby="q-${esc(i.key)}" data-kind="${esc(K[i.kind][1])}" tabindex="-1">${body}</article>`;
}

/** Draw `items` into `el` (lane bottom or inbox). Returns true when the set changed. */
export function renderActions(ctx, el, items, { inInbox = false } = {}) {
  const shown = items.filter((i) => !done.has(i.key));
  const sig = JSON.stringify([shown.map((i) => `${i.key}:${QIDX[i.id] || 0}:${showAll.has(i.key)}`), !!ctx.S.readOnly, !!ctx.portraitSVG]);
  if (sigs.get(el) === sig) return false;
  sigs.set(el, sig);
  el.innerHTML = shown.map((i) => cardHTML(ctx, i, inInbox)).join('');
  return true;
}

function redrawCard(ctx, card, item) {
  const inInbox = !!card.closest('#inboxList');
  const fresh = document.createElement('div');
  fresh.innerHTML = cardHTML(ctx, item, inInbox);
  card.replaceWith(fresh.firstElementChild);
  for (const el of document.querySelectorAll('.actions')) sigs.delete(el); // other container shows the same item
  return document.querySelector(`${inInbox ? '#inboxList' : '#laneNeeds'} [data-key="${CSS.escape(item.key)}"]`);
}

async function answered(ctx, card, item, ok, verdict, okReceipt = true) {
  if (!ok) { card.classList.remove('is-sending'); return; }
  const box = card.closest('.actions')?.id;
  done.add(item.key);
  ctx.addReceipt({ lane: item.lane, key: item.key, ok: okReceipt, text: receiptText(item, verdict, Date.now()), ts: Date.now() });
  ctx.render();
  // focus never falls to <body>: the next open card of the same list, else the receipt line just written
  const next = box && document.getElementById(box)?.querySelector('.card');
  const target = next || [...document.querySelectorAll(`[data-rkey="${CSS.escape(item.key)}"]`)].find((el) => el.offsetParent !== null);
  target?.focus({ preventScroll: false });
}

export function initActions(ctx) {
  document.addEventListener('click', async (e) => {
    const go = e.target.closest('[data-goto-lane]');
    if (go) return ctx.setLane(go.dataset.gotoLane, { focus: true });
    if (e.target.closest('[data-card]')) return; // a T-xxx link inside a card opens the card panel (main.js)
    const btn = e.target.closest('.card button');
    if (!btn || btn.disabled) return;
    const card = btn.closest('.card');
    const item = ctx.items().find((i) => i.key === card.dataset.key);
    if (!item) return;
    const act = btn.dataset.do;
    if (act === 'showall') {
      if (showAll.has(item.key)) showAll.delete(item.key); else showAll.add(item.key);
      redrawCard(ctx, card, item)?.querySelector('[data-do="showall"]')?.focus();
      return;
    }
    if (item.kind === 'gate' && (act === 'approve' || act === 'reject')) {
      const verdict = act === 'approve' ? 'approved' : 'rejected';
      card.classList.add('is-sending');
      const ok = await ctx.post('/api/gate', { id: item.id, verdict, note: card.querySelector('[data-note]')?.value.trim() || '' });
      return answered(ctx, card, item, ok, verdict, verdict === 'approved');
    }
    if (item.kind === 'permission' && (act === 'allow' || act === 'deny')) {
      card.classList.add('is-sending');
      const message = card.querySelector('[data-reason]')?.value.trim() || undefined;
      const ok = await ctx.post(`/api/permission/${encodeURIComponent(item.id)}`, act === 'allow' ? { behavior: 'allow' } : { behavior: 'deny', message });
      return answered(ctx, card, item, ok, act, act === 'allow');
    }
    if (item.kind !== 'question') return;
    const qs = item.input?.questions || [];
    const qi = Math.min(QIDX[item.id] || 0, qs.length - 1);
    if (act === 'back') {
      QIDX[item.id] = Math.max(0, qi - 1);
      redrawCard(ctx, card, item)?.querySelector('.opt')?.focus();
      return;
    }
    const answer = act === 'other' ? card.querySelector('[data-other]').value.trim() : btn.dataset.answer;
    if (!answer) { card.querySelector('[data-other]')?.focus(); return; }
    const answers = (ANSWERS[item.id] ||= {});
    answers[qs[qi].question] = answer;
    const next = qs.findIndex((q) => !answers[q.question]);
    if (next >= 0) {
      QIDX[item.id] = next;
      redrawCard(ctx, card, item)?.querySelector('.opt, [data-other]')?.focus();
      return;
    }
    card.classList.add('is-sending');
    const ok = await ctx.post(`/api/permission/${encodeURIComponent(item.id)}`, { behavior: 'allow', updatedInput: { ...item.input, answers } });
    if (ok) { delete ANSWERS[item.id]; delete QIDX[item.id]; }
    return answered(ctx, card, item, ok, qs.length > 1 ? '' : answer);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('.card [data-other]')) { e.preventDefault(); e.target.closest('.card').querySelector('[data-do="other"]').click(); }
  });
}

export const isDone = (key) => done.has(key);
/** Keys answered here, still in the last state push (main.js renders an optimistic snapshot without them). */
export const answeredKeys = () => [...done];

/** Call with ALL open items: drops picks + done marks of requests that are gone (answered elsewhere, timed out). */
export function pruneAnswers(items) {
  const ids = new Set(items.map((i) => i.id));
  const keys = new Set(items.map((i) => i.key));
  for (const k of [...done]) if (!keys.has(k)) done.delete(k);
  for (const id of Object.keys(ANSWERS)) if (!ids.has(id)) delete ANSWERS[id];
  for (const id of Object.keys(QIDX)) if (!ids.has(id)) delete QIDX[id];
}
