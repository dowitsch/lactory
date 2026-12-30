// Simple view: Chat · Board · Preview · Live, for people running a factory on their own computer. Pure helpers.

/** `stored`: the user's own choice ('1' = advanced view, '0' = simple), null = not chosen → simple on local installs. */
export function isSimple(s, stored) {
  if (stored === '1') return false;
  if (stored === '0') return true;
  return !!s?.project?.local;
}

const http = (u) => (typeof u === 'string' && /^https?:\/\//.test(u) ? u : null);
/** Where the user's site is: the newest change waiting for them, and what they approved. */
export function siteLinks(s) {
  const waiting = (s?.board?.tasks || []).filter((t) => t.status === 'waiting' && http(t.preview));
  waiting.sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
  return { preview: waiting[0]?.preview || null, live: http(s?.project?.prodUrl) };
}

/** Lanes in the rail: simple = the Product chat, plus any lane that needs an answer. */
export function railLanes(lanes, simple, needs) {
  if (!simple || !lanes.includes('product')) return lanes;
  return ['product', ...lanes.filter((l) => l !== 'product' && needs(l))];
}
