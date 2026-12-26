// node --test factory/test/v2-janitor.test.mjs — console v2 R5 Janitor pure helpers (health, tunings, incidents, agents, changes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  kfmt, contextLine, usd, janitorHours, cleanFinding, checkTone, healthSentence, healthSummary, historyFit, healthHistory, checkLabel,
  verdictTone, verdictLabel, tuningValue, tuningRows, incidentTone, sortIncidents, agentRows, tokenBreakdown, seriesSummary,
  parseChange, changeRows,
} from '../server/public/v2/js/janitor-logic.js';
import { parseHash, writeHashFor } from '../server/public/v2/js/logic.js';

const M = 60_000;
const NOW = Date.UTC(2026, 11, 25, 16, 0);

test('kfmt + contextLine: k / M format, missing values become an em dash', () => {
  assert.equal(kfmt(74380), '74k');
  assert.equal(kfmt(103756), '104k');
  assert.equal(kfmt(1_240_000), '1.2M');
  assert.equal(kfmt(812), '812');
  assert.equal(kfmt(null), '—');
  assert.equal(kfmt(undefined), '—');
  assert.equal(contextLine({ contextP50: 74380, contextP90: 103756, contextMax: 147271 }), '74k / 104k / 147k');
  assert.equal(contextLine({}), '— / — / —');
  assert.equal(usd(84.95), '$85');
  assert.equal(usd(3.2), '$3.20');
  assert.equal(usd(null), '—');
});

test('janitorHours: 6, 24 and 168 survive from storage, everything else is 24', () => {
  assert.equal(janitorHours('168'), 168);
  assert.equal(janitorHours('6'), 6);
  assert.equal(janitorHours('24'), 24);
  assert.equal(janitorHours(null), 24);
  assert.equal(janitorHours('9999'), 24);
});

test('#janitor route round-trips (with a card panel riding along)', () => {
  assert.deepEqual(parseHash('#janitor'), { view: 'janitor' });
  assert.deepEqual(parseHash('#janitor&card=T-12'), { view: 'janitor', card: 'T-12' });
  assert.equal(writeHashFor({ view: 'janitor', lane: 'foreman' }), '#janitor');
  assert.equal(writeHashFor({ view: 'janitor', lane: 'foreman', card: 'T-12' }), '#janitor&card=T-12');
});

test('cleanFinding strips the janitor symbol and maps it to a level', () => {
  assert.deepEqual(cleanFinding('❌ runtime behind main'), { level: 'bad', text: 'runtime behind main' });
  assert.deepEqual(cleanFinding('⚠ vite unhealthy'), { level: 'warn', text: 'vite unhealthy' });
  assert.deepEqual(cleanFinding('⚠️ variant selector'), { level: 'warn', text: 'variant selector' });
  assert.deepEqual(cleanFinding('✅ prod smoke ok'), { level: 'ok', text: 'prod smoke ok' });
  assert.deepEqual(cleanFinding('plain text'), { level: 'warn', text: 'plain text' });
  assert.deepEqual(cleanFinding(null), { level: 'warn', text: '' });
});

test('healthSentence: all clear, warnings, problems, both', () => {
  assert.equal(healthSentence(0, 0), 'All clear');
  assert.equal(healthSentence(0, 2), '2 warnings');
  assert.equal(healthSentence(1, 0), '1 problem');
  assert.equal(healthSentence(2, 1), '2 problems · 1 warning');
  assert.equal(checkTone({ bad: 0, warn: 0 }), 'ok');
  assert.equal(checkTone({ bad: 1, warn: 3 }), 'bad');
  assert.equal(checkTone({ lines: [{ level: 'ok' }, { level: 'warn' }] }), 'warn');
  assert.equal(checkTone(null), 'none');
});

test('healthSummary: tone + sentence, problems before warnings before ok, "checked n min ago"', () => {
  const h = healthSummary({ last: { at: NOW - 4 * M, lines: [
    { level: 'ok', text: 'prod up' }, { level: 'warn', text: '⚠ vite' }, { level: 'bad', text: 'runtime behind' }, { level: 'warn', text: 'drain' },
  ] } }, NOW);
  assert.equal(h.tone, 'bad');
  assert.equal(h.sentence, '1 problem · 2 warnings');
  assert.equal(h.ago, 'checked 4 min ago');
  assert.deepEqual(h.lines.map((l) => l.level), ['bad', 'warn', 'warn', 'ok']);
  assert.equal(h.lines[1].text, 'vite'); // symbol stripped
  assert.equal(h.okCount, 1);
  assert.equal(healthSummary({ last: { at: NOW, lines: [{ level: 'ok', text: 'fine' }] } }, NOW).sentence, 'All clear');
  assert.equal(healthSummary({ last: { at: NOW, lines: [] } }, NOW).tone, 'ok');
});

test('healthSummary: missing health → quiet "no check yet", never a crash', () => {
  for (const h of [undefined, null, {}, { last: null }, { last: { lines: [] } }]) {
    const s = healthSummary(h, NOW);
    assert.equal(s.tone, 'none');
    assert.equal(s.sentence, 'No health check yet');
    assert.deepEqual(s.lines, []);
  }
});

test('healthHistory: oldest → newest, only the last `fit`, tones from counts, findings cleaned + sorted', () => {
  const history = [
    { at: NOW - 10 * M, bad: 1, warn: 1, findings: ['⚠ vite', '❌ runtime behind'] },
    { at: NOW - 30 * M, bad: 0, warn: 0, findings: [] },
    { at: NOW - 20 * M, bad: 0, warn: 2, findings: ['⚠ a', '⚠ b'] },
    { bad: 9 }, // no timestamp → dropped
  ];
  const all = healthHistory(history);
  assert.equal(all.total, 3);
  assert.deepEqual(all.shown.map((c) => c.tone), ['ok', 'warn', 'bad']);
  assert.deepEqual(all.shown[2].findings, [{ level: 'bad', text: 'runtime behind' }, { level: 'warn', text: 'vite' }]);
  const two = healthHistory(history, 2);
  assert.equal(two.total, 3);
  assert.deepEqual(two.shown.map((c) => c.at), [NOW - 20 * M, NOW - 10 * M]); // newest stays on the right
  assert.deepEqual(healthHistory(undefined), { total: 0, shown: [] });
  assert.equal(healthHistory([{ at: 1, findings: ['❌ x', '⚠ y'] }]).shown[0].tone, 'bad'); // counts derived when missing
  assert.equal(checkLabel(all.shown[2], () => '15:50'), '15:50 · 1 problem · 1 warning');
});

test('historyFit: 44 px slots + 4 px gaps, at least one', () => {
  assert.equal(historyFit(358), 7); // phone 390 − padding
  assert.equal(historyFit(44), 1);
  assert.equal(historyFit(92), 2);
  assert.equal(historyFit(5), 1);
  assert.equal(historyFit(0), 12); // not measured yet → a sane default
});

test('verdictTone / verdictLabel: hit green, miss red, pending + unknown neutral', () => {
  assert.equal(verdictTone('hit'), 'ok');
  assert.equal(verdictTone('miss'), 'bad');
  assert.equal(verdictTone('pending'), 'neutral');
  assert.equal(verdictTone('partial'), 'neutral');
  assert.equal(verdictTone(undefined), 'neutral');
  assert.equal(verdictLabel('hit'), 'Hit');
  assert.equal(verdictLabel('miss'), 'Missed');
  assert.equal(verdictLabel('partial'), 'Partial');
  assert.equal(verdictLabel(null), 'Pending');
});

test('tuningRows: newest first, before → target → after with units, missing after says so', () => {
  const rows = tuningRows([
    { at: 1, id: 'a', title: 'Old', metric: 'fix dispatches per 6h', unit: 'count', before: 25, target: 10, after: 7, verdict: 'hit' },
    { at: 3, id: 'b', title: 'Sweep on sonnet', metric: '$ per sweep', unit: '$', before: 12.26, target: 4, verdict: 'pending' },
    { at: 2, id: 'c', title: 'Briefs', before: '$7.45/run', target: '≤ $4/run', after: '$3.20/run', verdict: 'miss' },
  ]);
  assert.deepEqual(rows.map((r) => r.id), ['b', 'c', 'a']);
  assert.deepEqual(rows[0].steps.map((s) => s.text), ['$12.26', '$4', 'not measured yet']);
  assert.equal(rows[0].steps[2].missing, true);
  assert.equal(rows[0].tone, 'neutral');
  assert.deepEqual(rows[2].steps.map((s) => s.text), ['25', '10', '7']);
  assert.equal(rows[1].tone, 'bad');
  assert.equal(tuningValue(3, 'min'), '3 min');
  assert.equal(tuningValue(40, '%'), '40%');
  assert.equal(tuningValue('', 'count'), null);
  assert.deepEqual(tuningRows(undefined), []);
  assert.equal(tuningRows([{ id: 'x' }])[0].title, 'x');
});

test('sortIncidents: open first (red before amber), newest first; resolved apart, newest resolution first', () => {
  const { open, resolved } = sortIncidents([
    { at: 10, id: 'r1', status: 'resolved', resolvedAt: 50 },
    { at: 30, id: 'w', status: 'watching' },
    { at: 20, id: 'o1', status: 'open' },
    { at: 40, id: 'o2', status: 'open' },
    { at: 5, id: 'r2', status: 'resolved', resolvedAt: 90 },
    { at: 1, id: 'nostatus' },
  ]);
  assert.deepEqual(open.map((x) => x.id), ['o2', 'o1', 'nostatus', 'w']);
  assert.deepEqual(resolved.map((x) => x.id), ['r2', 'r1']);
  assert.equal(open.at(-1).tone, 'warn');
  assert.equal(incidentTone('open'), 'bad');
  assert.equal(incidentTone('resolved'), 'ok');
  assert.deepEqual(sortIncidents(null), { open: [], resolved: [] });
});

test('agentRows: by cost desc (ties: calls, name), share from the janitor, context line, series kept', () => {
  const rows = agentRows([
    { agent: 'vue-engineer', model: 'opus', calls: 10, costUsd: 20, share: 0.2, contextP50: 50_000, contextP90: 90_000, contextMax: 120_000, series: { weighted: [1, 2], costUsd: [1, 3] } },
    { agent: 'ux-qa', model: 'opus', calls: 30, costUsd: 80, share: 0.38 },
    { agent: 'b-tie', calls: 5, costUsd: 5 },
    { agent: 'a-tie', calls: 5, costUsd: 5 },
    { model: 'x' }, // no name → dropped
  ]);
  assert.deepEqual(rows.map((r) => r.agent), ['ux-qa', 'vue-engineer', 'a-tie', 'b-tie']);
  assert.equal(rows[0].sharePct, 38);
  assert.equal(rows[0].cost, '$80');
  assert.equal(rows[1].context, '50k / 90k / 120k');
  assert.deepEqual(rows[1].weighted, [1, 2]);
  assert.deepEqual(rows[0].weighted, []);
  assert.equal(rows[2].sharePct, 5); // no share field → cost / total cost (5 / 110)
  assert.deepEqual(agentRows(undefined), []);
});

test('tokenBreakdown: biggest first, zero rows dropped, percentages of the sum', () => {
  const t = tokenBreakdown({ input: 0, output: 800, cacheRead: 9000, cacheWrite: 200, weighted: 1 });
  assert.deepEqual(t.map((r) => r.key), ['cacheRead', 'output', 'cacheWrite']);
  assert.deepEqual(t.map((r) => r.pct), [90, 8, 2]);
  assert.equal(t[0].text, '9k');
  assert.deepEqual(tokenBreakdown(undefined), []);
});

test('seriesSummary: text equivalent of a chart (peak + last), gaps ignored', () => {
  assert.equal(seriesSummary([1, null, 6.85, 0.99], [10, 20, 30, 40], { fmt: usd, at: (t) => `t${t}` }), 'peak $6.85 at t30 · last $0.99');
  assert.equal(seriesSummary([], []), 'no data in this window');
  assert.equal(seriesSummary([null, null], []), 'no data in this window');
});

test('parseChange: REPORT headline, labelled parts, Files hidden in details', () => {
  const c = parseChange('REPORT: sync console runtime · why: health ❌ behind main for 20 min · effect: runtime = main · verify: next check no ❌\nFiles: a.md,b.md');
  assert.equal(c.headline, 'sync console runtime');
  assert.deepEqual(c.parts, [
    { label: 'why', text: 'health ❌ behind main for 20 min' },
    { label: 'effect', text: 'runtime = main' },
    { label: 'verify', text: 'next check no ❌' },
  ]);
  assert.equal(c.files, 'a.md,b.md');
  assert.equal(c.cut, false);
  assert.deepEqual(parseChange('REPORT: x · change/effect: y').parts, [{ label: 'change/effect', text: 'y' }]);
});

test('parseChange: unlabelled pieces, free text, long first sentence, the 400-char cut', () => {
  const a = parseChange('Synced the runtime so T-275 goes live · requested by the UX lead · verify: it responds');
  assert.equal(a.headline, 'Synced the runtime so T-275 goes live');
  assert.deepEqual(a.parts, [{ label: '', text: 'requested by the UX lead' }, { label: 'verify', text: 'it responds' }]);
  assert.equal(parseChange('Short note').headline, 'Short note');
  assert.deepEqual(parseChange('Short note').parts, []);
  const long = `New read-only endpoint GET /api/janitor for the console (requested by the human). ${'It includes many things '.repeat(8)}`;
  const b = parseChange(long);
  assert.equal(b.headline, 'New read-only endpoint GET /api/janitor for the console (requested by the human).');
  assert.match(b.parts[0].text, /^It includes/);
  const cut = parseChange(`REPORT: head · why: ${'x'.repeat(390)}`);
  assert.equal(cut.cut, true);
  assert.ok(cut.parts[0].text.endsWith('…'));
  const cutFiles = parseChange(`REPORT: head · why: w\nFiles: ${'f,'.repeat(200)}`);
  assert.ok(cutFiles.files.endsWith('…'));
  assert.equal(cutFiles.parts[0].text, 'w');
  assert.equal(parseChange('').headline, 'Janitor change');
});

test('changeRows: newest first, blank texts dropped, stable keys', () => {
  const rows = changeRows([{ at: 1, text: 'REPORT: old · why: a' }, { at: 3, text: '   ' }, { at: 2, text: 'REPORT: new · why: b' }, null]);
  assert.deepEqual(rows.map((r) => r.headline), ['new', 'old']);
  assert.notEqual(rows[0].key, rows[1].key);
  assert.deepEqual(changeRows(undefined), []);
});
