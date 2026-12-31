// Pure selectors + formatters for the factory console. No DOM, no globals: node:test imports this file.
// Every function takes the server snapshot (`/api/state` shape, see server.mjs snapshot()) and returns plain data.

export const STAGES = ['intake', 'spec', 'plan', 'build', 'verify', 'review', 'approve', 'ship', 'retro'];
export const CRATE_STATIONS = ['intake', 'spec', 'plan', 'build', 'verify', 'review', 'approve', 'ship'];
export const BUSY = ['working', 'thinking', 'waiting'];
export const VOICE_LANES = ['foreman', 'product', 'janitor'];
export const LANES = ['foreman', 'foreman-b', 'ux', 'product', 'quick', 'bob', 'avengers', 'janitor'];
export const LANE_INFO = {
  foreman: { label: 'Foreman', tab: 'Foreman', role: 'Builds your cards, runs the pipeline' },
  'foreman-b': { label: 'Foreman B', tab: 'Lane B', role: 'Second lane, builds another train in parallel' },
  product: { label: 'Product owner', tab: 'Product', role: 'Brainstorm features → backlog cards' },
  quick: { label: 'Quick dev', tab: 'Quick', role: 'Small tweaks, straight to production' },
  ux: { label: 'UX lead', tab: 'UX', role: 'UI/UX team: polishes the whole app on ux/main, ships only on your Approve' },
  bob: { label: 'Bob', tab: 'Bob', role: '1st-level support: triages, hands fixes to the team' },
  avengers: { label: 'Avengers', tab: 'Avengers', role: 'Senior team on Fable: one expert per role. Avenger mode lets them run the factory alone' },
  janitor: { label: 'Janitor', tab: 'Janitor', role: 'Keeps the factory running (secret boss)' },
};
/** Short lane names (v2). */
export const LANE_NAMES = { foreman: 'Builder', 'foreman-b': 'Second builder', ux: 'UX', product: 'Product', quick: 'Quick dev', bob: 'Bob', avengers: 'Avengers', janitor: 'Janitor' };
/** 🧩 Teams made in the designer become lanes like the built-in ones: chat, status, inbox, board. */
export function syncTeams(s) {
  const own = (s?.design?.teams || []).filter((t) => t.own);
  for (const l of [...LANES]) if (LANE_INFO[l].own && !own.some((t) => t.id === l)) { LANES.splice(LANES.indexOf(l), 1); delete LANE_INFO[l]; delete LANE_NAMES[l]; }
  for (const t of own) { if (!LANES.includes(t.id)) LANES.push(t.id); LANE_INFO[t.id] = { label: t.name, tab: t.name, role: t.about || 'Your own team', own: true }; LANE_NAMES[t.id] = t.name; }
}
export const VIEWS = ['floor', 'board', 'talk'];
// T-092: stats moved into the ⚙ Factory sheet → an old stored 'stats' view opens the floor.
const LEGACY_VIEW = { console: 'talk', kanban: 'board', stats: 'floor' };
const BACKLOG = ['changes', 'backlog', 'spec', 'ready'];
const FLASH_KINDS = ['ci-pass', 'ci-fail', 'deploy-ok', 'deploy-fail'];

// ---------- formatters ----------
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** The URL as a string if it is http(s), else '' (blocks javascript:, data: ... in links). */
export function safeHttpUrl(u, base = 'http://localhost') {
  if (!u) return '';
  try {
    const url = new URL(String(u ?? ''), base);
    return url.protocol === 'https:' || url.protocol === 'http:' ? String(u) : '';
  } catch { return ''; }
}
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
export const fmt = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n || 0));
export const money = (n) => `$${(n || 0).toFixed(n >= 10 ? 0 : 2)}`;
export const clock = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export const ago = (ts, now) => {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`;
};
export const secs = (ms) => {
  const x = Math.max(0, Math.round(ms / 1000));
  return x < 60 ? `${x}s` : `${Math.floor(x / 60)}m ${x % 60}s`;
};
export const sumIn = (t = {}) => (t.input || 0) + (t.cacheRead || 0) + (t.cacheWrite || 0);
export const tokTotal = (t = {}) => sumIn(t) + (t.output || 0);
export const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 2)}…` : s);

/** Tiny markdown → HTML. The source is escaped FIRST, so state can never inject markup. */
export function md(src) {
  const blocks = [];
  const s = esc(src).replace(/```[\w-]*\n([\s\S]*?)```/g, (_, code) => `\u0000${blocks.push(`<pre><code>${code}</code></pre>`) - 1}\u0000`);
  const inline = (t) => t
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/(^|\s)(https?:\/\/[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  const out = [];
  let list = null;
  for (const line of s.split('\n')) {
    const ul = line.match(/^\s*[-*•]\s+(.*)/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)/);
    const h = line.match(/^#{1,4}\s+(.*)/);
    if (ul || ol) {
      const tag = ul ? 'ul' : 'ol';
      if (list !== tag) { if (list) out.push(`</${list}>`); out.push(`<${tag}>`); list = tag; }
      out.push(`<li>${inline((ul || ol)[1])}</li>`);
      continue;
    }
    if (list) { out.push(`</${list}>`); list = null; }
    if (h) out.push(`<h4>${inline(h[1])}</h4>`);
    else if (line.trim() !== '') out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push(`</${list}>`);
  return out.join('').replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[i]);
}

export function normalizeView(v) {
  const x = LEGACY_VIEW[v] || v;
  return VIEWS.includes(x) ? x : 'floor';
}

// ---------- lanes ----------
/** Runner snapshot of a lane (foreman = lane A runner). null when that lane is not running on this host. */
export function laneSnap(s, lane) {
  if (!s) return null;
  if (lane === 'foreman') return s.runner || null;
  return { 'foreman-b': s.laneB, ux: s.ux, product: s.product, quick: s.quick, bob: s.bob, avengers: s.avengers, janitor: s.janitor }[lane] || s.teams?.[lane] || null;
}

/** Lanes shown as tabs. Hidden on a plain read-only host without product (as before); the preview shows every lane. */
export function visibleLanes(s) {
  if (!s) return ['foreman'];
  const has = (l) => (s.timeline || []).some((e) => e.lane === l);
  const out = ['foreman'];
  if (s.laneB || has('foreman-b')) out.push('foreman-b');
  if (s.ux || has('ux')) out.push('ux');
  if (s.product || s.readOnly) out.push('product', 'quick', 'bob', 'janitor');
  if (s.avengers) out.push('avengers');
  if (s.teams) out.push(...Object.keys(s.teams));
  // switched off in the designer → no chat for it (the Builder stays: it is the fallback lane)
  const off = s.design?.custom ? s.design.teams.filter((t) => !t.on && t.id !== 'foreman').map((t) => t.id) : [];
  return out.filter((l) => !off.includes(l));
}

export const laneOf = (e) => e.lane || (e.type === 'bob' ? 'bob' : 'foreman'); // ticket audit events (CLI, console) carry no lane

// ---------- needs (questions, permissions, gates of ALL lanes) ----------
export function allPending(s) {
  const out = [];
  for (const lane of ['foreman', 'foreman-b', 'ux', 'product', 'janitor', 'quick', 'bob', ...Object.keys(s?.teams || {})]) {
    for (const p of laneSnap(s, lane)?.pending || []) out.push({ ...p, lane });
  }
  return out;
}

export function needItems(s) {
  if (!s) return [];
  const items = allPending(s).map((p) => ({ ...p, kind: p.tool === 'AskUserQuestion' ? 'question' : 'permission' }));
  for (const g of s.gates || []) items.push({ ...g, kind: 'gate', gateKind: g.kind || '' });
  // One-tap items first (gates, permissions), tall multi-option questions last: nothing quick scrolls away.
  const rank = { gate: 0, permission: 1, question: 2 };
  return items.sort((a, b) => rank[a.kind] - rank[b.kind]);
}

/** Desktop Needs panel shows ONE item open at a time: keep the chosen card while it is still open, else the first unanswered, else the first. */
export function pickCurrent(keys, current, answered = []) {
  if (current && keys.includes(current)) return current;
  return keys.find((k) => !answered.includes(k)) || keys[0] || '';
}

/** Permission summary short enough to read whole in the alarm bar → Allow/Deny may sit right there; longer ones open the sheet. */
export function shortToolLine(tool, input = {}) {
  if (tool !== 'Bash' && tool !== 'WebFetch') return '';
  const line = describeTool(tool, input).trim();
  return line && line.length <= 80 && !line.includes('\n') ? line : '';
}

export function needTitle(i) {
  if (i.kind === 'gate') return `Decision: ${i.question}`;
  if (i.kind === 'question') return i.input?.questions?.[0]?.question || 'Question';
  return `Allow ${i.tool}?`;
}

export function describeTool(tool, input = {}) {
  if (tool === 'Bash') return String(input.command ?? '');
  if (tool === 'Edit' || tool === 'Write') {
    return `${input.file_path}${tool === 'Write' ? `\n\n${String(input.content || '').slice(0, 600)}` : `\n\n- ${String(input.old_string || '').slice(0, 300)}\n+ ${String(input.new_string || '').slice(0, 300)}`}`;
  }
  if (tool === 'WebFetch') return String(input.url ?? '');
  return JSON.stringify(input, null, 2).slice(0, 800);
}

// ---------- top bar ----------
export function foremanState(s) {
  const f = (s.agents || []).find((a) => a.name === 'foreman') || {};
  const needs = needItems(s).length;
  const r = s.runner;
  let state = r
    ? (r.status === 'busy' ? (f.status === 'waiting' ? 'waiting' : f.status === 'working' ? 'working' : 'thinking') : r.status === 'idle' ? 'idle' : 'off')
    : (f.status || 'offline');
  if (needs) state = 'waiting';
  const label = { waiting: `needs you (${needs || 1})`, working: 'working', thinking: 'thinking', idle: 'ready', off: 'asleep', offline: 'offline' }[state] || state;
  const queued = r?.queued || 0;
  return { state, label, queued, needs, text: `foreman · ${label}${queued ? ` · ${queued} queued` : ''}` };
}

/** Stage rail rows: one per lane when there are several, else the global stage. */
export function stageRows(s) {
  const lanes = Object.entries(s.lanes || {});
  const rows = lanes.length > 1
    ? lanes.sort(([a], [b]) => a.localeCompare(b)).map(([lane, l]) => ({ lane, stage: l.stage, task: l.stageTask || null }))
    : [{ lane: null, stage: s.stage, task: s.stageTask || null }];
  return rows.map((r) => {
    const idx = STAGES.indexOf(r.stage);
    return { ...r, steps: STAGES.map((st, i) => ({ stage: st, state: i === idx ? 'now' : i < idx ? 'past' : '', gate: i === idx && st === 'approve', task: i === idx ? r.task : null })) };
  });
}

export function usageText(s) {
  const T = s.metrics?.tokens || {};
  return `${fmt(tokTotal(T))} tok${s.metrics?.cost ? ` · ${money(s.metrics.cost)}` : ''}`;
}

export const reviewCount = (s) => (s.board?.tasks || []).filter((t) => t.status === 'waiting').length;

// ---------- timeline ----------
const SIGNALS = {
  'ci-pass': ['ok', '✅', 'make ci green'],
  'ci-fail': ['bad', '🔴', 'make ci failed'],
  'deploy-start': ['', '🚀', 'deploying {d}'],
  'deploy-ok': ['ok', '🚀', 'deployed {d} → production'],
  'deploy-fail': ['bad', '💥', 'deploy failed: {d}'],
};
export function signalText(e) {
  const [tone, icon, txt] = SIGNALS[e.signal] || ['', '', e.signal];
  return { tone, icon, text: String(txt).replace('{d}', e.detail ?? '') };
}

/** Timeline of one lane → render descriptors. Assistant chat equal to a turn report is skipped (the report shows it). */
export function timelineItems(s, lane) {
  const items = (s.timeline || []).filter((e) => laneOf(e) === lane);
  const turnTexts = new Set(items.filter((e) => e.type === 'turn').map((e) => e.text?.trim()));
  const ev = (e, tone, icon, text) => ({ kind: 'event', key: `${e.type}:${e.ts}`, ts: e.ts, tone, icon, text: String(text ?? '') });
  const out = [];
  for (const e of items) {
    switch (e.type) {
      case 'chat':
        if (e.role === 'human') out.push({ kind: 'human', key: `h:${e.ts}`, ts: e.ts, text: e.text });
        else if (e.role === 'system') out.push(ev(e, 'sys', '⚙︎', `console → foreman: ${String(e.text).split('\n')[0].slice(0, 160)}`));
        else if (!turnTexts.has(e.text?.trim())) out.push({ kind: 'assistant', key: `a:${e.ts}`, ts: e.ts, text: e.text });
        break;
      case 'turn':
        out.push({ kind: 'report', key: `t:${e.ts}`, ts: e.ts, text: e.text || '(no text)', durationS: Math.round((e.durationMs || 0) / 1000), cost: e.turnCost || 0, err: e.ok === false });
        break;
      case 'gate':
        out.push(ev(e, e.action === 'rejected' ? 'bad' : e.action === 'approved' ? 'ok' : '', '🚦', `${e.gate} ${e.action} · ${e.detail}`));
        break;
      case 'permission':
        if (e.action) out.push(ev(e, e.action === 'deny' ? 'bad' : '', '🔐', e.detail));
        break;
      case 'signal': {
        const t = signalText(e);
        out.push(ev(e, t.tone, t.icon, t.text));
        break;
      }
      case 'task': out.push(ev(e, e.action === 'done' ? 'ok' : '', '📋', `${e.task} ${e.action} · ${e.detail}`)); break;
      case 'learn': out.push(ev(e, 'learn', '🧠', `learned: ${e.detail}`)); break;
      case 'janitor': out.push(ev(e, 'janitor', '🧹', e.detail)); break;
      case 'bob': out.push(ev(e, e.failed ? 'bad' : '', '🛟', e.detail)); break;
      case 'night': out.push(ev(e, 'night', e.loop ? '🔁' : '🌙', e.detail)); break;
      case 'cycle': out.push(ev(e, '', '🔁', e.detail)); break;
      case 'runner': out.push(ev(e, e.action === 'exit' && /exited/.test(e.detail) ? 'bad' : '', '⚙︎', `session ${e.action} · ${e.detail}`)); break;
      default: break;
    }
  }
  return out;
}

/**
 * T-092: collapse every run of system/tool events (and interim assistant notes) between your messages and the
 * agent's final replies into ONE 'steps' row → the chat shows what matters: you, the replies, "▸ n steps".
 */
export function groupSteps(items) {
  const out = [];
  let run = null;
  for (const i of items) {
    if (i.kind !== 'event' && i.kind !== 'assistant') { run = null; out.push(i); continue; }
    if (!run) { run = { kind: 'steps', key: `s:${i.key}`, ts: i.ts, items: [] }; out.push(run); }
    run.items.push(i);
  }
  for (const r of out) {
    if (r.kind !== 'steps') continue;
    const last = r.items.at(-1);
    r.count = r.items.length;
    r.lastTs = last.ts;
    r.last = last.kind === 'assistant' ? String(last.text || '').split('\n').find((l) => l.trim()) || '' : `${last.icon} ${last.text}`;
    r.tone = r.items.some((x) => x.tone === 'bad') ? 'bad' : last.tone || '';
  }
  return out;
}

export const lastTurn = (s, lane) => (s.timeline || []).filter((e) => e.type === 'turn' && laneOf(e) === lane).at(-1) || null;
/** Newest timestamp of a reply (turn or assistant chat) per lane, for unread dots. */
export function lastReplyTs(s, lane) {
  const e = (s.timeline || []).filter((x) => laneOf(x) === lane && (x.type === 'turn' || (x.type === 'chat' && x.role !== 'human' && x.role !== 'system'))).at(-1);
  return e?.ts || 0;
}

export const EMPTY_TEXT = {
  foreman: ['Talk to the foreman.', 'Describe a feature, ask for an audit, or say "make it better". Questions, approvals and reports show up here.'],
  'foreman-b': ['Foreman B builds lane B.', 'It works another merge train in parallel. Its reports show up here.'],
  product: ['Brainstorm with Product.', 'Tell it an idea — it asks a few questions and turns it into a backlog card.'],
  quick: ['Quick dev.', 'Small tweaks go straight to production in a few minutes.'],
  ux: ['The UX team.', 'Agree on the UX vision with the UX lead here, then say go — it polishes the whole app overnight on its own branch and ships only when you approve its preview.'],
  bob: ['Bob is first-level support.', 'He triages problems, answers what he can and hands fixes to the team.'],
  janitor: ['The janitor keeps the factory running.', 'Ask why something is slow, or let him do a check-up.'],
};

// ---------- work panel ----------
export const PHASE_ICON = { thinking: '💭', writing: '✍️', preparing: '⌨️', tool: '⚙️', waiting: '✋' };
export function workModel(r, now, connected) {
  if (r && r.status !== 'busy' && r.background?.length) return { kind: 'background', count: r.background.length, names: r.background.map((b) => b.who).join(', ') };
  if (!r || r.status !== 'busy') return null;
  if (!connected) return { kind: 'disconnected' };
  const live = r.live || { phase: 'thinking', label: 'Starting', since: r.turnStarted, chars: 0 };
  return {
    kind: 'live',
    phase: live.phase,
    icon: PHASE_ICON[live.phase] || '',
    label: live.label,
    elapsed: secs(now - live.since),
    chars: live.chars ? fmt(live.chars) : '',
    turn: secs(now - r.turnStarted),
    queued: r.queued || 0,
    stale: now - live.since > 90000 && live.phase !== 'waiting',
    steps: (r.steps || []).slice(-8).map((st) => ({
      state: st.state,
      who: st.who && st.who !== 'foreman' ? st.who : '',
      label: st.label,
      dur: st.state === 'run' ? secs(now - st.ts) : st.ms != null ? secs(st.ms) : '',
    })),
  };
}

// ---------- composer ----------
export const PLACEHOLDER = {
  foreman: 'Tell the foreman what you want…',
  'foreman-b': 'Message foreman B (lane B)…',
  product: 'Tell Product about a feature idea — it becomes a card in the backlog…',
  quick: 'Small tweak? e.g. "make the hub tiles bigger" — goes straight to production in ~4 min…',
  ux: 'Talk UX vision with the UX lead (e.g. "propose how to simplify settings")…',
  bob: 'Tell Bob what is not working — he triages it and hands fixes to the team…',
  janitor: 'Ask the janitor (e.g. "why is it slow?", "check token waste")…',
};
export function composerModel(s, lane, now) {
  const r = laneSnap(s, lane);
  const readOnly = !!s.readOnly;
  const on = !!r && !readOnly;
  const busy = r?.status === 'busy';
  let hint = '';
  if (readOnly) hint = 'Preview · read-only. Talk to the team in the main console';
  else if (!r) hint = 'Read-only here. Talk to the foreman in the main console';
  else if (r.resumeAt > now) hint = `⏸ Usage limit reached · auto-continues at ${clock(r.resumeAt)} — nothing needed from you (send any message to try right away)`;
  else if (busy) hint = `Working for ${ago(r.turnStarted, now)} · new messages are queued${r.queued ? ` (${r.queued} queued)` : ''}`;
  else if (r.status === 'stopped') hint = 'Session asleep · your next message wakes it (resumes the same conversation)';
  return { placeholder: PLACEHOLDER[lane] || PLACEHOLDER.foreman, disabled: !on, chips: lane === 'foreman', canStop: on && busy, busy, hint };
}

// ---------- kanban ----------
export const COLS = [
  { id: 'backlog', title: 'Backlog', hint: 'top is next · drag or use ↑ ↓', st: BACKLOG },
  { id: 'doing', title: 'Team at work', hint: 'one card per lane', st: ['building', 'review'] },
  { id: 'waiting', title: 'Your review', hint: 'open the preview, then approve or give feedback', st: ['waiting'] },
  { id: 'approved', title: 'Shipping', hint: 'merge → CI → deploy', st: ['approved'] },
  { id: 'done', title: 'Done', hint: 'live', st: ['done'] },
];
export function kanbanColumns(tasks = [], { fullSend = false } = {}) {
  return COLS.map((c) => (fullSend && c.id === 'waiting' ? { ...c, title: '🚀 Auto-approved', hint: 'full send — no review, ships automatically' } : c)).map((c) => {
    let list = tasks.filter((t) => c.st.includes(t.status));
    if (c.id === 'done') {
      // newest 12 visible, every older done card stays reachable under "Show N older" (nothing is ever hidden for good)
      list.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
      return { ...c, tasks: list.slice(0, 12), older: list.slice(12), total: list.length };
    }
    list.sort((a, b) => ((b.status === 'changes') - (a.status === 'changes')) || (a.rank ?? 0) - (b.rank ?? 0));
    return { ...c, tasks: list, older: [], total: list.length };
  });
}
export const isBacklog = (t) => BACKLOG.includes(t.status);

/** Cars in front of `id` in its merge train (nearest first). */
export function trainFront(tasks, id) {
  const out = [];
  const seen = new Set();
  let t = tasks.find((x) => x.id === id);
  while (t?.after && !seen.has(t.after)) {
    seen.add(t.after);
    t = tasks.find((x) => x.id === t.after);
    if (t) out.push(t);
  }
  return out;
}
/** Approve check: cars in front that still ride along, and the ones that block shipping. */
export function approveCheck(tasks, id) {
  const front = trainFront(tasks, id).filter((t) => !['done', 'dropped'].includes(t.status));
  const blocked = front.filter((t) => !['waiting', 'approved'].includes(t.status));
  return { front, blocked };
}
/** Keyboard/touch ranking: returns the `before` id for /api/task {action:'rank'} or undefined when it would not move. */
export function rankMove(tasks, id, dir) {
  const list = tasks.filter(isBacklog).sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  const i = list.findIndex((t) => t.id === id);
  if (i < 0) return undefined;
  if (dir === 'top') return i === 0 ? undefined : list[0].id;
  if (dir === 'up') return i === 0 ? undefined : list[i - 1].id;
  if (dir === 'down') return i === list.length - 1 ? undefined : (list[i + 2]?.id ?? null);
  return undefined;
}
export function cardBadge(t) {
  if (t.status === 'changes') return { cls: 'px-badge--fb', text: '🔁 your feedback' };
  if (t.status === 'review') return { cls: '', text: 'in review' };
  if (t.status === 'building') return { cls: 'px-badge--busy', text: 'building' };
  return null;
}

// ---------- stats ----------
export function boardSummary(tasks = []) {
  const c = (st) => tasks.filter((t) => st.includes(t.status)).length;
  return {
    shipped: c(['done']),
    total: tasks.filter((t) => t.status !== 'dropped').length,
    next: c(['backlog', 'spec', 'ready', 'changes']),
    doing: c(['building', 'review']),
    you: c(['waiting']),
    done: c(['done']),
    open: tasks.filter((t) => !['done', 'dropped'].includes(t.status)).slice(0, 6),
  };
}

export function usageModel(s) {
  const T = s.metrics?.tokens || {};
  const spark = s.tokenSpark || [];
  const max = Math.max(1, ...spark);
  const top = (s.agents || []).filter((a) => tokTotal(a.tokens) > 0).sort((a, b) => tokTotal(b.tokens) - tokTotal(a.tokens)).slice(0, 5);
  const tmax = Math.max(1, ...top.map((a) => tokTotal(a.tokens)));
  const input = sumIn(T);
  return {
    output: T.output || 0,
    input,
    cachedPct: input ? Math.round(((T.cacheRead || 0) / input) * 100) : 0,
    cost: s.metrics?.cost || 0,
    ciPass: s.metrics?.ciPass || 0,
    ciTotal: (s.metrics?.ciPass || 0) + (s.metrics?.ciFail || 0),
    spark: spark.map((v) => ({ v, pct: Math.round((v / max) * 100) })),
    top: top.map((a) => ({ name: a.name, total: tokTotal(a.tokens), pct: (tokTotal(a.tokens) / tmax) * 100 })),
  };
}

export function activityText(e) {
  if (e.type === 'dispatch') return `→ ${e.target}: ${e.detail}`;
  if (e.type === 'returned') return `← ${e.target} done`;
  if (e.type === 'guard') return `guard ${e.decision}: ${e.detail}`;
  return e.detail || e.type;
}
export const activityList = (s, n = 40) => (s.activity || []).slice().reverse().slice(0, n).map((e) => ({ ts: e.ts, agent: e.agent, text: activityText(e) }));

export function crewModel(s) {
  const agents = s.agents || [];
  const busy = agents.filter((a) => BUSY.includes(a.status));
  const idle = agents.filter((a) => !busy.includes(a));
  return {
    active: busy.length,
    busy: busy.map((a) => ({ name: a.name, status: a.status, instances: a.instances?.length || 0, detail: a.detail || a.status, since: ago(a.since || a.lastTs, s.now), tokens: sumIn(a.tokens) ? fmt(tokTotal(a.tokens)) : '' })),
    idle: idle.map((a) => ({ name: a.name, role: a.role || '', status: a.status, meta: agentMeta(a, s.now) })),
  };
}
/** Floor meta line per agent (n jobs done / on break / off shift / status · since · ×n). */
export function agentMeta(a, now) {
  if (a.status === 'idle') return a.runs ? `${a.runs} job${a.runs > 1 ? 's' : ''} done` : 'on break';
  if (a.status === 'offline') return 'off shift';
  return `${a.status} · ${ago(a.since || a.lastTs, now)}${a.instances?.length > 1 ? ` · ×${a.instances.length}` : ''}`;
}

// ---------- janitor ----------
export function janitorModel(s, now = s.now) {
  const j = s.janitor;
  const busy = !!j && (j.working || j.status === 'busy');
  const asleep = !j || (!!s.night?.on && !busy);
  const rep = j?.report;
  const fresh = !!rep && now - rep.ts < 15 * 60_000;
  const say = busy ? (j.live?.label ? `🧽 ${j.live.label}…` : '🧽 Inspecting the factory…')
    : fresh ? String(rep.detail).split('\n')[0]
      : !j ? 'Zzz… (napping until the console restarts with my code)'
        : asleep ? `Zzz… one eye open. ${j.say || ''}`.trim()
          : j.say || 'Just mopping. Nothing to see here.';
  return { present: !!j, busy, asleep, say: cut(say, 140) };
}

// ---------- scene ----------
const STATUS_AT = { backlog: 'intake', spec: 'spec', ready: 'plan', building: 'build', changes: 'build', review: 'review', waiting: 'approve', approved: 'ship' };
const RUNNER_STATUS = (r) => (!r ? 'offline' : r.status === 'busy' ? (r.live?.phase === 'waiting' ? 'waiting' : r.live?.phase === 'tool' ? 'working' : 'thinking') : r.working ? 'working' : 'idle');

export function crateAt(t, s) {
  const lane = Object.values(s.lanes || {}).find((l) => l.stageTask === t.id);
  if (lane && CRATE_STATIONS.includes(lane.stage)) return lane.stage;
  if (!lane && t.id === s.stageTask && CRATE_STATIONS.includes(s.stage)) return s.stage;
  return STATUS_AT[t.status] || 'intake';
}

export function latestFlash(s, bootTs) {
  const sig = (s.timeline || []).filter((e) => e.type === 'signal' && FLASH_KINDS.includes(e.signal)).at(-1);
  return sig && sig.ts > bootTs ? { ts: sig.ts, kind: sig.signal } : null;
}

export const isNight = (ts) => { const h = new Date(ts).getHours(); return h >= 22 || h < 7; };

export function shiftOf(s) {
  if (s.readOnly || !s.runner) return 'read-only';
  return s.runner.status === 'busy' ? 'running' : s.runner.status === 'idle' ? 'ready' : 'asleep';
}

export function toSceneModel(s, { bootTs = 0, speaking = null, listening = null } = {}) {
  const tasks = s.board?.tasks || [];
  const lanes = Object.entries(s.lanes || {});
  const hotIds = new Set([s.stageTask, ...lanes.map(([, l]) => l.stageTask)].filter(Boolean));
  const gateTasks = new Set((s.gates || []).map((g) => g.task).filter(Boolean));
  const agents = (s.agents || []).map((a) => ({
    name: a.name, status: a.status, detail: a.detail || '', since: a.since || a.lastTs || 0,
    instances: a.instances?.length || 0, runs: a.runs || 0, role: a.role || '', lane: a.lane || null,
  }));
  // Lane characters always exist on the floor when their lane runs here.
  for (const lane of ['foreman', 'foreman-b', 'ux', 'product', 'quick', 'bob', 'janitor']) {
    const r = laneSnap(s, lane);
    if (r && !agents.some((a) => a.name === lane)) agents.push({ name: lane, status: RUNNER_STATUS(r), detail: r.live?.label || '', since: r.turnStarted || 0, instances: 0, runs: 0, role: LANE_INFO[lane].role });
  }
  const jan = janitorModel(s);
  return {
    now: s.now,
    shift: shiftOf(s),
    fullSend: !!s.fullSend?.on,
    night: isNight(s.now),
    needs: needItems(s).length,
    tokPerMin: (s.tokenSpark || []).at(-1) || 0,
    stages: lanes.length ? lanes.sort(([a], [b]) => a.localeCompare(b)).map(([lane, l]) => ({ lane, stage: l.stage, task: l.stageTask || null })) : [{ lane: 'A', stage: s.stage, task: s.stageTask || null }],
    agents,
    crates: tasks.filter((t) => t.status in STATUS_AT).map((t) => ({
      id: t.id, title: t.title || '', status: t.status, size: ['S', 'M', 'L'].includes(t.size) ? t.size : null,
      train: t.train || null, after: t.after || null, at: crateAt(t, s),
      hot: hotIds.has(t.id), needsYou: t.status === 'waiting' || gateTasks.has(t.id), changes: t.status === 'changes',
    })),
    shipping: { now: s.shipping?.now || null, queue: s.shipping?.queue || [] },
    doneCount: tasks.filter((t) => t.status === 'done').length,
    janitor: { present: jan.present, busy: jan.busy, asleep: jan.asleep, say: jan.say },
    pa: (s.activity || []).slice(-5).reverse().map((e) => ({ agent: e.agent, text: activityText(e), ts: e.ts })),
    flash: latestFlash(s, bootTs),
    speaking,
    listening,
  };
}
