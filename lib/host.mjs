// 🖥 Host monitor + CPU governor for the HQ. Every factory on this host shares its CPUs with whatever else runs there
// (2026-12-30: a factory's 3 lanes + a photo library's ML + a photo-sync backfill on 4 CPUs → load 35, swap 100 %, 0 ships 02–04 h, and no
// agent reacted). The HQ samples `docker stats` itself, shows it in the UI and caps BACKGROUND containers (listed in
// AF_HOME/chief/host.json) mechanically while factories work — `docker update --cpus`, reversible, no data touched.
// It also writes AF_HOME/host.json (pressure ok|high|critical) that every factory console reads: under pressure lanes hold
// optional work (PERF cards, UX rounds) instead of piling more CI onto a saturated box.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { AF_HOME } from './registry.mjs';

export const HOST_FILE = path.join(AF_HOME, 'host.json');
const CFG_FILE = path.join(AF_HOME, 'chief', 'host.json');
const LOG_FILE = path.join(AF_HOME, 'chief', 'host-actions.jsonl');
export const DEFAULT_CFG = {
  governor: true,
  // container → CPU cap while factories work or the host is overloaded (0 = release). Homelab jobs that can wait, e.g.
  // { "photo-sync": 0.5, "media-ml": 0.5 } — set yours in AF_HOME/chief/host.json (the Chief may edit it).
  background: {},
  high: 1.5,          // load1 per CPU ≥ this → pressure high
  critical: 3,        // load1 per CPU ≥ this (or swap ≥ 90 %) → critical
  releaseAfterMin: 20, // factories idle AND pressure ok this long → background containers get their CPUs back
};
export const cfg = () => { try { return { ...DEFAULT_CFG, ...JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')) }; } catch { return { ...DEFAULT_CFG }; } };

const run = (cmd, args, timeout = 20_000) => new Promise((resolve) => execFile(cmd, args, { timeout, maxBuffer: 4 << 20 }, (err, out) => resolve(err ? null : String(out))));

/** '93.22%' → 93.22 · '184.8MiB / 15.4GiB' → bytes used. Pure. */
export const pct = (s) => Number(String(s || '').replace('%', '')) || 0;
export function bytes(s) {
  const m = String(s || '').trim().match(/^([\d.]+)\s*([KMGT]?i?B)/i);
  if (!m) return 0;
  const k = { B: 1, KB: 1e3, KIB: 1024, MB: 1e6, MIB: 1024 ** 2, GB: 1e9, GIB: 1024 ** 3, TB: 1e12, TIB: 1024 ** 4 }[m[2].toUpperCase()] || 1;
  return Math.round(Number(m[1]) * k);
}

/** Which group a container belongs to, for the UI: factory machinery vs production vs homelab. Pure. */
export function groupOf(name, project, slugs = []) {
  if (/^af-/.test(name) || project === 'lactory' || project === 'agent-factory') return 'factory';
  for (const s of slugs) {
    if (project === `${s}-dev` || (project || '').startsWith(`${s}-pv-`) || name.startsWith(`${s}-pv-`) || name.startsWith(`${s}-dev-`)) return 'factory';
    if (project === s) return 'production';
  }
  if (!project) return 'other';
  return 'homelab';
}

/** Pressure from load + swap. Pure. */
export function pressure({ load1, cpus, swap, memAvail = 1, memTotal = 1 }, c = DEFAULT_CFG) {
  const per = load1 / Math.max(1, cpus);
  // swap counts only while RAM is short too: Linux leaves pages in swap long after the RAM is free again
  const ramFree = memAvail / Math.max(1, memTotal);
  if (per >= c.critical || (swap >= 0.9 && ramFree < 0.1)) return 'critical';
  if (per >= c.high || (swap >= 0.75 && ramFree < 0.2)) return 'high';
  return 'ok';
}

/** Disk use from a statfs result: gigabytes AND inodes. A disk can be "full" (ENOSPC) with plenty of GB left once its
 * inodes are gone (2027-01-01: 156 GB free, 25 M files in use, mostly Docker build layers → deploy, console and database died). Pure. */
export function diskUse({ blocks = 0, bavail = 0, files = 0, ffree = 0 } = {}, warnAt = 0.9) {
  const space = blocks ? 1 - bavail / blocks : 0;
  const inodes = files ? 1 - ffree / files : 0; // some filesystems (btrfs) report 0 inodes: nothing to run out of
  return { space, inodes, low: Math.max(space, inodes) >= warnAt };
}
export const diskText = (d) => `disk ${Math.round(d.space * 100)}% · inodes ${Math.round(d.inodes * 100)}%${d.low ? ' ⚠ NEARLY FULL' : ''}`;
const readDisk = () => { try { return diskUse(fs.statfsSync(AF_HOME)); } catch { return null; } };

/** Governor decision for one sample. Pure: returns [{ name, cpus, why }] changes to make. */
export function govern({ busy, level, current = {}, idleSince = 0, now = Date.now() }, c = DEFAULT_CFG) {
  const out = [];
  if (!c.governor) return out;
  for (const [name, cap] of Object.entries(c.background || {})) {
    if (!(name in current)) continue; // container not running here
    const has = current[name] || 0;
    const want = busy || level !== 'ok' ? Number(cap) : (idleSince && now - idleSince >= c.releaseAfterMin * 60_000 ? 0 : has);
    if (Math.abs(want - has) > 0.01) out.push({ name, cpus: want, why: want ? `${busy ? 'factories are working' : ''}${busy && level !== 'ok' ? ' · ' : ''}${level !== 'ok' ? `host pressure ${level}` : ''}` : `factories idle + host calm ${c.releaseAfterMin} min` });
  }
  return out;
}

function readHost() {
  const mi = Object.fromEntries(fs.readFileSync('/proc/meminfo', 'utf8').split('\n').map((l) => l.split(/:\s+/)).filter((x) => x[1]).map(([k, v]) => [k, parseInt(v, 10) * 1024]));
  const [load1, load5, load15] = os.loadavg();
  return { cpus: os.cpus().length, load1, load5, load15, memTotal: mi.MemTotal, memAvail: mi.MemAvailable, swap: mi.SwapTotal ? 1 - mi.SwapFree / mi.SwapTotal : 0 };
}

export function createHost({ slugs = () => [], busy = async () => false, log = () => {}, onDisk = () => {} } = {}) {
  const h = { diskAlarmAt: 0, sample: null, history: [], actions: [], idleSince: 0, sampling: false };
  try { h.actions = fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n').slice(-50).map((l) => JSON.parse(l)); } catch {}
  h.tick = async () => {
    if (h.sampling) return; h.sampling = true;
    try {
      const host = readHost();
      const disk = readDisk();
      if (disk?.low && Date.now() - h.diskAlarmAt > 6 * 3600_000) { h.diskAlarmAt = Date.now(); log(`⚠ ${diskText(disk)}`); onDisk(disk); }
      const [stats, ps] = await Promise.all([
        run('docker', ['stats', '--no-stream', '--format', '{{json .}}']),
        run('docker', ['ps', '--format', '{{.Names}}\t{{.Label "com.docker.compose.project"}}']),
      ]);
      const proj = Object.fromEntries(String(ps || '').trim().split('\n').filter(Boolean).map((l) => l.split('\t')));
      const sl = slugs();
      const containers = String(stats || '').trim().split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
        .map((s) => ({ name: s.Name, cpu: pct(s.CPUPerc), mem: bytes(String(s.MemUsage).split('/')[0]), project: proj[s.Name] || '', group: groupOf(s.Name, proj[s.Name] || '', sl) }))
        .sort((a, b) => b.cpu - a.cpu);
      const c = cfg();
      const caps = {};
      const bg = Object.keys(c.background || {}).filter((n) => containers.some((x) => x.name === n));
      if (bg.length) {
        const out = await run('docker', ['inspect', '--format', '{{.Name}} {{.HostConfig.NanoCpus}}', ...bg]);
        for (const l of String(out || '').trim().split('\n')) { const [n, v] = l.trim().replace(/^\//, '').split(' '); if (n) caps[n] = Number(v) / 1e9 || 0; }
      }
      for (const x of containers) if (x.name in caps) { x.background = true; x.cap = caps[x.name]; }
      const level = pressure(host, c);
      const groups = {};
      for (const x of containers) groups[x.group] = Math.round(((groups[x.group] || 0) + x.cpu) * 10) / 10;
      const isBusy = await busy();
      if (isBusy || level !== 'ok') h.idleSince = 0; else if (!h.idleSince) h.idleSince = Date.now();
      for (const a of govern({ busy: isBusy, level, current: caps, idleSince: h.idleSince }, c)) {
        const ok = await run('docker', ['update', '--cpus', String(a.cpus), a.name]);
        const act = { ts: Date.now(), name: a.name, cpus: a.cpus, why: a.why, ok: ok !== null, load1: Math.round(host.load1 * 10) / 10 };
        h.actions.push(act); h.actions = h.actions.slice(-50);
        try { fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true }); fs.appendFileSync(LOG_FILE, JSON.stringify(act) + '\n'); } catch {}
        if (act.ok) caps[a.name] = a.cpus;
        const x = containers.find((y) => y.name === a.name); if (x) x.cap = caps[a.name];
        log(`🖥 ${a.cpus ? `capped ${a.name} to ${a.cpus} CPU` : `gave ${a.name} its CPUs back`} — ${a.why} (load ${act.load1} on ${host.cpus} CPUs)${act.ok ? '' : ' ✖ docker update failed'}`);
      }
      h.sample = { ts: Date.now(), ...host, disk, level, busy: isBusy, containers, groups, governor: c.governor, background: c.background, throttled: Object.entries(caps).filter(([, v]) => v > 0).map(([n, v]) => ({ name: n, cpus: v })) };
      h.history.push({ ts: h.sample.ts, load1: Math.round(host.load1 * 10) / 10, swap: Math.round(host.swap * 100), groups });
      h.history = h.history.slice(-120); // 1 h at 30 s
      try { fs.writeFileSync(HOST_FILE, JSON.stringify({ ts: h.sample.ts, cpus: host.cpus, load1: host.load1, load5: host.load5, swap: host.swap, disk, pressure: level, throttled: h.sample.throttled }) + '\n'); } catch {}
    } catch (e) {
      log(`⚠ host sample failed: ${e.message}`);
    } finally { h.sampling = false; }
  };
  h.snapshot = () => ({ ...(h.sample || {}), history: h.history, actions: h.actions.slice(-20) });
  return h;
}

/** For factory consoles: the HQ's current host pressure (null when the HQ is not writing it). */
export function readPressure(file = HOST_FILE, now = Date.now()) {
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return now - j.ts < 5 * 60_000 ? j : null; } catch { return null; }
}
