// Settings view (R6a): full send + 🦸 Avenger mode + browser notifications + voice replies (switches; R6c per-lane mute chips),
// auto pick-up + usage (read-only), about.
// Same behaviour as v1's lanes sheet (js/ui/topbar.js + js/ui/notify.js). Redraws only when the model changes;
// focus stays on the pressed switch across redraws.
import { esc } from '../../js/model.js';
import { settingsModel, FULL_SEND_CONFIRM, AVENGER_CONFIRM, NO_NOTIFICATIONS } from './logic.js';
import { voiceInfo, toggleVoice, toggleLaneMute } from './voice.js';
import { icon } from './icons.js';
import { setAdvanced } from './simple.js';

const $ = (id) => document.getElementById(id);
const hasNotify = () => typeof Notification !== 'undefined';
const permission = () => (hasNotify() ? Notification.permission : 'unsupported');
let sig = '';

const row = (id, label, note, control = '') => `<li class="set__row">
  <div class="set__text"><span class="set__label" id="set-${id}-label">${esc(label)}</span><span class="set__note" id="set-${id}-note">${esc(note)}</span></div>
  ${control}</li>`;
const sw = (id, on, { disabled = false } = {}) => `<button type="button" class="switch" data-setting="${id}" aria-pressed="${on}"
  aria-labelledby="set-${id}-label" aria-describedby="set-${id}-note"${disabled ? ' disabled' : ''}><span class="switch__track" aria-hidden="true"><i></i></span><span class="switch__word" aria-hidden="true">${on ? 'On' : 'Off'}</span></button>`;

/** Quiet chip row under "Voice replies" (v1's per-lane mute), only while voice is on. */
const voiceLanes = (lanes) => (lanes.length ? `<li class="set__sub"><ul class="vlanes" aria-label="Voice per lane">${lanes.map((l) => `<li><button type="button" class="vlane" data-setting="mute:${esc(l.lane)}"
  aria-pressed="${!l.muted}" aria-label="${esc(`${l.label} voice ${l.muted ? 'muted' : 'on'}`)}">${icon(l.muted ? 'volumeOff' : 'volume', 16)}<span>${esc(l.label)}</span></button></li>`).join('')}</ul></li>` : '');

export function renderSettings(ctx) {
  const s = ctx.S;
  if (!s) return;
  const m = settingsModel(s, { notif: permission(), voice: voiceInfo(ctx) });
  const next = JSON.stringify([m, ctx.simple]);
  if (next === sig) return;
  sig = next;
  $('settingsStatus').textContent = `${m.avenger.on ? 'Avenger mode on · ' : ''}Full send ${m.fullSend.on ? 'on' : 'off'} · notifications ${m.notify.on ? 'on' : 'off'}${m.voice ? ` · voice ${m.voice.on ? 'on' : 'off'}` : ''}`;
  const body = $('settingsBody');
  const focused = document.activeElement?.closest?.('#settingsBody [data-setting]')?.dataset.setting || null;
  body.innerHTML = `<ul class="set__list" aria-label="Settings">
    ${row('fs', 'Full send', m.fullSend.note, sw('fs', m.fullSend.on, { disabled: m.fullSend.disabled }))}
    ${row('avenger', 'Avenger mode', m.avenger.note, sw('avenger', m.avenger.on, { disabled: m.avenger.disabled }))}
    ${row('notify', 'Notifications', m.notify.note, sw('notify', m.notify.on))}
    ${m.voice ? `${row('voice', 'Voice replies', m.voice.note, sw('voice', m.voice.on))}${voiceLanes(m.voice.lanes)}` : ''}
    ${row('auto', 'Auto pick-up', m.auto)}
    ${row('usage', 'Usage this session', m.usage)}
    ${row('advanced', 'Advanced view', 'Shows every lane, Pulse, the Janitor and commands.', sw('advanced', !ctx.simple))}
    ${row('about', 'About', 'Lactory console')}
  </ul>`;
  if (focused) body.querySelector(`[data-setting="${focused}"]`)?.focus();
}

export async function toggleFullSend(ctx) {
  const on = !ctx.S?.fullSend?.on;
  if (on && !window.confirm(`Full send\n\n${FULL_SEND_CONFIRM}`)) return;
  if (await ctx.post('/api/fullsend', { on })) ctx.toast(on ? 'Full send is on: everything ships' : 'Full send is off: you review again');
}

export async function toggleAvenger(ctx) {
  const on = !ctx.S?.avenger?.on;
  if (on && !window.confirm(`Avenger mode\n\n${AVENGER_CONFIRM}`)) return;
  if (await ctx.post('/api/avenger', { on })) ctx.toast(on ? 'Avenger mode is on: only the Avengers work' : 'Normal mode: the factory wakes up, the Janitor debriefs every lane');
}

async function toggleNotify(ctx) {
  if (!hasNotify()) { ctx.toast(NO_NOTIFICATIONS); return; }
  if (Notification.permission === 'granted') { ctx.toast('To turn notifications off, use this site’s settings in the browser.'); return; }
  const p = await Notification.requestPermission();
  if (p === 'denied') ctx.toast('Notifications are blocked — allow them for this site in the browser settings.');
  renderSettings(ctx);
}

export function initSettings(ctx) {
  $('settingsBody').addEventListener('click', (e) => {
    const b = e.target.closest('[data-setting]');
    if (!b || b.disabled) return;
    if (b.dataset.setting === 'fs') toggleFullSend(ctx);
    else if (b.dataset.setting === 'avenger') toggleAvenger(ctx);
    else if (b.dataset.setting === 'notify') toggleNotify(ctx);
    else if (b.dataset.setting === 'advanced') { setAdvanced(ctx.simple); ctx.render(); }
    else if (b.dataset.setting === 'voice') toggleVoice(ctx);
    else if (b.dataset.setting.startsWith('mute:')) toggleLaneMute(b.dataset.setting.slice(5), ctx);
  });
  // the permission can change outside the page (browser site settings): re-check when the tab comes back
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx.view === 'settings') renderSettings(ctx); });
}
