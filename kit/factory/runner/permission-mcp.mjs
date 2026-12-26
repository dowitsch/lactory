#!/usr/bin/env node
// Minimal stdio MCP server (zero deps) exposing one tool: `approve`.
// Claude Code calls it via --permission-prompt-tool mcp__factory__approve whenever a tool
// needs permission (and for AskUserQuestion). We forward the request to the factory
// dashboard and block until the human answers there.
import readline from 'node:readline';
import fs from 'node:fs';

const URL_BASE = process.env.FACTORY_URL || `http://127.0.0.1:${process.env.FACTORY_PORT || (await import('../lib/project.mjs')).project.consolePort}`;
const TOKEN = process.env.FACTORY_TOKEN || '';
const LOG = process.env.FACTORY_MCP_LOG;
const log = (...a) => LOG && fs.appendFileSync(LOG, `${new Date().toISOString()} ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`);

const calls = new Map(); // MCP request id → { ctl, args }
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');

const withdraw = (args) => fetch(`${URL_BASE}/api/permission-withdraw`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-factory-token': TOKEN }, body: JSON.stringify(args) }).catch(() => {});
// Claude Code aborts an MCP call after 30 min without "response or progress". With a progress token we send a heartbeat;
// without one we answer at 25 min ourselves, so the agent gets a useful answer instead of a timeout error and the card can't turn into a zombie.
const NO_PROGRESS_CAP_MS = Number(process.env.FACTORY_ASK_CAP_MS || 25 * 60_000);
const AWAY = { behavior: 'deny', message: 'The human has not answered within 25 minutes (away). Do NOT re-ask now and do not wait: write the open question into your report / the card note, take the recommended option if it is safe and reversible, otherwise park that decision and continue with other work.' };

async function decide(args, ctl) {
  if (process.env.FACTORY_PERMISSION_TEST === 'allow') return { behavior: 'allow', updatedInput: args.input };
  // Long-poll the dashboard until the human decides (fetch gives up after 5 min → we re-POST; the console re-attaches to the same card).
  for (;;) {
    if (ctl.cancelled) return null;
    if (!ctl.progress && Date.now() - ctl.start > NO_PROGRESS_CAP_MS) { await withdraw(args); return AWAY; }
    try {
      const res = await fetch(`${URL_BASE}/api/permission`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-factory-token': TOKEN },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(ctl.progress ? 4 * 60_000 : Math.max(5_000, Math.min(4 * 60_000, NO_PROGRESS_CAP_MS - (Date.now() - ctl.start)))),
      });
      if (res.ok) return await res.json();
      log('dashboard status', res.status);
    } catch (e) {
      if (e?.name === 'TimeoutError') continue; // our own long-poll timeout → re-POST at once (the console re-attaches)
      log('dashboard unreachable', String(e));
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

const TOOL = {
  name: 'approve',
  description: 'Asks the human in the factory dashboard to allow or deny a tool call.',
  inputSchema: {
    type: 'object',
    properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } },
    required: ['tool_name', 'input'],
  },
};

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg;
  if (method === 'initialize') {
    return send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'factory', version: '1.0.0' } } });
  }
  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: [TOOL] } });
  if (method === 'tools/call') {
    log('request', params?.arguments);
    const args = params?.arguments || {};
    const ctl = { start: Date.now(), cancelled: false, progress: params?._meta?.progressToken ?? null };
    calls.set(id, { ctl, args });
    let n = 0;
    const beat = ctl.progress == null ? null : setInterval(() => send({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: ctl.progress, progress: ++n, message: 'waiting for the human' } }), 60_000);
    const decision = await decide(args, ctl);
    if (beat) clearInterval(beat);
    calls.delete(id);
    log('decision', decision);
    if (!decision) return; // cancelled by Claude Code — nobody listens any more
    return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(decision) }] } });
  }
  if (method === 'notifications/cancelled') { // Claude Code gave up on a call → drop its card so the human never answers a zombie
    const c = calls.get(params?.requestId);
    if (c) { c.ctl.cancelled = true; withdraw(c.args); calls.delete(params.requestId); }
    return;
  }
  if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
  if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32601, message: `unknown method ${method}` } });
});
