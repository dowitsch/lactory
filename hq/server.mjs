// 🏢 agent-factory HQ — one page for every factory on this host + the Chief Janitor. Zero dependencies.
//   /                      HQ UI (factory switcher, overview, Chief chat, new-factory wizard)
//   /p/<slug>/…            reverse proxy to a managed factory's console (its v2 UI + API + SSE, same origin)
//   /api/projects          registry + live summary per factory
//   /api/chief[...]        Chief Janitor state, events, prompt, stop
//   /api/new               start `af new` in the background (log: /api/new/<slug>/log)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { load, find, apiUrl, slugify, SLUG, AF_HOME } from '../lib/registry.mjs';
import { summarize, light } from '../lib/summary.mjs';
import { HQ_PORT } from '../lib/ports.mjs';
import { createChief, events as chiefEvents } from './chief.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, 'public');
const PORT = Number(process.env.AF_HQ_PORT || HQ_PORT);
// ~/.agent-factory/hq.json: { "bind": ["127.0.0.1", "172.17.0.1"], "defaultFactory": "foli" } — bind = every address the HQ
// listens on (a reverse proxy in a container reaches the host on the docker bridge); defaultFactory = which console answers
// paths the HQ doesn't own (old bookmarks, home-screen apps and API clients from before the HQ took over the console's URL).
const hqCfg = (() => { try { return JSON.parse(fs.readFileSync(path.join(AF_HOME, 'hq.json'), 'utf8')); } catch { return {}; } })();
const BINDS = [].concat(hqCfg.bind || (process.env.AF_HQ_BIND || '127.0.0.1').split(',')).map((b) => b.trim()).filter(Boolean);
const HQ_OWN_API = /^\/api\/(projects|chief|new)(\/|$)/;
const HQ_FILES = new Set(fs.readdirSync(PUBLIC).map((f) => `/${f}`));
/** A console the HQ can proxy: managed and adopted factories run on this host (linked ones run elsewhere). */
const proxied = (p) => p && (p.kind === 'managed' || p.kind === 'adopted');
const LOGS = path.join(AF_HOME, 'logs');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
const readBody = (req, max = 64 * 1024) => new Promise((resolve, reject) => {
  let b = '';
  req.on('data', (d) => { b += d; if (b.length > max) { reject(new Error('body too large')); req.destroy(); } });
  req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
});

let version = 0;
const chief = createChief({ onChange: () => { version++; } });
setInterval(() => chief.tick(), 60_000).unref();

async function projectsWithState() {
  return Promise.all(load().projects.map(async (p) => {
    let s = null;
    try { const r = await fetch(`${apiUrl(p)}/api/state`, { signal: AbortSignal.timeout(3000) }); s = r.ok ? await r.json() : null; } catch {}
    const sum = summarize(s);
    return { slug: p.slug, title: p.title, kind: p.kind, consolePort: p.consolePort || null, appPort: p.appPort || null, url: p.url || null, status: p.status || null, light: light(sum), summary: sum,
      consolePath: proxied(p) ? `/p/${p.slug}/v2/` : null };
  }));
}

/** Reverse proxy /p/<slug>/<rest> → the factory console (http + SSE). Location headers keep the prefix. */
function proxy(req, res, p, rest, prefix = `/p/${p.slug}`) {
  const target = new URL(apiUrl(p));
  const up = http.request({ host: target.hostname, port: target.port, method: req.method, path: rest || '/', headers: { ...req.headers, host: `${target.hostname}:${target.port}` } }, (r) => {
    const headers = { ...r.headers };
    if (headers.location?.startsWith('/')) headers.location = `${prefix}${headers.location}`;
    res.writeHead(r.statusCode || 502, headers);
    r.pipe(res);
  });
  up.on('error', () => { if (!res.headersSent) json(res, 502, { error: `console of ${p.slug} is not answering — af start ${p.slug}` }); else res.end(); });
  req.pipe(up);
  res.on('close', () => up.destroy()); // req 'close' fires as soon as a GET body is read
}

const creating = new Map(); // slug → { proc, log }
function startNew({ name, pitch, prodUrl }) {
  const slug = slugify(name);
  if (!SLUG.test(slug)) throw new Error('name: 3–32 characters, letters first');
  if (find(slug)?.status === 'running') throw new Error(`"${slug}" exists already`);
  if (creating.has(slug)) throw new Error(`"${slug}" is being created`);
  fs.mkdirSync(LOGS, { recursive: true });
  const log = path.join(LOGS, `new-${slug}.log`);
  const fd = fs.openSync(log, 'w');
  const args = [path.join(HERE, '../bin/af'), 'new', name, ...(pitch ? ['--pitch', pitch] : []), ...(prodUrl ? ['--prod-url', prodUrl] : [])];
  const proc = spawn(process.execPath, args, { stdio: ['ignore', fd, fd], env: { ...process.env, FORCE_COLOR: '0' } });
  creating.set(slug, { proc, log });
  proc.on('close', (code) => { fs.appendFileSync(log, `\n[af new exited ${code}]\n`); creating.delete(slug); version++; });
  version++;
  return { slug, log: `/api/new/${slug}/log` };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://hq');
  try {
    const m = url.pathname.match(/^\/p\/([a-z0-9-]+)(\/.*)?$/);
    if (m) {
      const p = find(m[1]);
      if (!proxied(p)) return json(res, 404, { error: 'no such factory on this host' });
      if (!m[2]) { res.writeHead(302, { location: `/p/${p.slug}/v2/` }); return res.end(); }
      return proxy(req, res, p, m[2] + url.search);
    }
    // Paths the HQ doesn't own → the default factory's console, unprefixed (keeps old links + API clients working)
    const legacy = hqCfg.defaultFactory && url.pathname !== '/' && !HQ_OWN_API.test(url.pathname) && !HQ_FILES.has(url.pathname);
    if (legacy && proxied(find(hqCfg.defaultFactory))) return proxy(req, res, find(hqCfg.defaultFactory), url.pathname + url.search, '');
    if (url.pathname.startsWith('/api/')) {
      if (req.method === 'POST' && req.headers['x-factory-ui'] !== '1') return json(res, 403, { error: 'missing ui header' });
      if (url.pathname === '/api/projects') return json(res, 200, { projects: await projectsWithState(), creating: [...creating.keys()], version });
      if (url.pathname === '/api/chief') return json(res, 200, { ...chief.snapshot(), events: chiefEvents(Number(url.searchParams.get('limit')) || 150), version });
      if (url.pathname === '/api/chief/prompt' && req.method === 'POST') {
        const { text } = await readBody(req);
        if (!String(text || '').trim()) return json(res, 400, { error: 'empty' });
        chief.prompt(String(text).slice(0, 8000));
        return json(res, 200, { ok: true });
      }
      if (url.pathname === '/api/chief/stop' && req.method === 'POST') { chief.stop(); return json(res, 200, { ok: true }); }
      if (url.pathname === '/api/chief/run' && req.method === 'POST') { chief.prompt('hourly', { fromHuman: false }); return json(res, 200, { ok: true }); }
      if (url.pathname === '/api/new' && req.method === 'POST') {
        const b = await readBody(req);
        return json(res, 200, startNew({ name: String(b.name || '').trim(), pitch: String(b.pitch || '').trim().slice(0, 2000), prodUrl: /^https?:\/\/[\w.-]+(:\d+)?\/?$/.test(b.prodUrl || '') ? b.prodUrl : '' }));
      }
      const lm = url.pathname.match(/^\/api\/new\/([a-z0-9-]+)\/log$/);
      if (lm) {
        const f = path.join(LOGS, `new-${lm[1]}.log`);
        if (!fs.existsSync(f)) return json(res, 404, { error: 'no log' });
        const t = fs.readFileSync(f, 'utf8');
        return json(res, 200, { running: creating.has(lm[1]), text: t.slice(-20000) });
      }
      return json(res, 404, { error: 'not found' });
    }
    // static UI
    let f = path.join(PUBLIC, path.normalize(url.pathname).replace(/^\/+/, ''));
    if (!f.startsWith(PUBLIC)) return json(res, 404, { error: 'not found' });
    if (url.pathname === '/' || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUBLIC, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(f).pipe(res);
  } catch (e) {
    json(res, 400, { error: e.message });
  }
});
server.requestTimeout = 0;
server.listen(PORT, BINDS[0], () => console.log(`🏢 agent-factory HQ on http://${BINDS[0]}:${PORT}`));
for (const b of BINDS.slice(1)) {
  const extra = http.createServer((req, res) => server.emit('request', req, res));
  extra.requestTimeout = 0;
  extra.on('error', (e) => console.error(`HQ: cannot listen on ${b}:${PORT} — ${e.message}`));
  extra.listen(PORT, b, () => console.log(`🏢 … and on http://${b}:${PORT}`));
}
