// Static file resolution for the console (v2 lives in /v2/; / redirects there). Pure apart from fs reads → unit-tested in factory/test/static.test.mjs.
import fs from 'node:fs';
import path from 'node:path';

/**
 * Map a request path to what the server should do:
 * { file } (serve it) · { redirect } (302 for / → /v2/ via `temporary`, 301 for a directory without its trailing slash so relative imports resolve) · { notFound: true }.
 * A directory that has an index.html serves it (/v2/ → v2/index.html). Paths escaping `root` are not found.
 */
export function staticTarget(root, pathname, search = '') {
  if (pathname === '/' || pathname === '/index.html') return { redirect: `/v2/${search}`, temporary: true }; // 302: browsers cache 301s forever
  let file = path.join(root, path.normalize(pathname).replace(/^\/+/, ''));
  const inside = file === root || file.startsWith(root + path.sep);
  if (inside && fs.existsSync(file) && fs.statSync(file).isDirectory() && fs.existsSync(path.join(file, 'index.html'))) {
    if (!pathname.endsWith('/')) return { redirect: `/${path.relative(root, file).split(path.sep).join('/')}/${search}` };
    file = path.join(file, 'index.html');
  }
  if (!inside || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return { notFound: true };
  return { file };
}
