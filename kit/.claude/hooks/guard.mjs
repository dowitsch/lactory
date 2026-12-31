#!/usr/bin/env node
// Safety guard (PreToolUse). deny = never allowed. ask = human in the loop decides.
import { appendEvent, board, readStdin, readJSON, paths } from '../../factory/lib/store.mjs';
import { project } from '../../factory/lib/project.mjs';

// optional, only in factories that have it: a missing file must never take the whole guard down
const { tvViolation } = await import('../../factory/tv/policy.mjs').catch(() => ({ tvViolation: () => null }));

const h = readStdin();
const tool = h.tool_name;
const input = h.tool_input || {};
const agent = h.agent_type || 'foreman';

const DENY_BASH = [
  [/\brm\s+-[a-z]*r[a-z]*f?[a-z]*\s+(\/|~|\$HOME|\.\.?)(\s|$)/i, 'Recursive delete of root/home/project.'],
  [/\bgit\s+push\b.*(--force|-f\b)(?!-with-lease)/, 'Force-push is not allowed. Use --force-with-lease after asking.'],
  [/\bgit\s+reset\s+--hard\s+origin/, 'Hard reset to remote destroys local work.'],
  [/APP_ENV=production|--env=production/, 'Factory never touches production.'],
  [/\bcomposer\b.*--no-dev.*install|\bphp\s+artisan\s+down\b/, 'Production-only commands are blocked in dev.'],
  // janitor 2026-12-25 ("Rethinking Claude Code best practices": deny what you can't undo)
  // anchored to command position (start of a line, or after ; & |) so commit messages/reports that mention them don't match
  [/(^|[;&|]\s*)git(\s+-C\s+\S+)?\s+clean\s+-[a-z]*x/im, 'git clean with -x also deletes ignored files (vendor, storage, secrets) — use -fd.'],
  [/(^|[;&|]\s*)git(\s+-C\s+\S+)?\s+stash\s+clear\b/m, 'The stash stack is shared by every worktree and lane — drop only your own entry by its tag.'],
  // janitor 2026-12-31: a process listing with the environment put a token into a session log
  [/(^|[;&|(]\s*|\bsudo\s+)ps\s+([^|;&\n]*\s)?[axuwflj]*e[axuwflje]*(?=\s|$|[|;&)])/m, 'ps with the e flag prints every process environment (secrets) into the log. Use: ps -eo pid,etimes,args'],
  [/\/proc\/[^\s\/]+\/environ\b/, 'Process environments hold secrets that would end up in the session log. Use: ps -eo pid,etimes,args'],
];
// The guard and the harness settings are the factory's safety net: only the janitor (its own worktree) edits them.
const SAFETY_NET = /\/\.claude\/(hooks\/|settings[^/]*\.json$)/;

const ASK_BASH = [
  [/\bmake\s+(deploy|prod-(artisan|sql|ssh))\b|scripts\/deploy\.sh/, 'Acts on production. Gate: deploy.'],
  [/\bdocker\s+compose\s+down\b.*(-v|--volumes)/, 'Deletes database volumes.'],
  [/\b(migrate:fresh|migrate:reset|db:wipe)\b|make\s+fresh/, 'Wipes the dev database.'],
  [/\bdrop\s+(table|database|schema)\b|\btruncate\s+(table\s+)?["`]?[a-z_][\w.]*["`]?\s*(;|cascade|restart|$)/i, 'Destructive SQL.'],
  [/\bgit\s+(push|merge|rebase|branch\s+-D|checkout\s+--\s|clean\s+-f)/, 'Changes git history or remote.'],
  [/\b(composer\s+(require|remove|update)|npm\s+(install|i|uninstall|update)\s+\S)|make\s+(composer|npm)\s+ARGS="?(require|remove|update|install|i|uninstall)/, 'Adds/changes dependencies (gate: dependency).'],
  [/\bcurl\b.*\|\s*(ba)?sh/, 'Pipes remote script into shell.'],
];

const PROTECTED_EDIT = [
  [/(^|\/)\.env$/, 'Real .env — edit .env.example instead, or ask the human.'],
  [/(^|\/)(vendor|node_modules|public\/build)\//, 'Generated/vendor code. Change the source instead.'],
  [/(^|\/)(composer|package)-?lock\.json$|composer\.lock$/, 'Lockfiles change only via composer/npm.'],
  [/(^|\/)resources\/js\/(actions|routes|wayfinder)\//, 'Wayfinder output is generated.'],
];

function out(decision, reason) {
  appendEvent({ type: 'guard', agent, decision, tool, detail: reason });
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: `🛡 factory guard: ${reason}` },
  }));
  process.exit(0);
}

if (tool === 'Bash') {
  const cmd = input.command || '';
  for (const [re, why] of DENY_BASH) if (re.test(cmd)) out('deny', why);
  // LG TV hard limits (factory/tv/policy.mjs). Agents never count as 'the human' for night power-on.
  const tv = tvViolation(cmd);
  if (tv) out('deny', tv);
  // Kanban: the human's "Approve" on a card is the deploy approval for that card.
  if (/^\s*make\s+deploy\s*$/.test(cmd) && board().tasks.some((t) => t.status === 'approved')) process.exit(0);
  // Feature branches are local and reversible: merging/deleting feat/* (and the janitor's factory-tuning) needs no human.
  if (/^\s*git\s+(merge\s+(--no-ff\s+|--ff-only\s+|--squash\s+|-m\s+("[^"]*"|'[^']*')\s+)*(feat\/T-\d+|factory-tuning)|branch\s+-D\s+feat\/T-\d+)\s*$/.test(cmd)) process.exit(0);
  // Packages cleared by `factory dep` (popular + maintained) install without a human.
  const add = cmd.match(/^\s*(?:make\s+(composer|npm)\s+ARGS=["']?(?:require|install|i)\s+([^"';&|]+)["']?|(?:docker\s+compose\s+exec\s+(?:-T\s+)?\S+\s+)?(composer)\s+require\s+([^;&|]+)|(?:docker\s+compose\s+exec\s+(?:-T\s+)?\S+\s+)?(npm)\s+(?:install|i)\s+([^;&|]+))\s*$/);
  if (add) {
    const mgr = add[1] || add[3] || add[5];
    const pkgs = (add[2] || add[4] || add[6]).trim().split(/\s+/).filter((a) => !a.startsWith('-'));
    const norm = (p) => (mgr === 'npm' ? p.replace(/(.)@.*$/, '$1') : p.replace(/[:@].*$/, '').toLowerCase());
    const allow = readJSON(`${paths.specs}/../dep-allow.json`, {});
    if (pkgs.length && pkgs.every((p) => allow[`${mgr}:${norm(p)}`]?.until > Date.now())) process.exit(0);
  }
  for (const [re, why] of ASK_BASH) if (re.test(cmd)) out('ask', why);
}

if (['Edit', 'Write', 'NotebookEdit'].includes(tool)) {
  const file = input.file_path || input.notebook_path || '';
  if (SAFETY_NET.test(file) && !file.startsWith(`${project.dirs.janitor}/`)) out('deny', 'Guard hooks and .claude/settings are the safety net — only the janitor changes them (tell janitor what you need).');
  for (const [re, why] of PROTECTED_EDIT) {
    if (re.test(file)) out(/\.env$/.test(file) ? 'ask' : 'deny', why);
  }
}
process.exit(0);
