// 📱 iOS keyboard fix (the human, 2026-12-25: "opening the keyboard moves everything up but not down anymore after sending").
// iOS Safari does not shrink 100dvh for the keyboard: it scrolls the whole page up to show the composer and, after send/blur,
// often leaves window.scrollY > 0 → the shell stays shifted up. Fix: size the shell to the VISUAL viewport (--vvh) and keep
// the page itself pinned at scroll 0; the .scroller areas inside still scroll normally.

/** Pure: the height to give the shell, or null to fall back to 100dvh (no visualViewport, or the user pinch-zoomed). */
export function shellHeight(vv) {
  if (!vv || !(vv.height > 0) || Math.abs((vv.scale ?? 1) - 1) > 0.01) return null;
  return Math.round(vv.height);
}

export function initViewport(win = window) {
  const vv = win.visualViewport;
  if (!vv) return;
  const root = win.document.documentElement;
  let raf = 0;
  const sync = () => {
    raf = 0;
    const h = shellHeight(vv);
    if (h) root.style.setProperty('--vvh', `${h}px`);
    else root.style.removeProperty('--vvh');
    if (h && (win.scrollY || root.scrollTop)) win.scrollTo(0, 0); // undo iOS's page shift (keyboard open AND after it closes)
  };
  const queue = () => { if (!raf) raf = win.requestAnimationFrame(sync); };
  vv.addEventListener('resize', queue);
  vv.addEventListener('scroll', queue);
  win.addEventListener('focusout', () => win.setTimeout(queue, 60)); // keyboard closing after send/blur
  win.addEventListener('orientationchange', () => win.setTimeout(queue, 300));
  sync();
}
