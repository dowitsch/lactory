// Token usage collector. Reads Claude Code transcripts incrementally (offset per file),
// dedupes per message id, and emits `usage` events with deltas per agent.
import fs from 'node:fs';
import path from 'node:path';
import { STATE, appendEvent, readJSON, writeJSON, withLock } from './store.mjs';

const FILE = path.join(STATE, 'usage-offsets.json');
const KEEP_IDS = 40;

const pick = (u = {}) => ({
  input: u.input_tokens || 0,
  output: u.output_tokens || 0,
  cacheRead: u.cache_read_input_tokens || 0,
  cacheWrite: u.cache_creation_input_tokens || 0,
});

/** Resolve the transcript file for a hook payload → { file, agent } */
export function transcriptFor(h) {
  if (h.agent_type && h.agent_id) {
    const candidates = [
      h.agent_transcript_path,
      h.transcript_path && h.session_id
        ? path.join(path.dirname(h.transcript_path), h.session_id, 'subagents', `agent-${h.agent_id}.jsonl`)
        : null,
      h.transcript_path?.includes('/subagents/') ? h.transcript_path : null,
    ].filter(Boolean);
    const file = candidates.find((f) => fs.existsSync(f));
    return file ? { file, agent: h.agent_type } : null;
  }
  return h.transcript_path ? { file: h.transcript_path, agent: process.env.FACTORY_ROLE || 'foreman' } : null;
}

/** Read new bytes of `file`, emit one usage event with the delta. Returns the delta or null. */
export function collect(file, agent, extra = {}) {
  return withLock('usage', () => {
    const db = readJSON(FILE, { files: {} });
    const st = db.files[file] || { offset: 0, ids: {} };
    let size;
    try { size = fs.statSync(file).size; } catch { return null; }
    if (size < st.offset) Object.assign(st, { offset: 0, ids: {} });
    if (size === st.offset) return null;

    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(size - st.offset);
    fs.readSync(fd, buf, 0, buf.length, st.offset);
    fs.closeSync(fd);
    const text = buf.toString('utf8');
    const lastNl = text.lastIndexOf('\n');
    if (lastNl < 0) return null; // wait for a full line
    st.offset += Buffer.byteLength(text.slice(0, lastNl + 1));

    const delta = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    let model = null;
    let context = 0;
    for (const line of text.slice(0, lastNl).split('\n')) {
      if (!line.includes('"usage"')) continue;
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      const m = e.message;
      if (!m?.usage || !m.id) continue;
      const now = pick(m.usage);
      const before = st.ids[m.id] || { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
      for (const k of Object.keys(delta)) delta[k] += Math.max(0, now[k] - before[k]);
      st.ids[m.id] = now;
      model = m.model || model;
      context = now.input + now.cacheRead + now.cacheWrite; // size of the prompt = context in use
    }
    const ids = Object.keys(st.ids);
    if (ids.length > KEEP_IDS) for (const id of ids.slice(0, ids.length - KEEP_IDS)) delete st.ids[id];
    db.files[file] = st;
    writeJSON(FILE, db);

    const total = delta.input + delta.output + delta.cacheRead + delta.cacheWrite;
    if (!total) return null;
    appendEvent({ type: 'usage', agent, ...delta, context, model, ...extra });
    return delta;
  });
}
