// Native Bitwig Studio .bwcurve binary encoder (compatible with Bitwig 5+
// Curves, Segments, Slopes, Scrawl, and Transfer devices/modulators).
//
// Converts Zebra 3 cubic Bézier MSEG segments (x in [0..beats*100], y=100 floor, y=0 peak)
// into Bitwig .bwcurve points { x in [0..1], y in [0..1], slope in [-1..1] }
// with midpoint-matched curvature slopes.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const ENC = new TextEncoder();

function hexBytes(hex) {
  const clean = hex.replace(/\s+/g, '');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function u32BE(n) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0, false);
  return b;
}

function asciiStr(text) {
  // Keep metadata clean 7-bit ASCII (Bitwig expects single-byte lengths)
  const clean = String(text || '').replace(/[^\x20-\x7e]/g, '').slice(0, 240);
  const bytes = ENC.encode(clean);
  return concatBytes([u32BE(bytes.length), bytes]);
}

function concatBytes(chunks) {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/**
 * Convert Zebra 3 MSEG cubic Bézier segments into Bitwig .bwcurve points:
 * [{ x: 0..1, y: 0..1, slope: -1..1 }].
 */
export function segmentsToBitwigPoints(segments, beats = 4) {
  if (!segments?.length) {
    return [
      { x: 0, y: 0, slope: 0 },
      { x: 1, y: 0, slope: 0 },
    ];
  }
  const maxX = Math.max(1e-6, beats * 100);
  const toY = (svgY) => clamp((100 - svgY) / 100, 0, 1);
  const pts = [];

  for (let i = 0; i < segments.length; i += 1) {
    const s = segments[i];
    const x0 = clamp(s.x0 / maxX, 0, 1);
    const y0 = toY(s.y0);
    const y1 = toY(s.y1);
    const cy1 = toY(s.cy1);
    const cy2 = toY(s.cy2);

    // Exact cubic midpoint at t=0.5 compared against linear midpoint
    const yMidCubic = 0.125 * y0 + 0.375 * cy1 + 0.375 * cy2 + 0.125 * y1;
    const yMidLin = 0.5 * (y0 + y1);
    const dy = y1 - y0;
    const slope = Math.abs(dy) > 1e-4
      ? clamp((yMidCubic - yMidLin) / (0.25 * dy), -1, 1)
      : 0;

    pts.push({ x: x0, y: y0, slope });
    if (i === segments.length - 1) {
      pts.push({ x: clamp(s.x1 / maxX, 0, 1), y: y1, slope: 0 });
    }
  }
  return pts;
}

function encodePointBlock({ x, y, slope }) {
  const block = concatBytes([
    hexBytes('00 12 7E 00 00 35 FD 07'),
    new Uint8Array(8),
    hexBytes('00 00 35 FE 07'),
    new Uint8Array(8),
    hexBytes('00 00 35 FF 07'),
    new Uint8Array(8),
    hexBytes('00 00 00 00 00'),
  ]);
  const view = new DataView(block.buffer);
  view.setFloat64(8, clamp(y, 0, 1), false);
  view.setFloat64(21, clamp(x, 0, 1), false);
  view.setFloat64(34, clamp(slope, -1, 1), false);
  return block;
}

/**
 * Encode Zebra 3 MSEG cubic Bézier segments into a native Bitwig Studio `.bwcurve` file.
 * Category options: 'Envelope' | 'Periodic' | 'Sequence' | 'Lookup'.
 */
export function encodeBitwigBwcurve(segments, {
  beats = 4,
  name = 'Spline Studio Curve',
  creator = 'Kyle Beck',
  description = 'Generated with kyle-beck.com Spline Studio',
  category = 'Envelope',
  tags = ['mseg', 'spline-studio'],
} = {}) {
  const validCats = new Set(['Envelope', 'Periodic', 'Sequence', 'Lookup']);
  const safeCat = validCats.has(category) ? category : 'Envelope';
  const safeTags = (Array.isArray(tags) ? tags : [])
    .map((t) => String(t || '').trim().replace(/\s+/g, '-').slice(0, 32))
    .filter(Boolean)
    .slice(0, 10)
    .join(' ');

  const bwPoints = segmentsToBitwigPoints(segments, beats);
  const mergedPoints = concatBytes(bwPoints.map(encodePointBlock));

  const spacer = hexBytes('00 00 00');
  const stop = hexBytes('00');

  const metaChunk = concatBytes([
    spacer, hexBytes('04'),
    spacer, hexBytes('04 6D 65 74 61'), // "meta"
    spacer, hexBytes('01'),
    spacer, hexBytes('18 61 70 70 6C 69 63 61 74 69 6F 6E 5F 76 65 72 73 69 6F 6E 5F 6E 61 6D 65 08'),
    asciiStr('5.2.2'),
    spacer, hexBytes('01'),
    spacer, hexBytes('06 62 72 61 6E 63 68 08'),
    asciiStr('releases'),
    spacer, hexBytes('01'),
    spacer, hexBytes('07 63 6F 6D 6D 65 6E 74 08'),
    asciiStr(description),
    spacer, hexBytes('01'),
    spacer, hexBytes('07 63 72 65 61 74 6F 72 08'),
    asciiStr(creator),
    spacer, hexBytes('01'),
    spacer, hexBytes('0E 63 75 72 76 65 5F 63 61 74 65 67 6F 72 79 08'),
    asciiStr(safeCat),
    spacer, hexBytes('01'),
    spacer, hexBytes('0A 63 75 72 76 65 5F 6B 69 6E 64 01 02'),
    spacer, hexBytes('01'),
    spacer, hexBytes('0B 72 65 76 69 73 69 6F 6E 5F 69 64 08'),
    asciiStr('1d9547736e4257d6aa7d34f9fdd9b8c4f9984a60'),
    spacer, hexBytes('01'),
    spacer, hexBytes('0B 72 65 76 69 73 69 6F 6E 5F 6E 6F 03 00 02 45 A0'),
    spacer, hexBytes('01'),
    spacer, hexBytes('04 74 61 67 73 08'),
    asciiStr(safeTags),
    spacer, hexBytes('01'),
    spacer, hexBytes('04 74 79 70 65 08'),
    asciiStr('application/bitwig-curve'),
    spacer, hexBytes('00'),
    hexBytes('20 20 20 20 20 20 20 20 20 20 20 20 20 20 20 20 0A'),
    hexBytes('00'),
  ]);

  const bodyChunk = concatBytes([
    hexBytes('00 12 7F 00 00 36 2D 01 02 00 00 36 46 05 01 00 00 36 01 01 20 00 00 36 02 01 01 00 00 36 35 01 00 00 00 36 03 12 00'),
    mergedPoints,
    hexBytes('00 00 03 00 00 37 88 01 FF 00 00 36 65 01 FF 00 00 36 66 01 FF 00'),
    hexBytes('00 36 0B 08'), asciiStr(name), stop,
    hexBytes('00 36 21 08'), asciiStr(creator), stop,
    hexBytes('00 36 23 08'), asciiStr(description), stop,
    hexBytes('00 36 22 08'), asciiStr(safeCat), stop,
    hexBytes('00 36 A6 08'), asciiStr(safeTags), stop,
    spacer,
  ]);

  // BtWg00030002 header: 42 bytes total (magic + version + uncompressed type + 12-hex body offset + 18 zeros)
  const bodyOffset = 42 + metaChunk.length;
  const offsetHex = bodyOffset.toString(16).padStart(12, '0');
  const header = ENC.encode(`BtWg00030002${offsetHex}000000000000000000`);

  return concatBytes([header, metaChunk, bodyChunk]);
}
