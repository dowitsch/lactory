/** Weekly usage pace. resetAt = any known weekly reset (ISO), budget = what a week held before the limit hit (an estimate),
 *  spent = since the last reset → when it runs out at this pace. Under 6 h into the week there is no pace yet. Pure. */
const H = 3600_000, WEEK = 7 * 24 * H;
export function weekPace({ resetAt, budget, spent = 0, now }) {
  const r = Date.parse(resetAt); const start = r + Math.floor((now - r) / WEEK) * WEEK; const end = start + WEEK;
  const hoursIn = (now - start) / H; const perDay = hoursIn > 0 ? (spent / hoursIn) * 24 : 0;
  const outAt = perDay > 0 ? now + (Math.max(0, budget - spent) / perDay) * 24 * H : Infinity;
  const iso = (t) => new Date(t).toISOString().slice(5, 16).replace('T', ' ');
  const early = hoursIn >= 6 && outAt < end;
  const tail = early ? ` — runs out ~${iso(outAt)} UTC: slow optional work, cheaper models for mechanical slices` : hoursIn < 6 ? ' · too early for a pace' : '';
  return { hoursIn, perDay, outAt, end, early, line: `${early ? '❌' : '✅'} WEEK limit: ~$${Math.round(spent)} of ~$${budget} used (estimate) · pace $${Math.round(perDay)}/day, even pace $${Math.round(budget / 7)}/day · reset ${iso(end)} UTC${tail}` };
}
