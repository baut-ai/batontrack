// A QR code as an SVG path, for the address an authenticator app scans: byte
// mode, error correction M, versions 1 to 10 (213 bytes), after ISO/IEC
// 18004. Drawn here so the secret goes to no other service.

// Per version at level M: codewords of correction per block, then the blocks
// as [count, data codewords], and the centres of the alignment patterns.
const VERSIONS = [
  null,
  [10, [[1, 16]], []], [16, [[1, 28]], [6, 18]], [26, [[1, 44]], [6, 22]], [18, [[2, 32]], [6, 26]], [24, [[2, 43]], [6, 30]],
  [16, [[4, 27]], [6, 34]], [18, [[4, 31]], [6, 22, 38]], [22, [[2, 38], [2, 39]], [6, 24, 42]], [22, [[3, 36], [2, 37]], [6, 26, 46]], [26, [[4, 43], [1, 44]], [6, 28, 50]],
];

// GF(256) with the code's polynomial, as powers and logarithms of 2.
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i += 1) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x = (x << 1) ^ (x & 128 ? 0x11d : 0);
}
const times = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

/** The Reed-Solomon codewords of a block. */
function correction(data, count) {
  let generator = [1];
  for (let i = 0; i < count; i += 1) {
    const next = new Array(generator.length + 1).fill(0);
    generator.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= times(g, EXP[i]); });
    generator = next;
  }
  const rest = [...data, ...new Array(count).fill(0)];
  for (let i = 0; i < data.length; i += 1) {
    const lead = rest[i];
    if (lead) generator.forEach((g, j) => { rest[i + j] ^= times(g, lead); });
  }
  return rest.slice(data.length);
}

const capacity = ([, blocks]) => blocks.reduce((n, [count, size]) => n + count * size, 0);

/** The codewords of `bytes` at `version`: data and correction, interleaved. */
function codewords(bytes, version) {
  const [ec, blocks] = VERSIONS[version];
  const total = capacity(VERSIONS[version]);
  const bits = [];
  const push = (value, length) => { for (let i = length - 1; i >= 0; i -= 1) bits.push((value >> i) & 1); };
  push(4, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, total * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < total; pad ^= 0xec ^ 0x11) data.push(pad);
  const parts = [];
  let at = 0;
  for (const [count, size] of blocks) for (let i = 0; i < count; i += 1) parts.push(data.slice(at, (at += size)));
  const checks = parts.map((p) => correction(p, ec));
  const across = (lists) => Array.from({ length: Math.max(...lists.map((l) => l.length)) }, (_, i) => lists.filter((l) => i < l.length).map((l) => l[i])).flat();
  return [...across(parts), ...across(checks)];
}

/** `value` followed by its BCH remainder. */
function withBch(value, generator, length) {
  let rest = value << length;
  for (let top = 31 - Math.clz32(generator); rest && 31 - Math.clz32(rest) >= top;) rest ^= generator << (31 - Math.clz32(rest) - top);
  return (value << length) | rest;
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** The fixed patterns: `grid` 0 or 1 where one stands, null where data goes. */
function patterns(version) {
  const size = version * 4 + 17;
  const grid = Array.from({ length: size }, () => new Array(size).fill(null));
  const set = (r, c, v) => { if (r >= 0 && c >= 0 && r < size && c < size) grid[r][c] = v ? 1 : 0; };
  for (const [r0, c0] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let r = -1; r <= 7; r += 1) for (let c = -1; c <= 7; c += 1) {
      const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      set(r0 + r, c0 + c, ring <= 1 || ring === 3);
    }
  }
  const centres = VERSIONS[version][2];
  for (const r0 of centres) for (const c0 of centres) {
    if (grid[r0][c0] !== null) continue;
    for (let r = -2; r <= 2; r += 1) for (let c = -2; c <= 2; c += 1) set(r0 + r, c0 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  }
  for (let i = 8; i < size - 8; i += 1) for (const [r, c] of [[6, i], [i, 6]]) if (grid[r][c] === null) set(r, c, i % 2 === 0);
  if (version >= 7) {
    const info = withBch(version, 0x1f25, 12);
    for (let i = 0; i < 18; i += 1) {
      const [a, b] = [Math.floor(i / 3), size - 11 + (i % 3)];
      set(a, b, (info >> i) & 1);
      set(b, a, (info >> i) & 1);
    }
  }
  format(grid, 0);
  return grid;
}

/** Writes the format, level M and the mask, in its two places, and the dark module. */
function format(grid, mask) {
  const size = grid.length;
  const bits = withBch(mask, 0x537, 10) ^ 0x5412;
  for (let i = 0; i < 15; i += 1) {
    const bit = (bits >> i) & 1;
    grid[i < 6 ? i : i < 8 ? i + 1 : size - 15 + i][8] = bit;
    grid[8][i < 8 ? size - 1 - i : i < 9 ? 7 : 14 - i] = bit;
  }
  grid[size - 8][8] = 1;
}

/** How hard a grid is to read, by the standard's four rules. */
function penalty(grid) {
  const size = grid.length;
  let score = 0;
  const lines = [...grid, ...grid.map((_, c) => grid.map((row) => row[c]))].map((l) => l.join(''));
  for (const line of lines) {
    for (const run of line.match(/0{5,}|1{5,}/g) ?? []) score += run.length - 2;
    for (let i = 0; i + 11 <= size; i += 1) if (['10111010000', '00001011101'].includes(line.slice(i, i + 11))) score += 40;
  }
  for (let r = 0; r + 1 < size; r += 1) for (let c = 0; c + 1 < size; c += 1) {
    const sum = grid[r][c] + grid[r][c + 1] + grid[r + 1][c] + grid[r + 1][c + 1];
    if (sum === 0 || sum === 4) score += 3;
  }
  const dark = grid.flat().reduce((a, b) => a + b, 0) / (size * size);
  return score + Math.floor(Math.abs(dark * 100 - 50) / 5) * 10;
}

/** The modules of a text: rows of 0 and 1. A text over 213 bytes throws. */
export function qrModules(text) {
  const bytes = new TextEncoder().encode(text);
  const version = VERSIONS.findIndex((v, i) => v && capacity(v) * 8 >= 4 + (i < 10 ? 8 : 16) + bytes.length * 8);
  if (version < 0) throw new RangeError(`too long for a QR code here: ${bytes.length} bytes`);
  const bits = codewords(bytes, version).flatMap((b) => Array.from({ length: 8 }, (_, i) => (b >> (7 - i)) & 1));
  const fixed = patterns(version);
  const size = fixed.length;
  // Data runs up and down in columns two wide, from the right, past the timing column.
  const cells = [];
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right -= 1;
    for (let i = 0; i < size; i += 1) for (const c of [right, right - 1]) {
      const r = up ? size - 1 - i : i;
      if (fixed[r][c] === null) cells.push([r, c]);
    }
  }
  let best = null;
  MASKS.forEach((mask, number) => {
    const grid = fixed.map((row) => [...row]);
    cells.forEach(([r, c], i) => { grid[r][c] = (bits[i] ?? 0) ^ (mask(r, c) ? 1 : 0); });
    format(grid, number);
    const score = penalty(grid);
    if (!best || score < best.score) best = { score, grid };
  });
  return best.grid;
}

/** The code as an inline SVG, dark on light whatever the page's colours, with its quiet zone. */
export function qrSvg(text, label) {
  const grid = qrModules(text);
  const side = grid.length + 8;
  const path = grid.flatMap((row, r) => row.map((v, c) => (v ? `M${c + 4} ${r + 4}h1v1h-1z` : ''))).join('');
  return `<svg class="qr" role="img" aria-label="${label}" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${side}v${side}H0z"/><path fill="#000" d="${path}"/></svg>`;
}
