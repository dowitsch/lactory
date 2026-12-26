// Console v2 R8b — "How a card travels" walkthrough: pure steps data + helpers (DOM lives in tour.js).
// `units` are the data-unit ids on the Factory map.
export const STEPS = [
  { units: ['product', 'bob'], title: 'An idea comes in', text: 'You brainstorm with Product, or a user files a ticket with Bob. Either way it becomes a card.' },
  { units: ['kanban'], title: 'It lands on the Kanban', text: 'The card waits in the backlog until a lane is free.' },
  { units: ['laneA', 'laneB'], title: 'A lane picks it up', text: 'A foreman takes the card: spec, plan, then specialist agents build it, tests first.' },
  { units: ['laneA', 'laneB'], title: 'Checked before it moves', text: 'make ci must be green and the reviewers must say PASS. Then it waits for your Approve.' },
  { units: ['ship'], title: 'The shipper takes it live', text: 'It merges into main, runs all tests again and deploys.' },
  { units: ['prod'], title: 'Live for your users', text: 'Smoke-tested in production. Done.' },
  { units: ['janitor', 'ux'], title: 'Loops take a shortcut', text: 'The janitor and the UX team skip the board: each round they ship one small improvement straight to the shipper.' },
];

/** Step i, clamped into range. */
export function stepAt(i, steps = STEPS) {
  const n = steps.length;
  const k = Number.isFinite(i) ? Math.trunc(i) : 0;
  return steps[Math.min(Math.max(k, 0), n - 1)];
}

/** "Step 3 of 7" (1-based display of 0-based i, clamped). */
export function stepLabel(i, n) {
  const k = Number.isFinite(i) ? Math.trunc(i) : 0;
  return `Step ${Math.min(Math.max(k, 0), Math.max(n - 1, 0)) + 1} of ${n}`;
}

/** Only the unit ids that exist on the map. */
export function presentUnits(step, idsOnMap) {
  const have = new Set(idsOnMap);
  return step.units.filter((id) => have.has(id));
}

/** Steps with at least one unit on the map; each gets `units` reduced to the present ones. */
export function visibleSteps(idsOnMap, steps = STEPS) {
  return steps.map((s) => ({ ...s, units: presentUnits(s, idsOnMap) })).filter((s) => s.units.length > 0);
}
