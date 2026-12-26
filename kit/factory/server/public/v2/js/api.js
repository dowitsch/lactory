// Network: SSE in (/api/stream, event 'state'), fetch POST out (x-factory-ui: 1) — same contract as v1 app.js.

/** POST with v1's header. Returns true on 2xx; reports errors through onError(message). */
export async function post(path, data, { readOnly = false, onError = () => {} } = {}) {
  if (readOnly) { onError('Read-only preview — nothing was sent'); return false; }
  try {
    const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-factory-ui': '1' }, body: JSON.stringify(data || {}) });
    if (!res.ok) onError((await res.json().catch(() => ({}))).error || `Error ${res.status}`);
    return res.ok;
  } catch {
    onError('Network error — is the console reachable?');
    return false;
  }
}

/**
 * Live state. The server pushes at least every 10 s; 25 s of silence = dead link → reconnect.
 * onState(snapshot) per push, onLink(connected) on every change. ?snapshot loads /api/state once (debug).
 */
export function connectState({ onState, onLink }) {
  if (new URLSearchParams(location.search).has('snapshot')) {
    fetch('/api/state').then((r) => r.json()).then((s) => { onLink(true); onState(s); }).catch(() => onLink(false));
    return;
  }
  let es = null;
  let last = Date.now();
  let connected = null;
  let retry = null;
  const link = (on) => { if (on !== connected) { connected = on; onLink(on); } };
  const open = () => {
    clearTimeout(retry);
    es?.close();
    es = new EventSource('/api/stream');
    es.addEventListener('state', (ev) => {
      last = Date.now();
      link(true);
      try { onState(JSON.parse(ev.data)); } catch (e) { console.error('v2: bad state', e); }
    });
    es.onerror = () => {
      link(false);
      // A proxy error (console restarting) closes EventSource for good → retry ourselves.
      if (es.readyState === EventSource.CLOSED) retry = setTimeout(open, 2000);
    };
  };
  setInterval(() => {
    if (Date.now() - last > 25000) { last = Date.now(); link(false); open(); }
  }, 1000);
  open();
}

/**
 * Janitor stats (GET /api/janitor?hours=…, schema 1). Cached ≤ 60 s per window (the server caches 60 s too — never poll faster).
 * Resolves null when the endpoint is missing/failing or the schema is unknown → callers degrade (no $ / durations).
 */
const JCACHE = new Map(); // hours → { at, p }
export function getJanitor(hours = 24, { maxAgeMs = 60_000 } = {}) {
  const hit = JCACHE.get(hours);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.p;
  const p = fetch(`/api/janitor?hours=${hours}`, { headers: { accept: 'application/json' } })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (j && j.schema === 1 ? j : null))
    .catch(() => null);
  JCACHE.set(hours, { at: Date.now(), p });
  p.then((j) => { if (!j) JCACHE.delete(hours); }); // failures are retried on the next open, not cached
  return p;
}

/**
 * Factory map (GET /api/architecture?hours=…): leads, agents, comms. Cached ≤ 60 s per window — never poll faster.
 * Resolves null on failure (not cached, so the next open retries).
 */
const ACACHE = new Map(); // hours → { at, p }
export function getArchitecture(hours = 24, { maxAgeMs = 60_000 } = {}) {
  const hit = ACACHE.get(hours);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.p;
  const p = fetch(`/api/architecture?hours=${hours}`, { headers: { accept: 'application/json' } })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (j && Array.isArray(j.leads) && Array.isArray(j.comms) ? j : null))
    .catch(() => null);
  ACACHE.set(hours, { at: Date.now(), p });
  p.then((j) => { if (!j) ACACHE.delete(hours); });
  return p;
}

/** One agent (GET /api/architecture/agent/<id>): prompt, rules, memory, messages, learnings. Cached ≤ 60 s per id; null on failure. */
const AGCACHE = new Map(); // id → { at, p }
export function getArchAgent(id, { maxAgeMs = 60_000 } = {}) {
  const hit = AGCACHE.get(id);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.p;
  const p = fetch(`/api/architecture/agent/${encodeURIComponent(id)}`, { headers: { accept: 'application/json' } })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (j && j.id ? j : null))
    .catch(() => null);
  AGCACHE.set(id, { at: Date.now(), p });
  p.then((j) => { if (!j) AGCACHE.delete(id); });
  return p;
}
