import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { drawQr } from '../public/qr.js';

const fragment = '-_f_ADMiThbnqkgBNGZ37w';
const link = 'https://notes.example/#' + fragment;

// These two module grids were decoded independently with jsQR in both a
// mobile screenshot and the PNG export. Keep CI free of decoder dependencies.
function gridHash(value) {
  let unit, size, grid;
  const ctx = {
    fillRect(x, y, w, h) {
      assert.equal(w, h);
      if (this.fillStyle === '#fff') {
        assert.deepEqual([x, y, w, h], [0, 0, canvas.width, canvas.height]);
        return;
      }
      assert.equal(this.fillStyle, '#000');
      if (!grid) {
        unit = w;
        size = canvas.width / unit;
        grid = Buffer.alloc(size * size);
      }
      assert.equal(w, unit);
      for (const offset of [x, y]) {
        assert.equal(offset % unit, 0);
        assert.ok(offset >= 4 * unit && offset < (size - 4) * unit);
      }
      grid[(y / unit) * size + x / unit] = 1;
    },
  };
  const canvas = { getContext: () => ctx };
  drawQr(canvas, value);
  assert.ok(canvas.width >= 768);
  return createHash('sha256').update(grid).digest('hex');
}

test('QR includes the complete recipient fragment and a four-module quiet zone', () => {
  assert.equal(gridHash(link), 'd048fc55d521342267b4090c9b410b7565dde48657b62187ae46117dfd69bc4f');
});

test('QR fits a custom hostname with 253 characters', () => {
  const host = ['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(53), 'example'].join('.');
  assert.equal(host.length, 253);
  const value = 'https://' + host + '/#' + fragment;
  assert.equal(gridHash(value), 'a86c2dc1c24cc1310c420a6db810c1a683305a145c88461b5bbd7a13bb464e12');
});

test('QR clears the previous link and rejects credentials, management URLs and invalid fragments', () => {
  for (const value of [
    'https://notes.example/#revoke.' + fragment + '.' + 'A'.repeat(43),
    'https://notes.example/?key=secret#' + fragment,
    'https://notes.example/manage/#' + fragment,
    link + '&passphrase=x',
    link.slice(0, -1) + 'B',
    link.slice(0, -1),
    null,
  ]) {
    const canvas = { width: 800 };
    assert.throws(() => drawQr(canvas, value), /Invalid recipient link/);
    assert.equal(canvas.width, 0);
  }
});
