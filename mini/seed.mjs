#!/usr/bin/env node
// Copy a factory's board into a mini factory: node mini/seed.mjs <old team dir> <mini home> [T-1 T-2 … = only these]
// Reads the old state, never writes there. Lane claims are dropped, running cards go back to the backlog (their branch stays).
import fs from 'node:fs';
import path from 'node:path';

const [oldTeam, home, ...ids] = process.argv.slice(2);
const from = path.join(oldTeam, 'factory/state'); const app = path.join(home, 'app'); const to = path.join(app, 'factory/state');
fs.mkdirSync(path.join(to, 'specs'), { recursive: true });
const b = JSON.parse(fs.readFileSync(path.join(from, 'board.json'), 'utf8'));
// What the pilot already did wins over the old board (its cards, and cards it added).
let pilot = []; try { pilot = JSON.parse(fs.readFileSync(path.join(to, 'board.json'), 'utf8')).tasks; } catch { /* first copy */ }
if (ids.length) b.tasks = b.tasks.filter((t) => ids.includes(t.id));
for (const t of b.tasks) {
  if (t.spec) t.spec = t.spec.replace(path.resolve(oldTeam), app);
  if (['done', 'dropped'].includes(t.status)) continue;
  if (['building', 'review', 'spec', 'ready'].includes(t.status)) t.status = 'backlog';
  delete t.lane; delete t.laneAt; delete t.train;
}
if (!ids.length) for (const p of pilot) {
  const i = b.tasks.findIndex((t) => t.id === p.id);
  if (i < 0) b.tasks.push(p);
  else if (b.tasks[i].title === p.title) b.tasks[i] = { ...p, after: b.tasks[i].after, rank: b.tasks[i].rank };
  else { b.seq += 1; b.tasks.push({ ...p, id: `T-${b.seq}` }); }
  b.seq = Math.max(b.seq || 0, Number(p.id.slice(2)));
}
for (const f of fs.readdirSync(path.join(from, 'specs'))) if (f.endsWith('.md')) fs.copyFileSync(path.join(from, 'specs', f), path.join(to, 'specs', f));
for (const f of ['gates.json', 'nightly.json', 'dep-allow.json']) if (fs.existsSync(path.join(from, f))) fs.copyFileSync(path.join(from, f), path.join(to, f));
if (!ids.length && fs.existsSync(path.join(from, 'bob'))) fs.cpSync(path.join(from, 'bob'), path.join(to, 'bob'), { recursive: true });
fs.writeFileSync(path.join(to, 'board.json'), JSON.stringify(b, null, 2) + '\n');
const open = b.tasks.filter((t) => !['done', 'dropped'].includes(t.status));
console.log(`${b.tasks.length} cards copied, ${open.length} open:`, open.map((t) => `${t.id}[${t.status}${t.size ? ` ${t.size}` : ''}]`).join(' '));
