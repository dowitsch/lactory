// Inbox view: every open item of every lane (gates → permissions → questions) + this session's receipts.
import { esc } from '../../js/model.js';
import { renderActions } from './actions.js';
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
let rSig = '';

/** Returns true when the open-items list was redrawn. */
export function renderInbox(ctx, items) {
  const n = items.length;
  $('inboxStatus').textContent = n ? `${n} need${n === 1 ? 's' : ''} you` : 'nothing open';
  const changed = renderActions(ctx, $('inboxList'), items, { inInbox: true });
  if (!n && !$('inboxList').querySelector('.inbox-empty')) $('inboxList').innerHTML = '<p class="inbox-empty">Nothing needs you.</p>';
  const recent = ctx.receipts.slice(-5).reverse();
  const sig = JSON.stringify(recent.map((r) => r.key + r.ts));
  if (sig === rSig) return changed;
  rSig = sig;
  $('inboxReceipts').innerHTML = recent.map((r) => `<p class="receipt${r.ok ? '' : ' receipt--no'}" tabindex="-1" data-rkey="${esc(r.key)}">${icon(r.ok ? 'check' : 'x', 16)}<span>${esc(r.text)}</span></p>`).join('');
  return changed;
}
