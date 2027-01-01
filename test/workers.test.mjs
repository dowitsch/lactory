// node --test test/workers.test.mjs — remote workers: leases, hand-back, scheduling, diagnosis (pure) + the HQ store end to end
// in-process (pair → submit → long poll → job events → verdict), with a throwaway AF_HOME.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.AF_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'af-workers-test-'));
const L = await import('../lib/workers-logic.mjs');
const { createWorkers, sanitizeInfo } = await import('../lib/workers.mjs');
const WL = await import('../worker/lib.mjs');
const { route } = await import('../hq/public/hq-logic.js');

const NOW = 1_800_000_000_000;
const w = (id, o = {}) => ({ id, name: id, lastSeen: NOW - 1000, info: { cpus: 8, load1: 1, slots: 1, lend: { ci: true }, ...o.info }, ...o, info: { cpus: 8, load1: 1, slots: 1, lend: { ci: true }, ...(o.info || {}) } });
const job = (id, o = {}) => ({ id, factory: 'shop', tree: 'lane-a', step: 'test', status: 'queued', submittedAt: NOW - 1000, queuedAt: NOW - 1000, submitterSeen: NOW - 1000, attempts: 0, ...o });

test('online: heartbeat within 35 s, revoked never', () => {
  assert.equal(L.online(w('a'), NOW), true);
  assert.equal(L.online(w('a', { lastSeen: NOW - 40_000 }), NOW), false);
  assert.equal(L.online(w('a', { revoked: NOW }), NOW), false);
});

test('unavailableReason: offline, paused, not lending, blocked by its own policy, slots full', () => {
  assert.equal(L.unavailableReason(w('a'), [], NOW), '');
  assert.equal(L.unavailableReason(w('a', { lastSeen: 0 }), [], NOW), 'offline');
  assert.equal(L.unavailableReason(w('a', { info: { paused: true } }), [], NOW), 'paused on the worker');
  assert.equal(L.unavailableReason(w('a', { info: { lend: { ci: false } } }), [], NOW), 'not lending CPU');
  assert.match(L.unavailableReason(w('a', { info: { blocked: 'on battery' } }), [], NOW), /battery/);
  assert.equal(L.unavailableReason(w('a'), [job('j', { status: 'running', workerId: 'a' })], NOW), 'all slots busy');
  assert.equal(L.unavailableReason(w('a', { info: { slots: 2 } }), [job('j', { status: 'running', workerId: 'a' })], NOW), '');
});

test('pick: prefers free, many-core, warm, healthy workers; never one the job was already lost on', () => {
  const big = w('big', { info: { cpus: 12, load1: 0 } }); const small = w('small', { info: { cpus: 4, load1: 0 } });
  assert.equal(L.pick(job('j'), [small, big], [], [], NOW).id, 'big');
  assert.equal(L.pick(job('j', { tried: ['big'] }), [small, big], [], [], NOW).id, 'small');
  assert.equal(L.pick(job('j', { tried: ['big', 'small'] }), [small, big], [], [], NOW), null);
  const busyBig = w('big', { info: { cpus: 12, load1: 12 } });
  const warmSmall = w('small', { info: { cpus: 10, load1: 0 }, warm: ['shop/lane-a'] });
  assert.equal(L.pick(job('j'), [busyBig, warmSmall], [], [], NOW).id, 'small');
  const sick = [1, 2, 3].map((i) => ({ workerId: 'big', status: 'infra', endedAt: NOW - i * 1000 }));
  assert.equal(L.pick(job('j'), [w('big', { info: { cpus: 12, load1: 0 } }), w('small', { info: { cpus: 6, load1: 0 } })], [], sick, NOW).id, 'small');
});

test('sweep: an expired lease or vanished worker hands the job to another worker, else back to the factory', () => {
  const a = w('a', { lastSeen: NOW - 60_000 }); const b = w('b');
  const running = job('j', { status: 'running', workerId: 'a', leaseUntil: NOW + 10_000, attempts: 1 });
  let out = L.sweep([running], [a, b], [], NOW);
  assert.equal(out[0].set.status, 'queued'); assert.deepEqual(out[0].set.tried, ['a']); assert.match(out[0].event, /offline.*requeued/);
  out = L.sweep([running], [a], [], NOW);
  assert.equal(out[0].set.status, 'lost'); assert.match(out[0].event, /handed back/);
  out = L.sweep([{ ...running, attempts: 2 }], [a, b], [], NOW); // second loss → never a third worker
  assert.equal(out[0].set.status, 'lost');
  out = L.sweep([job('j', { status: 'running', workerId: 'b', leaseUntil: NOW - 1 , attempts: 1 })], [b], [], NOW);
  assert.match(out[0].event, /lease expired/);
});

test('sweep: queued too long → nowork; factory stopped asking → cancelled; healthy lease untouched', () => {
  assert.equal(L.sweep([job('j', { queuedAt: NOW - 25_000 })], [], [], NOW)[0].set.status, 'nowork');
  assert.equal(L.sweep([job('j', { submitterSeen: NOW - 100_000 })], [], [], NOW)[0].set.status, 'cancelled');
  assert.deepEqual(L.sweep([job('j', { status: 'running', workerId: 'a', leaseUntil: NOW + 20_000 })], [w('a')], [], NOW), []);
});

test('verdict: only passed/failed are answers from a worker; everything else = run it here, never wait', () => {
  assert.equal(L.verdict('passed'), 'pass'); assert.equal(L.verdict('failed'), 'fail');
  for (const s of ['queued', 'leased', 'running']) assert.equal(L.verdict(s), 'wait');
  for (const s of ['lost', 'nowork', 'infra', 'cancelled', 'whatever']) assert.equal(L.verdict(s), 'local');
});

test('classify: setup phases and docker trouble are infra (retry elsewhere), a red step is a real failure', () => {
  assert.equal(L.classify({ phase: 'deps', exitCode: 2 }), 'infra');
  assert.equal(L.classify({ phase: 'run', exitCode: 0 }), 'passed');
  assert.equal(L.classify({ phase: 'run', exitCode: 2, tail: 'FAILED Tests\\Feature\\X' }), 'failed');
  assert.equal(L.classify({ phase: 'run', exitCode: 2, tail: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock' }), 'infra');
  assert.equal(L.classify({ phase: 'run', exitCode: 137 }), 'infra');
});

test('diagnose: infra streaks, vanished-with-jobs, version skew, slow vs host, docker down', () => {
  const a = w('a', { info: { version: 'aaa', docker: { ok: true } } });
  const hist = [
    { workerId: 'a', status: 'infra', phase: 'deps', error: 'composer failed', endedAt: NOW - 1000 },
    { workerId: 'a', status: 'infra', phase: 'deps', error: 'composer failed', endedAt: NOW - 2000 },
    ...[1, 2, 3].map((i) => ({ workerId: 'a', factory: 'shop', step: 'test', status: 'passed', startedAt: NOW - i * 10_000 - 200_000, endedAt: NOW - i * 10_000 })),
  ];
  const iss = L.diagnose({ workers: [a], history: hist, hqVersion: 'bbb', local: { 'shop/test': 60 }, now: NOW });
  const kinds = iss.map((i) => i.kind);
  assert.ok(kinds.includes('infra')); assert.ok(kinds.includes('version')); assert.ok(kinds.includes('slow-test'));
  assert.equal(iss[0].severity, 'bad'); // sorted: bad first
  const down = L.diagnose({ workers: [w('a', { info: { docker: { ok: false, error: 'daemon not running' } } })], history: [], now: NOW });
  assert.equal(down[0].kind, 'docker');
  const gone = L.diagnose({ workers: [w('a', { lastSeen: NOW - 120_000 })], history: [{ id: 'j', workerId: 'a', status: 'lost', lostOn: ['a'], endedAt: NOW - 60_000 }], now: NOW });
  assert.equal(gone[0].kind, 'vanished');
});

test('normalizeSpec: rejects garbage, keeps a clean job', () => {
  const ok = { factory: 'shop', tree: 'lane-a', step: 'test', ref: 'refs/af-jobs/abc123', sha: 'a'.repeat(40), prepare: [{ name: 'deps', target: 'worker-deps', keyFiles: ['composer.lock', '../etc/passwd'] }], env: { FOO: 'bar', 'bad key': 'x' } };
  const s = L.normalizeSpec(ok);
  assert.deepEqual(s.prepare[0].keyFiles, ['composer.lock']); assert.deepEqual(s.env, { FOO: 'bar' });
  assert.throws(() => L.normalizeSpec({ ...ok, step: 'test; rm -rf /' }));
  assert.throws(() => L.normalizeSpec({ ...ok, ref: 'refs/heads/main' }));
  assert.throws(() => L.normalizeSpec({ ...ok, sha: 'HEAD' }));
});

test('worker lib: policy, power parsing, HQ URL with credentials, headers, workdirs', () => {
  assert.equal(WL.blockedReason({ power: 'battery', policy: { onlyOnPower: true } }), 'on battery (only lends while plugged in)');
  assert.equal(WL.blockedReason({ power: 'battery', policy: { onlyOnPower: false } }), '');
  assert.match(WL.blockedReason({ userIdleMin: 1, policy: { onlyWhenIdle: true } }), /in use/);
  assert.match(WL.blockedReason({ docker: { ok: false, error: 'x' } }), /Docker/);
  assert.equal(WL.parsePmset("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t100%; charged"), 'ac');
  assert.equal(WL.parsePmset("Now drawing from 'Battery Power'"), 'battery');
  assert.equal(Math.round(WL.parseIoregIdle('"HIDIdleTime" = 600000000000')), 10);
  assert.equal(WL.linuxPower([{ type: 'Battery' }, { type: 'Mains', online: '0' }]), 'battery');
  assert.equal(WL.linuxPower([{ type: 'Mains', online: '1' }, { type: 'Battery' }]), 'ac');
  assert.equal(WL.linuxPower([]), 'ac');
  const h = WL.parseHq('https://me:p%40ss@factory.example.com/');
  assert.equal(h.base, 'https://factory.example.com'); assert.equal(Buffer.from(h.auth.split(' ')[1], 'base64').toString(), 'me:p@ss');
  assert.ok(WL.parseHq('http://factory.example.com').warning); assert.equal(WL.parseHq('http://192.168.1.5:4300').warning, null);
  assert.deepEqual(WL.parseHeaders('CF-Access-Client-Id: abc\nHost: evil\nnonsense'), { 'CF-Access-Client-Id': 'abc' });
  assert.equal(WL.workdirName({ factory: 'shop', tree: 'lane-a' }, new Set(['shop/lane-a'])), 'shop/lane-a~1');
});

test('sanitizeInfo: bounded, typed', () => {
  const i = sanitizeInfo({ cpus: '12', slots: 99, hostname: 'x'.repeat(500), evil: { a: 1 }, lend: { ci: false } });
  assert.equal(i.cpus, 12); assert.equal(i.slots, 16); assert.equal(i.hostname.length, 60); assert.equal(i.evil, undefined); assert.equal(i.lend.ci, false);
});

test('route: #/workers', () => { assert.deepEqual(route('#/workers'), { view: 'workers', slug: null }); });

test('HQ store end to end: pair → submit → long poll → events → passed; vanished worker → lost; release → requeue', async () => {
  const msgs = [];
  const W = createWorkers({ repo: process.cwd(), inbox: (l) => msgs.push(l) });
  assert.throws(() => W.pairUse('afp_nope_nope_nope_nope_nope'), /unknown or expired/);
  const { code } = W.pairNew('Mac');
  const { token, workerId } = W.pairUse(code, { cpus: 10, os: 'darwin', arch: 'arm64' });
  assert.throws(() => W.pairUse(code), /unknown or expired/); // one-time
  const mac = W.auth(token); assert.equal(mac.id, workerId); assert.equal(mac.name, 'Mac');
  assert.equal(W.auth('afw_wrongwrongwrongwrongwrong'), null);
  W.heartbeat(mac, { info: { cpus: 10, slots: 1 } });
  const spec = { factory: 'shop', tree: 'lane-a', step: 'test', ref: 'refs/af-jobs/job1abc', sha: 'b'.repeat(40) };
  const polled = W.next(mac, 2000);
  W.submit(spec);
  const got = await polled;
  assert.equal(got.id, 'job1abc'); assert.equal(got.git, '/worker/git/shop.git');
  assert.equal(W.status('job1abc').verdict, 'wait');
  W.jobEvent(mac, 'job1abc', { type: 'phase', phase: 'run' });
  W.jobEvent(mac, 'job1abc', { type: 'log', text: 'Tests: 12 passed\n' });
  W.jobEvent(mac, 'job1abc', { type: 'done', exitCode: 0 });
  const s = W.status('job1abc');
  assert.equal(s.verdict, 'pass'); assert.match(s.log, /12 passed/);
  assert.deepEqual(W.jobEvent(mac, 'job1abc', { type: 'log', text: 'late' }), { cancel: true }); // finished: a late event is refused

  // the worker gives a job back (paused / unplugged): no other worker → the factory gets it back at once
  const p2 = W.next(mac, 2000); W.submit({ ...spec, ref: 'refs/af-jobs/job2abc' }); await p2;
  W.jobEvent(mac, 'job2abc', { type: 'release', reason: 'on battery' });
  assert.equal(W.status('job2abc').verdict, 'local');

  // the worker vanishes mid-job: lease runs out → lost → local
  const p3 = W.next(mac, 2000); W.submit({ ...spec, ref: 'refs/af-jobs/job3abc' }); await p3;
  const j3 = W.jobs.find((j) => j.id === 'job3abc');
  j3.leaseUntil = Date.now() - 1; mac.lastSeen = Date.now() - 60_000;
  W.tick();
  assert.equal(W.status('job3abc').status, 'lost'); assert.equal(W.status('job3abc').verdict, 'local');

  // messages: worker → HQ lands in the Chief's inbox
  W.post({ worker: mac.id, from: 'worker-agent', text: 'docker was out of disk; pruned build cache' });
  assert.match(msgs.at(-1).text, /pruned/); assert.equal(msgs.at(-1).project, 'workers');
  assert.ok(W.snapshot().workers[0].day.jobs >= 3);
});

// ---------- 📈 capacity loop (pure) ----------
const { slotsOf, capacityStep, probeVerdict, offload } = L;
const W8 = (cap = {}, info = {}) => ({ id: 'w-a', info: { slotsMode: 'auto', maxSlots: 6, cpus: 12, slots: 1, ...info }, cap });
const smp = (now, n, o = {}) => Array.from({ length: n }, (_, k) => ({ ts: now - k * 10_000, load1: 3, memFreePct: 50, holding: 1, ...o }));
const jb = (now, k, o = {}) => ({ id: `j${k}`, workerId: 'w-a', step: 'test', status: 'passed', endedAt: now - 1000, concurrent: 1, phases: { run: 60_000 }, ...o });

test('slotsOf: fixed mode = what the human set; auto = probe > pin > tuned, capped by the ceiling', () => {
  assert.equal(slotsOf({ info: { slots: 3 } }), 3);
  assert.equal(slotsOf(W8({ slots: 2 })), 2);
  assert.equal(slotsOf(W8({ slots: 2, pin: 4 })), 4);
  assert.equal(slotsOf(W8({ slots: 2, pin: 4, probeSlots: 5 })), 5);
  assert.equal(slotsOf(W8({ slots: 9 })), 6, 'never past the ceiling');
  assert.equal(slotsOf(W8({})), 1);
});

test('capacityStep: ramps up when busy with headroom, holds after a change, backs off at once on trouble', () => {
  const now = 10 * 3600_000;
  const w = W8({ slots: 1, mode: 'ramping', changedAt: now - 6 * 60_000 });
  const up = capacityStep({ w, samples: smp(now, 30), history: [jb(now, 1), jb(now, 2)], now });
  assert.equal(up.slots, 2); assert.equal(up.mode, 'ramping');
  assert.equal(capacityStep({ w: W8({ slots: 1, changedAt: now - 60_000 }), samples: smp(now, 30), history: [jb(now, 1), jb(now, 2)], now }), null, 'hold time');
  assert.equal(capacityStep({ w, samples: smp(now, 30, { holding: 0 }), history: [jb(now, 1), jb(now, 2)], now }), null, 'idle → no ramp');
  assert.equal(capacityStep({ w, samples: smp(now, 30), history: [jb(now, 1)], now }), null, 'too few jobs at this level');
  const hot = capacityStep({ w: W8({ slots: 3, changedAt: now - 60_000 }), samples: smp(now, 30, { load1: 20 }), history: [], now });
  assert.equal(hot.slots, 2); assert.match(hot.why, /load/);
  const oom = capacityStep({ w: W8({ slots: 3, changedAt: now - 60_000 }), samples: smp(now, 30, { memFreePct: 5 }), history: [], now });
  assert.equal(oom.slots, 2); assert.match(oom.why, /memory/);
  assert.equal(capacityStep({ w: W8({ slots: 2, changedAt: now - 60_000 }), samples: smp(now, 30), history: [jb(now, 1, { status: 'infra' })], now }).slots, 1);
  assert.notEqual(capacityStep({ w: W8({ slots: 2, changedAt: now - 6 * 60_000 }), samples: smp(now, 30), history: [jb(now, 1, { status: 'lost', error: 'released: worker stopped' })], now })?.mode, 'backoff', 'a graceful hand-back is no trouble');
  assert.equal(capacityStep({ w: W8({ slots: 2, pin: 2 }), samples: smp(now, 30, { load1: 50 }), history: [], now }), null, 'pinned → hands off');
  assert.equal(capacityStep({ w: { id: 'w-a', info: { slotsMode: 'fixed', slots: 2 }, cap: {} }, samples: [], history: [], now }), null, 'fixed → hands off');
});

test('capacityStep: finds the knee (p50 ≥ 1.5× the level below) and does not ramp past it for 2 h', () => {
  const now = 10 * 3600_000;
  const hist = [jb(now, 1), jb(now, 2), jb(now, 3, { concurrent: 3, phases: { run: 100_000 } }), jb(now, 4, { concurrent: 3, phases: { run: 110_000 } })];
  const k = capacityStep({ w: W8({ slots: 3, changedAt: now - 20 * 60_000 }), samples: smp(now, 30, { holding: 3 }), history: hist, now });
  assert.equal(k.slots, 2); assert.equal(k.knee, 3); assert.equal(k.mode, 'stable');
  const after = W8({ slots: 2, mode: 'stable', knee: 3, kneeAt: now - 3600_000, changedAt: now - 10 * 60_000 });
  const h2 = [jb(now, 5, { concurrent: 2 }), jb(now, 6, { concurrent: 2 })];
  assert.equal(capacityStep({ w: after, samples: smp(now, 30, { holding: 2 }), history: h2, now }), null);
  assert.equal(capacityStep({ w: { ...after, cap: { ...after.cap, kneeAt: now - 3 * 3600_000 } }, samples: smp(now, 30, { holding: 2 }), history: h2, now })?.slots, 3, 'knee forgotten after 2 h → try again');
});

test('probeVerdict: highest level that still adds throughput without slowdown, overload or failures', () => {
  const Lv = (k, s, o = {}) => ({ k, runMs: Array(k).fill(s * 1000), maxLoad: 0.4, minMem: 60, failed: 0, ...o });
  assert.equal(probeVerdict([Lv(1, 60), Lv(2, 62), Lv(3, 66), Lv(4, 110)]).recommended, 3, '4 at once: p50 1.8× → stop');
  assert.equal(probeVerdict([Lv(1, 60), Lv(2, 62), Lv(3, 64, { maxLoad: 1.9 })]).recommended, 2);
  assert.equal(probeVerdict([Lv(1, 14), Lv(2, 22), Lv(3, 30, { testFailed: 3 })]).recommended, 2, 'tests that pass alone but fail 3 at once → stop at 2');
  assert.equal(probeVerdict([Lv(1, 14, { testFailed: 1 }), Lv(2, 15, { testFailed: 1 })]).recommended, 2, 'already red alone → not a concurrency signal');
  assert.equal(probeVerdict([Lv(1, 60), Lv(2, 62, { failed: 1 })]).recommended, 1);
  assert.equal(probeVerdict([Lv(1, 60), Lv(2, 62), Lv(3, 80)]).levels.at(-1).stop, null, '3× at 1.33× still adds 16 % throughput');
  const flat = probeVerdict([Lv(1, 60), Lv(2, 115)]);
  assert.equal(flat.recommended, 1); assert.ok(flat.levels[1].stop);
  assert.equal(probeVerdict([]).recommended, 1);
});

test('offload: remote share per factory and why steps ran locally; probes do not count', () => {
  const now = Date.now();
  const o = offload([{ factory: 'foli', status: 'passed', endedAt: now }, { factory: 'foli', status: 'failed', endedAt: now }, { factory: 'foli', status: 'infra', endedAt: now }, { factory: 'foli', status: 'passed', endedAt: now, probe: 'pr-1' }],
    [{ ts: now, factory: 'foli', reason: 'no-worker' }, { ts: now - 2 * 86400_000, factory: 'foli', reason: 'old' }], now);
  assert.deepEqual(o.foli, { remote: 2, local: 1, reasons: { 'no-worker': 1 }, share: 67 });
});

test('lending rule from the HQ UI: sent with the heartbeat until the worker reports it applied', () => {
  const W = createWorkers({ repo: process.cwd(), inbox: () => {} });
  const { token } = W.pairUse(W.pairNew('Lap').code, { cpus: 8 });
  const lap = W.auth(token);
  W.heartbeat(lap, { info: { cpus: 8, policy: { onlyOnPower: true } } });
  assert.throws(() => W.setSettings(lap.id, {}), /nothing/);
  W.setSettings(lap.id, { onlyOnPower: false });
  assert.deepEqual(W.heartbeat(lap, { info: { cpus: 8, policy: { onlyOnPower: true } } }).settings.policy, { onlyOnPower: false }, 'not applied yet → sent again');
  assert.equal(W.heartbeat(lap, { info: { cpus: 8, policy: { onlyOnPower: false } } }).settings, null, 'applied → cleared');
  assert.equal(W.snapshot().workers.find((w) => w.id === lap.id).wantSettings, null);
});

test('probeVerdictSteps: each step judged on its own; the slowest-to-scale step decides', () => {
  const { probeVerdictSteps, effCpus } = L;
  const Lv = (step, k, s) => ({ step, k, runMs: Array(k).fill(s * 1000), maxLoad: 0.4, minMem: 60, failed: 0 });
  const v = probeVerdictSteps([Lv('types', 1, 6), Lv('js', 1, 16), Lv('types', 2, 6.5), Lv('js', 2, 17), Lv('types', 3, 7), Lv('js', 3, 30)]);
  assert.equal(v.recommended, 2, 'js at 3 at once: 30 s vs 16 s alone → stop at 2 although types still scales');
  assert.equal(v.levels.find((l) => l.step === 'js' && l.k === 3).stop !== null, true);
  assert.equal(probeVerdictSteps([]).recommended, 1);
  assert.equal(effCpus({ cpus: 12, docker: { cpus: 6 } }), 6, 'Docker Desktop VM limit');
  assert.equal(effCpus({ cpus: 8 }), 8);
});

test('probeVerdict: slower than alone is fine while still clearly faster than the host', () => {
  const Lv = (k, s) => ({ k, runMs: Array(k).fill(s * 1000), maxLoad: 0.5, minMem: 40, failed: 0 });
  assert.equal(probeVerdict([Lv(1, 13), Lv(2, 22.5)]).recommended, 1, 'no host time → 1.7× alone stops');
  assert.equal(probeVerdict([Lv(1, 13), Lv(2, 22.5)], 82_000).recommended, 2, 'host 82 s → 22.5 s is still a win');
  assert.equal(probeVerdict([Lv(1, 13), Lv(2, 22.5), Lv(3, 70)], 82_000).recommended, 2, '70 s ≈ the host → stop');
});

test('classify: AF-DECLINE from the step on the worker = "not on this machine" (nowork, no blame)', () => {
  assert.equal(L.classify({ phase: 'run', exitCode: 2, tail: 'checking…\nAF-DECLINE: preview not reachable\nmake: *** [e2e] Error 1' }), 'nowork');
  assert.equal(L.classify({ phase: 'run', exitCode: 2, tail: 'AF-DECLINEX' }), 'failed');
  assert.equal(L.verdict('nowork'), 'local');
});

test('capacityStep: no knee while the slower jobs are still clearly faster than the host', () => {
  const { capacityStep: step } = L; const now = 10 * 3600_000;
  const j = (k, c, s) => ({ id: `h${k}`, workerId: 'w-a', factory: 'foli', step: 'types-php', status: 'passed', endedAt: now - 1000, concurrent: c, phases: { run: s * 1000 } });
  const w = { id: 'w-a', info: { slotsMode: 'auto', maxSlots: 6, cpus: 12 }, cap: { slots: 2, changedAt: now - 20 * 60_000 } };
  const hist = [j(1, 1, 30), j(2, 1, 30), j(3, 2, 60), j(4, 2, 60)];
  const smp = Array.from({ length: 30 }, (_, k) => ({ ts: now - k * 10_000, load1: 3, memFreePct: 50, holding: 0 }));
  assert.equal(step({ w, samples: smp, history: hist, now })?.knee, 2, 'no host time → knee');
  assert.equal(step({ w, samples: smp, history: hist, now, baseline: { 'foli/types-php': 105 } })?.knee, undefined, '60 s < 0.7 × 105 s on the host → keep 2');
  const short = [j(1, 1, 7), j(2, 1, 7), j(3, 2, 13), j(4, 2, 13)];
  assert.equal(step({ w, samples: smp, history: short, now })?.knee, undefined, 'a 7 s step is start-up noise → no knee');
});

test('config.json refuse: a refused step is rejected at submit (→ the factory runs it locally), other steps and factories pass', async () => {
  const { FILES } = await import('../lib/workers.mjs');
  const W = createWorkers({ repo: process.cwd() });
  const spec = (factory, step, n) => ({ factory, tree: 'lane-b', step, ref: `refs/af-jobs/refuse${n}`, sha: 'a'.repeat(40) });
  fs.mkdirSync(path.dirname(FILES.cfg), { recursive: true });
  fs.writeFileSync(FILES.cfg, JSON.stringify({ refuse: { shop: ['test'] } }));
  try {
    assert.throws(() => W.submit(spec('shop', 'test', 1)), /refused by the Chief/);
    assert.equal(W.submit(spec('shop', 'test-js', 2)).status, 'queued');
    assert.equal(W.submit(spec('other', 'test', 3)).status, 'queued');
  } finally { fs.unlinkSync(FILES.cfg); for (const n of [2, 3]) W.cancel(`refuse${n}`); }
});

test('takeHqCode: follows a rewritten HQ history only when the checkout holds nothing but HQ code', async () => {
  const { execFileSync } = await import('node:child_process');
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'af-take-'));
  const g = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const git = (dir) => async (...a) => { try { return { ok: true, out: g(dir, ...a), err: '' }; } catch (e) { return { ok: false, out: '', err: String(e.stderr || e) }; } };
  const commit = (dir, text) => { fs.writeFileSync(path.join(dir, 'f'), text); g(dir, 'add', 'f'); g(dir, 'commit', '-qm', text); return g(dir, 'rev-parse', 'HEAD'); };
  const hq = path.join(top, 'hq'); const w = path.join(top, 'w');
  try {
    fs.mkdirSync(hq); g(hq, 'init', '-q', '-b', 'main'); commit(hq, 'base'); const old = commit(hq, 'old');
    execFileSync('git', ['clone', '-q', hq, w]);
    g(hq, 'reset', '-q', '--hard', 'HEAD~1'); const fresh = commit(hq, 'rewritten');
    g(w, 'fetch', '-q', hq, 'main');
    assert.equal((await WL.takeHqCode(git(w), '')).ok, false, 'unknown origin: stay');
    assert.equal(g(w, 'rev-parse', 'HEAD'), old);
    assert.deepEqual(await WL.takeHqCode(git(w), old), { ok: true, rewritten: true, err: '' });
    assert.equal(g(w, 'rev-parse', 'HEAD'), fresh);
    const own = commit(w, 'my own work'); g(hq, 'commit', '-q', '--amend', '-m', 'again'); g(w, 'fetch', '-q', hq, 'main');
    assert.equal((await WL.takeHqCode(git(w), fresh)).ok, false, 'own commit: stay');
    assert.equal(g(w, 'rev-parse', 'HEAD'), own);
  } finally { fs.rmSync(top, { recursive: true, force: true }); }
});
