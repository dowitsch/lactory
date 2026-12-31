/** Ordered pause: the card's LAST note says "PAUSED … until HH:MM UTC" → end time in ms, else 0.
 *  Used by the team loop (no nudges, no stuck alarm) and janitor-health (⚠ instead of ❌). A newer note ends the pause. */
export function pausedUntil(task) {
  const n = (task?.notes || []).at(-1);
  const m = /^PAUSED\b.*?\buntil (\d{2}):(\d{2}) UTC/.exec(n?.text || '');
  const at = Date.parse(n?.at || '');
  if (!m || !at) return 0;
  const end = new Date(at).setUTCHours(+m[1], +m[2], 0, 0);
  return end > at ? end : end + 86400e3; // "until 04:45" written in the evening = tomorrow
}
