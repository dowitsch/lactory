// A finished Chief run must end. `claude -p` stays open while a background task of its session lives: on 2026-12-31 a poll loop
// held a run for 25 min after its report and the human's messages waited behind it. After the final result the run gets a short
// grace period; then its leftover processes and the run itself are ended. A new turn after a result disarms the timer.
import { execFileSync } from 'node:child_process';

/** Leftovers of the run: everything below `root`, except jobs detached on purpose (setsid = other session than their tool shell;
 *  jobs whose shell is gone belong to init and are not below root any more). rows: [{pid, ppid, sid}]. Pure. */
export function leftovers(rows, root) {
  const out = [];
  const walk = (ppid, sid) => { for (const r of rows) if (r.ppid === ppid && (sid === null || r.sid === sid)) { out.push(r.pid); walk(r.pid, r.sid); } };
  walk(root, null); // the tool shells directly below claude each have a session of their own
  return out;
}

const processes = () => { try { return execFileSync('ps', ['-eo', 'pid=,ppid=,sid='], { encoding: 'utf8' }).trim().split('\n').map((l) => { const [pid, ppid, sid] = l.trim().split(/\s+/).map(Number); return { pid, ppid, sid }; }); } catch { return []; } };
const kill = (pid, sig) => { try { process.kill(pid, sig); } catch { /* already gone */ } };

/** Watch the run `p`: feed every stream message to seen(m); end(why) closes it now. */
export function runEnd(p, { graceMs = 30_000, killMs = 5000, onEnd = () => {} } = {}) {
  let grace = null; let force = null;
  const w = {
    ended: false,
    seen(m) {
      if (m.type === 'result') { clearTimeout(grace); grace = setTimeout(() => w.end('result'), graceMs); }
      else if (m.type === 'assistant' || m.type === 'user' || (m.type === 'system' && m.subtype === 'init')) { clearTimeout(grace); grace = null; }
    },
    end(why) {
      clearTimeout(grace);
      if (w.ended || p.exitCode !== null || p.signalCode !== null) return;
      w.ended = true;
      const left = leftovers(processes(), p.pid);
      onEnd(why, left.length);
      for (const pid of [...left, p.pid]) kill(pid, 'SIGTERM');
      force = setTimeout(() => {
        const now = new Set(leftovers(processes(), p.pid));
        for (const pid of left) if (now.has(pid)) kill(pid, 'SIGKILL');
        if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL');
        p.stdout?.destroy(); p.stderr?.destroy(); // a detached job may hold the pipes: 'close' must come anyway
      }, killMs);
    },
  };
  p.once('close', () => { clearTimeout(grace); clearTimeout(force); });
  return w;
}
