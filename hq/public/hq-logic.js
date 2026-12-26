// Pure helpers for the HQ client (unit-tested in test/hq-logic.test.mjs).
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Tiny safe markdown: ``` blocks, `code`, **bold**. Everything else is escaped text (newlines kept by CSS). */
export function md(text) {
  const parts = String(text ?? '').split(/```[a-z]*\n?/);
  return parts.map((p, i) => (i % 2 ? `<pre>${esc(p.replace(/\n$/, ''))}</pre>` : esc(p).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>'))).join('');
}

export function ago(ts, now = Date.now()) {
  if (!ts) return '';
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

const ORDER = [['backlog', 'backlog'], ['building', 'building'], ['review', 'in review'], ['changes', 'fixing'], ['waiting', 'waiting for you'], ['approved', 'shipping'], ['done', 'done']];
/** Board counts → chip labels in pipeline order, zeros left out (done always shown). */
export function boardChips(board = {}) {
  return ORDER.filter(([k]) => board[k] || k === 'done').map(([k, label]) => `${board[k] || 0} ${label}`);
}

/** '#/f/shop' → { view: 'factory', slug: 'shop' }. */
export function route(hash) {
  const m = String(hash || '').match(/^#\/(overview|chief|f\/([a-z0-9-]+))\/?$/);
  if (!m) return { view: 'overview', slug: null };
  if (m[2]) return { view: 'factory', slug: m[2] };
  return { view: m[1], slug: null };
}
