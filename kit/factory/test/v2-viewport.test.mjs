import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shellHeight, initViewport } from '../server/public/v2/js/viewport.js';

test('shell follows the visual viewport, not when zoomed', () => {
  assert.equal(shellHeight({ height: 412.4, scale: 1 }), 412);
  assert.equal(shellHeight({ height: 300, scale: 1.8 }), null);
  assert.equal(shellHeight(null), null);
});

test('keyboard close after send scrolls the page back to 0', () => {
  const ls = {}; let scrolled = null;
  const vv = { height: 500, scale: 1, addEventListener: (k, f) => { ls['vv:' + k] = f; } };
  const style = { setProperty: (k, v) => { style[k] = v; }, removeProperty: (k) => { delete style[k]; } };
  const win = { visualViewport: vv, scrollY: 0, document: { documentElement: { style, scrollTop: 0 } },
    requestAnimationFrame: (f) => { f(); return 1; }, setTimeout: (f) => f(),
    addEventListener: (k, f) => { ls['win:' + k] = f; }, scrollTo: (x, y) => { scrolled = y; win.scrollY = y; } };
  initViewport(win);
  assert.equal(style['--vvh'], '500px');
  vv.height = 800; win.scrollY = 290; // keyboard gone, iOS left the page shifted up
  ls['win:focusout']();
  assert.equal(style['--vvh'], '800px');
  assert.equal(scrolled, 0);
});
