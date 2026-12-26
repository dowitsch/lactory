#!/usr/bin/env node
// 🛡 Chief Janitor guard (PreToolUse hook, passed via --settings). Mechanical part of the human's hard limits for the
// cross-factory layer: production of ANY factory, secrets, pushes, deleting factories/state. Fail closed on bad input.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const deny = (reason) => {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `🛡 chief guard: ${reason}` } }));
  process.exit(0);
};

/** Paths no chief action may touch: every factory's production dir on this host. Pure given the registry. */
export function prodDirs(projects, readEnv = (f) => fs.readFileSync(f, 'utf8')) {
  const out = [];
  for (const p of projects) {
    for (const d of p.prodDirs || []) out.push(String(d).replace(/^~(?=\/)/, os.homedir())); // adopted factories: declared by af adopt --prod-dir
    if (!p.home) continue;
    try {
      const env = readEnv(path.join(p.home, 'project.env'));
      const ssh = (env.match(/^PROD_SSH=(\S*)/m) || [])[1];
      const dir = (env.match(/^PROD_DIR=(\S+)/m) || [])[1];
      if (dir && !ssh) out.push(dir.replace(/^~(?=\/)/, os.homedir()));
    } catch { /* no project.env */ }
  }
  return out;
}

/** The decision for one tool call (null = allow). Pure. */
/** Trees of adopted factories (their own layout and console code): the Chief talks to their janitor, never edits them. Pure. */
export const adoptedTrees = (projects) => projects.filter((p) => p.kind === 'adopted').flatMap((p) => [p.team, p.run?.cwd]).filter(Boolean);

export function decide(tool, input, { prod = [], trees = [], home = os.homedir(), afHome = path.join(os.homedir(), '.agent-factory'), factories = path.join(os.homedir(), 'factories') } = {}) {
  const what = String(input?.command || input?.file_path || input?.notebook_path || '');
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const d of prod) if (new RegExp(`${esc(d)}(/|\\s|$|["'])`).test(what)) return `production of a factory (${d}) — only that factory's approved cards touch it`;
  if (/compose\.prod\.yaml|\bmake\s+(-\S+\s+)*(deploy|prod-)|scripts\/deploy\.sh/.test(what) && tool === 'Bash') return 'production deploys run only through a factory\'s shipper';
  if (/\bgit\s+(\S+\s+)*push\b/.test(what)) return 'never push — the human pushes';
  const envFile = /(^|[\s/"'=])\.env(\.(?!example)[\w-]+)?(\s|$|["'])/.test(what);
  if (['Edit', 'Write', 'NotebookEdit'].includes(tool) && (envFile || /project\.env$/.test(what))) return 'never edit .env / project.env';
  if (tool === 'Bash' && envFile) return 'secrets stay in .env files — never read or write them from a chief session';
  if (tool === 'Bash' && /project\.env/.test(what) && /(>|\btee\b|sed\s+-i|\bcp\b|\bmv\b|\brm\b|\btruncate\b)/.test(what)) return 'never edit project.env';
  if (tool === 'Bash') {
    const rm = /\brm\s+(-\w*[rR]\w*\s+)+/;
    if (rm.test(what) && (what.includes(factories) || what.includes(afHome) || /~\/factories|~\/\.agent-factory/.test(what))) return 'never delete factories or HQ state';
    if (/docker\s+(volume\s+rm|volume\s+prune|system\s+prune)|compose\s+(\S+\s+)*down\s+(-\S+\s+)*-v\b/.test(what)) return 'never delete docker volumes (user data)';
    if (/\bgit\s+(\S+\s+)*branch\s+-D\b|\bgit\s+(\S+\s+)*push\b|\bgit\s+(\S+\s+)*reset\s+--hard\b/.test(what) && /factories\/[^/\s]+\/app\b/.test(what)) return 'never rewrite a factory team tree (branches with unshipped work)';
  }
  for (const t of trees) {
    const inTree = new RegExp(`${esc(t)}(/|\\s|$|["'])`).test(what);
    if (inTree && ['Edit', 'Write', 'NotebookEdit'].includes(tool)) return `${t} belongs to an adopted factory — tell its janitor (af tell <slug> janitor "…")`;
    if (inTree && tool === 'Bash' && /(\brm\s|\bmv\s|>\s*\S|\bgit\s+(\S+\s+)*(reset|checkout|clean|branch\s+-D|commit|merge|rebase|stash))/.test(what)) return `${t} belongs to an adopted factory — read only for the Chief`;
  }
  if (['Edit', 'Write', 'NotebookEdit'].includes(tool)) {
    if (/\/factories\/[^/]+\/(app|console|lane-[^/]+|quick|bob)\/(app|resources|routes|database|tests)\//.test(what)) return 'application code belongs to that factory\'s team — tell its janitor/foreman';
    if (/\/\.claude\/hooks\/|\.claude\/settings\.json$/.test(what) && !what.includes('/.agent-factory/chief/')) return 'guard hooks/settings of a factory change only through the kit + af sync';
  }
  return null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const h = JSON.parse(fs.readFileSync(0, 'utf8'));
    const afHome = process.env.AF_HOME || path.join(os.homedir(), '.agent-factory');
    let projects = [];
    try { projects = JSON.parse(fs.readFileSync(path.join(afHome, 'projects.json'), 'utf8')).projects || []; } catch {}
    const reason = decide(h.tool_name, h.tool_input || {}, { prod: prodDirs(projects), trees: adoptedTrees(projects), afHome, factories: process.env.AF_FACTORIES || path.join(os.homedir(), 'factories') });
    if (reason) deny(reason);
    process.exit(0);
  } catch (e) {
    deny(`unreadable hook input (fail closed): ${e.message}`);
  }
}
