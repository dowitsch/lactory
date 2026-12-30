// Factory map drill-downs (R8a): pure helpers for the 'unit' (L1) and 'agent' (L2) panels. No DOM.
// Data: /api/architecture/agent/<id>.

/** Friendly names for known agents and leads; anything else falls back to "id with spaces". */
export const FRIENDLY = {
  'ux-qa': 'UX QA',
  'code-reviewer': 'Code reviewer',
  'vue-engineer': 'Vue engineer (senior)',
  'vue-engineer-junior': 'Vue engineer (junior)',
  'laravel-engineer': 'Laravel engineer (senior)',
  'laravel-engineer-junior': 'Laravel engineer (junior)',
  'ui-designer': 'UI designer',
  'ux-critic': 'UX critic',
  'security-auditor': 'Security auditor',
  'test-engineer': 'Test engineer',
  architect: 'Architect',
  'product-owner': 'Product owner',
  'release-manager': 'Release manager',
  'retro-coach': 'Retro coach',
  'browser-qa': 'Browser QA',
  'quality-auditor': 'Quality auditor',
  'devops-engineer': 'DevOps engineer',
  'homelab-engineer': 'Homelab engineer',
  'tv-engineer': 'TV engineer',
  'floorplan-engineer': 'Floor-plan engineer',
  'requirements-engineer': 'Requirements engineer',
  foreman: 'Builder',
  'foreman-b': 'Second builder',
  product: 'Product',
  bob: 'Bob',
  janitor: 'Janitor',
  ux: 'UX lead',
};

export function friendlyName(id) {
  const s = String(id ?? '').trim();
  if (!s) return 'Agent';
  if (FRIENDLY[s]) return FRIENDLY[s];
  const t = s.replace(/[-_]+/g, ' ');
  return `${t[0].toUpperCase()}${t.slice(1)}`;
}

/** Model → plain words (never the raw model id unless unknown). */
export function brainLabel(model) {
  const m = String(model ?? '').toLowerCase();
  if (!m || m === 'inherit') return null;
  if (m.includes('opus')) return 'Big brain';
  if (m.includes('sonnet')) return 'Fast brain';
  if (m.includes('haiku')) return 'Quick brain';
  return String(model);
}

/** Tools field (array | "A, B" | null | ["all"]) → chip texts. */
export function toolList(tools) {
  const list = Array.isArray(tools) ? tools : typeof tools === 'string' ? tools.split(',') : [];
  const clean = list.map((t) => String(t).trim()).filter(Boolean);
  if (!clean.length || clean.some((t) => t === '*' || t.toLowerCase() === 'all')) return ['All tools'];
  return clean;
}

/** Job description → first sentence (big) + the rest (under "More"). */
export function splitJob(text) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  const m = s.match(/^(.+?[.!?])\s+(.+)$/);
  return m ? { first: m[1], rest: m[2] } : { first: s, rest: '' };
}

/** Last ≤ limit messages, newest first. */
export function lastMessages(messages, limit = 5) {
  return (messages || [])
    .filter((m) => m && m.text)
    .slice()
    .sort((a, b) => (b.ts || 0) - (a.ts || 0))
    .slice(0, limit);
}

/** Learnings (markdown bullets "- **agent** · text") → plain texts, newest (last written) first, ≤ limit. */
export function learningRows(learnings, limit = 5) {
  return (learnings || [])
    .map((l) => String(typeof l === 'string' ? l : l?.text ?? '')
      .replace(/^\s*-\s*/, '')
      .replace(/^\d{4}-\d{2}-\d{2}\s*·\s*/, '')
      .replace(/^\*\*[^*]+\*\*\s*·\s*/, '')
      .trim())
    .filter(Boolean)
    .reverse()
    .slice(0, limit);
}
