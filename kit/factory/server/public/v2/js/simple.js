// Simple view in the page: which rail items and tabs show, the Preview/Live links, and the suggested first change.
import { esc } from '../../js/model.js';
import { isSimple, siteLinks } from './simple-logic.js';

const KEY = 'factory-v2-advanced';
const $ = (id) => document.getElementById(id);
const ORDER = ['railLanes', 'railBoard', 'railPreview', 'railLive', 'railInbox', 'fsChip', 'railSpacer', 'railDesigner', 'railFloor', 'railSettings'];
let original = null;
let sig = '';

const stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
export const simpleOn = (s) => isSimple(s, stored());
export function setAdvanced(on) { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* private mode */ } }

function link(id, url, off) {
  const a = $(id);
  if (url) { a.href = url; for (const k of ['aria-disabled', 'title', 'role', 'tabindex']) a.removeAttribute(k); return; }
  a.removeAttribute('href'); a.title = off; // still reachable by keyboard, so the reason can be read
  a.setAttribute('aria-disabled', 'true'); a.setAttribute('role', 'link'); a.tabIndex = 0;
}

export function renderSimple(ctx) {
  const s = ctx.S;
  const l = siteLinks(s);
  const next = JSON.stringify([ctx.simple, l, s.firstChange?.title || null, !!s.readOnly]);
  if (next === sig) return;
  sig = next;
  const rail = $('rail');
  original ||= [...rail.children];
  const moved = document.body.classList.contains('is-simple') !== ctx.simple;
  document.body.classList.toggle('is-simple', ctx.simple);
  // real order, not CSS order: the keyboard follows what you see
  if (moved) rail.append(...(ctx.simple ? [...ORDER.map($), ...original.filter((n) => !ORDER.includes(n.id))] : original));
  for (const id of ['railPreview', 'tabPreview']) link(id, l.preview, 'Nothing to preview yet. It appears when a change is ready.');
  for (const id of ['railLive', 'tabLive']) link(id, l.live, 'This app has no Live version yet.');
  for (const box of document.querySelectorAll('.first-change')) {
    box.hidden = !s.firstChange || !!s.readOnly;
    box.innerHTML = box.hidden ? '' : `<p class="first-change__k">Your first change</p><h2>${esc(s.firstChange.title)}</h2>
      <p>Your team builds it and shows you a preview. Nothing goes live until you approve.</p>
      <button type="button" class="btn btn--primary" data-first-change>Build this</button>`;
  }
}

export function initSimple(ctx) {
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches?.('a[aria-disabled="true"]')) ctx.toast(e.target.title); });
  document.addEventListener('click', async (e) => {
    const off = e.target.closest('a[aria-disabled="true"]');
    if (off) { ctx.toast(off.title); return; }
    const b = e.target.closest('[data-first-change]');
    if (!b) return;
    b.disabled = true; b.textContent = 'Starting…';
    if (await ctx.post('/api/first-change', {})) { ctx.toast('Your team starts in a minute or two'); ctx.setView('board'); } else { b.disabled = false; b.textContent = 'Build this'; }
  });
}
