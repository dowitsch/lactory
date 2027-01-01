// 🏢 lactory HQ — one page for every factory on this host + the Chief Janitor. Zero dependencies.
//   /                      HQ UI (factory switcher, overview, Chief chat, new-factory wizard)
//   /p/<slug>/…            reverse proxy to a managed factory's console (its v2 UI + API + SSE, same origin)
//   /api/projects          registry + live summary per factory
//   /api/chief[...]        Chief Janitor state, events, prompt, stop
//   /api/new               start `lactory new` in the background (log: /api/new/<slug>/log)
//   /api/host              host load/swap + CPU per docker container (+ governor actions)
//   /api/directives[...]   the human's hard goals for the Chief layer (create, cancel, progress, steps)
//   /api/workers[...]      remote workers: pool, pairing keys, messages; jobs from the factories (submit key)
//   /worker/api/…          the workers' own API (token header) · /worker/git/<repo>/… read-only git for them
import { retryRequest } from '../lib/new-request.mjs';
import { limitLine, usageLimit } from '../kit/factory/lib/usage-limit.mjs';
import { savedDesigns, savedDesign } from '../kit/factory/lib/design-store.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { load, find, apiUrl, slugify, SLUG, AF_HOME } from '../lib/registry.mjs';
import { summarize, light } from '../lib/summary.mjs';
import { HQ_PORT } from '../lib/ports.mjs';
import { createChief, events as chiefEvents, event as chiefEvent } from './chief.mjs';
import { diskText, createHost } from '../lib/host.mjs';
import * as D from './directives.mjs';
import { createWorkers, submitKey } from '../lib/workers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, 'public');
const PORT = Number(process.env.AF_HQ_PORT || HQ_PORT);
// ~/.lactory/hq.json: { "bind": ["127.0.0.1", "172.17.0.1"], "defaultFactory": "foli" } — bind = every address the HQ
// listens on (a reverse proxy in a container reaches the host on the docker bridge); defaultFactory = which console answers
// paths the HQ doesn't own (old bookmarks, home-screen apps and API clients from before the HQ took over the console's URL).
const readHqCfg = () => { try { return JSON.parse(fs.readFileSync(path.join(AF_HOME, 'hq.json'), 'utf8')); } catch { return {}; } };
const hqCfg = readHqCfg();
const BINDS = [].concat(hqCfg.bind || (process.env.AF_HQ_BIND || '127.0.0.1').split(',')).map((b) => b.trim()).filter(Boolean);
const HQ_OWN_API = /^\/(api\/(projects|chief|new|setup|factory|host|limits|directives|workers)|worker)(\/|$)/;
// one look for HQ and the factory console: both use the kit's theme and icons
const V2 = path.join(HERE, '..', 'kit', 'factory', 'server', 'public', 'v2');
const SHARED = { '/theme.css': path.join(V2, 'css', 'theme.css'), '/icons.js': path.join(V2, 'js', 'icons.js'), ...Object.fromEntries(['plex-sans.woff2', 'plex-mono.woff2'].map((f) => [`/fonts/${f}`, path.join(V2, 'fonts', f)])) };
const HQ_FILES = new Set([...fs.readdirSync(PUBLIC).map((f) => `/${f}`), ...Object.keys(SHARED)]);
/** A console the HQ can proxy: managed and adopted factories run on this host (linked ones run elsewhere). */
const proxied = (p) => p && (p.kind === 'managed' || p.kind === 'adopted');
const LOGS = path.join(AF_HOME, 'logs');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };

const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
const readBody = (req, max = 64 * 1024) => new Promise((resolve, reject) => {
  let b = '';
  req.on('data', (d) => { b += d; if (b.length > max) { reject(new Error('body too large')); req.destroy(); } });
  req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
});

let version = 0;
const chief = createChief({ onChange: () => { version++; } });
setInterval(() => chief.tick(), 60_000).unref();
setInterval(() => chief.watchConsoles().catch(() => {}), 60_000).unref();

// 🖥 host monitor + governor (every 30 s): busy = any factory lane working or shipping
let lastStates = {}; // slug → /api/state (refreshed by the directive engine and the projects list)
const host = createHost({
  slugs: () => load().projects.map((p) => p.slug),
  busy: async () => Object.values(lastStates).some((s) => { const m = summarize(s); return m.up && (m.working.length > 0 || !!m.shipping); }),
  log: (text) => { chiefEvent({ type: 'system', kind: 'host', text }); version++; },
  onDisk: (d) => chief.prompt(`⚠ The host is nearly out of disk: ${diskText(d)}. At 100% every factory and its database stop. Find what grows (docker system df, df -i /), have it cleaned safely (never volumes), tell the human.`, { fromHuman: false, reason: 'host', label: 'disk nearly full', key: 'disk' }),
});
setTimeout(() => host.tick(), 3000).unref();

// 🤝 remote workers (other machines lending CPU): see lib/workers.mjs
const workers = createWorkers({
  repo: path.resolve(HERE, '..'),
  projects: () => load().projects,
  log: (text) => { chiefEvent({ type: 'system', kind: 'workers', text }); version++; },
  wake: (text) => chief.prompt(text, { fromHuman: false, reason: 'workers', label: 'worker issue', key: 'workers' }),
  inbox: (line) => { try { fs.appendFileSync(path.join(AF_HOME, 'chief-inbox.jsonl'), JSON.stringify(line) + '\n'); } catch {} },
});
const SUBMIT_KEY = submitKey();
const isFactory = (req) => req.headers['x-af-submit-key'] === SUBMIT_KEY;

/** /worker/… — the API the workers call (from anywhere, through your reverse proxy). Token in X-AF-Worker-Token. */
async function workerApi(req, res, url) {
  const g = url.pathname.match(/^\/worker\/git\/([a-z][a-z0-9-]*)(?:\.git)?(\/.*)$/);
  const w = workers.auth(req.headers['x-af-worker-token']);
  if (g) { if (!w) { res.writeHead(401, { 'www-authenticate': 'Basic realm="af-worker"' }); return res.end('worker token missing'); } return workers.git(req, res, g[1], g[2], url.search); }
  if (url.pathname === '/worker/api/pair' && req.method === 'POST') {
    const b = await readBody(req);
    return json(res, 200, workers.pairUse(String(b.key || '').trim(), b.info || {}));
  }
  if (url.pathname === '/worker/api/ping') return json(res, 200, { ok: true, hq: 'lactory', worker: w ? w.name : null });
  if (!w) return json(res, 401, { error: 'unknown or revoked worker token — pair again' });
  if (req.method !== 'POST') return json(res, 405, { error: 'POST' });
  if (url.pathname === '/worker/api/heartbeat') return json(res, 200, workers.heartbeat(w, await readBody(req)));
  if (url.pathname === '/worker/api/next') {
    const b = await readBody(req);
    workers.heartbeat(w, b);
    let gone = false; res.on('close', () => { gone = true; });
    const job = await workers.next(w, Math.min(50_000, Math.max(1000, Number(b.waitMs) || 25_000)));
    if (gone && job) { workers.jobEvent(w, job.id, { type: 'release', reason: 'the poll connection dropped before delivery' }); return; }
    return json(res, 200, { job });
  }
  const jm = url.pathname.match(/^\/worker\/api\/jobs\/([A-Za-z0-9_-]+)$/);
  if (jm) return json(res, 200, workers.jobEvent(w, jm[1], await readBody(req, 3 * 1024 * 1024)));
  if (url.pathname === '/worker/api/messages') {
    const b = await readBody(req, 3 * 1024 * 1024);
    const m = workers.post({ worker: w.id, from: b.from === 'worker-agent' ? 'worker-agent' : 'worker', text: b.text, kind: ['chat', 'diag-result', 'patch', 'report'].includes(b.kind) ? b.kind : 'chat', data: b.data || null, replyTo: b.replyTo || null });
    version++;
    return json(res, 200, { ok: true, id: m.id });
  }
  return json(res, 404, { error: 'not found' });
}

/** /api/workers/… — the HQ UI, the Chief's CLI (hq/workers.mjs) and the factories' step runner (submit key). */
async function workersHqApi(req, res, url) {
  const p = url.pathname;
  if (p === '/api/workers' && req.method === 'GET') return json(res, 200, { ...workers.snapshot(), version });
  if (p === '/api/workers/available') { const b = workers.brief(); return json(res, 200, { free: b.workers.filter((x) => x.available).length, online: b.workers.filter((x) => x.online).length }); }
  if (p === '/api/workers/jobs' && req.method === 'POST') {
    if (!isFactory(req)) return json(res, 403, { error: 'submit key missing' });
    return json(res, 200, workers.submit(await readBody(req)));
  }
  const jm = p.match(/^\/api\/workers\/jobs\/([A-Za-z0-9_-]+)(\/cancel)?$/);
  if (jm) {
    if (jm[2] && req.method === 'POST') return json(res, 200, { ok: workers.cancel(jm[1], isFactory(req) ? 'the factory cancelled it' : 'cancelled in the HQ') });
    const s = workers.status(jm[1], { offset: Number(url.searchParams.get('offset')) || 0, submitter: isFactory(req) });
    return s ? json(res, 200, s) : json(res, 404, { error: 'no such job (the HQ restarted?)', verdict: 'local' });
  }
  if (p === '/api/workers/local' && req.method === 'POST') { if (!isFactory(req)) return json(res, 403, { error: 'submit key missing' }); workers.localRun(await readBody(req)); return json(res, 200, { ok: true }); }
  if (p === '/api/workers/pair' && req.method === 'POST') { const b = await readBody(req); version++; return json(res, 200, workers.pairNew(String(b.name || '').trim())); }
  const wm = p.match(/^\/api\/workers\/(w-[a-z0-9]+)\/(revoke|forget|message|capacity|probe|settings)$/);
  if (wm && req.method === 'POST') {
    if (wm[2] === 'settings') { const b = await readBody(req); if (b.by === 'chief') return json(res, 403, { error: 'lending rules are the human\'s — ask them' }); version++; return json(res, 200, workers.setSettings(wm[1], { onlyOnPower: b.onlyOnPower })); }
    if (wm[2] === 'capacity') { const b = await readBody(req); version++; return json(res, 200, workers.setCapacity(wm[1], { pin: b.auto ? null : b.pin, by: b.by === 'chief' ? 'chief' : 'human', why: String(b.why || '').slice(0, 300) })); }
    if (wm[2] === 'probe') { const b = await readBody(req); version++; return json(res, 200, await workers.probe(wm[1], { factory: b.factory, steps: Array.isArray(b.steps) && b.steps.length ? b.steps.map(String).filter((x) => /^[a-z][a-z0-9-]{0,40}$/.test(x)).slice(0, 4) : undefined, max: Number(b.max) || 0, by: b.by === 'chief' ? 'chief' : 'human' })); }
    if (wm[2] === 'revoke') workers.revoke(wm[1]);
    if (wm[2] === 'forget') workers.forget(wm[1]);
    if (wm[2] === 'message') {
      const b = await readBody(req);
      const text = String(b.text || '').trim(); if (!text && b.kind !== 'diag') return json(res, 400, { error: 'empty' });
      const m = workers.post({ worker: wm[1], from: b.from === 'chief' ? 'chief' : 'human', text: text || 'run diagnostics', kind: ['chat', 'diag', 'update'].includes(b.kind) ? b.kind : 'chat' });
      version++; return json(res, 200, { ok: true, id: m.id });
    }
    version++; return json(res, 200, { ok: true });
  }
  if (p === '/api/workers/messages') return json(res, 200, { messages: workers.messages(url.searchParams.get('worker') || null, Number(url.searchParams.get('since')) || 0) });
  return json(res, 404, { error: 'not found' });
}
setInterval(() => host.tick(), 30_000).unref();

// 🎯 directive engine (every 60 s): measure progress on the boards, log it, wake the Chief for checks / stalls / the end
async function fetchStates() {
  const out = {};
  await Promise.all(load().projects.map(async (p) => {
    if (p.status !== 'stopped') try { const r = await fetch(`${apiUrl(p)}/api/state`, { signal: AbortSignal.timeout(5000) }); if (r.ok) out[p.slug] = await r.json(); } catch {}
  }));
  lastStates = { ...lastStates, ...out };
  return out;
}
const boardsOf = (states) => Object.fromEntries(Object.entries(states).map(([k, s]) => [k, s.board?.tasks || []]));
async function directiveTick() {
  const act = D.active();
  if (!act.length) { await fetchStates(); return; }
  const boards = boardsOf(await fetchStates());
  const now = Date.now();
  for (const d0 of act) {
    const p = D.progressOf(d0, boards);
    const wakes = [];
    D.mutate((db) => {
      const d = db.directives.find((x) => x.id === d0.id);
      if (!d || !['scoping', 'active'].includes(d.status)) return;
      const prev = d.progress || { done: 0, total: 0 };
      const newly = (p.doneIds || []).filter((x) => !(d.doneIds || []).includes(x));
      d.progress = { done: p.done, total: p.total, dropped: p.dropped, at: now };
      d.doneIds = p.doneIds || [];
      d.openCards = p.open.map((c) => ({ factory: c.factory, id: c.id, status: c.status, title: c.title ? String(c.title).slice(0, 90) : '' }));
      if (p.done !== prev.done || p.total !== prev.total) { d.lastProgressAt = now; if (prev.total) D.step(d.id, 'progress', `📈 ${p.done}/${p.total}${newly.length ? ` — done: ${newly.join(', ')}` : ''}${p.total !== prev.total ? ` (scope ${prev.total} → ${p.total})` : ''}`, 'hq'); }
      if (!d.lastProgressAt) d.lastProgressAt = d.createdAt;
      const pc = D.pace(d, d.progress, now);
      if (d.status === 'active' && p.total && p.done >= p.total) {
        d.status = 'achieved'; d.closedAt = now;
        D.step(d.id, 'result', `🏁 all ${p.total} done — ${Math.round((now - d.createdAt) / 60000)} min after the order`, 'hq');
        wakes.push({ label: `${d.id} achieved`, text: `DIRECTIVE ${d.id} IS ACHIEVED (${p.total}/${p.total}). Write the human a short closing summary (what was done, how long, what it cost, what you enforced) and log it: node hq/directives.mjs step ${d.id} result "…".` });
        return;
      }
      if (d.deadline && now > d.deadline && !d.overdueLogged) {
        d.overdueLogged = true;
        D.step(d.id, 'risk', `⏰ deadline passed at ${p.done}/${p.total}`, 'hq');
        wakes.push({ label: `${d.id} deadline passed`, text: `DIRECTIVE ${d.id} MISSED ITS DEADLINE at ${p.done}/${p.total}. Tell the human honestly why (numbers), what is left and the new realistic ETA; keep pushing unless the human cancels. Log it as a step.` });
      }
      const stallMin = (now - d.lastProgressAt) / 60000;
      const due = d.status === 'scoping' ? !d.lastCheckAt : now - (d.lastCheckAt || 0) >= (d.checkEveryMinutes || 20) * 60_000;
      const stalled = d.status === 'active' && stallMin >= 45 && pc.state === 'behind' && now - (d.stallWakeAt || 0) >= 30 * 60_000;
      if (due || stalled) {
        d.lastCheckAt = now; if (stalled) d.stallWakeAt = now;
        const why = d.status === 'scoping' ? 'new directive — define scope + plan' : stalled ? `stalled ${Math.round(stallMin)} min and behind pace` : 'scheduled check';
        D.step(d.id, 'check', `🔎 HQ wakes the Chief: ${why} (${p.done}/${p.total || '?'}${pc.expected != null ? `, expected ${pc.expected}` : ''})`, 'hq');
        wakes.push({ label: `${d.id} ${d.status === 'scoping' ? 'kickoff' : stalled ? 'stall' : 'check'}`, text: directiveOrder(d, pc, why) });
      }
    });
    for (const w of wakes) chief.prompt(w.text, { fromHuman: false, reason: 'directive', label: w.label, key: `dir:${d0.id}` });
  }
  version++;
}
function directiveOrder(d, pc, why) {
  const left = d.deadline ? `${Math.round((d.deadline - Date.now()) / 60000)} min left` : 'no deadline';
  return [
    `DIRECTIVE ${d.id} — ${why}. The human's words: "${d.text}"`,
    `State: ${d.status} · ${d.progress?.done || 0}/${d.progress?.total || '?'} done · ${left} · pace ${pc.state}${pc.expected != null ? ` (expected ${pc.expected} by now)` : ''}.`,
    d.status === 'scoping'
      ? `KICKOFF: 1) make it measurable: node hq/directives.mjs scope ${d.id} --factory <slug> --open | --cards … (or manual <done> <total> "<what>"); 2) write the plan: node hq/directives.mjs plan ${d.id} "…" (order, lanes, what you will enforce, risks); 3) set your priorities: node hq/directives.mjs priorities …; 4) push it down NOW: lactory tell <slug> janitor + foreman exactly what this means for them (it is also injected into every factory prompt automatically); 5) log each push: node hq/directives.mjs step ${d.id} enforce "…".`
      : `CHECK: per open card find what blocks it (lane, CI, lock, review, approval, host). Remove blockers (tell janitor/foreman, re-rank, unhold trains, hold optional work, cap background load). Log what you saw (step ${d.id} check "…") and every push (step ${d.id} enforce "…"). Ship throughput beats everything else while this directive runs: no measurement runs, no optional PERF/UX work that competes for the CI lock.`,
    'End with 3–6 lines for the human: progress, what you enforced, the main risk. No hourly report needed for a directive check.',
  ].join('\n');
}
setTimeout(() => directiveTick().catch(() => {}), 5000).unref();
setInterval(() => directiveTick().catch((e) => chiefEvent({ type: 'system', text: `⚠ directive tick: ${e.message}` })), 60_000).unref();

async function projectsWithState() {
  return Promise.all(load().projects.filter((p) => !p.archived).map(async (p) => { // archived = a saved old factory, only a backup: not on the HQ
    let s = null;
    try { const r = await fetch(`${apiUrl(p)}/api/state`, { signal: AbortSignal.timeout(3000) }); s = r.ok ? await r.json() : null; } catch {}
    const sum = summarize(s);
    return { slug: p.slug, title: p.title, kind: p.kind, consolePort: p.consolePort || null, appPort: p.appPort || null, url: p.url || null, liveUrl: p.liveUrl || null, status: p.status || null, light: light(sum), summary: sum,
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
  up.on('error', () => { if (!res.headersSent) json(res, 502, { error: `console of ${p.slug} is not answering — lactory start ${p.slug}` }); else res.end(); });
  req.pipe(up);
  res.on('close', () => up.destroy()); // req 'close' fires as soon as a GET body is read
}

/** Only whether a login exists; Claude Code owns and reads it. */
const claudeConnected = () => !!process.env.ANTHROPIC_API_KEY || !!process.env.CLAUDE_CODE_OAUTH_TOKEN || [path.join(process.env.HOME || '', '.claude/.credentials.json'), path.join(AF_HOME, 'claude-token')].some((f) => { try { return fs.statSync(f).size > 0; } catch { return false; } });

const creating = new Map(); // slug → { proc, log }
function startNew(req) {
  const slug = slugify(req.name);
  if (!SLUG.test(slug)) throw new Error('name: 3–32 characters, letters first');
  if (find(slug)?.status === 'running') throw new Error(`"${slug}" exists already`);
  if (creating.has(slug)) throw new Error(`"${slug}" is being created`);
  fs.mkdirSync(LOGS, { recursive: true });
  const log = path.join(LOGS, `new-${slug}.log`);
  const fd = fs.openSync(log, 'w');
  const reqFile = path.join(LOGS, `new-${slug}.json`); // for "Try again" after a page reload
  let saved = null; try { saved = JSON.parse(fs.readFileSync(reqFile, 'utf8')); } catch {}
  const { name, pitch, prodUrl, design } = retryRequest(slug, req, saved, find(slug));
  fs.writeFileSync(reqFile, JSON.stringify({ name, pitch, prodUrl, design }));
  const args = [path.join(HERE, '../bin/lactory'), 'new', name, ...(pitch ? ['--pitch', pitch] : []), ...(prodUrl ? ['--prod-url', prodUrl] : []), ...(design ? ['--design', design] : [])];
  const proc = spawn(process.execPath, args, { stdio: ['ignore', fd, fd], env: { ...process.env, FORCE_COLOR: '0' } });
  creating.set(slug, { proc, log });
  proc.on('close', (code) => { fs.appendFileSync(log, `\n[lactory new exited ${code}]\n`); creating.delete(slug); if (code === 0) fs.rmSync(reqFile, { force: true }); version++; });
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
    const front = readHqCfg().defaultFactory; // read per request: a moved factory needs no HQ restart
    const legacy = front && url.pathname !== '/' && !HQ_OWN_API.test(url.pathname) && !HQ_FILES.has(url.pathname);
    if (legacy && proxied(find(front))) return proxy(req, res, find(front), url.pathname + url.search, '');
    if (url.pathname.startsWith('/worker/')) return await workerApi(req, res, url);
    if (url.pathname.startsWith('/api/')) {
      if (req.method === 'POST' && req.headers['x-factory-ui'] !== '1') return json(res, 403, { error: 'missing ui header' });
      if (url.pathname.startsWith('/api/workers')) return await workersHqApi(req, res, url);
      if (url.pathname === '/api/projects') return json(res, 200, { projects: await projectsWithState(), creating: [...creating.keys()], version });
      if (url.pathname === '/api/chief') return json(res, 200, { ...chief.snapshot(), events: chiefEvents(Number(url.searchParams.get('limit')) || 150), version });
      if (url.pathname === '/api/chief/prompt' && req.method === 'POST') {
        const { text } = await readBody(req);
        if (!String(text || '').trim()) return json(res, 400, { error: 'empty' });
        const r = chief.prompt(String(text).slice(0, 8000));
        return json(res, 200, { ok: true, ...r });
      }
      if (url.pathname === '/api/chief/stop' && req.method === 'POST') { chief.stop(); return json(res, 200, { ok: true }); }
      if (url.pathname === '/api/chief/run' && req.method === 'POST') { chief.prompt('hourly', { fromHuman: false, key: 'hourly' }); return json(res, 200, { ok: true }); }
      if (url.pathname === '/api/chief/new-session' && req.method === 'POST') { chief.newSession(); return json(res, 200, { ok: true }); }
      if (url.pathname === '/api/limits') return json(res, 200, { plan: usageLimit(), line: limitLine(usageLimit(), true) });
      if (url.pathname === '/api/host') return json(res, 200, host.snapshot());
      if (url.pathname === '/api/directives' && req.method === 'GET') {
        const now = Date.now();
        let goals = {}; try { goals = JSON.parse(fs.readFileSync(path.join(AF_HOME, 'chief', 'goals.json'), 'utf8')); } catch {}
        return json(res, 200, {
          directives: D.all().slice().reverse().map((d) => ({ ...d, pace: D.pace(d, d.progress, now), steps: D.steps(d.id, 300) })),
          priorities: D.focus(), goals, now, version,
        });
      }
      if (url.pathname === '/api/directives' && req.method === 'POST') {
        const b = await readBody(req);
        const text = String(b.text || '').trim().slice(0, 2000);
        if (!text) return json(res, 400, { error: 'empty' });
        const hours = Number(b.hours) > 0 ? Math.min(24 * 14, Number(b.hours)) : null;
        const factories = Array.isArray(b.factories) && b.factories.length ? b.factories.map(String) : ['*'];
        const boards = boardsOf(await fetchStates());
        const d = D.create({ text, hours, factories, boards });
        D.step(d.id, 'system', `🧭 the human: "${text}"${d.deadline ? ` · deadline in ${Math.round((d.deadline - Date.now()) / 360_000) / 10} h` : ' · no deadline'}${d.scope ? ` · auto-scoped to ${d.scope.cards.length} open cards` : ' · the Chief scopes it'}`, 'human');
        chiefEvent({ type: 'directive', id: d.id, text: `🎯 New directive ${d.id}: ${text}` });
        await directiveTick();
        return json(res, 200, { ok: true, directive: D.get(d.id) });
      }
      const dm = url.pathname.match(/^\/api\/directives\/(D-\d+)\/(cancel|note|check)$/);
      if (dm && req.method === 'POST') {
        const b = await readBody(req);
        if (!D.get(dm[1])) return json(res, 404, { error: 'no such directive' });
        if (dm[2] === 'cancel') { D.mutate((db) => { const d = db.directives.find((x) => x.id === dm[1]); d.status = 'cancelled'; d.closedAt = Date.now(); }); D.step(dm[1], 'result', 'cancelled by the human', 'human'); }
        if (dm[2] === 'note') {
          const t = String(b.text || '').trim().slice(0, 2000); if (!t) return json(res, 400, { error: 'empty' });
          D.step(dm[1], 'note', t, 'human');
          chief.prompt(`About directive ${dm[1]}: ${t}`, { fromHuman: true });
        }
        if (dm[2] === 'check') { D.mutate((db) => { db.directives.find((x) => x.id === dm[1]).lastCheckAt = 0; }); await directiveTick(); }
        version++;
        return json(res, 200, { ok: true });
      }
      if (url.pathname === '/api/new' && req.method === 'POST') {
        const b = await readBody(req);
        return json(res, 200, startNew({ name: String(b.name || '').trim(), pitch: String(b.pitch || '').trim().slice(0, 2000), prodUrl: /^https?:\/\/[\w.-]+(:\d+)?\/?$/.test(b.prodUrl || '') ? b.prodUrl : '', design: savedDesign(String(b.design || '')) ? b.design : '' }));
      }
      if (url.pathname === '/api/setup') return json(res, 200, { designs: savedDesigns(), claude: claudeConnected(), login: `${path.resolve(HERE, '..')}/lactory login` });
      const sm = url.pathname.match(/^\/api\/factory\/([a-z0-9-]+)\/start$/);
      if (sm && req.method === 'POST') {
        if (!find(sm[1])) return json(res, 404, { error: 'no such factory' });
        return execFile(process.execPath, [path.join(HERE, '../bin/lactory'), 'start', sm[1]], { timeout: 180_000 }, (e, out, err) => (e ? json(res, 500, { error: String(err || e.message).trim().split('\n').pop() }) : json(res, 200, { ok: true })));
      }
      const lm = url.pathname.match(/^\/api\/new\/([a-z0-9-]+)\/log$/);
      if (lm) {
        const f = path.join(LOGS, `new-${lm[1]}.log`);
        if (!fs.existsSync(f)) return json(res, 404, { error: 'no log' });
        const t = fs.readFileSync(f, 'utf8');
        return json(res, 200, { running: creating.has(lm[1]), marks: t.match(/▶ \d+\/(?:9|10) .*/g) || [], text: t.slice(-20000) });
      }
      return json(res, 404, { error: 'not found' });
    }
    // static UI
    let f = path.join(PUBLIC, path.normalize(url.pathname).replace(/^\/+/, ''));
    if (!f.startsWith(PUBLIC)) return json(res, 404, { error: 'not found' });
    if (SHARED[url.pathname]) f = SHARED[url.pathname];
    else if (url.pathname === '/' || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUBLIC, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(f).pipe(res);
  } catch (e) {
    json(res, 400, { error: e.message });
  }
});
server.requestTimeout = 0;
server.listen(PORT, BINDS[0], () => console.log(`🏢 lactory HQ on http://${BINDS[0]}:${PORT}`));
for (const b of BINDS.slice(1)) {
  const extra = http.createServer((req, res) => server.emit('request', req, res));
  extra.requestTimeout = 0;
  extra.on('error', (e) => console.error(`HQ: cannot listen on ${b}:${PORT} — ${e.message}`));
  extra.listen(PORT, b, () => console.log(`🏢 … and on http://${b}:${PORT}`));
}
