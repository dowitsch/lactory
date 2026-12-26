// 🔌 Port plan: every managed factory gets one slot n (1, 2, …) and a fixed, memorable set of host ports.
// HQ itself listens on 4300. Pure functions (unit-tested).
export const HQ_PORT = 4300;

/** Ports for slot n. */
export function portsFor(n) {
  if (!Number.isInteger(n) || n < 1 || n > 99) throw new Error(`slot must be 1..99, got ${n}`);
  return {
    CONSOLE_PORT: 4300 + n, // factory console (HQ proxies it under /p/<slug>/)
    APP_PORT: 8100 + n, // dev app
    VITE_PORT: 5200 + n, // vite dev server
    FORWARD_MAILPIT_DASHBOARD_PORT: 8200 + n,
    FORWARD_MAILPIT_PORT: 1100 + n,
    FORWARD_DB_PORT: 5500 + n,
    FORWARD_REDIS_PORT: 6400 + n,
    APP_HTTP_PORT: 8300 + n, // production app on this host (point your reverse proxy here)
    PREVIEW_PORT_BASE: 10000 + 200 * n, // previews: base + (hash(id) % 200)
  };
}

/** The lowest free slot given the projects already registered (linked ones without a slot don't count). Pure. */
export function nextSlot(projects) {
  const used = new Set(projects.map((p) => p.slot).filter(Boolean));
  for (let n = 1; n <= 99; n++) if (!used.has(n)) return n;
  throw new Error('no free slot (99 factories on one host?)');
}
