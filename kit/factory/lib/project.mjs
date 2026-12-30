// 🏷 Project identity + layout. Zero dependencies. The ONE place that knows names, dirs, ports and domains.
// Every tree of a project is a sibling under PROJECT_HOME (default ~/factories/<slug>):
//   app/      the team's tree (docker dev stack, board, state)     console/  the console's own checkout of main
//   janitor/  the janitor's worktree                               quick/    quick-fix lane      lane-b/ lane-ux/ bob/
// Settings live in PROJECT_HOME/project.env (KEY=value, written by `lactory new`, read by node, bash and make).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const tree = path.resolve(here, '../..');

/** Parse KEY=value lines (quotes optional, # comments). Pure. */
export function parseEnv(text) {
  const out = {};
  for (const line of String(text).split('\n')) {
    const m = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=(.*)$/);
    if (!m) continue;
    // like bash: # starts a comment only after whitespace — also when the value is empty ("PROD_SSH=   # user@host" must be '',
    // else production counts as remote: smoke probe runs ssh without a host, local PROD_DIR drops out of the hard limits)
    const q = m[2].match(/^\s*(["'])(.*?)\1\s*(?:#.*)?$/);
    let v = q ? q[2] : m[2].replace(/\s+#.*$/, '').trim();
    out[m[1]] = v.replace(/^~(?=\/|$)/, os.homedir()).replace(/\$HOME|\$\{HOME\}/g, os.homedir());
  }
  return out;
}

export const PROJECT_HOME = process.env.FACTORY_PROJECT_HOME
  || (process.env.FACTORY_ROOT ? path.dirname(process.env.FACTORY_ROOT) : path.dirname(tree));

let env = {};
try { env = parseEnv(fs.readFileSync(path.join(PROJECT_HOME, 'project.env'), 'utf8')); } catch {}
const get = (k, d = '') => process.env[k] ?? env[k] ?? d;

const slug = get('PROJECT', path.basename(PROJECT_HOME)).toLowerCase().replace(/[^a-z0-9-]/g, '-');
const dir = (name) => path.join(PROJECT_HOME, name);

export const project = Object.freeze({
  slug,
  title: get('PROJECT_TITLE', slug),
  home: PROJECT_HOME,
  envFile: path.join(PROJECT_HOME, 'project.env'),
  dirs: Object.freeze({
    team: process.env.FACTORY_ROOT || dir('app'),
    console: dir('console'),
    janitor: dir('janitor'),
    quick: dir('quick'),
    bob: dir('bob'),
    laneB: dir('lane-b'),
    laneUx: dir('lane-ux'),
    secrets: dir('secrets'), // console password, bob token, voice keys (outside every git tree)
  }),
  service: `af-${slug}`, // console container (or systemd --user unit on older installs)
  container: (svc) => `${slug}-${svc}-1`, // dev stack: docker compose project = slug
  prodContainer: `${slug}-prod-app-1`, // production stack: compose project <slug>-prod
  consolePort: Number(get('CONSOLE_PORT', 4321)),
  appUrl: get('APP_URL', `http://localhost:${get('APP_PORT', 8080)}`),
  prodUrl: get('PROD_URL', ''), // empty = no production: shipping = merge to main
  prodSsh: get('PROD_SSH', ''), // empty = production runs on this host
  prodDir: get('PROD_DIR', ''),
  previewDomain: get('PREVIEW_DOMAIN', ''), // empty = previews on local ports
  hqUrl: get('HQ_URL', 'http://127.0.0.1:4300'),
  tz: get('TIMEZONE', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
  language: get('LANGUAGE', 'English'), // what end users read (Bob answers, app copy)
});

/** Preview URL of a card/branch id (t-004, ux, base). With PREVIEW_DOMAIN: https://<id>.<domain> via your reverse proxy;
 *  without: a deterministic local port PREVIEW_PORT_BASE + (hash % 200) on this host. Same formula in scripts/preview.sh. */
export function previewPort(id) {
  let h = 0;
  for (const c of String(id).toLowerCase()) h = (h * 31 + c.charCodeAt(0)) % 200;
  return Number(get('PREVIEW_PORT_BASE', 9000)) + h;
}
export function previewUrl(id) {
  const i = String(id).toLowerCase();
  return project.previewDomain ? `https://${i}.${project.previewDomain}` : `http://${get('HOST_NAME', 'localhost')}:${previewPort(i)}`;
}

/** Paths an agent of this project must never touch (production checkout on this host, other projects' prod). */
export function prodPaths() {
  if (!project.prodDir || project.prodSsh) return [];
  return [project.prodDir];
}

/** Values every lane prompt may use as {{KEY}}. */
export function promptVars() {
  const d = project.dirs;
  return {
    PROJECT: project.slug, TITLE: project.title, HOME: project.home,
    TEAM: d.team, JANITOR: d.janitor, QUICK: d.quick, BOB: d.bob, LANE_B: d.laneB, UX_DIR: d.laneUx, UX_BRANCH: 'ux/main',
    SERVICE: project.service, CONSOLE_PORT: String(project.consolePort), APP_URL: project.appUrl,
    PROD_URL: project.prodUrl || '(no production configured: shipping = merge to main)',
    APP_IMAGE: `${project.slug}-app:dev`, HQ_URL: project.hqUrl, LANGUAGE: project.language,
    OUT_OF_SCOPE: 'That is a change request, not a bug — please bring it to Product in the factory console.',
  };
}

/** Fill {{KEY}} placeholders. Unknown keys stay as they are (visible, never silently empty). Pure. */
export function fill(text, vars = promptVars()) {
  return String(text).replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));
}

/** A lane prompt: factory/prompts/<name>.md from the team tree (edits apply at the next session, no restart), else from this tree. */
export function prompt(name) {
  for (const root of [project.dirs.team, tree]) {
    try { return fill(fs.readFileSync(path.join(root, 'factory/prompts', `${name}.md`), 'utf8')); } catch {}
  }
  return `(missing prompt factory/prompts/${name}.md)`;
}

/** 🧹 Chief Janitor inbox (HQ): one JSONL line per message from this factory's janitor/foreman. HQ folds it into its next run. */
import { AF_HOME } from './af-home.mjs';
export { AF_HOME };
export function chiefInbox(from, text) {
  fs.mkdirSync(AF_HOME, { recursive: true });
  const line = { ts: new Date().toISOString(), project: project.slug, from, text: String(text).slice(0, 4000) };
  fs.appendFileSync(path.join(AF_HOME, 'chief-inbox.jsonl'), JSON.stringify(line) + '\n');
  return line;
}
