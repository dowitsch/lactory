// Browser notifications + beep. notifyOnce keys: need:, turn:, sig:, review:<id>:<updated>, jrep: — persisted in
// localStorage 'factory-seen' so a reload never re-notifies; nothing fires before the first render (no spam on boot).
const KEY = 'factory-seen';
const seen = new Set(readSeen());
let booted = false;

function readSeen() {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
}

export function setBooted() { booted = true; }

export function notifyOnce(key, title, body) {
  if (seen.has(key)) return false;
  seen.add(key);
  try { localStorage.setItem(KEY, JSON.stringify([...seen].slice(-300))); } catch {}
  if (!booted) return false;
  beep();
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    const n = new Notification(title, { body: String(body || '').slice(0, 180), tag: key, icon: '/icon.svg' });
    n.onclick = () => { window.focus(); n.close(); };
  }
  return true;
}

let audio = null;
export function beep() {
  try {
    audio ||= new AudioContext();
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.type = 'square'; // 8-bit blip
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.04, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.22);
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + 0.22);
  } catch {}
}

export function initNotify(btn, toast) {
  const sync = () => {
    const on = 'Notification' in window && Notification.permission === 'granted';
    btn.setAttribute('aria-pressed', String(on));
    btn.title = on ? 'Notifications on' : 'Enable notifications';
    btn.setAttribute('aria-label', btn.title);
    btn.classList.toggle('on', on);
    btn.textContent = on ? 'On' : 'Off';
  };
  btn.addEventListener('click', async () => {
    if (!('Notification' in window)) return toast('This browser has no notifications (needs HTTPS / home-screen app on iOS).');
    await Notification.requestPermission();
    sync();
  });
  sync();
}
