#!/usr/bin/env node
// Activity tracker: turns every Claude Code hook into a factory event for the dashboard.
// Must never block or fail the session → always exit 0.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { appendEvent, readStdin, updateSession, config, ROOT } from '../../factory/lib/store.mjs';
import { collect, transcriptFor } from '../../factory/lib/usage.mjs';
import { project } from '../../factory/lib/project.mjs';

const CODE = /^(app|config|database|resources|routes|tests|lang)\/.*\.(php|vue|ts|js|css)$|^(bootstrap\/app\.php|composer\.json|package\.json|vite\.config\.ts)$/;
const isCode = (f) => CODE.test(path.relative(ROOT, f || ''));

function summarize(tool, input = {}) {
  const short = (s, n = 90) => (s && s.length > n ? `${s.slice(0, n)}…` : s || '');
  const rel = (p) => path.relative(ROOT, p || '');
  switch (tool) {
    case 'Bash': return short(input.description || input.command);
    case 'Read': return `read ${rel(input.file_path)}`;
    case 'Edit': return `edit ${rel(input.file_path)}`;
    case 'Write': return `write ${rel(input.file_path)}`;
    case 'NotebookEdit': return `edit ${rel(input.notebook_path)}`;
    case 'Grep': return `search "${short(input.pattern, 40)}"`;
    case 'Glob': return `find ${short(input.pattern, 50)}`;
    case 'WebFetch': return `fetch ${short(input.url, 60)}`;
    case 'WebSearch': return `search web "${short(input.query, 50)}"`;
    case 'Skill': return `skill ${input.skill || ''}`;
    case 'TodoWrite': return 'update todo list';
    case 'AskUserQuestion': return short(input.questions?.[0]?.question || 'question for you');
    default:
      if (tool?.startsWith('mcp__')) return `${tool.split('__').slice(1).join(' › ')}`;
      return tool || '';
  }
}

function notify(title, message) {
  if (!config().notify || process.platform !== 'darwin') return;
  const esc = (s) => String(s).replace(/["\\]/g, '').slice(0, 180);
  execFile('osascript', ['-e', `display notification "${esc(message)}" with title "${esc(title)}" sound name "Glass"`], () => {});
}

const h = readStdin();
const ev = h.hook_event_name;
const MAIN = process.env.FACTORY_ROLE || 'foreman'; // the runner sets FACTORY_ROLE=product for the product chat agent
const agent = h.agent_type || MAIN;
const base = { session: h.session_id?.slice(0, 8), agentId: h.agent_id || null };
const tool = h.tool_name;
const isSpawn = tool === 'Agent' || tool === 'Task';

try {
  switch (ev) {
    case 'SessionStart':
      appendEvent({ ...base, type: 'status', agent: MAIN, status: 'idle', detail: `session ${h.source || 'start'}` });
      break;
    case 'UserPromptSubmit':
      appendEvent({ ...base, type: 'prompt', agent: MAIN, status: 'thinking', detail: (h.prompt || '').slice(0, 160) });
      break;
    case 'PreToolUse':
      if (isSpawn) {
        const target = h.tool_input?.subagent_type || 'general-purpose';
        appendEvent({ ...base, type: 'dispatch', agent, status: 'working', target, detail: h.tool_input?.description || '' });
      } else if (tool === 'AskUserQuestion') {
        appendEvent({ ...base, type: 'status', agent, status: 'waiting', detail: summarize(tool, h.tool_input) });
        notify(`${project.title} factory needs you`, summarize(tool, h.tool_input));
      } else {
        appendEvent({ ...base, type: 'tool', agent, status: 'working', tool, detail: summarize(tool, h.tool_input) });
      }
      break;
    case 'PostToolUse':
      if (isSpawn) {
        appendEvent({ ...base, type: 'returned', agent, status: 'thinking', target: h.tool_input?.subagent_type || 'general-purpose', detail: h.tool_input?.description || '' });
      } else {
        appendEvent({ ...base, type: 'status', agent, status: 'thinking', tool, detail: '' });
        if ((tool === 'Edit' || tool === 'Write') && isCode(h.tool_input?.file_path)) {
          if (MAIN === 'foreman') updateSession({ lastEdit: Date.now() }); // other lanes work in their own trees
        }
      }
      break;
    case 'PostToolUseFailure':
      appendEvent({ ...base, type: 'error', agent, status: 'thinking', tool, detail: `${tool} failed` });
      break;
    case 'SubagentStart':
      appendEvent({ ...base, type: 'status', agent, status: 'thinking', detail: 'started' });
      break;
    case 'SubagentStop':
      appendEvent({ ...base, type: 'status', agent, status: 'idle', detail: (h.last_assistant_message || 'finished').replace(/\s+/g, ' ').slice(0, 200) });
      break;
    case 'Notification': {
      const t = h.notification_type || '';
      if (/permission_prompt|agent_needs_input|elicitation_dialog|elicitation_url_dialog/.test(t)) {
        appendEvent({ ...base, type: 'status', agent, status: 'waiting', detail: h.message || 'needs your input' });
        notify(`${project.title} factory needs you`, h.message || 'Approval needed');
      } else if (t === 'idle_prompt') {
        appendEvent({ ...base, type: 'status', agent: MAIN, status: 'idle', detail: 'waiting for your next message' });
      }
      break;
    }
    case 'Stop':
      appendEvent({ ...base, type: 'status', agent: MAIN, status: 'idle', detail: 'turn finished' });
      break;
    case 'PreCompact':
      appendEvent({ ...base, type: 'status', agent: MAIN, status: 'thinking', detail: 'compacting context' });
      break;
    case 'SessionEnd':
      appendEvent({ ...base, type: 'session-end', agent: MAIN, status: 'offline', detail: h.reason || 'session ended' });
      break;
  }
} catch {}

// Token usage: read new transcript lines after each step (incremental, cheap).
try {
  if (['PostToolUse', 'PostToolUseFailure', 'Stop', 'SubagentStop', 'UserPromptSubmit', 'PreCompact'].includes(ev)) {
    const t = transcriptFor(h);
    if (t) collect(t.file, t.agent, { session: base.session });
    // A finished subagent may have unread lines in the parent transcript too
    if (ev === 'SubagentStop' && h.transcript_path) collect(h.transcript_path, MAIN, { session: base.session });
  }
} catch {}
process.exit(0);
