// 📎 Context space: the human drops files (screenshots, photos, PDFs, notes) from the chat composer;
// they land in <team tree>/factory/state/context/ (git-ignored) and the message carries the absolute path,
// so Product / foreman / UX can Read them (images included). GET /api/context lists the space.
import fs from 'node:fs';
import path from 'node:path';

export const MAX_UPLOAD = 25 * 1024 * 1024;
const EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'heic', 'pdf', 'txt', 'md', 'csv', 'json', 'svg', 'log']);

export const contextDir = (root) => path.join(root, 'factory/state/context');

export function safeName(raw) {
  const base = path.basename(String(raw || 'file')).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.\-]+/g, '-').replace(/^[.\-]+|-+$/g, '').slice(-80) || 'file';
  const ext = (base.match(/\.([a-z0-9]{1,5})$/i)?.[1] || '').toLowerCase();
  return EXT.has(ext) ? base : null;
}

const stamp = (d = new Date()) => d.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');

export function listContext(root, limit = 50) {
  const dir = contextDir(root);
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.map((n) => { const st = fs.statSync(path.join(dir, n)); return { name: n, path: path.join(dir, n), bytes: st.size, at: st.mtimeMs }; })
    .sort((a, b) => b.at - a.at).slice(0, limit);
}

// Caller has already run accessCheck + read-only check + x-factory-ui header check.
export async function contextRoute(req, res, url, { root, json }) {
  if (url.pathname === '/api/context' && req.method === 'GET') return json(res, 200, { files: listContext(root) }), true;
  if (url.pathname !== '/api/upload' || req.method !== 'POST') return false;
  if (req.headers['x-factory-ui'] !== '1') return json(res, 403, { error: 'missing ui header' }), true;
  const name = safeName(decodeURIComponent(String(req.headers['x-filename'] || '')));
  if (!name) return json(res, 415, { error: `file type not allowed (${[...EXT].join(', ')})` }), true;
  const len = Number(req.headers['content-length'] || 0);
  if (len > MAX_UPLOAD) return json(res, 413, { error: 'file too large (max 25 MB)' }), true;
  const chunks = []; let size = 0;
  try {
    await new Promise((resolve, reject) => {
      req.on('data', (c) => { size += c.length; if (size > MAX_UPLOAD) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
      req.on('end', resolve); req.on('error', reject);
    });
  } catch { if (!res.headersSent) json(res, 413, { error: 'file too large (max 25 MB)' }); return true; }
  if (!size) return json(res, 400, { error: 'empty file' }), true;
  const dir = contextDir(root);
  fs.mkdirSync(dir, { recursive: true });
  let file = path.join(dir, `${stamp()}-${name}`);
  for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${stamp()}-${i}-${name}`);
  fs.writeFileSync(file, Buffer.concat(chunks), { mode: 0o640 });
  return json(res, 200, { ok: true, path: file, name: path.basename(file), bytes: size }), true;
}

export const CONTEXT_NOTE = (root) => `📎 CONTEXT SPACE: files the human drops in the chat (screenshots, photos, floor plans, PDFs, notes) are saved in ${contextDir(root)}/ and the message names the absolute path (a "📎 …" line). Open them with the Read tool (it shows images). When the human mentions "the picture / the file I uploaded / the plan" without a path: ls -t ${contextDir(root)} | head and Read the newest match. When a card needs one, put its absolute path in the card spec ("Context: …") so the builders can Read it — never copy files into the repo unless the card needs the asset in the app.`;
