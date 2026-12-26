// R8c Floor "Pixel" view, Slice B: motion beats (docs/ux/floor-storyboard.md §2). Pure module (no DOM):
// diffBeats(prev, next, opts) compares two snapshots { arch (/api/state.architecture), flash ({ ts, kind } | null) }
// and says what should move. zones-scene.js plays the beats; factory/test/scene-beats.test.mjs pins them.
//
// Beat: { kind, unit, card, from, to, cargo, text, tone }
//   crate-ride  · a lane got a card: crate rides kanban → lane pad (from 'kanban', to = stage)
//   crate-slide · a lane's stage changed: crate slides pad → pad (from / to = stages)
//   truck-out   · shipping started: truck drives dock → prod (cargo 'loop' | 'board')
//   truck-back  · shipping ended: truck drives prod → dock
//   sparks      · ci-fail (lane verify pad) / deploy-fail (prod): sparks + red beacon, 4 s
//   flash-ok    · ci-pass (lane verify pad) / deploy-ok (prod): green flash, 600 ms
//   flash-badge · every fresh flash: DOM status badge (word + shape), 4 s — kept when still
//   loop-pulse  · a loop started working / janitor ran: one pulse ring
//   pipe-drop   · a loop shipped a new release (releases[0].id changed): crate drops down the pipe to the dock
//                 (from = the loop, to 'dock', card = the release id)
// With { still } (paused, hidden tab, reduced motion) only flash-badge beats come back: the DOM already shows
// the snapped state.

/** Flash kinds → [tone, word]: the retired v1 scene's flash banner texts, without the emoji. */
export const FLASH = {
  'ci-pass': ['ok', 'CI green'],
  'ci-fail': ['bad', 'CI failed'],
  'deploy-ok': ['ok', 'Shipped'],
  'deploy-fail': ['bad', 'Deploy failed'],
};

const unitsOf = (arch) => (arch?.layers || []).flatMap((l) => l.units || []);
const byId = (arch) => new Map(unitsOf(arch).map((u) => [u.id, u]));
const isLane = (u) => u?.kind === 'lane' || u?.id === 'laneA' || u?.id === 'laneB';
const isShip = (u) => u?.kind === 'ship' || u?.id === 'ship';
const isLoop = (u) => u?.kind === 'loop';
const stageOf = (u) => (u?.stage && u.stage !== 'idle' ? String(u.stage) : '');
const cargoOf = (u) => (u?.from === 'loop' ? 'loop' : 'board');
const latestRelease = (u) => (Array.isArray(u?.releases) && u.releases[0]?.id) || u?.release || null;

/**
 * The flash to show, or null when it is stale: already seen (ts ≤ lastFlashTs), or — on the first paint
 * (lastFlashTs null) — older than the scene. Same guard as v1 renderFlash: the first paint never replays old flashes.
 */
export function freshFlash(flash, { lastFlashTs = null, created = 0 } = {}) {
  if (!flash || !Number.isFinite(flash.ts) || !FLASH[flash.kind]) return null;
  if (lastFlashTs === null) return flash.ts < created ? null : flash;
  return flash.ts > lastFlashTs ? flash : null;
}

/** Lane a CI flash belongs to: the lane whose stage is verify (next state first, then the previous), else kanban. */
export function ciLane(nextArch, prevArch = null) {
  for (const arch of [nextArch, prevArch]) {
    const lane = unitsOf(arch).find((u) => isLane(u) && stageOf(u).toLowerCase() === 'verify');
    if (lane) return lane.id;
  }
  return 'kanban';
}

function flashBeats(flash, next, prev, still) {
  const [tone, text] = FLASH[flash.kind];
  const ci = flash.kind.startsWith('ci-');
  const unit = ci ? ciLane(next?.arch, prev?.arch) : 'prod';
  const out = [{ kind: 'flash-badge', unit, card: null, from: null, to: null, text, tone }];
  if (!still) out.push({ kind: tone === 'bad' ? 'sparks' : 'flash-ok', unit, card: null, from: null, to: null, text, tone });
  return out;
}

function motionBeats(prevArch, nextArch) {
  const out = [];
  const before = byId(prevArch);
  for (const u of unitsOf(nextArch)) {
    const p = before.get(u.id);
    if (!p) continue;
    if (isLane(u)) {
      const card = u.card || null, was = p.card || null;
      const stage = stageOf(u) || 'spec', wasStage = stageOf(p);
      if (card && card !== was) out.push({ kind: 'crate-ride', unit: u.id, card, from: 'kanban', to: stage });
      else if (card && wasStage && stageOf(u) && wasStage !== stageOf(u)) out.push({ kind: 'crate-slide', unit: u.id, card, from: wasStage, to: stageOf(u) });
    } else if (isShip(u)) {
      const card = u.card || null, was = p.card || null;
      if (card && card !== was) out.push({ kind: 'truck-out', unit: u.id, card, from: 'dock', to: 'prod', cargo: cargoOf(u) });
      else if (!card && was) out.push({ kind: 'truck-back', unit: u.id, card: was, from: 'prod', to: 'dock', cargo: cargoOf(p) });
    } else if (isLoop(u) && u.status !== 'planned') {
      const started = u.status === 'working' && p.status !== 'working';
      const ran = Number.isFinite(u.lastRun) && Number.isFinite(p.lastRun) && u.lastRun > p.lastRun;
      const released = latestRelease(u) && latestRelease(u) !== latestRelease(p);
      if (started || ran) out.push({ kind: 'loop-pulse', unit: u.id, card: null, from: null, to: null });
      if (released) out.push({ kind: 'pipe-drop', unit: u.id, card: latestRelease(u), from: u.id, to: 'dock' });
    }
  }
  return out;
}

/**
 * prev/next = { arch, flash }. prev null = first paint (no motion, flash only when newer than `created`).
 * opts: { still, created (scene creation ms), lastFlashTs (last flash ts the scene showed; default prev.flash.ts) }.
 */
export function diffBeats(prev, next, { still = false, created = 0, lastFlashTs } = {}) {
  const seen = lastFlashTs !== undefined ? lastFlashTs : prev ? (prev.flash?.ts ?? 0) : null;
  const beats = [];
  if (prev && !still) beats.push(...motionBeats(prev.arch, next?.arch));
  const f = freshFlash(next?.flash, { lastFlashTs: seen, created });
  if (f) beats.push(...flashBeats(f, next, prev, still));
  return beats.map((b) => ({ cargo: null, text: '', ...b }));
}

/**
 * Resume guard for the live scene. `stale` is set whenever the scene goes still (paused, tab or view hidden).
 * An update that arrives while still keeps the previous snapshot current, so it clears `stale` (the first change
 * after un-pausing is diffed normally). Only an update right after a still spell WITHOUT updates (view was hidden,
 * nothing fed) re-syncs silently: no beats once, so nothing that happened while away replays.
 * → { resync (skip the diff this time), stale (new flag) }
 */
export function resumeDecision({ stale = false, still = false } = {}) {
  const resync = !!stale && !still;
  return { resync, stale: still || resync ? false : !!stale };
}
