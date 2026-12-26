// node --test factory/test/v2-settings.test.mjs — console v2 R6a Settings view model + #settings routing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsModel, notifyPermission, parseHash, writeHashFor, VIEWS, FULL_SEND_CONFIRM, NO_NOTIFICATIONS } from '../server/public/v2/js/logic.js';

const base = { runner: true, readOnly: false, fullSend: { on: false }, team: { auto: true }, metrics: { tokens: { input: 1500, output: 500 }, cost: 3.2 } };

test('#settings parses and writes back like the other views', () => {
  assert.ok(VIEWS.includes('settings'));
  assert.deepEqual(parseHash('#settings'), { view: 'settings' });
  assert.deepEqual(parseHash('#settings&card=T-12'), { view: 'settings', card: 'T-12' });
  assert.equal(writeHashFor({ view: 'settings', lane: 'ux' }), '#settings');
  assert.equal(writeHashFor({ view: 'settings', lane: 'ux', card: 'T-3' }), '#settings&card=T-3');
  assert.equal(parseHash('#setting'), null);
});

test('full send: off / on / no runner / read-only', () => {
  const off = settingsModel(base).fullSend;
  assert.deepEqual([off.on, off.disabled, off.note], [false, false, 'No human in the loop: the team decides, installs, ships.']);
  const on = settingsModel({ ...base, fullSend: { on: true, since: Date.UTC(2026, 11, 25, 9, 5) } }).fullSend;
  assert.equal(on.on, true);
  assert.match(on.note, /^On since .+: nobody reviews, every finished card ships\.$/);
  const noRunner = settingsModel({ ...base, runner: false }).fullSend;
  assert.deepEqual([noRunner.disabled, noRunner.note], [true, 'Only on the live console.']);
  assert.equal(settingsModel({ ...base, readOnly: true }).fullSend.disabled, true);
  assert.match(settingsModel({ ...base, readOnly: true }).fullSend.note, /^Read-only console/);
  assert.equal(settingsModel({ ...base, fullSend: { on: true, since: 0 } }).fullSend.note, 'On: nobody reviews, every finished card ships.');
  assert.match(FULL_SEND_CONFIRM, /ships every finished card straight to production/);
});

test('notifications: switch follows the permission, denied and unsupported explain why', () => {
  assert.equal(notifyPermission('granted'), 'granted');
  assert.equal(notifyPermission(undefined), 'unsupported');
  assert.equal(settingsModel(base, { notif: 'granted' }).notify.on, true);
  assert.equal(settingsModel(base, { notif: 'default' }).notify.on, false);
  const denied = settingsModel(base, { notif: 'denied' }).notify;
  assert.equal(denied.on, false);
  assert.match(denied.note, /blocked in the browser settings/i);
  assert.equal(settingsModel(base).notify.note, NO_NOTIFICATIONS);
});

test('auto pick-up + usage are read-only text; missing usage is an em dash', () => {
  assert.equal(settingsModel(base).auto, 'On — the team picks up cards automatically.');
  assert.equal(settingsModel({ ...base, team: {} }).auto, 'Off — cards wait until you start them.');
  assert.equal(settingsModel(base).usage, '2k tok · $3.20');
  assert.equal(settingsModel(null).usage, '—');
});

test('model is stable JSON (render signature): same input, same string', () => {
  const now = Date.UTC(2026, 11, 25, 12);
  assert.equal(JSON.stringify(settingsModel(base, { now })), JSON.stringify(settingsModel({ ...base }, { now })));
  assert.notEqual(JSON.stringify(settingsModel(base, { notif: 'granted' })), JSON.stringify(settingsModel(base, { notif: 'default' })));
});
