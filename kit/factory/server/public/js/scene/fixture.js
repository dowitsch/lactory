// SceneModel fixtures for scene-lab.html and tests. Mirrors S3's toSceneModel() output (plan §5.0).

const NOW = Date.UTC(2026, 11, 20, 15, 30);
const min = (m) => NOW - m * 60000;

const CREW = [
  'product-owner', 'requirements-engineer', 'ux-critic', 'architect', 'laravel-engineer', 'laravel-engineer-junior',
  'vue-engineer', 'vue-engineer-junior', 'ui-designer', 'tv-engineer', 'test-engineer', 'browser-qa', 'code-reviewer',
  'security-auditor', 'quality-auditor', 'release-manager', 'devops-engineer', 'homelab-engineer', 'retro-coach',
];

function agents(busy = {}, { offline = [] } = {}) {
  const lanes = ['foreman', 'product', 'quick', 'bob', 'janitor', 'ux'];
  return [...lanes, ...CREW, ...Object.keys(busy).filter((n) => !CREW.includes(n) && !lanes.includes(n))].map((name, i) => {
    const b = busy[name];
    const status = b ? b[0] : offline.includes(name) ? 'offline' : 'idle';
    return { name, status, detail: b ? b[1] || '' : '', since: min(b ? b[2] ?? 3 : 40), instances: b?.[3] || 1, runs: i % 4, role: '' };
  });
}

const crate = (id, title, status, at, extra = {}) => ({ id, title, status, size: 'M', train: null, after: null, at, hot: false, needsYou: status === 'waiting', changes: status === 'changes', ...extra });

const base = {
  now: NOW, shift: 'ready', fullSend: false, night: false, needs: 0, tokPerMin: 0,
  stages: [{ lane: 'A', stage: 'intake', task: null }],
  agents: agents(), crates: [], shipping: { now: null, queue: [] }, doneCount: 42,
  janitor: { present: true, busy: false, asleep: false, say: 'Floor is clean. Tokens look healthy.' },
  pa: [], flash: null, speaking: null, listening: null,
};

const pa = [
  { agent: 'foreman', text: '→ vue-engineer: S3 app shell', ts: min(1) },
  { agent: 'ui-designer', text: '← ui-designer done', ts: min(2) },
  { agent: 'guard', text: 'guard allow: make ci', ts: min(3) },
  { agent: 'foreman', text: '→ architect: plan T-091', ts: min(6) },
  { agent: 'test-engineer', text: 'ci-pass', ts: min(9) },
];

export const SCENE_FIXTURES = {
  quiet: { ...base, janitor: { present: true, busy: false, asleep: false, say: 'Quiet shift. I mopped the build bay.' }, pa: [] },

  busy: {
    ...base, shift: 'running', tokPerMin: 2600,
    stages: [{ lane: 'A', stage: 'build', task: 'T-090' }],
    agents: agents({
      foreman: ['working', 'Dispatching S2 and S3 in parallel'],
      architect: ['thinking', 'Splitting T-091 into slices'],
      'vue-engineer': ['working', 'Building the Talk dock and lane tabs with portraits and unread dots', 4, 2],
      'ui-designer': ['working', 'Drawing the pixel factory floor'],
      'laravel-engineer': ['working', 'Voice proxy: ElevenLabs TTS with cache + budget'],
      'test-engineer': ['working', 'make ci'],
      'code-reviewer': ['thinking', 'Reading the diff'],
    }),
    crates: [
      crate('T-090', 'Factory console redesign', 'building', 'build', { hot: true, size: 'L' }),
      crate('T-091', 'Kitchen timer', 'ready', 'plan', { size: 'S' }),
      crate('T-092', 'Photo frame shuffle', 'spec', 'spec'),
      crate('T-093', 'Guest Wi-Fi QR on TV', 'backlog', 'intake', { size: 'S' }),
      crate('T-094', 'Planner colours', 'backlog', 'intake', { size: 'S' }),
      crate('T-089', 'Stars jar polish', 'review', 'review', { train: 'tr-1' }),
      crate('T-095', 'Stars jar sounds', 'building', 'build', { train: 'tr-1', after: 'T-089' }),
      crate('T-088', 'Google Photos import', 'changes', 'build', { changes: true }),
    ],
    pa,
    janitor: { present: true, busy: true, asleep: false, say: '🧽 checking token waste' },
  },

  'needs-you': {
    ...base, shift: 'running', needs: 2, tokPerMin: 800,
    stages: [{ lane: 'A', stage: 'approve', task: 'T-087' }],
    agents: agents({ foreman: ['waiting', 'Needs you: approve T-087?'], 'security-auditor': ['working', 'Checking the access token'] }),
    crates: [
      crate('T-087', 'TV queue fix', 'waiting', 'approve', { hot: true, size: 'S' }),
      crate('T-086', 'Settings switch', 'waiting', 'approve', { size: 'S' }),
      crate('T-085', 'Rename assistant', 'approved', 'ship'),
    ],
    shipping: { now: 'T-085', queue: ['T-084'] },
    pa,
  },

  'full-send': {
    ...base, shift: 'running', fullSend: true, tokPerMin: 4200,
    stages: [{ lane: 'A', stage: 'build', task: 'T-096' }, { lane: 'B', stage: 'verify', task: 'T-097' }],
    agents: agents({
      foreman: ['working', 'Full send: building T-096'],
      'foreman-b': ['working', 'Lane B: verifying T-097'],
      'laravel-engineer-junior': ['working', 'CRUD for recipes'],
      'vue-engineer-junior': ['working', 'Recipe cards'],
      'tv-engineer': ['working', 'Packaging the photoframe .ipk'],
      'browser-qa': ['working', 'curl checks on the preview'],
      'release-manager': ['working', 'Ordering merge trains'],
      'devops-engineer': ['thinking', 'make deploy'],
      Explore: ['working', 'Searching for RangeBar usages', 1, 3],
    }),
    crates: [
      crate('T-096', 'Recipes', 'building', 'build', { hot: true }),
      crate('T-097', 'TV night mode', 'building', 'verify', { hot: true, size: 'L' }),
      crate('T-098', 'Weather tile', 'approved', 'ship', { size: 'S' }),
    ],
    shipping: { now: 'T-098', queue: ['T-099', 'T-100'] },
    pa,
  },

  night: {
    ...base, shift: 'asleep', night: true,
    agents: agents({}, { offline: ['ux-critic', 'browser-qa', 'quality-auditor', 'tv-engineer'] }),
    janitor: { present: true, busy: false, asleep: true, say: 'zz… napping until the next card' },
    crates: [crate('T-101', 'Morning briefing', 'backlog', 'intake', { size: 'S' })],
    doneCount: 101,
  },

  'read-only': { ...base, shift: 'read-only', janitor: { present: false, busy: false, asleep: false, say: '' } },

  'flash-deploy': {
    ...base, shift: 'running', tokPerMin: 400,
    agents: agents({ 'devops-engineer': ['working', 'make deploy'] }),
    shipping: { now: 'T-085', queue: [] },
    flash: { ts: NOW, kind: 'deploy-ok' },
    pa,
  },

  'ci-fail': {
    ...base, shift: 'running',
    agents: agents({ 'test-engineer': ['waiting', 'CI failed: 3 Pest tests red'] }),
    flash: { ts: NOW, kind: 'ci-fail' },
    pa,
  },

  // 🎨 UX lane at night: lead at the easel, its agents in the UX studio while lane A builds on the line
  ux: {
    ...base, shift: 'running', tokPerMin: 1900, fullSend: true, night: true,
    stages: [{ lane: 'A', stage: 'build', task: 'T-141' }],
    agents: agents({
      foreman: ['working', 'T-141: dispatching the vue slice'],
      'laravel-engineer': ['working', 'Metric store + MQTT snapshot'],
      ux: ['working', 'Round 3: settings → one calm page with Erweitert'],
      'ui-designer': ['working', 'Tokens: calmer surfaces, one accent'],
      'ux-qa': ['working', 'e2e: settings.* on base + ux (42/58)'],
      'vue-engineer-junior': ['working', 'SettingsPage: grouped sections'],
    }).map((a) => (['ui-designer', 'ux-qa', 'vue-engineer-junior'].includes(a.name) ? { ...a, lane: 'ux' } : a)),
    crates: [crate('T-141', 'Statistik 1/4', 'building', 'build', { hot: true })],
    pa,
  },

  voice: {
    ...base, shift: 'running', speaking: 'foreman', listening: 'product',
    agents: agents({ foreman: ['working', 'Reading the report out loud'], product: ['thinking', 'Listening…'] }),
  },
};

/** Copy with fresh timestamps (scene-lab replays flashes by bumping ts). */
export function fixture(name, now = Date.now()) {
  const f = structuredClone(SCENE_FIXTURES[name] || SCENE_FIXTURES.quiet);
  const shift = now - f.now;
  f.now = now;
  for (const a of f.agents) a.since += shift;
  for (const p of f.pa) p.ts += shift;
  if (f.flash) f.flash.ts = now;
  return f;
}
