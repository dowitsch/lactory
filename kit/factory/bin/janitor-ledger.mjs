#!/usr/bin/env node
// 📒 Janitor ledger — incidents and tunings with numbers, shown on the console's janitor pages (GET /api/janitor).
// Usage (upsert by id; fields merge into an existing entry):
//   node factory/bin/janitor-ledger.mjs incident '{"id":"I-ux-resume-wipe","title":"…","cause":"…","fix":"…","commit":"93658051","status":"resolved"}'
//   node factory/bin/janitor-ledger.mjs tuning   '{"id":"sweep-sonnet","title":"…","commit":"33f1eb40","metric":"sweep $/run","unit":"$","before":12.26,"target":4,"after":null,"verifyAt":"2026-12-26T07:00Z"}'
//   node factory/bin/janitor-ledger.mjs list
// Fields — incident: id, at (ms, default now), title, cause, fix, commit, status open|resolved, resolvedAt, impact.
//          tuning: id, at, title, commit, metric, unit, before, target, after, verdict pending|hit|missed|reverted, verifyAt, note.
// Writes FACTORY_ROOT/factory/state/janitor-ledger.json (state, not git).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ROOT = process.env.FACTORY_ROOT || (await import('../lib/project.mjs')).project.dirs.team;
const FILE = path.join(ROOT, 'factory/state/janitor-ledger.json');
const [kind, raw] = process.argv.slice(2);
const led = (() => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return { incidents: [], tunings: [] }; } })();
led.incidents ||= []; led.tunings ||= [];

if (kind === 'list' || !kind) { console.log(JSON.stringify(led, null, 2)); process.exit(0); }
const list = { incident: led.incidents, tuning: led.tunings }[kind];
if (!list) { console.error('usage: janitor-ledger.mjs incident|tuning <json> | list'); process.exit(2); }
let item;
try { item = JSON.parse(raw); } catch (e) { console.error(`bad JSON: ${e.message}`); process.exit(2); }
if (!item.id) { console.error('id is required'); process.exit(2); }
const i = list.findIndex((x) => x.id === item.id);
const now = Date.now();
if (kind === 'incident' && item.status === 'resolved' && !item.resolvedAt && !(i >= 0 && list[i].resolvedAt)) item.resolvedAt = now;
if (kind === 'tuning' && item.verdict == null && !(i >= 0)) item.verdict = 'pending';
if (kind === 'incident' && item.status == null && !(i >= 0)) item.status = 'open';
if (i >= 0) list[i] = { ...list[i], ...item }; else list.push({ at: now, ...item });
fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(led, null, 2));
fs.renameSync(`${FILE}.tmp`, FILE);
console.log(`${i >= 0 ? 'updated' : 'added'} ${kind} ${item.id}`);
