import test from 'node:test';
import assert from 'node:assert/strict';
import { diskText, diskUse } from '../lib/host.mjs';

test('a disk out of inodes is nearly full although gigabytes are free', () => {
  const d = diskUse({ blocks: 466, bavail: 156, files: 31_064_064, ffree: 10 });
  assert.equal(d.low, true);
  assert.match(diskText(d), /disk 67% · inodes 100% ⚠/);
});
test('space alone also counts, and a healthy disk is quiet', () => {
  assert.equal(diskUse({ blocks: 100, bavail: 5, files: 100, ffree: 90 }).low, true);
  assert.equal(diskUse({ blocks: 100, bavail: 30, files: 100, ffree: 25 }).low, false);
});
test('a filesystem without inode counts never alarms on them', () => {
  assert.equal(diskUse({ blocks: 100, bavail: 50, files: 0, ffree: 0 }).low, false);
});
