// 🏗 lactory new — a fresh Laravel + Vue (Inertia) starter kit with the lactory kit on top, running as its own factory.
// Every step is idempotent: re-running `lactory new <name>` after a failure continues where it stopped.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AF_HOME, FACTORIES, SLUG, slugify, find, load, upsert } from './registry.mjs';
import { installDesign } from '../kit/factory/lib/design-store.mjs';
import { portsFor, nextSlot } from './ports.mjs';
import * as rt from './runtime.mjs';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const KIT = path.join(REPO, 'kit');

/** Set KEY=value in an env-file text (replace or append). Pure. */
export function setEnv(text, key, value) {
  const v = /[\s#"'$]/.test(String(value)) ? `"${String(value).replace(/"/g, '\\"')}"` : String(value);
  const re = new RegExp(`^#?\\s*${key}=.*$`, 'm');
  return re.test(text) ? text.replace(re, `${key}=${v}`) : `${text.replace(/\n*$/, '\n')}${key}=${v}\n`;
}

/** project.env content for a new factory. Pure. */
export function projectEnv({ slug, title, home, slot, prodUrl = '', prodSsh = '', prodDir = '', previewDomain = '', proxyNetwork = '', hostName = 'localhost', language = 'English', timezone = '', bind = '' }) {
  const p = portsFor(slot);
  const lines = [
    '# lactory project settings (read by the console, scripts and make). Not secret, not in git.',
    `PROJECT=${slug}`,
    `PROJECT_TITLE="${title.replace(/"/g, '')}"`,
    `SLOT=${slot}`,
    `CONSOLE_PORT=${p.CONSOLE_PORT}`,
    `APP_PORT=${p.APP_PORT}`,
    `APP_URL=http://${hostName}:${p.APP_PORT}`,
    `HOST_NAME=${hostName}`,
    `PREVIEW_PORT_BASE=${p.PREVIEW_PORT_BASE}`,
    `APP_HTTP_PORT=${p.APP_HTTP_PORT}`,
    `LANGUAGE=${language}`,
    timezone ? `TIMEZONE=${timezone}` : '# TIMEZONE=Europe/Berlin   (default: the host timezone)',
    '',
    '# Production (empty PROD_URL = no production: an approved card is merged to main, nothing is deployed)',
    `PROD_URL=${prodUrl}`,
    `PROD_SSH=${prodSsh}           # user@host; empty = production runs on this host`,
    `PROD_DIR=${prodDir || path.join(home, 'prod')}`,
    '',
    '# Previews + reverse proxy (optional): wildcard *.PREVIEW_DOMAIN → <slug>-pv-<id>:8080 on PROXY_NETWORK',
    `PREVIEW_DOMAIN=${previewDomain}`,
    `PROXY_NETWORK=${proxyNetwork}`,
    ...(bind ? [`PREVIEW_BIND=${bind}`] : []),
    `HQ_URL=http://127.0.0.1:4300`,
  ];
  return lines.join('\n').replace(/ +# user@host/, '   # user@host') + '\n';
}

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });
const out = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
const step = (n, total, text) => console.log(`\n▶ ${n}/${total} ${text}`);

function copyTree(src, dst) {
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) { fs.mkdirSync(d, { recursive: true }); copyTree(s, d); } else { fs.copyFileSync(s, d); fs.chmodSync(d, fs.statSync(s).mode); }
  }
}

/** Starter-kit .gitignore ignores the AI files we commit (CLAUDE.md, .claude, .mcp.json, boost.json): un-ignore them. Pure. */
export function fixGitignore(text) {
  const drop = new Set(['/.claude', '/CLAUDE.md', '/AGENTS.md', '/.mcp.json', '/boost.json', '/.factory']);
  const kept = text.split('\n').filter((l) => !drop.has(l.trim()));
  return `${kept.join('\n').replace(/\n*$/, '\n')}\n# lactory\n/factory/state/\n/factory/ux-skills/\n/.claude/settings.local.json\n/storage/dumps\n`;
}

/** The starter kit's vite.config.ts lints/formats every file: keep the factory's own tooling out of `vp check` and the dev watcher. Idempotent. */
export function fixViteConfig(src) {
  if (src.includes("'factory/**'")) return src;
  const ours = ["'factory/**'", "'scripts/**'", "'.claude/**'", "'docs/**'", "'*.md'", "'compose*.yaml'"];
  return src
    .replace(/(ignorePatterns: \[\n)(\s*)/g, (m, a, ind) => a + ours.map((x) => ind + x + ',\n').join('') + ind)
    .replace(/(ignored: \[\n)(\s*)/, (m, a, ind) => a + ind + "'**/factory/state/**',\n" + ind);
}

/** On someone's own computer: localhost links, a Live version right there, ports closed to the network. Pure. */
export function localDefaults(opts, ports, local) {
  if (!local) return {};
  return { hostName: opts.hostName || 'localhost', prodUrl: opts.prodUrl || `http://localhost:${ports.APP_HTTP_PORT}`, bind: '127.0.0.1' };
}

/** Merges and ships commit as whoever git says you are. A fresh machine has no identity: give this repo (and its worktrees) one. */
export function ensureGitIdentity(app, env = process.env) {
  const git = (...a) => execFileSync('git', ['-C', app, 'config', ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  for (const [key, value] of [['user.name', 'lactory'], ['user.email', 'lactory@localhost']]) {
    try { if (git(key)) continue; } catch {} // exit 1 = not set anywhere
    git('--local', key, value);
  }
}

export async function create(opts) {
  const title = (opts.title || opts.name || '').trim();
  const slug = opts.slug || slugify(opts.name || title);
  if (!SLUG.test(slug)) throw new Error(`invalid name "${slug}": 3–32 chars, a-z 0-9 -, starts with a letter`);
  const existing = find(slug);
  if (existing && existing.kind === 'linked') throw new Error(`"${slug}" is a linked factory — pick another name`);
  const slot = existing?.slot || nextSlot(load().projects);
  const home = existing?.home || path.join(FACTORIES, slug);
  const app = path.join(home, 'app');
  const ports = portsFor(slot);
  const image = `${slug}-app:dev`;
  opts = { ...opts, ...localDefaults(opts, ports, !!process.env.AF_LOCAL) };
  const live = !!opts.bind && opts.prodUrl.startsWith('http://localhost:'); // Live on this computer: publish it right away
  const T = live ? 10 : 9;
  console.log(`🏭 ${title} (${slug}) → ${home} · slot ${slot} · console :${ports.CONSOLE_PORT} · app :${ports.APP_PORT}`);
  fs.mkdirSync(path.join(home, 'secrets'), { recursive: true, mode: 0o700 });
  upsert({ slug, title, kind: 'managed', slot, home, consolePort: ports.CONSOLE_PORT, appPort: ports.APP_PORT, ...(live ? { liveUrl: opts.prodUrl } : {}), created: existing?.created || new Date().toISOString(), status: 'creating' });

  step(1, T, 'project.env');
  const envFile = path.join(home, 'project.env');
  if (!fs.existsSync(envFile)) fs.writeFileSync(envFile, projectEnv({ slug, title, home, slot, prodUrl: opts.prodUrl, prodSsh: opts.prodSsh, previewDomain: opts.previewDomain, proxyNetwork: opts.proxyNetwork, hostName: opts.hostName || os.hostname(), language: opts.language, bind: opts.bind }));

  step(2, T, `dev image ${image}`);
  sh('docker', ['build', '-q', '-t', image, '--build-arg', `USER_ID=${process.getuid()}`, path.join(KIT, 'docker/php')]);

  step(3, T, 'Laravel + Vue starter kit (laravel new --vue --pest --boost)');
  if (!fs.existsSync(path.join(app, 'artisan'))) {
    laravelNew({ slug, home, app, image });
  }

  step(4, T, 'lactory kit on top');
  const kitSha = out('git', ['-C', REPO, 'rev-parse', 'HEAD']);
  if (!fs.existsSync(path.join(app, 'factory/kit.json'))) {
    copyTree(KIT, app);
    fs.mkdirSync(path.join(app, 'factory/state'), { recursive: true });
    fs.writeFileSync(path.join(app, 'factory/kit.json'), JSON.stringify({ repo: REPO, commit: kitSha, installed: new Date().toISOString() }, null, 2) + '\n');
    fs.writeFileSync(path.join(app, '.gitignore'), fixGitignore(fs.readFileSync(path.join(app, '.gitignore'), 'utf8')));
    const fill = (f, vars) => { const p = path.join(app, f); fs.writeFileSync(p, Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{{${k}}}`, v), fs.readFileSync(p, 'utf8'))); };
    fill('CLAUDE.md', { TITLE: title });
    fill('factory/vision.md', { TITLE: title, PITCH: (opts.pitch || '_(one paragraph: what this app does and for whom — the Product chat fills it in with you)_').trim() });
    if (opts.design && opts.design !== 'standard') installDesign(opts.design, app);
    boostInstall(app, image);
  }
  const vite = path.join(app, 'vite.config.ts');
  if (fs.existsSync(vite)) fs.writeFileSync(vite, fixViteConfig(fs.readFileSync(vite, 'utf8')));

  step(5, T, 'app environment (.env: ports, PostgreSQL, Redis, Mailpit)');
  const dbName = slug.replace(/-/g, '_');
  for (const f of ['.env', '.env.example']) {
    const p = path.join(app, f);
    let t = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
    const vals = {
      APP_NAME: title, COMPOSE_PROJECT_NAME: slug,
      APP_URL: `http://${opts.hostName || os.hostname()}:${ports.APP_PORT}`, APP_PORT: ports.APP_PORT, VITE_PORT: ports.VITE_PORT,
      DB_CONNECTION: 'pgsql', DB_HOST: 'pgsql', DB_PORT: 5432, DB_DATABASE: dbName, DB_USERNAME: dbName,
      ...(opts.bind ? { APP_BIND: opts.bind } : {}),
      REDIS_HOST: 'redis', MAIL_MAILER: 'smtp', MAIL_HOST: 'mailpit', MAIL_PORT: 1025,
      FORWARD_DB_PORT: ports.FORWARD_DB_PORT, FORWARD_REDIS_PORT: ports.FORWARD_REDIS_PORT, FORWARD_MAILPIT_PORT: ports.FORWARD_MAILPIT_PORT, FORWARD_MAILPIT_DASHBOARD_PORT: ports.FORWARD_MAILPIT_DASHBOARD_PORT,
    };
    if (f === '.env') vals.DB_PASSWORD = /^DB_PASSWORD=\S+/m.test(t) && !/^DB_PASSWORD=$/m.test(t) ? t.match(/^DB_PASSWORD=(\S+)/m)[1] : out('openssl', ['rand', '-hex', '16']);
    else vals.DB_PASSWORD = 'secret';
    for (const [k, v] of Object.entries(vals)) t = setEnv(t, k, v);
    fs.writeFileSync(p, t, { mode: f === '.env' ? 0o600 : 0o644 });
  }

  step(6, T, 'git repository + console/janitor worktrees');
  if (!fs.existsSync(path.join(app, '.git'))) {
    sh('git', ['init', '-q', '-b', 'main'], { cwd: app });
    sh('git', ['add', '-A'], { cwd: app });
    sh('git', ['-c', 'user.name=lactory', '-c', 'user.email=lactory@localhost', 'commit', '-q', '-m', `chore: scaffold ${title} (Laravel Vue starter kit + lactory kit ${kitSha.slice(0, 8)})`], { cwd: app });
  }
  ensureGitIdentity(app);
  for (const wt of ['console', 'janitor']) if (!fs.existsSync(path.join(home, wt))) sh('git', ['-C', app, 'worktree', 'add', '-q', '--detach', path.join(home, wt), 'main']);

  step(7, T, 'dev stack (make setup: containers, composer, npm, migrate)');
  sh('make', ['setup'], { cwd: app });

  step(8, T, `console container ${rt.containerName(slug)}`);
  rt.up(find(slug));
  if (!(await rt.waitHealthy(ports.CONSOLE_PORT, 60_000))) console.log(`⚠ the console is not answering yet — lactory logs ${slug}`);

  step(9, T, 'baseline make ci');
  let ci = 'green';
  try { sh('make', ['ci'], { cwd: app }); } catch { ci = 'red'; console.log('⚠ baseline make ci is red — the janitor will pick it up as its first job'); }
  if (live) {
    step(10, T, `first Live version → ${opts.prodUrl}`);
    try { sh('make', ['deploy'], { cwd: app }); } catch { console.log('⚠ the first Live version failed — approving a card tries again'); }
  }
  upsert({ slug, status: 'running', kit: kitSha, ci });
  const host = opts.hostName || os.hostname();
  console.log(`\n✅ ${title} is running.\n   Console: ${opts.bind ? `http://localhost:${process.env.AF_HQ_PORT || 4300}/#/f/${slug}` : `http://${host}:${ports.CONSOLE_PORT}/v2/  (or HQ http://127.0.0.1:4300)`}\n   App:     http://${host}:${ports.APP_PORT}${live ? `\n   Live:    ${opts.prodUrl}` : ''}\n   Next: open the console → Product chat → describe your first feature.`);
  return find(slug);
}

/** `laravel new` in HOME/.setup, moved to `app` only when complete: a setup that was cut off starts this step again instead of
 *  building on half an app. The fixed container name stops an installer that outlived its setup. */
export function laravelNew({ slug, home, app, image }, exec = sh) {
  const name = `af-setup-${slug}`; const dir = path.join(home, '.setup');
  try { exec('docker', ['rm', '-f', name]); } catch { /* none running */ }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  exec('docker', ['run', '--rm', '--name', name, '-u', `${process.getuid()}:${process.getgid()}`, '-e', 'HOME=/tmp/h', '-e', 'COMPOSER_HOME=/tmp/h/composer', '-v', `${dir}:/w`, '-w', '/w', '--entrypoint', 'bash', image, '-lc',
    'mkdir -p /tmp/h && composer global require -q laravel/installer >/dev/null 2>&1 && /tmp/h/composer/vendor/bin/laravel new app --vue --pest --npm --boost --database=pgsql --no-interaction']);
  fs.renameSync(path.join(dir, 'app'), app);
  fs.rmSync(dir, { recursive: true, force: true });
}

/** Laravel Boost guidelines + skills for Claude Code. Boost writes its guidelines into CLAUDE.md; the kit keeps CLAUDE.md
 *  for the factory and imports @AGENTS.md — so run it against a scratch CLAUDE.md, move the block to AGENTS.md and point
 *  the MCP server at the app container (the host has no PHP). */
export function boostInstall(app, image) {
  const claude = path.join(app, 'CLAUDE.md');
  const kitClaude = fs.readFileSync(claude, 'utf8');
  fs.writeFileSync(claude, '');
  try {
    sh('docker', ['run', '--rm', '-u', `${process.getuid()}:${process.getgid()}`, '-e', 'HOME=/tmp', '-v', `${app}:/var/www/html`, '-w', '/var/www/html', '--entrypoint', 'php', image,
      'artisan', 'boost:install', '--guidelines', '--skills', '--mcp', '--no-interaction', '--quiet']);
    const guidelines = fs.readFileSync(claude, 'utf8').trim();
    if (guidelines) fs.writeFileSync(path.join(app, 'AGENTS.md'), guidelines + '\n');
  } catch (e) {
    console.log(`⚠ boost:install failed (${e.message.split('\n')[0]}) — the factory works without it; retry later: make artisan ARGS="boost:install"`);
  } finally {
    fs.writeFileSync(claude, kitClaude);
  }
  fs.writeFileSync(path.join(app, '.mcp.json'), JSON.stringify({ mcpServers: { 'laravel-boost': { command: 'docker', args: ['compose', 'exec', '-T', 'app', 'php', 'artisan', 'boost:mcp'] } } }, null, 4) + '\n');
}
