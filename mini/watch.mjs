// 🔔 Watching without a janitor: the console checks itself (no tokens) and only a real problem wakes the Chief.
// edit(file, [[from, to, all?], …]) must fail when a text is not found; home = the mini factory's folder.
export function watchEdits(edit, home) {
  edit('factory/server/server.mjs', [
    ["if (reason !== lastAlarm) { lastAlarm = reason; chiefInbox(", "const k = reason.replace(/(?<!T-)\\b\\d+/g, '#'); // the same problem again only after 2 h\n    if (Date.now() - (told[k] || 0) > 2 * 3600_000) { told[k] = Date.now(); chiefInbox("],
    ["let lastAlarm = '';", 'const told = {};'],
    ['  // 2) work exists, nobody works, the team loop gave up (stuck counter)', "  const rb = laneB?.snapshot();\n  if (rb?.status === 'busy' && rb.live && now - rb.live.since > 20 * 60_000 && !(rb.background || []).length && !rb.pending.length) wakeJanitor('builder B busy but silent for 20+ min — hung tool?');\n  if (hasWork && rb && !rb.working && (nudgeState.B?.repeats || 0) >= 4) wakeJanitor(`builder B loop stuck: ${nudgeState.B?.key}`);\n  // 2) work exists, nobody works, the team loop gave up (stuck counter)"],
    ["setInterval(() => {\n  if (!janitor) return;\n  execFile(process.execPath, [path.join(paths.agents, '../../factory/bin/janitor-health.mjs')]", "setInterval(() => { // also without a janitor: wakeJanitor tells the Chief\n  execFile(process.execPath, [path.join(paths.agents, '../../factory/bin/janitor-health.mjs')]"],
  ]);
  edit('factory/bin/janitor-health.mjs', [
    ['path.join(os.homedir(), `foli-lane-${lane.toLowerCase()}`)', `'${home}/lane-b'`],
    ['${os.homedir()}/foli-factory', `${home}/console`, true],
    ["path.join(os.homedir(), 'foli-factory')", `'${home}/console'`],
  ]);
}
