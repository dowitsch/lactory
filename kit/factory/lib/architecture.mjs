// 🗺 Explainable factory (the human, 2026-12-25: "build the floor so I can actually understand how everything works — dive into
// agents, their shared communication, their rules — human friendly, layers deeper as much as I want").
// Read-only data for the console Floor's deep dive:
//   GET /api/architecture            → overview: leads, agents (who/what/model/rules/memory), rule books, who-talks-to-whom (24h)
//   GET /api/architecture/agent/<id> → depth: full prompt, the rule books it reads, its memory, recent messages in/out, its learnings
import fs from 'node:fs';
import path from 'node:path';

const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

/** Parse YAML-ish frontmatter (flat key: value) + body. */
export function parseAgent(md) {
  const m = md.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: md };
  const meta = {};
  for (const line of m[1].split('\n')) { const k = line.match(/^([\w-]+):\s*(.*)$/); if (k) meta[k[1]] = k[2].trim(); }
  return { meta, body: m[2] };
}

// Where each agent sits (CLAUDE.md crew table) — the human-friendly grouping for the floor.
const STAGE = {
  'product-owner': 'Product', 'requirements-engineer': 'Product', 'ux-critic': 'Product', 'release-manager': 'Plan', architect: 'Plan',
  'laravel-engineer': 'Build', 'laravel-engineer-junior': 'Build', 'vue-engineer': 'Build', 'vue-engineer-junior': 'Build',
  'ui-designer': 'Build', 'test-engineer': 'Verify', 'browser-qa': 'Verify',
  'ux-qa': 'Verify', 'code-reviewer': 'Review', 'security-auditor': 'Review', 'quality-auditor': 'Review',
  'devops-engineer': 'Ops', 'retro-coach': 'Learn',
};
// The long-running chats ("leads") that dispatch the agents above. source = where their instructions live.
export const LEADS = [
  { id: 'foreman', label: 'Builder', layer: 'build', source: 'CLAUDE.md', what: 'Takes the next Kanban card and runs it through spec → plan → build → review → ship.' },
  { id: 'foreman-b', label: 'Second builder', layer: 'build', source: 'CLAUDE.md', what: 'Second builder under full send: builds another card in parallel.' },
  { id: 'product', label: 'Product', layer: 'build', source: 'factory/server/server.mjs (PRODUCT_PROMPT)', what: 'Brainstorms features with you and turns them into Kanban cards.' },
  { id: 'bob', label: 'Bob', layer: 'build', source: 'factory/server/bob.mjs', what: 'User support: takes tickets from the app and hands work to the team.' },
  { id: 'janitor', label: 'Janitor', layer: 'improve', source: 'factory/server/server.mjs (JANITOR_PROMPT)', what: 'The factory boss: keeps everything running and makes it faster, cheaper, better — hourly report.' },
  { id: 'ux', label: 'UX lead', layer: 'improve', source: 'factory/server/ux.mjs (UX_PROMPT)', what: 'Makes the app and this console simpler and nicer, round after round, and ships it.' },
];

export function agentCatalog(root) {
  const dir = path.join(root, '.claude/agents');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')); } catch {}
  return files.map((f) => {
    const { meta, body } = parseAgent(read(path.join(dir, f)));
    const id = meta.name || f.replace(/\.md$/, '');
    const rules = [...new Set(body.match(/factory\/rules\/[\w-]+\.md/g) || [])];
    const memDir = path.join(root, '.claude/agent-memory', id);
    return {
      id, description: meta.description || '', model: meta.model || 'inherit', tools: meta.tools ? meta.tools.split(/,\s*/) : ['all'],
      stage: STAGE[id] || 'Other', layer: id === 'retro-coach' ? 'improve' : 'build', rules, promptLines: body.split('\n').length,
      memory: fs.existsSync(memDir) ? fs.readdirSync(memDir).filter((x) => x.endsWith('.md')).length : 0,
    };
  });
}

export function ruleBooks(root) {
  const dir = path.join(root, 'factory/rules');
  let files = [];
  try { files = fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.md')).map((f) => `factory/rules/${f}`); } catch {} // rules/<area>/<topic>.md splits
  return ['factory/learnings.md', ...files].map((rel) => {
    const t = read(path.join(root, rel));
    return { file: rel, title: (t.match(/^#\s+(.+)$/m) || [, rel])[1], bytes: Buffer.byteLength(t), rules: (t.match(/^- /gm) || []).length };
  });
}

/** Last ~maxBytes of events.jsonl, parsed (cheap: never the whole 2 MB+ file). */
export function recentEvents(file, sinceMs, maxBytes = 3_000_000) {
  let buf = '';
  try {
    const fd = fs.openSync(file, 'r'); const size = fs.fstatSync(fd).size; const len = Math.min(size, maxBytes);
    const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, size - len); fs.closeSync(fd); buf = b.toString('utf8');
  } catch { return []; }
  const out = [];
  for (const l of buf.split('\n')) { if (!l.startsWith('{')) continue; try { const e = JSON.parse(l); if (e.ts >= sinceMs) out.push(e); } catch {} }
  return out;
}

/** Who talks to whom: dispatches (lead → agent, with the brief's title) aggregated per pair. */
export function comms(events) {
  const pairs = new Map();
  for (const e of events) {
    if (e.type !== 'dispatch' || !e.target) continue;
    const k = `${e.agent}→${e.target}`;
    const p = pairs.get(k) || { from: e.agent, to: e.target, count: 0, last: '', lastTs: 0 };
    p.count++; if (e.ts >= p.lastTs) { p.last = e.detail || ''; p.lastTs = e.ts; }
    pairs.set(k, p);
  }
  return [...pairs.values()].sort((a, b) => b.count - a.count);
}

/** Which team wrote to which, from the chat log (`factory tell` puts the sender in front of the text). No sender = you. */
export function teamMessages(events) {
  const pairs = new Map();
  for (const e of events) {
    if (e.type !== 'chat' || e.role !== 'human' || !e.lane || /^Console restarted/.test(e.text || '')) continue;
    const m = String(e.text || '').match(/^\[(?:from|WORK from|SENT BACK by) ([\w-]+)[^\]]*\]\s*/); const from = m ? m[1] : 'you';
    const k = `${from}→${e.lane}`; const p = pairs.get(k) || { from, to: e.lane, count: 0, last: '', lastTs: 0 };
    p.count++; if (e.ts >= p.lastTs) { p.last = String(e.text || '').slice(m ? m[0].length : 0).slice(0, 160); p.lastTs = e.ts; } pairs.set(k, p);
  }
  return [...pairs.values()].sort((a, b) => b.count - a.count);
}

export function overview(root, eventsFile, hours = 24) {
  const ev = recentEvents(eventsFile, Date.now() - hours * 3600e3);
  return { hours, leads: LEADS, agents: agentCatalog(root), rules: ruleBooks(root), comms: comms(ev), messages: teamMessages(ev) };
}

export function agentDetail(root, eventsFile, id, hours = 24) {
  if (!/^[\w-]+$/.test(id)) return null;
  const lead = LEADS.find((l) => l.id === id);
  const file = path.join(root, '.claude/agents', `${id}.md`);
  if (!lead && !fs.existsSync(file)) return null;
  const { meta, body } = lead ? { meta: {}, body: '' } : parseAgent(read(file));
  const rules = [...new Set(body.match(/factory\/rules\/[\w-]+\.md/g) || [])].map((rel) => ({ file: rel, text: read(path.join(root, rel)) }));
  const memDir = path.join(root, '.claude/agent-memory', id);
  const memory = fs.existsSync(memDir) ? fs.readdirSync(memDir).filter((x) => x.endsWith('.md')).map((f) => ({ file: f, text: read(path.join(memDir, f)).slice(0, 4000) })) : [];
  const ev = recentEvents(eventsFile, Date.now() - hours * 3600e3);
  const messages = ev.filter((e) => (e.type === 'dispatch' && (e.agent === id || e.target === id)) || (e.type === 'returned' && e.agent === id))
    .slice(-30).map((e) => ({ ts: e.ts, type: e.type, from: e.agent, to: e.target || null, text: (e.detail || '').slice(0, 300) }));
  const learnings = read(path.join(root, 'factory/learnings.md')).split('\n').filter((l) => l.includes(`**${id}**`));
  return { id, lead: lead || null, description: meta.description || lead?.what || '', model: meta.model || null, tools: meta.tools || null, prompt: body, rules, memory, messages, learnings };
}
