// T-xxx ids in conversation / inbox / action cards become buttons that open the card panel (only ids on the board).
// Idempotent: text inside links, buttons, inputs, <pre> and existing id links is left alone.
import { cardIdsIn } from './logic.js';

const SKIP = 'a, button, pre, textarea, input, select, .idlink, [data-no-link]';

export function linkifyIds(root, s) {
  if (!root || !s) return;
  const known = new Set((s.board?.tasks || []).map((t) => t.id));
  if (!known.size) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (/\bT-\d/.test(n.nodeValue) && !n.parentElement?.closest(SKIP) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
  });
  const hits = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (cardIdsIn(n.nodeValue, s).length) hits.push(n);
  for (const node of hits) {
    const frag = document.createDocumentFragment();
    let last = 0;
    const text = node.nodeValue;
    for (const m of text.matchAll(/\bT-\d{1,4}\b/g)) {
      if (!known.has(m[0])) continue;
      frag.append(text.slice(last, m.index));
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'idlink';
      b.dataset.card = m[0];
      b.textContent = m[0];
      b.setAttribute('aria-label', `Open card ${m[0]}`);
      frag.append(b);
      last = m.index + m[0].length;
    }
    frag.append(text.slice(last));
    node.replaceWith(frag);
  }
}
