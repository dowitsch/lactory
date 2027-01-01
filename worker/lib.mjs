// Pure helpers of the worker (unit-tested in test/workers.test.mjs): policy, power/idle parsing, HQ URL handling.

/** Why this machine should not take work right now ('' = it may). Pure. */
export function blockedReason({ paused, docker, power, userIdleMin, policy = {}, lend = {} }) {
  if (paused) return 'paused';
  if (lend.ci === false) return 'not lending CPU';
  if (docker && docker.ok === false) return `Docker not usable: ${docker.error || 'not running'}`;
  if (policy.onlyOnPower && power === 'battery') return 'on battery (only lends while plugged in)';
  if (policy.onlyWhenIdle && userIdleMin != null && userIdleMin < (policy.idleMin || 5)) return `in use (idle ${Math.round(userIdleMin)} min < ${policy.idleMin || 5})`;
  return '';
}

/** `pmset -g batt` → 'ac' | 'battery' | null. Pure. */
export function parsePmset(out) {
  const s = String(out || '');
  if (/'AC Power'/.test(s)) return 'ac';
  if (/'Battery Power'/.test(s)) return 'battery';
  return null;
}

/** `ioreg -c IOHIDSystem` → minutes since the last keyboard/mouse input, or null. Pure. */
export function parseIoregIdle(out) {
  const m = String(out || '').match(/"HIDIdleTime"\s*=\s*(\d+)/);
  return m ? Number(m[1]) / 1e9 / 60 : null;
}

/** Linux power supplies: [{ type, online }] → 'ac' | 'battery' | 'ac' when there is no battery at all (a desktop). Pure. */
export function linuxPower(supplies) {
  const bat = supplies.some((s) => /battery/i.test(s.type));
  if (!bat) return 'ac';
  return supplies.some((s) => /mains|usb/i.test(s.type) && String(s.online).trim() === '1') ? 'ac' : 'battery';
}

/**
 * The HQ URL the human pasted → { base, auth } — fetch() refuses URLs with credentials, so https://user:pass@host becomes
 * a base URL plus an Authorization header (for a reverse proxy with basic auth in front of the HQ). Pure.
 */
export function parseHq(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { throw new Error('HQ URL: not a URL (e.g. https://factory.example.com)'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('HQ URL: http(s) only');
  const auth = u.username ? `Basic ${Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64')}` : null;
  u.username = ''; u.password = '';
  const base = u.toString().replace(/\/+$/, '');
  if (u.protocol === 'http:' && !/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1)/.test(u.hostname) && !u.hostname.endsWith('.local')) {
    return { base, auth, warning: 'plain http over the internet: your worker token travels unencrypted — use https' };
  }
  return { base, auth, warning: null };
}

/** 'Name: value' lines → headers object (for e.g. Cloudflare Access service tokens). Pure. */
export function parseHeaders(lines) {
  const out = {};
  for (const l of [].concat(lines || []).flatMap((x) => String(x).split('\n'))) {
    const i = l.indexOf(':'); if (i < 1) continue;
    const k = l.slice(0, i).trim(); const v = l.slice(i + 1).trim();
    if (/^[A-Za-z0-9-]{1,60}$/.test(k) && v && !/^(host|content-length|x-af-worker-token)$/i.test(k)) out[k] = v;
  }
  return out;
}

/** Workdir for a job: one per factory/tree and slot, so caches (vendor, node_modules, PHPStan) stay warm. Pure. */
export function workdirName(job, busy = new Set()) {
  const base = `${job.factory}/${job.tree}`.replace(/[^A-Za-z0-9._/-]/g, '_');
  for (let i = 0; i < 16; i++) { const n = i ? `${base}~${i}` : base; if (!busy.has(n)) return n; }
  return `${base}~${Date.now()}`;
}

/**
 * Move a clean checkout to the HQ's code (already fetched as FETCH_HEAD). The HQ's history may have been rewritten (rebased,
 * published): then a fast-forward is impossible, but when HEAD is exactly the commit this HQ delivered before (`fromHq`),
 * nothing of the human's is in the checkout and it may follow. Own commits are never dropped. → { ok, rewritten, err }
 */
export async function takeHqCode(git, fromHq) {
  const ff = await git('merge', '-q', '--ff-only', 'FETCH_HEAD');
  if (ff.ok) return { ok: true, rewritten: false, err: '' };
  const head = await git('rev-parse', 'HEAD');
  if (!fromHq || !head.ok || head.out !== fromHq) return { ok: false, rewritten: false, err: ff.err };
  const r = await git('reset', '-q', '--keep', 'FETCH_HEAD'); // --keep: refuses instead of overwriting a local change
  return { ok: r.ok, rewritten: r.ok, err: r.err };
}
