// The QR code: its fixed parts where the standard puts them, and two codes
// pinned as a decoder read them: when this was written every length to 213
// bytes was read back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { qrModules, qrSvg } from './qr.js';

const FINDER = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];

test('the finders, the timing and the size stand for every version', () => {
  for (const [length, version] of [[14, 1], [15, 2], [62, 4], [106, 6], [122, 7], [180, 9], [213, 10]]) {
    const grid = qrModules('x'.repeat(length));
    const size = version * 4 + 17;
    assert.equal(grid.length, size, String(length));
    for (const [r, c] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
      assert.deepEqual(grid.slice(r, r + 7).map((row) => row.slice(c, c + 7).join('')), FINDER);
    }
    for (let i = 8; i < size - 8; i += 1) assert.equal(grid[6][i], 1 - (i % 2));
    assert.equal(grid[size - 8][8], 1);
    assert.ok(grid.flat().every((v) => v === 0 || v === 1));
  }
  assert.throws(() => qrModules('x'.repeat(214)), /too long/);
});

test('a code a decoder read stays the code it read', () => {
  const print = (text) => createHash('sha256').update(qrModules(text).map((r) => r.join('')).join('\n')).digest('hex').slice(0, 16);
  assert.equal(print('otpauth://totp/tracker:ada%40example.test?secret=JBSWY3DPEHPK3PXP&issuer=tracker'), '91e099d6296a1f34');
  assert.equal(print('x'.repeat(200)), '64e9db0f7dcfa486');
});

test('the SVG holds no script and no address', () => {
  const svg = qrSvg('hello', 'a code');
  assert.match(svg, /^<svg class="qr" role="img" aria-label="a code" viewBox="0 0 29 29"/);
  assert.doesNotMatch(svg, /href|script|hello/);
});
