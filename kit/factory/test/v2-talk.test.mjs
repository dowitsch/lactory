// node --test factory/test/v2-talk.test.mjs — console v2 R8b Conversations graph: pure helpers (model, widths, filter, pair, status).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { talkModel, linkWidth, filterLinks, linkedNodes, pairInfo, talkStatus, shortName } from '../server/public/v2/js/talk-logic.js';

const NOW = Date.UTC(2026, 11, 26, 12);
const DATA = {
  hours: 24,
  leads: [{ id: 'ux', label: 'UX lead' }, { id: 'foreman', label: 'Foreman · lane A' }],
  agents: [{ id: 'ux-qa' }, { id: 'vue-engineer' }],
  comms: [
    { from: 'ux', to: 'ux-qa', count: 36, last: '  Probe   the map  ', lastTs: NOW - 12 * 60_000 },
    { from: 'foreman', to: 'vue-engineer', count: 9, last: 'Build T-1', lastTs: NOW - 3 * 3600_000 },
    { from: 'bob', to: 'vue-engineer', count: 1, last: '', lastTs: 0 },
  ],
};

test('talkModel: columns sorted by total desc, names from labels / friendlyName, totals summed', () => {
  const m = talkModel(DATA, NOW);
  assert.deepEqual(m.leads.map((n) => [n.id, n.name, n.total]), [['ux', 'UX lead', 36], ['foreman', 'Foreman · lane A', 9], ['bob', 'Bob', 1]]);
  assert.deepEqual(m.agents.map((n) => [n.id, n.name, n.total]), [['ux-qa', 'UX QA', 36], ['vue-engineer', 'Vue engineer (senior)', 10]]);
  assert.equal(m.max, 36);
  assert.equal(m.total, 46);
});

test('talkModel: leads missing from data.leads still appear; loop leads get the loop tone', () => {
  const m = talkModel(DATA, NOW);
  assert.ok(m.leads.find((n) => n.id === 'bob'));
  assert.equal(m.leads.find((n) => n.id === 'ux').tone, 'loop');
  assert.equal(m.leads.find((n) => n.id === 'foreman').tone, 'board');
});

test('talkModel: links carry width, cleaned last text and ago', () => {
  const [top, mid, low] = talkModel(DATA, NOW).links;
  assert.deepEqual([top.from, top.to, top.count, top.width, top.last, top.ago], ['ux', 'ux-qa', 36, 10, 'Probe the map', '12 min ago']);
  assert.equal(mid.width, 6); // 2 + 8*sqrt(9/36) = 6
  assert.equal(mid.ago, '3 h ago');
  assert.equal(low.ago, '');
  assert.equal(low.width, 3.5); // 2 + 8*sqrt(1/36) = 3.33 → 3.5
});

test('linkWidth: 2…10 px, rounded to .5, safe on zero/missing max', () => {
  assert.equal(linkWidth(36, 36), 10);
  assert.equal(linkWidth(4, 16), 6);
  assert.equal(linkWidth(0, 10), 2);
  assert.equal(linkWidth(5, 0), 2);
});

test('talkModel: missing, empty or junk data → empty model', () => {
  for (const d of [null, undefined, {}, { comms: [] }, { comms: 'x' }, { comms: [null, { from: 'a' }, { from: 'a', to: 'b', count: 0 }] }]) {
    assert.deepEqual(talkModel(d, NOW), { leads: [], agents: [], links: [], max: 0, total: 0 });
  }
});

test('filterLinks / linkedNodes: by sender or receiver; null → all', () => {
  const { links } = talkModel(DATA, NOW);
  assert.equal(filterLinks(links, null).length, 3);
  assert.deepEqual(filterLinks(links, 'vue-engineer').map((l) => l.from), ['foreman', 'bob']);
  assert.deepEqual(filterLinks(links, 'ux').map((l) => l.to), ['ux-qa']);
  assert.deepEqual(filterLinks(undefined, 'ux'), []);
  assert.deepEqual([...linkedNodes(links, 'vue-engineer')].sort(), ['bob', 'foreman', 'vue-engineer']);
});

test('pairInfo: names + current link; gone pair → link null with names kept', () => {
  const p = pairInfo(DATA, 'ux→ux-qa', NOW);
  assert.deepEqual([p.from, p.to, p.fromName, p.toName, p.link.count], ['ux', 'ux-qa', 'UX lead', 'UX QA', 36]);
  const gone = pairInfo(DATA, 'ux→vue-engineer', NOW);
  assert.equal(gone.link, null);
  assert.equal(gone.toName, 'Vue engineer (senior)');
  assert.equal(pairInfo(null, 'janitor→retro-coach', NOW).fromName, 'Janitor');
});

test('talkStatus: links · briefs · hours, or quiet', () => {
  assert.equal(talkStatus(talkModel(DATA, NOW)), '3 links · 46 briefs · 24 h');
  assert.equal(talkStatus(talkModel(null)), 'Quiet · 24 h');
  assert.equal(talkStatus(talkModel({ comms: [{ from: 'a', to: 'b', count: 1 }] })), '1 link · 1 brief · 24 h');
});

test('shortName: trailing junior → · jr, engineer → eng., other names untouched', () => {
  assert.equal(shortName('Vue engineer junior'), 'Vue eng. · jr');
  assert.equal(shortName('Laravel engineer'), 'Laravel eng.');
  assert.equal(shortName('Architect'), 'Architect');
  assert.equal(shortName(null), '');
});
