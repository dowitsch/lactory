// 🗂 Factory registry: which projects exist on this host. Zero dependencies.
// ~/.agent-factory/projects.json  (AF_HOME overrides) — one entry per factory:
//   managed: created by `af new` from the kit (PROJECT_HOME/{app,console,janitor,…}, console container af-<slug>)
//   adopted: an existing factory (own layout, own console code) whose console af runs in container af-<slug> (`run` spec)
//   linked:  a factory running elsewhere that the HQ only observes and talks to
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const AF_HOME = process.env.AF_HOME || path.join(os.homedir(), '.agent-factory');
export const FACTORIES = process.env.AF_FACTORIES || path.join(os.homedir(), 'factories');
const FILE = () => path.join(AF_HOME, 'projects.json');

export const SLUG = /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/;
/** "My Cool App!" → "my-cool-app". Pure. */
export function slugify(name) {
  return String(name).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');
}

export function load() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
    return { projects: Array.isArray(d.projects) ? d.projects : [] };
  } catch {
    return { projects: [] };
  }
}

export function save(reg) {
  fs.mkdirSync(AF_HOME, { recursive: true });
  const tmp = `${FILE()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(reg, null, 2) + '\n');
  fs.renameSync(tmp, FILE());
}

export const find = (slug, reg = load()) => reg.projects.find((p) => p.slug === slug) || null;

export function upsert(entry) {
  const reg = load();
  const i = reg.projects.findIndex((p) => p.slug === entry.slug);
  if (i >= 0) reg.projects[i] = { ...reg.projects[i], ...entry };
  else reg.projects.push(entry);
  save(reg);
  return entry;
}

export function remove(slug) {
  const reg = load();
  reg.projects = reg.projects.filter((p) => p.slug !== slug);
  save(reg);
}

/** Server-side base URL of a project's console API. */
export const apiUrl = (p) => p.api || `http://127.0.0.1:${p.consolePort}`;
