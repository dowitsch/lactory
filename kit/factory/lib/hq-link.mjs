// 🔗 What the HQ above this factory wants right now. Zero dependencies, read-only, fail-soft (no HQ = no lines).
// - Directives: the human's hard goals given in the HQ (AF_HOME/chief/directives.json). Every foreman nudge and janitor wake
//   carries them, so no session can forget them (2026-12-30: an 8-hour order to the janitor was gone by its next session).
// - Host pressure: AF_HOME/host.json, written by the HQ every 30 s. Under pressure optional work (⚡ PERF cards, UX rounds,
//   measurement runs) waits instead of piling more CI onto a saturated host (2026-12-30: load 35 on 4 CPUs, 0 ships for 2 h).
import fs from 'node:fs';
import path from 'node:path';

const AF_HOME = process.env.AF_HOME || path.join(process.env.HOME || '/tmp', '.agent-factory');
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

/** This factory's slug in the HQ registry (by console port, else by team tree). */
export function factorySlug(env = process.env) {
  const reg = readJSON(path.join(AF_HOME, 'projects.json'), { projects: [] });
  const port = Number(env.FACTORY_PORT || 0);
  const root = env.FACTORY_ROOT || '';
  const p = (reg.projects || []).find((x) => (port && Number(x.consolePort) === port) || (root && (x.team === root || x.home === root)));
  return p?.slug || env.AF_SLUG || null;
}

/** Active directives for this factory. Pure given the list. */
export function directivesFor(list, slug) {
  return (list || []).filter((d) => ['scoping', 'active'].includes(d.status) && (!d.factories || d.factories.includes('*') || (slug && d.factories.includes(slug))));
}

/** The prompt block (empty string when nothing is active). Pure given its inputs. */
export function directiveBlock(list, slug, now = Date.now()) {
  const ds = directivesFor(list, slug);
  if (!ds.length) return '';
  const lines = ds.map((d) => {
    const p = d.progress || {};
    const left = d.deadline ? `${Math.max(0, Math.round((d.deadline - now) / 60000))} min left` : 'no deadline';
    const mine = (d.openCards || []).filter((c) => !slug || c.factory === slug).map((c) => c.id);
    return `🎯 ${d.id}: "${String(d.text).replace(/\s+/g, ' ').slice(0, 300)}" — ${p.done ?? 0}/${p.total || '?'} done · ${left}${mine.length ? ` · open here: ${mine.slice(0, 30).join(' ')}` : ''}`;
  });
  return `HQ DIRECTIVE (the human's hard goal, enforced by the Chief Janitor — it outranks optional work: no ⚡ PERF, measurement or nice-to-have work while it is open unless it unblocks it; report blockers at once via node factory/bin/factory.mjs chief "…"):\n${lines.join('\n')}`;
}

export function hqDirectives(slug = factorySlug()) {
  return directiveBlock(readJSON(path.join(AF_HOME, 'chief', 'directives.json'), { directives: [] }).directives, slug);
}

/** { pressure: ok|high|critical, load1, cpus, swap, throttled } or null when the HQ is not writing it (stale > 5 min). */
export function hostPressure(now = Date.now()) {
  const j = readJSON(path.join(AF_HOME, 'host.json'), null);
  return j && now - j.ts < 5 * 60_000 ? j : null;
}
export const underPressure = (h = hostPressure()) => !!h && h.pressure !== 'ok';
/** Optional work that waits under host pressure. Pure. */
export const isOptional = (t) => /⚡\s*PERF|^PERF\b/i.test(String(t?.title || '')) || t?.lane === 'PERF';
export function hostLine(h = hostPressure()) {
  if (!h) return '';
  return `🖥 Host: load ${Number(h.load1).toFixed(1)} on ${h.cpus} CPUs · swap ${Math.round(h.swap * 100)}% · pressure ${h.pressure}${h.pressure !== 'ok' ? ' → no optional work (⚡ PERF, measurements, full-suite runs); one make ci per tree' : ''}`;
}
