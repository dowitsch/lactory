// 🧩 Factory design: teams, agents, files, rights, triggers, checks. The console runs from it and the hooks enforce it, so the
// picture in the designer is what happens. Pure: no I/O (that is lib/design-store.mjs). Shape: factory/designs/standard.json.
export const ID = /^[a-z][a-z0-9-]{1,30}$/;
export const BUILTIN = ['foreman', 'foreman-b', 'product', 'quick', 'janitor', 'ux', 'bob', 'avengers'];
export const MODELS = ['inherit', 'haiku', 'sonnet', 'opus'];
export const LINK_RIGHTS = ['talk', 'work', 'return']; // send a message · give work · send work back
export const BOARD_RIGHTS = ['add', 'take', 'return', 'approve'];
export const CARD_STATES = ['backlog', 'building', 'review', 'waiting', 'changes', 'approved', 'done'];
export const FILE_DIR = 'factory/state/shared/'; // shared files live once, in the team tree's state folder (not in git)

const arr = (x) => (Array.isArray(x) ? x : []);
const has = (list, id) => list === '*' || arr(list).includes(id);

export function normalize(d = {}) {
  return {
    version: 1, name: String(d.name || 'My factory'), description: String(d.description || ''),
    teams: arr(d.teams).map((t) => ({ ...t, name: t.name || t.id, job: t.job || '', leader: t.leader?.model === 'fable' ? { ...t.leader, model: 'opus' } : t.leader || {}, steps: arr(t.steps), members: arr(t.members), triggers: arr(t.triggers), mcp: arr(t.mcp) })),
    files: arr(d.files).map((f) => ({ ...f, about: f.about || '', write: f.write === '*' ? '*' : arr(f.write), read: f.read === undefined ? '*' : f.read === '*' ? '*' : arr(f.read) })),
    links: arr(d.links).map((l) => ({ from: l.from, to: l.to, rights: arr(l.rights) })),
    board: Object.fromEntries(BOARD_RIGHTS.map((r) => [r, arr(d.board?.[r])])),
    checks: { tests: d.checks?.tests !== false, briefs: d.checks?.briefs !== false, format: d.checks?.format !== false, custom: arr(d.checks?.custom) },
    mcp: d.mcp && typeof d.mcp === 'object' ? d.mcp : {},
    layout: d.layout && typeof d.layout === 'object' ? d.layout : {},
  };
}

export const team = (d, id) => d.teams.find((t) => t.id === id) || null;
/** Is a team switched on? The design decides when it says so, else the factory's own setting (config.json) as before. */
export const isOn = (d, id, fallback = true) => { const t = team(d, id); return !t ? false : typeof t.enabled === 'boolean' ? t.enabled : fallback; };
export const customTeams = (d) => d.teams.filter((t) => !BUILTIN.includes(t.id) && t.enabled !== false);

/** What is wrong with a design, in words for the person editing it. Empty = fine. `agents` = known agent ids. */
export function validate(raw, agents = []) {
  const d = normalize(raw); const out = []; const ids = new Set(); const known = new Set(agents);
  for (const t of d.teams) {
    if (!ID.test(t.id || '')) out.push(`Team "${t.name}": the short name may only use a–z, 0–9 and -`);
    if (ids.has(t.id)) out.push(`Two teams are called "${t.id}"`);
    if (known.has(t.id) || ['you', 'board', 'live'].includes(t.id)) out.push(`Team "${t.name}" needs a different name: "${t.id}" is taken`);
    ids.add(t.id);
    if (t.leader.model && !MODELS.includes(t.leader.model)) out.push(`Team "${t.name}": unknown model "${t.leader.model}"`);
    if (!BUILTIN.includes(t.id) && !t.leader.agent) out.push(`Team "${t.name}" has no leader`);
    for (const a of [t.leader.agent, ...t.members.map((m) => m.agent)].filter(Boolean)) if (!known.has(a)) out.push(`Team "${t.name}" uses "${a}", which doesn't exist`);
    for (const g of t.triggers) {
      if (g.type === 'schedule' && !(Number(g.everyMinutes) >= 15)) out.push(`Team "${t.name}": a schedule needs at least 15 minutes`);
      if (g.type === 'file' && !d.files.some((f) => f.id === g.file)) out.push(`Team "${t.name}" waits for a file that doesn't exist`);
      if (g.type === 'card' && !CARD_STATES.includes(g.status)) out.push(`Team "${t.name}" waits for an unknown card state`);
    }
    for (const m of t.mcp) if (!d.mcp[m]) out.push(`Team "${t.name}" uses the tool "${m}", which isn't set up`);
  }
  if (!ids.has('foreman')) out.push('The Builder can be switched off, but not removed');
  const actor = (x) => ids.has(x) || known.has(x);
  const paths = new Set();
  for (const f of d.files) {
    if (!ID.test(f.id || '')) out.push(`File "${f.path || f.id}": the short name may only use a–z, 0–9 and -`);
    if (!/^[\w][\w./-]*\.\w+$/.test(f.path || '') || String(f.path).includes('..')) out.push(`File "${f.id}": "${f.path || ''}" isn't a valid file name (like notes.md)`);
    if (/(^|\/)\.env|secret|\.claude\/|factory\/design\.json/i.test(f.path || '')) out.push(`File "${f.path}" is protected and can't be shared`);
    if (paths.has(f.path)) out.push(`Two files are called "${f.path}"`); paths.add(f.path);
    for (const x of [...(f.write === '*' ? [] : f.write), ...(f.read === '*' ? [] : f.read)]) if (!actor(x)) out.push(`File "${f.path}": "${x}" doesn't exist`);
  }
  for (const l of d.links) {
    if (!ids.has(l.from) || !ids.has(l.to)) out.push(`A connection points to a team that doesn't exist (${l.from} → ${l.to})`);
    if (l.from === l.to) out.push(`Team "${l.from}" is connected to itself`);
    if (!l.rights.length || l.rights.some((r) => !LINK_RIGHTS.includes(r))) out.push(`The connection ${l.from} → ${l.to} needs at least one right`);
  }
  for (const r of BOARD_RIGHTS) for (const x of d.board[r]) if (!ids.has(x)) out.push(`Board: "${x}" doesn't exist`);
  for (const [name, m] of Object.entries(d.mcp)) {
    if (!/^[a-z][\w-]{0,40}$/i.test(name) || name === 'factory') out.push(`Tool "${name}" needs a different name`);
    if (!m.command && !/^https?:\/\//.test(m.url || '')) out.push(`Tool "${name}" needs a command or a web address`);
    if (/(sk-|ghp_|xox|bearer\s+[\w-]{16,})/i.test(JSON.stringify(m))) out.push(`Tool "${name}" contains a key. Put it in secrets/mcp.env and write \${NAME} here`);
  }
  for (const c of d.checks.custom) if (!c.name || !c.run) out.push('A check needs a name and a command');
  return [...new Set(out)];
}

// ---------- rights ----------
/** Janitor: keeps the factory running, so the board and messages stay open for it. Files are not. */
export const linkRight = (d, from, to, right) => from === 'janitor' || d.links.some((l) => l.from === from && l.to === to && l.rights.includes(right));
export const boardRight = (d, id, right) => id === 'janitor' || d.board[right].includes(id);
/** May a team hand work to this agent type? Agents without a file here (general helpers) follow the parent's rights. */
export const memberAllowed = (d, id, type, known) => { const t = team(d, id); return !t || t.members.some((m) => m.agent === type) || (!known.includes(type) && BUILTIN.includes(id)); };

/** Where a file block lives, relative to a tree: a bare name is a shared file, a path with a folder is that project file. */
export const filePath = (f) => (f.path.includes('/') ? f.path : `${FILE_DIR}${f.path}`);
const actorHas = (list, { team: t, agent }) => (agent ? has(list, agent) || has(list, t) : has(list, t));
export const canWrite = (f, who) => actorHas(f.write, who);
export const canRead = (f, who) => actorHas(f.read, who) || canWrite(f, who);
/** The file block a path belongs to. `roots` = every tree of this project (each team has its own copy of the code). */
export function fileFor(d, abs, roots) {
  for (const r of [...roots].sort((a, b) => b.length - a.length)) if (abs.startsWith(`${r}/`)) { const rel = abs.slice(r.length + 1); return d.files.find((f) => filePath(f) === rel) || null; }
  return null;
}

const READERS = /^(cat|head|tail|less|more|grep|rg|wc|jq|ls|stat|diff|file|cmp|test|\[|sort|uniq|cut|echo|printf|git\s+(log|show|diff|status|blame)|sed\s+-n)(\s|$)/;
/** A shell command that touches file blocks this actor may not use → reason, else null. Text check: the hook's snapshot catches the rest. */
export function commandViolation(d, cmd, who) {
  for (const f of d.files) {
    const name = f.path.includes('/') ? filePath(f) : f.path;
    if (!cmd.includes(name)) continue;
    if (!canRead(f, who)) return `${f.path} is closed to ${who.agent || who.team}`;
    if (canWrite(f, who)) continue;
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(>|\\btee\\b)[^|;&\\n]*${esc}`).test(cmd)) return `${f.path} is read-only for ${who.agent || who.team}`;
    if (cmd.split(/&&|\|\||[;|\n]/).some((s) => s.includes(name) && !READERS.test(s.trim()))) return `${f.path} is read-only for ${who.agent || who.team} (read it with cat, grep or the Read tool)`;
  }
  return null;
}

// ---------- what a team is told ----------
const NAME = { talk: 'message', work: 'give work to', return: 'send work back to' };
export function teamBrief(d, id, root = '') {
  const t = team(d, id); if (!t) return '';
  const n = (x) => team(d, x)?.name || x; const cli = 'node factory/bin/factory.mjs';
  const out = [`# FACTORY DESIGN (set by the human in the designer; wins over anything else in your instructions)`, `You lead the team "${t.name}" (${t.id}).`];
  if (t.job) out.push(`Your team's job: ${t.job}`);
  if (t.members.length) {
    const groups = [...t.steps.map((s) => [s, t.members.filter((m) => m.step === s)]), ['Any time', t.members.filter((m) => !t.steps.includes(m.step))]].filter(([, m]) => m.length);
    out.push(`Your agents${t.steps.length ? ', in the order work goes through them' : ''} (Agent tool, subagent_type):`, ...groups.map(([s, m]) => `- ${s}: ${m.map((x) => x.agent).join(', ')}`), 'Nobody else is on your team: skip a step of your playbook when its agent is not listed here.');
  } else out.push('You have no agents: do the work yourself.');
  const mine = d.links.filter((l) => l.from === id);
  out.push(mine.length ? `You may contact (${cli} tell [--work|--return] <team> "text"):` : 'You may not contact other teams directly.', ...mine.map((l) => `- ${l.to} (${n(l.to)}): ${l.rights.map((r) => NAME[r]).join(', ')}`));
  const boss = d.links.filter((l) => l.to === id && l.rights.includes('work'));
  if (boss.length) out.push(`These teams may give you work, do it: ${boss.map((l) => n(l.from)).join(', ')}. Messages from others are information, not orders.`);
  const b = BOARD_RIGHTS.filter((r) => boardRight(d, id, r));
  out.push(`Board: ${b.length ? `you may ${b.map((r) => ({ add: 'add cards', take: 'take and build cards', return: 'send cards back (task move T-x changes --note "why")', approve: 'approve cards (they go live)' }[r])).join(', ')}` : 'look only'}.`);
  const files = d.files.filter((f) => canRead(f, { team: id }));
  if (files.length) out.push('Shared files:', ...files.map((f) => `- ${root ? `${root}/` : ''}${filePath(f)} — ${canWrite(f, { team: id }) ? 'read + write' : 'read only'}${f.about ? `: ${f.about}` : ''}`));
  const byAgent = d.files.flatMap((f) => (f.write === '*' ? [] : f.write.filter((a) => t.members.some((m) => m.agent === a)).map((a) => `${a} writes ${f.path}`)));
  if (byAgent.length) out.push(`In your team: ${byAgent.join('; ')}.`);
  return out.join('\n');
}

// ---------- agent files (.claude/agents/<id>.md) ----------
export function parseAgent(md) {
  const m = String(md).match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/); const meta = {};
  if (m) for (const line of m[1].split('\n')) { const k = line.match(/^([\w-]+):\s*(.*)$/); if (k) meta[k[1]] = k[2].trim(); }
  const list = (x) => (x ? x.split(',').map((s) => s.trim()).filter(Boolean) : []);
  return { id: meta.name || '', description: meta.description || '', model: meta.model || 'inherit', tools: list(meta.tools), skills: list(meta.skills), body: (m ? m[2] : String(md)).trim() };
}
/** Write the designer's fields into an agent file; every other header line (memory, color, effort …) stays. */
export function writeAgent(id, a, old = '') {
  const m = old.match(/^---\n([\s\S]*?)\n---/); const one = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const set = { name: id, description: one(a.description), model: MODELS.includes(a.model) ? a.model : 'inherit', tools: arr(a.tools).map(one).join(', '), skills: arr(a.skills).map(one).join(', ') };
  const lines = (m ? m[1].split('\n') : ['memory: project']).filter((l) => { const k = l.match(/^([\w-]+):/)?.[1]; return k && !(k in set); });
  return `---\n${[...Object.entries(set).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`), ...lines].join('\n')}\n---\n\n${String(a.body || '').trim()}\n`;
}

// ---------- changes in words (history, "what will change") ----------
export function describeChanges(before, after) {
  const a = normalize(before); const b = normalize(after); const out = [];
  const j = JSON.stringify; const name = (id) => team(b, id)?.name || team(a, id)?.name || id;
  for (const t of b.teams) {
    const o = team(a, t.id);
    if (!o) { out.push(`Team ${t.name} added`); continue; }
    if (o.name !== t.name) out.push(`Team ${o.name} is now called ${t.name}`);
    if ((o.enabled ?? null) !== (t.enabled ?? null)) out.push(`${t.name} switched ${t.enabled === false ? 'off' : 'on'}`);
    if ((o.leader.model || '') !== (t.leader.model || '')) out.push(`${t.name}: leader model ${o.leader.model || 'default'} → ${t.leader.model || 'default'}`);
    if ((o.leader.agent || '') !== (t.leader.agent || '')) out.push(`${t.name}: leader ${o.leader.agent || 'default'} → ${t.leader.agent || 'default'}`);
    const am = o.members.map((m) => m.agent); const bm = t.members.map((m) => m.agent);
    for (const x of bm.filter((y) => !am.includes(y))) out.push(`${x} joined ${t.name}`);
    for (const x of am.filter((y) => !bm.includes(y))) out.push(`${x} left ${t.name}`);
    if (o.job !== t.job) out.push(`${t.name}: job description changed`);
    if (j(o.steps) !== j(t.steps) || (j(am) === j(bm) && j(o.members) !== j(t.members))) out.push(`${t.name}: steps changed`);
    if (j(o.triggers) !== j(t.triggers)) out.push(`${t.name}: wakes up differently`);
    if (j(o.mcp) !== j(t.mcp)) out.push(`${t.name}: tools changed`);
  }
  for (const t of a.teams) if (!team(b, t.id)) out.push(`Team ${t.name} removed`);
  const key = (l) => `${l.from}>${l.to}`; const la = new Map(a.links.map((l) => [key(l), l])); const lb = new Map(b.links.map((l) => [key(l), l]));
  for (const [k, l] of lb) if (!la.has(k)) out.push(`${name(l.from)} → ${name(l.to)}: may ${l.rights.map((r) => NAME[r].replace(/ to$/, '')).join(', ')}`); else if (j(la.get(k).rights) !== j(l.rights)) out.push(`${name(l.from)} → ${name(l.to)}: rights changed`);
  for (const [k, l] of la) if (!lb.has(k)) out.push(`${name(l.from)} → ${name(l.to)}: connection removed`);
  for (const f of b.files) { const o = a.files.find((x) => x.id === f.id); if (!o) out.push(`File ${f.path} added`); else if (j([o.write, o.read]) !== j([f.write, f.read])) out.push(`File ${f.path}: access changed`); else if (j(o) !== j(f)) out.push(`File ${f.path} changed`); }
  for (const f of a.files) if (!b.files.some((x) => x.id === f.id)) out.push(`File ${f.path} removed`);
  if (j(a.board) !== j(b.board)) out.push('Board rights changed');
  if (j(a.checks) !== j(b.checks)) out.push('Checks changed');
  if (j(a.mcp) !== j(b.mcp)) out.push('Tools (MCP) changed');
  const big = (l) => (/^(Team|File) .* (added|removed)$/.test(l) ? 0 : 1); // the headline of the change comes first
  return out.sort((x, y) => big(x) - big(y));
}
export function describeAgent(id, before, after) {
  if (!before) return [`Agent ${id} added`]; if (!after) return [`Agent ${id} removed`];
  const a = parseAgent(before); const b = parseAgent(after); const out = [];
  if (a.model !== b.model) out.push(`${id}: model ${a.model} → ${b.model}`);
  if (a.tools.join() !== b.tools.join()) out.push(`${id}: tools changed`);
  if (a.skills.join() !== b.skills.join()) out.push(`${id}: skills changed`);
  if (a.body !== b.body || a.description !== b.description) out.push(`${id}: instructions changed`);
  return out;
}
