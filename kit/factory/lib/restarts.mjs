// How often did a container restart LATELY? Docker's RestartCount covers its whole life, so a queue worker that ends itself cleanly every
// hour (queue:work --max-time=3600, exit 0) looks like a crash loop after three hours (false alarm 2027-01-01). So remember the count per check.
export const WINDOW = 30 * 60e3, LOOP = 3;

// seen: { <container id>: [[at, count], …] } from the last checks · now: [{ id, name, count, created }] → { seen, recent: { <name>: n } }
export function recentRestarts(seen, list, at = Date.now()) {
  const next = {}, recent = {};
  for (const { id, name, count, created } of list) {
    const old = (seen?.[id] || []).filter(([t]) => t <= at);
    const before = old.filter(([t]) => at - t >= WINDOW).at(-1); // the newest count from before the window
    const base = before ? before[1] : at - created < WINDOW ? 0 : old.length ? old[0][1] : count; // old container, first look: nothing to compare yet
    recent[name] = Math.max(0, count - base);
    next[id] = [...(before ? [before] : []), ...old.filter(([t]) => at - t < WINDOW), [at, count]];
  }
  return { seen: next, recent };
}
