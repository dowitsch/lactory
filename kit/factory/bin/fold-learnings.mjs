#!/usr/bin/env node
// 🧹 fold-learnings: `factory.mjs learn` appends to the TEAM tree's factory/learnings.md (PROJECT_HOME/app), which nobody commits —
// on 2026-12-22 79 rules had piled up there while lane B, the shipper and the janitor read main's stale copy.
// Run by the janitor every hour, from the janitor tree (fresh on main):
//   node factory/bin/fold-learnings.mjs          → appends new team-tree rules to THIS tree's learnings.md "## Inbox" (prints count)
//   then: sort the inbox into factory/rules/<area>.md, commit, scripts/factory-apply.sh …
//   node factory/bin/fold-learnings.mjs --reset  → after the apply: team-tree learnings.md := main's version + any rule learned meanwhile
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const { project } = await import('../lib/project.mjs');
const TEAM = path.join(project.dirs.team, 'factory', 'learnings.md');
const HERE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'learnings.md');
const rules = (txt) => txt.split('\n').filter((l) => l.startsWith('- '));
const mainText = () => execFileSync('git', ['-C', path.dirname(HERE), 'show', 'main:factory/learnings.md'], { encoding: 'utf8' });
const known = () => {
  const s = new Set(rules(mainText()));
  const dir = path.join(path.dirname(HERE), 'rules');
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }) : []) if (f.endsWith('.md')) for (const l of rules(fs.readFileSync(path.join(dir, f), 'utf8'))) s.add(l); // rules/<area>/<topic>.md splits
  return s;
};
const team = fs.readFileSync(TEAM, 'utf8');
// a rule counts as new only if main never had it verbatim (sorted rules are rewritten, so also skip lines main's old history had)
const history = new Set(rules(execFileSync('git', ['-C', path.dirname(path.dirname(HERE)), 'log', '-p', '--format=', 'main', '--', 'factory/learnings.md'], { encoding: 'utf8', maxBuffer: 64 << 20 }).split('\n').map((l) => l.replace(/^[+-]/, '')).join('\n')));
const ki = process.argv.indexOf('--known'); // a file whose rules were already folded by hand (one-time migration)
const extra = new Set(ki > 0 ? rules(fs.readFileSync(process.argv[ki + 1], 'utf8')) : []);
const k = known();
// -C repo root: from factory/ the pathspec pointed at factory/factory/learnings.md → empty history → edited rules came back (2026-12-23)
const fromTeam = [...new Set(rules(team))].filter((l) => !history.has(l) && !k.has(l) && !extra.has(l));
// 2nd source: learn events. `learn` appends to the CALLER's tree (lane B → lane-b, or a card branch that commits it),
// so the team file misses rules: T-170's reka DialogPortal rule (16:45, lane B) vanished from every tree (2026-12-23).
// events.jsonl keeps every lesson → fold any event since the last --reset whose text is not yet on main (rules/ or learnings).
const EVENTS = path.join(project.dirs.team, 'factory', 'state', 'events.jsonl');
const MARK = path.join(project.dirs.team, 'factory', 'state', 'fold-learnings.json');
const since = fs.existsSync(MARK) ? JSON.parse(fs.readFileSync(MARK, 'utf8')).ts : Date.parse('2026-12-23T00:00:00Z');
const norm = (x) => x.replace(/[`*_]/g, '').replace(/\s+/g, ' ').toLowerCase();
const corpus = norm([...k, ...history, ...fromTeam].join('\n'));
const fromEvents = [];
for (const raw of fs.existsSync(EVENTS) ? fs.readFileSync(EVENTS, 'utf8').split('\n') : []) {
  if (!raw.includes('"learn"')) continue;
  let e; try { e = JSON.parse(raw); } catch { continue; }
  if (e.type !== 'learn' || !(e.ts > since) || !e.detail) continue;
  const probe = norm(e.detail.replace(/^\(T-\d+\)\s*/, '')).slice(0, 50);
  if (corpus.includes(probe)) continue;
  fromEvents.push(`- ${new Date(e.ts).toISOString().slice(0, 10)} · **${e.target || e.agent || '?'}** · ${e.detail}`);
}
const fresh = [...fromTeam, ...fromEvents];

if (process.argv.includes('--reset')) {
  const base = mainText();
  fs.writeFileSync(TEAM, fromTeam.length ? `${base.trimEnd()}\n${fromTeam.join('\n')}\n` : base);
  fs.writeFileSync(MARK, JSON.stringify({ ts: Date.now() }));
  console.log(`team learnings.md reset to main${fresh.length ? ` + ${fresh.length} rule(s) learned meanwhile (fold them next hour)` : ''}`);
} else {
  if (!fresh.length) { console.log('0 new rules'); process.exit(0); }
  let mine = fs.readFileSync(HERE, 'utf8');
  if (!mine.includes('\n## Inbox')) mine = `${mine.trimEnd()}\n\n## Inbox (unsorted — the janitor moves these into factory/rules/<area>.md)\n`;
  fs.writeFileSync(HERE, `${mine.trimEnd()}\n${fresh.join('\n')}\n`);
  console.log(`${fresh.length} new rule(s) folded into ${HERE} — sort them into factory/rules/<area>.md, commit, apply, then run --reset`);
}
