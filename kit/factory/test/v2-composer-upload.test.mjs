// node --test factory/test/v2-composer-upload.test.mjs — console v2 R7a attach (v1 📎 parity): pure helpers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pastedName, attachLines } from '../server/public/v2/js/logic.js';

test('pastedName keeps real names, names pasted images by time and type', () => {
  assert.equal(pastedName({ name: 'report.pdf', type: 'application/pdf' }, 5), 'report.pdf');
  assert.equal(pastedName({ name: 'image.png', type: 'image/png' }, 5), 'pasted-5.png');
  assert.equal(pastedName({ name: '', type: 'image/jpeg' }, 7), 'pasted-7.jpg');
  assert.equal(pastedName({ type: '' }, 9), 'pasted-9.png');
});

test('attachLines appends one 📎 line per path', () => {
  assert.equal(attachLines(['/a/x.png', '/a/y.pdf'], ''), '📎 /a/x.png\n📎 /a/y.pdf\n');
  assert.equal(attachLines(['/a/x.png'], '  \n'), '📎 /a/x.png\n');
  assert.equal(attachLines(['/a/x.png'], 'look at this  \n'), 'look at this\n📎 /a/x.png');
});

test('attachLines with no paths leaves the text alone', () => {
  assert.equal(attachLines([], 'hi'), 'hi');
  assert.equal(attachLines(null, ''), '');
});
