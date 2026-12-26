// Portraits (head + shoulders crop of the same pixel maps) for lane tabs, chat bubbles and the crew list. Pure.

import { CHARACTERS, DEPT_COLOR, characterFor, characterDef, spriteGrid, gridPaths } from './sprites.js';

const LANE_LABEL = { foreman: 'Foreman', 'foreman-b': 'Foreman B', product: 'Product', quick: 'Quick dev', ux: 'UX lead', bob: 'Bob', janitor: 'Janitor' };
const STATUS_FILL = { working: '#4ade80', thinking: '#60a5fa', waiting: '#ff3b3b', idle: '#9aa3b6', offline: '#3a4560' };
const cache = new Map();
const escAttr = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** { key, label, blurb } for an agent/lane name (unknown names → visitor with their own name as label). */
export function characterInfo(name) {
  const key = characterFor(name);
  const c = CHARACTERS[key];
  if (key === 'visitor') return { key, label: String(name || 'Visitor'), blurb: c.blurb };
  return { key, label: LANE_LABEL[key] || c.label, blurb: c.blurb };
}

function face(name) {
  const k = characterFor(name) === 'visitor' ? `visitor:${name}` : characterFor(name);
  if (!cache.has(k)) cache.set(k, gridPaths(spriteGrid(name, 'stand'), -2, 0));
  return cache.get(k);
}

/** Inline SVG portrait. status (optional) adds a corner dot and an is-<status> class. */
export function portraitSVG(name, { size = 32, status } = {}) {
  const info = characterInfo(name);
  const dept = characterDef(name).dept;
  const bg = DEPT_COLOR[dept] || DEPT_COLOR.Guests;
  const label = `${info.label}${status ? ` — ${status}` : ''}`;
  const dot = status && STATUS_FILL[status] ? `<rect x="12" y="12" width="4" height="4" fill="#0a0c12"/><rect x="13" y="13" width="2" height="2" fill="${STATUS_FILL[status]}"/>` : '';
  return `<svg class="px-portrait${status ? ` is-${escAttr(status)}` : ''}" role="img" aria-label="${escAttr(label)}" width="${size}" height="${size}" viewBox="0 0 16 16" shape-rendering="crispEdges">`
    + `<rect width="16" height="16" fill="#1a2030"/><rect y="11" width="16" height="5" fill="${bg}" opacity=".35"/>`
    + `${face(name)}${dot}</svg>`;
}
