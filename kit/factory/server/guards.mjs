// Request guards for the factory console (T-090 §2.4). Pure functions — server.mjs calls them first in its handler.
// 1) Read-only preview (FACTORY_READONLY=1): no POST may change the live board, gates or sessions.
// 2) Optional access token (FACTORY_ACCESS_TOKEN): the preview has no Caddy basic-auth, so it needs its own lock.
//    Unset (the live console) → no change at all.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { project } from '../lib/project.mjs';

export const ACCESS_COOKIE = 'factory_access';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** True when the request must be refused because the console is read-only. Voice stays usable (it writes nothing shared). */
export function readOnlyBlocks(method, pathname, readOnly = process.env.FACTORY_READONLY === '1') {
  if (!readOnly) return false;
  if (SAFE_METHODS.has(String(method).toUpperCase())) return false;
  return !String(pathname).startsWith('/api/voice/');
}

/** Constant-time string compare (hashing first equalises the lengths). */
export function safeEqual(a, b) {
  const h = (x) => crypto.createHash('sha256').update(String(x)).digest();
  return crypto.timingSafeEqual(h(a), h(b)) && String(a).length === String(b).length;
}

function cookieValue(header, name) {
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return ''; }
    }
  }
  return '';
}

/**
 * Access check. Returns null (pass) or a response `{ code, headers, body }`.
 * `?access=<token>` (right) → sets an HttpOnly cookie and redirects to the same path without the param.
 * @param {{ url: string, headers: Record<string, string|undefined> }} req
 * @param {string|undefined} token FACTORY_ACCESS_TOKEN
 */
export function accessCheck(req, token = process.env.FACTORY_ACCESS_TOKEN) {
  if (!token) return null;
  const url = new URL(req.url || '/', 'http://x');
  const given = url.searchParams.get('access');
  if (given !== null) {
    if (!safeEqual(given, token)) return denied();
    url.searchParams.delete('access');
    const where = `/${url.pathname.replace(/^[/\\]+/, '')}${url.search}`; // never protocol-relative (//evil)
    return {
      code: 302,
      headers: {
        Location: where,
        'Set-Cookie': `${ACCESS_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=2592000`,
        'Cache-Control': 'no-store',
      },
      body: '',
    };
  }
  const cookie = cookieValue(req.headers?.cookie, ACCESS_COOKIE);
  return cookie && safeEqual(cookie, token) ? null : denied();
}

const denied = () => ({ code: 401, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, body: 'Factory preview: open the link with ?access=… once.\n' });

// ---------- 🛟 Bob (T-122): bearer-token API + read-only tool policy (deny-by-default) ----------

/** The only console paths the app may call (bearer token, ticket ops only). */
export const isBobApi = (pathname) => String(pathname) === '/api/bob' || String(pathname).startsWith('/api/bob/');

/** `Authorization: Bearer <token>`, constant-time. Empty/missing token on our side → always false. */
export function bobAuthorized(headers, token) {
  if (!token) return false;
  const m = String(headers?.authorization || '').match(/^Bearer\s+(\S+)\s*$/);
  return !!m && safeEqual(m[1], token);
}

/** Every permission request from the bob runner is refused (Bob never asks the human for more rights). */
export const bobPermissionDecision = () => ({ behavior: 'deny', message: 'Bob is read-only: hand it off instead.' });

const BOB_SECRET = /(^|\/)\.env|project\.env|\/secrets\/|\.ssh|\.pem$|\.key$|token|secret|credential|password/i;
const BOB_DENY = (reason) => ({ allow: false, reason });
const BOB_ALLOW = { allow: true };

/** True when `p` (absolute, relative to cwd, or ~/…) resolves inside Bob's read roots and names no secret. */
export function bobPathOk(p, { home = '', bobDir, teamDir, cwd } = {}) {
  if (typeof p !== 'string' || !p || p.includes('\0') || !bobDir || !teamDir) return false;
  const expanded = p === '~' ? home : p.startsWith('~/') ? path.join(home, p.slice(2)) : p;
  if (expanded.startsWith('~')) return false; // ~user
  const candidates = [path.resolve(cwd || bobDir, expanded)];
  try { candidates.push(fs.realpathSync(candidates[0])); } catch {} // a symlink must not lead out
  const roots = [bobDir, path.join(teamDir, 'factory', 'state'), path.join(teamDir, 'docs')].map((r) => path.resolve(r));
  return candidates.every((abs) => !BOB_SECRET.test(abs) && (roots.some((r) => abs === r || abs.startsWith(`${r}/`)) || /^\/tmp\/ship-[\w.-]+\.log$/.test(abs)));
}

// Grep/Glob walk whole trees: only code/docs dirs that hold no secret files (repo root has .env, factory/state has
// runner/session files, ~/.config has the bob token).
const BOB_SEARCH_DIRS = ['app', 'bootstrap', 'config', 'database', 'docs', 'lang', 'resources', 'routes', 'tests', 'scripts', 'factory/server', 'factory/lib', 'factory/bin', 'factory/runner', 'tv'];

/** A Grep/Glob root: readable for Bob AND inside one of the secret-free search dirs (never the repo/state root). */
export function bobSearchRootOk(p, ctx = {}) {
  if (!bobPathOk(p, ctx)) return false;
  const { home = '', bobDir, teamDir, cwd } = ctx;
  const expanded = p === '~' ? home : p.startsWith('~/') ? path.join(home, p.slice(2)) : p;
  const abs = path.resolve(cwd || bobDir, expanded);
  let real = abs;
  try { real = fs.realpathSync(abs); } catch {}
  const roots = [...BOB_SEARCH_DIRS.map((d) => path.resolve(bobDir, d)), path.resolve(teamDir, 'docs'), path.resolve(teamDir, 'factory/state/specs')];
  return [abs, real].every((x) => roots.some((r) => x === r || x.startsWith(`${r}/`)));
}

/** Shell-ish tokenizer: quotes group, an unquoted | is its own token. null = unbalanced quotes. */
function bobTokens(cmd) {
  const out = [];
  let cur = null;
  let q = '';
  for (const ch of cmd) {
    if (q) { if (ch === q) q = ''; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur ??= ''; continue; }
    if (ch === '|') { if (cur !== null) out.push(cur); cur = null; out.push({ pipe: true }); continue; }
    if (/\s/.test(ch)) { if (cur !== null) out.push(cur); cur = null; continue; }
    cur = (cur ?? '') + ch;
  }
  if (q) return null;
  if (cur !== null) out.push(cur);
  return out;
}

const NUM = /^\d{1,6}$/;
const NAME = /^[\w.@-]{1,80}$/;
/** Walk `args` with a flag table { flag: valueRegex|true }; leftovers must match `rest` (count limits). */
function flagsOk(args, table, { rest = null, min = 0, max = 0 } = {}) {
  const left = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('-')) {
      const [k, inline] = a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined];
      const rule = table[k];
      if (!rule) return false;
      if (rule === true) { if (inline !== undefined) return false; continue; }
      const v = inline ?? args[++i];
      if (v === undefined || !rule.test(v)) return false;
    } else left.push(a);
  }
  return left.length >= min && left.length <= max && (!rest || left.every((a) => rest.test(a)));
}

function curlOk(args) {
  let url = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^-[sSfI]+$/.test(a) || ['--silent', '--show-error', '--fail', '--head'].includes(a)) continue;
    if (a === '-m' || a === '--max-time') { if (!NUM.test(args[++i] || '')) return false; continue; }
    if (a === '-o') { if (args[++i] !== '/dev/null') return false; continue; }
    if (a === '-w') { if (!/^[\w%{}. :/-]{1,80}$/.test(args[++i] || '')) return false; continue; }
    if (a.startsWith('-') || url) return false;
    url = a;
  }
  if (!url || url.includes('@')) return false;
  if (url === `http://127.0.0.1:${project.consolePort}/api/state`) return true;
  try {
    const u = new URL(url);
    const own = [project.prodUrl, project.appUrl].filter(Boolean).map((x) => { try { return new URL(x).hostname; } catch { return null; } });
    const preview = project.previewDomain && (u.hostname === project.previewDomain || u.hostname.endsWith(`.${project.previewDomain}`));
    return u.protocol === 'https:' && !u.port && (own.includes(u.hostname) || !!preview);
  } catch { return false; }
}

const GIT_BAD = /^(-c|-C|--output|--git-dir|--work-tree|--exec-path|--no-index|--ext-diff|--textconv|--paginate|--open-files-in-pager)/;

/** One allowed read-only command (no pipe). */
function bobCommandOk(argv, ctx) {
  const [head, ...a] = argv;
  const line = argv.join(' ');
  switch (head) {
    case 'docker':
      if (a[0] === 'ps') return true;
      if (a[0] === 'logs') return flagsOk(a.slice(1), { '--tail': /^(\d{1,6}|all)$/, '-n': NUM, '--since': /^[\w:.-]{1,30}$/, '--until': /^[\w:.-]{1,30}$/, '-t': true, '--timestamps': true }, { rest: NAME, min: 1, max: 1 });
      if (a[0] === 'stats') return a.includes('--no-stream') && flagsOk(a.slice(1), { '--no-stream': true, '-a': true, '--all': true, '--no-trunc': true, '--format': /^[^\n]{1,200}$/ }, { rest: NAME, max: 20 });
      return false;
    case 'node':
      if (a[0] !== 'factory/bin/factory.mjs') return false;
      if (['status', 'board', 'trains'].includes(a[1])) return a.length === 2;
      if (a[1] === 'task') return a[2] === 'show' && a.length === 4 && /^T-\d{1,5}$/i.test(a[3]);
      if (a[1] === 'bob') return ['show', 'answer', 'handoff'].includes(a[2]);
      return false;
    case 'git':
      return ['log', 'show', 'status', 'diff'].includes(a[0]) && !a.some((x) => GIT_BAD.test(x));
    case 'curl':
      return curlOk(a);
    case 'journalctl':
      return new RegExp(`^journalctl --user -u ${project.service}(\\.service)? -n \\d{1,5} --no-pager$`).test(line);
    case 'systemctl':
      return /^systemctl --user status [\w@.-]{1,80} --no-pager$/.test(line);
    case 'uptime':
      return a.length === 0;
    case 'df':
    case 'free':
      return a.length === 1 && a[0] === '-h';
    case 'ls': {
      const paths = a.filter((x) => !/^-[lahtrS1dR]+$/.test(x));
      if (paths.some((x) => x.startsWith('-'))) return false;
      return (paths.length ? paths : [ctx.cwd || ctx.bobDir]).every((p) => bobPathOk(p, ctx));
    }
    default:
      return false;
  }
}

/** Filters allowed after one pipe — stdin only (no file arguments, no jq env access). */
function bobFilterOk([head, ...a]) {
  switch (head) {
    case 'head':
    case 'tail':
      return a.length === 0 || (a.length === 1 && /^-\d{1,6}$/.test(a[0])) || (a.length === 2 && a[0] === '-n' && NUM.test(a[1]));
    case 'wc':
      return a.every((x) => /^-[lcwm]+$/.test(x));
    case 'grep':
      return flagsOk(a, { '-i': true, '-v': true, '-E': true, '-F': true, '-c': true, '-n': true, '-o': true, '-w': true, '-m': NUM, '-A': NUM, '-B': NUM, '-C': NUM }, { min: 1, max: 1 });
    case 'jq': {
      const filt = a.filter((x) => !['-r', '-c', '-S', '-e'].includes(x));
      return filt.length === 1 && !filt[0].startsWith('-') && !/\benv\b|\binput|\$|\bdebug\b|\bstderr\b|\binput_filename\b|\bmodulemeta\b|\bimport\b|\binclude\b/.test(filt[0]);
    }
    default:
      return false;
  }
}

/**
 * Bob's PreToolUse policy (pure). Deny-by-default: only Read/Grep/Glob inside his roots and an allowlist of read-only Bash.
 * @param {string} tool
 * @param {Record<string, unknown>} input
 * @param {{ home: string, bobDir: string, teamDir: string, cwd?: string }} ctx
 * @returns {{ allow: true } | { allow: false, reason: string }}
 */
export function bobToolDecision(tool, input, ctx) {
  const i = input && typeof input === 'object' ? input : {};
  if (tool === 'Read') return bobPathOk(i.file_path, ctx) ? BOB_ALLOW : BOB_DENY('Bob may only read its own tree, factory/state, docs and /tmp/ship-*.log (no secrets).');
  if (tool === 'Grep') {
    if (typeof i.path !== 'string' || !i.path) return BOB_DENY('Grep needs an explicit path inside Bob\'s read roots.');
    return bobSearchRootOk(i.path, ctx) ? BOB_ALLOW : BOB_DENY('Grep only inside code/docs dirs (app, config, resources, routes, tests, docs, factory/server …), never a repo or state root.');
  }
  if (tool === 'Glob') {
    const pattern = String(i.pattern || '');
    if (pattern.startsWith('/') || pattern.startsWith('~') || pattern.includes('..')) return BOB_DENY('Glob pattern must be relative, without ..');
    return bobSearchRootOk(typeof i.path === 'string' && i.path ? i.path : (ctx?.cwd || ctx?.bobDir), ctx) ? BOB_ALLOW : BOB_DENY('Glob only inside code/docs dirs (app, config, resources, routes, tests, docs, factory/server …), never a repo or state root.');
  }
  if (tool === 'Bash') {
    let cmd = String(i.command || '').trim();
    if (!cmd || cmd.length > 4000) return BOB_DENY('Empty or oversized command.');
    if (/[;&`\n\r<>$\\]/.test(cmd)) return BOB_DENY('One plain command only: no ; & && || ` $( ) redirection, backslash or newline.');
    cmd = cmd.replace(/^FACTORY_AGENT=bob\s+/, '');
    const tokens = bobTokens(cmd);
    if (!tokens) return BOB_DENY('Unbalanced quotes.');
    const pipes = tokens.filter((t) => typeof t === 'object').length;
    if (pipes > 1) return BOB_DENY('At most one pipe (to head/tail/grep/wc/jq).');
    const at = tokens.findIndex((t) => typeof t === 'object');
    const main = at < 0 ? tokens : tokens.slice(0, at);
    const filter = at < 0 ? null : tokens.slice(at + 1);
    if (!main.length || (filter && !filter.length)) return BOB_DENY('Empty pipe side.');
    if (!bobCommandOk(main, ctx || {})) return BOB_DENY(`Not on Bob's read-only allowlist: ${main.slice(0, 3).join(' ')}. Hand it off instead.`);
    if (filter && !bobFilterOk(filter)) return BOB_DENY('Pipe only into head/tail/grep/wc/jq (stdin, no files).');
    return BOB_ALLOW;
  }
  return BOB_DENY(`Tool ${tool} is not available to Bob (read-only). Hand it off instead.`);
}
