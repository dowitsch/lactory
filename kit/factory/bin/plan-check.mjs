#!/usr/bin/env node
// Slice size gate for architect plans (janitor 2026-12-30: T-530 S1 listed ~30 files → $18, 90 calls, ctx 298k,
// although architect.md says ≤ 8 files per slice). Counts the files each "### S<n> … — `agent`" slice creates/modifies/
// extends (tests count); "X ← Y" counts only X (Y is the pattern to copy). Learnings/Checkpoints lines are ignored.
// Usage: node factory/bin/plan-check.mjs docs/plans/T-x-….md [--max 8]   exit 1 = a slice is too big (split it).
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const max = Number(args[args.indexOf('--max') + 1]) || 8;
if (!file) { console.error('usage: plan-check.mjs <plan.md> [--max 8]'); process.exit(2); }

const slices = [];
let cur = null;
let listMode = false; // block style: "Modify:" / "Create:" heading followed by "- `path`" bullets (T-537)
for (const line of readFileSync(file, 'utf8').split('\n')) {
  if (/^#{2,3} /.test(line)) {
    cur = /^### S\d+\w*\b.*`[a-z-]+`/.test(line) ? { name: line.replace(/^### /, '').split(' — ')[0].slice(0, 40), files: new Set() } : null;
    if (cur) slices.push(cur);
    listMode = false;
    continue;
  }
  if (!cur) continue;
  if (/^\s*(Create|Modify|Extend|Edit|Add|Delete|New|Tests?)\b[^`]*:\s*$/i.test(line)) { listMode = true; continue; }
  if (/^\s*[A-Z][\w ]*:/.test(line) || /^\s*-\s*(Learnings|Checkpoints|Needs|References|Verify)\b/i.test(line)) { listMode = false; continue; }
  const step = /^\s*\d+\.\s.*\b(create|modify|delete)\b/i.test(line); // numbered-step style (T-535)
  if (!step && !/^\s*-\s*(Create|Modify|Extend|Edit|Add|Delete|Tests?)\b/i.test(line) && !(listMode && /^\s*-\s*`/.test(line))) continue;
  const clean = line.replace(/\(\+\s*(`[^`]+`)\)/g, '+ $1').replace(/\([^)]*\)/g, ''); // notes in (…) are not files
  for (const part of clean.split(';')) { // per ';' segment only what stands before ← (after it = the pattern to copy)
    const target = part.split('←')[0];
    let prev = '';
    for (const m of target.matchAll(/`([^`\s]+)`/g)) {
      const t = m[1].replace(/\(.*$/, '');
      const name = t === '.test.ts' ? prev.replace(/\.(vue|ts)$/, '') + '.test.ts' : t.split('/').pop();
      if (/\.(php|vue|ts|tsx|js|mjs|md|json|ya?ml|sh)$/.test(t) || /Test$/.test(t)) { cur.files.add(name); prev = name; }
    }
  }
}

const debug = args.includes("--list");
if (!slices.length) { console.log(`⏭ ${file}: no "### S<n> … — \`agent\`" slices found`); process.exit(0); }
let bad = 0;
// ⚖️ Lean limits (the human 2026-12-31: half the cost; M cards had plans of ~40 KB that every builder read, and 12–19 agent runs).
// The size comes from the card on the board (T-x in the file name) or --size; unknown = M.
const id = (file.match(/T-\d+/) || [])[0];
let size = args.includes('--size') ? args[args.indexOf('--size') + 1] : '';
if (!size && id) try { const { board } = await import('../lib/store.mjs'); size = board().tasks.find((t) => t.id === id)?.size; } catch { /* no board here */ }
const lean = size === 'L' ? { slices: 8, kb: 24 } : { slices: 4, kb: 14 };
const kb = readFileSync(file).length / 1024;
if (slices.length > lean.slices) { bad++; console.log(`❌ ${slices.length} slices > ${lean.slices} (size ${size || 'M'}) → cut the card: the smallest usable version first, the rest is a new card`); }
if (kb > lean.kb) { bad++; console.log(`❌ plan ${kb.toFixed(0)} KB > ${lean.kb} KB → keep decisions, files and reference files; drop code, prose and what the spec already says`); }
for (const s of slices) {
  const n = s.files.size;
  if (n > max) bad++;
  console.log(`${n > max ? '❌' : '✅'} ${s.name}: ${n} files${n > max ? ` > ${max} → split into ${Math.ceil(n / max)} slices` : ''}`);
  if (debug) console.log("   " + [...s.files].join(" "));
}
process.exit(bad ? 1 : 0);
