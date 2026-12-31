import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { leftovers, runEnd } from '../hq/run-end.mjs';

const alive = (pid) => { try { process.kill(pid, 0); return !/^\d+ \(.*\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch { return false; } };
/** A stand-in for claude -p: prints stream messages, `body` decides what it does. */
function fake(body, opts) {
  const p = spawn(process.execPath, ['-e', `const {spawn}=require('child_process');const say=(m)=>console.log(JSON.stringify(m));${body}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  const w = runEnd(p, opts); const seen = []; let buf = '';
  p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); seen.push(m); w.seen(m); } });
  return { w, seen, closed: new Promise((r) => p.on('close', (code, sig) => r({ code, sig }))) };
}

test('leftovers: the tool shells and their children, not detached jobs, not other processes', () => {
  const rows = [{ pid: 10, ppid: 1, sid: 1 }, { pid: 20, ppid: 10, sid: 20 }, { pid: 21, ppid: 20, sid: 20 }, { pid: 22, ppid: 20, sid: 22 }, { pid: 23, ppid: 22, sid: 22 }, { pid: 30, ppid: 1, sid: 30 }];
  assert.deepEqual(leftovers(rows, 10), [20, 21]);
});

test('a run held open by a poll loop ends after the grace period; a detached job lives on', { timeout: 20_000 }, async () => {
  const r = fake(`const a=spawn('sh',['-c','while :; do sleep 60; done'],{detached:true,stdio:'ignore'});
    const b=spawn('sh',['-c','setsid sleep 60 >/dev/null 2>&1 & echo $!; wait'],{detached:true,stdio:['ignore','pipe','ignore']});
    b.stdout.once('data',(d)=>setTimeout(()=>say({type:'result',loop:a.pid,job:Number(d)}),300));`, { graceMs: 200, killMs: 1000 });
  await r.closed;
  const { loop, job } = r.seen[0];
  try { assert.equal(r.w.ended, true); await new Promise((x) => setTimeout(x, 200)); assert.equal(alive(loop), false); assert.equal(alive(job), true); } finally { try { process.kill(job); } catch { /* gone */ } }
});

test('a run that works on after a result is not cut off', { timeout: 20_000 }, async () => {
  const r = fake(`say({type:'result'});setTimeout(()=>say({type:'system',subtype:'init'}),100);setTimeout(()=>say({type:'result',n:2}),1500);`, { graceMs: 600 });
  assert.deepEqual(await r.closed, { code: 0, sig: null });
  assert.equal(r.w.ended, false); assert.equal(r.seen.at(-1).n, 2);
});

test('a run that ignores SIGTERM is killed', { timeout: 20_000 }, async () => {
  const r = fake(`process.on('SIGTERM',()=>{});setInterval(()=>{},1000);say({type:'result'});`, { graceMs: 100, killMs: 300 });
  assert.equal((await r.closed).sig, 'SIGKILL');
});

test('the Chief itself: the next message runs although the first run left a loop behind', { timeout: 60_000 }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'af-run-end-'));
  fs.mkdirSync(path.join(home, 'chief/kit-tree/.git'), { recursive: true });
  const bin = path.join(home, 'claude');
  fs.writeFileSync(bin, `#!${process.execPath}\nrequire('child_process').spawn('sh',['-c','sleep 40'],{detached:true,stdio:'ignore'});console.log(JSON.stringify({type:'result',result:'report',session_id:'s',bg:process.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS}));`, { mode: 0o755 });
  const js = `const m=await import(${JSON.stringify(fileURLToPath(new URL('../hq/chief.mjs', import.meta.url)))});const c=m.createChief();c.prompt('one');c.prompt('two');
    const t=setInterval(()=>{const e=m.events(200);if(e.filter((x)=>x.type==='run'&&x.phase==='end').length===2){clearInterval(t);console.log(JSON.stringify(e.map((x)=>x.kind||x.type)));process.exit(0);}},100);`;
  const p = spawn(process.execPath, ['--input-type=module', '-e', js], { env: { ...process.env, AF_HOME: home, CLAUDE_BIN: bin, CHIEF_END_GRACE_MS: '300' }, stdio: ['ignore', 'pipe', 'inherit'] });
  let out = ''; p.stdout.on('data', (d) => { out += d; });
  await new Promise((r) => p.on('close', r));
  const kinds = JSON.parse(out);
  assert.equal(kinds.filter((k) => k === 'report').length, 2); assert.equal(kinds.filter((k) => k === 'run-end').length, 2);
  fs.rmSync(home, { recursive: true, force: true });
});
