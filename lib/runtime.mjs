// 🐳 Factory runtime: every factory console (+ its foreman, product, janitor, UX … Claude Code sessions) runs in its own
// container af-<slug>, from the same lactory image as the HQ. The container drives the factory's dev stack, previews
// and ships through the host's Docker socket, so the factory's directories are mounted at the SAME path as on the host.
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AF_HOME } from './registry.mjs';

export const IMAGE = process.env.AF_IMAGE || 'lactory:latest';
export const REPO = process.env.AF_REPO || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const containerName = (slug) => `af-${slug}`;

/** Does lactory start/stop the app's own containers? Only for factories it scaffolded. A mini factory is a copy of a repo whose
 *  compose project may be the LIVE app: 2026-12-31 `lactory start foli-mini` replaced foli's production containers. Pure. */
export const ownsStack = (p) => p.kind === 'managed' && !p.mini && !(p.prodDirs || []).length;

/** What to run for a project: working dir, env, optional env file. Pure.
 *  managed (lactory new): PROJECT_HOME/{console,app,secrets}. adopted/linked with `run`: the entry's own run spec. */
export function consoleSpec(p, network = process.env.AF_NETWORK || 'host') {
  if (p.run) return { name: containerName(p.slug), cwd: p.run.cwd, env: { ...p.run.env }, envFile: p.run.envFile || null, port: p.consolePort };
  if (p.kind !== 'managed' || !p.home) throw new Error(`${p.slug} has no runtime (linked factories run on their own)`);
  return {
    name: containerName(p.slug),
    cwd: path.join(p.home, 'console'),
    env: {
      FACTORY_ROOT: path.join(p.home, 'app'),
      FACTORY_PROJECT_HOME: p.home,
      FACTORY_RUNNER: '1',
      FACTORY_PORT: String(p.consolePort),
      FACTORY_BIND: network === 'host' ? '127.0.0.1,172.17.0.1' : '127.0.0.1',
    },
    envFile: path.join(p.home, 'secrets/voice.env'),
    port: p.consolePort,
  };
}

/** `docker run` arguments for a console container. Pure (host facts are passed in). */
export function dockerRunArgs(spec, host) {
  const { uid, gid, dockerGid, home, repo = REPO, image = IMAGE, afHome = AF_HOME, tz = 'UTC', slug, network = 'host', local = false } = host;
  const env = {
    HOME: home,
    PATH: `${repo}/bin:${home}/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`,
    TZ: tz,
    AF_HOME: afHome,
    AF_REPO: repo,
    AF_IMAGE: image,
    AF_CONTAINER: spec.name,
    AF_UID: String(uid),
    AF_GID: String(gid),
    DOCKER_GID: String(dockerGid),
    AF_NETWORK: network,
    ...(local ? { AF_LOCAL: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*' } : {}),
    ...(spec.envFile ? { AF_ENV_FILE: spec.envFile } : {}),
    ...spec.env,
  };
  const inside = (d, root) => d === root || d.startsWith(root.replace(/\/$/, '') + '/');
  const mounts = [home, ...(inside(repo, home) ? [] : [repo])].flatMap((d) => ['-v', `${d}:${d}`]);
  return [
    'run', '-d', '--name', spec.name,
    '--label', 'lactory.role=console', '--label', `lactory.slug=${slug}`,
    '--restart', 'unless-stopped',
    '--network', network,
    '--user', `${uid}:${gid}`, '--group-add', String(dockerGid),
    '--log-opt', 'max-size=10m', '--log-opt', 'max-file=3',
    '--stop-timeout', '30',
    ...mounts,
    '-v', '/var/run/docker.sock:/var/run/docker.sock',
    '-v', '/etc/localtime:/etc/localtime:ro',
    '-w', spec.cwd,
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    image,
    'node', 'factory/server/server.mjs',
  ];
}

/** Host facts for dockerRunArgs: inside the HQ container they come from its env (./lactory up exported them). */
export function hostFacts(slug) {
  return {
    slug,
    uid: Number(process.env.AF_UID || process.getuid()),
    gid: Number(process.env.AF_GID || process.getgid()),
    dockerGid: Number(process.env.DOCKER_GID || 0) || dockerSocketGid(),
    home: process.env.HOME || os.homedir(),
    network: process.env.AF_NETWORK || 'host',
    local: !!process.env.AF_LOCAL,
    tz: process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  };
}

function dockerSocketGid() {
  try { return Number(execFileSync('stat', ['-c', '%g', '/var/run/docker.sock'], { encoding: 'utf8' }).trim()); } catch { return 0; }
}

const docker = (args, opts = {}) => spawnSync('docker', args, { encoding: 'utf8', ...opts });

/** running | exited | created | missing */
export function state(slug) {
  const r = docker(['inspect', '-f', '{{.State.Status}}', containerName(slug)]);
  return r.status === 0 ? r.stdout.trim() : 'missing';
}

export function startedAt(slug) {
  const r = docker(['inspect', '-f', '{{.State.StartedAt}}', containerName(slug)]);
  return r.status === 0 ? r.stdout.trim() : null;
}

/** Start (or create) the console container. Returns what happened. */
export function up(p) {
  const s = state(p.slug);
  if (s === 'running') return 'running';
  if (s !== 'missing') {
    const r = docker(['start', containerName(p.slug)]);
    if (r.status !== 0) throw new Error(r.stderr.trim());
    return 'started';
  }
  const r = docker(dockerRunArgs(consoleSpec(p), hostFacts(p.slug)));
  if (r.status !== 0) throw new Error(r.stderr.trim());
  return 'created';
}

export function down(p) {
  if (state(p.slug) !== 'running') return 'not running';
  const r = docker(['stop', '-t', '30', containerName(p.slug)]);
  if (r.status !== 0) throw new Error(r.stderr.trim());
  return 'stopped';
}

export function restart(p) {
  if (state(p.slug) === 'missing') return up(p);
  const r = docker(['restart', '-t', '30', containerName(p.slug)]);
  if (r.status !== 0) throw new Error(r.stderr.trim());
  return 'restarted';
}

/** Throw the container away and create it again (new image, new run spec). Running agents are interrupted. */
export function recreate(p) {
  docker(['rm', '-f', containerName(p.slug)]);
  return up(p);
}

/** Wait until the console answers /api/state (or time out). */
export async function waitHealthy(port, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/state`, { signal: AbortSignal.timeout(3000) }); if (r.ok) return true; } catch {}
    await new Promise((res) => setTimeout(res, 1000));
  }
  return false;
}
