import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseH2p, encodeH2p, initOscTemplateBytes, listCurveSets,
  exportReorderedH2p, buildOscH2pFromFrames, parseAuCurve, parseCrvPos,
  writeCrvPos, looksLikeBinaryH2p, h2pKind, AU_PAYLOAD,
  OSC_CRVPOS_BYTES, MSEG_CRVPOS_BYTES, MAX_SYNTH_POINTS, h2pExportHelp,
} from './z3-h2p.js';
import { zebraCurveSetFilename } from '../spline-studio/zebra-curve-set.js';
import { rotateOrder, reverseOrder } from '../spline-studio/frame-order.js';

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function sineFrame(harm = 1, n = 256) {
  const f = new Float32Array(n);
  for (let i = 0; i < n; i += 1) f[i] = Math.sin((i / n) * Math.PI * 2 * harm);
  return f;
}

function latin1(bytes) {
  return Buffer.from(bytes).toString('latin1');
}

function makeChunk(payload) {
  const out = new Uint8Array(16 + payload.length);
  out[0] = 0x63; out[1] = 0x62; out[2] = 0x4d; out[3] = 0x41;
  const view = new DataView(out.buffer);
  view.setUint32(4, payload.length, true);
  out.set([0, 0, 0, 0, 0, 0, 0x80, 0x3f], 8);
  out.set(payload, 16);
  return out;
}

function concatBytes(parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function oscGeoHeader(label, base) {
  const lines = [`#cm=${label}`];
  for (let i = 1; i <= 16; i += 1) lines.push(`Curve${i}=${base + i - 1}`);
  lines.push(`Guide1=${base + 16}`, `Guide2=${base + 17}`, `Guide3=${base + 18}`, `CrvPos=${base + 19}`);
  return lines.join('\n');
}

function buildFullPatchFromInit() {
  const init = parseH2p(initOscTemplateBytes());
  const one = init.blob;
  const blob = concatBytes([one, one, one, one]);
  const header = [
    '#AM=Zebra3',
    '#Vers=1',
    '#Endian=little',
    oscGeoHeader('O1Geo1', 0),
    oscGeoHeader('O2Geo1', 20),
    oscGeoHeader('O3Geo1', 40),
    oscGeoHeader('O4Geo1', 60),
    '',
    '// Section for ugly compressed binary Data',
    "// DON'T TOUCH THIS",
    '',
    '',
  ].join('\n');
  return encodeH2p({
    headerBytes: Uint8Array.from(Buffer.from(header, 'latin1')),
    blob,
    words: init.words,
  });
}

function buildMsegPreset() {
  const init = parseH2p(initOscTemplateBytes());
  const payloads = [];
  for (let i = 0; i < 8; i += 1) payloads.push(init.chunks[i].payload);
  for (let i = 16; i < 19; i += 1) payloads.push(init.chunks[i].payload);
  const slots = [];
  for (let i = 0; i < 8; i += 1) {
    slots.push({
      index: i,
      position: i < 4 ? (i / 3) * 100 : i,
      state: i === 0 ? 3 : (i < 4 ? 1 : 0),
    });
  }
  payloads.push(writeCrvPos(slots));
  const blob = concatBytes(payloads.map(makeChunk));
  const header = [
    '#AM=Zebra3',
    '#cm=MGeo1',
    'Curve1=0', 'Curve2=1', 'Curve3=2', 'Curve4=3',
    'Curve5=4', 'Curve6=5', 'Curve7=6', 'Curve8=7',
    'Guide1=8', 'Guide2=9', 'Guide3=10', 'CrvPos=11',
    '',
    '',
  ].join('\n');
  return encodeH2p({
    headerBytes: Uint8Array.from(Buffer.from(header, 'latin1')),
    blob,
    words: init.words,
  });
}

test('INIT Osc template is 4086 bytes and round-trips byte-for-byte', () => {
  const init = initOscTemplateBytes();
  assert.equal(init.length, 4086);
  assert.equal(looksLikeBinaryH2p(init), true);
  const doc = parseH2p(init);
  assert.equal(h2pKind(doc), 'osc-preset');
  assert.equal(doc.nbytes, 177680);
  const again = encodeH2p(doc);
  assert.equal(again.length, 4086);
  assert.equal(bytesEqual(again, init), true);
  assert.match(latin1(init), /#ms=Pitch 2\n/);
});

test('checksum verification rejects a corrupted blob', () => {
  const init = initOscTemplateBytes();
  const text = latin1(init);
  const bad = text.replace(/=(\d+)\n\x00\x00$/, '=1\n\x00\x00');
  assert.throws(() => parseH2p(Uint8Array.from(Buffer.from(bad, 'latin1'))), /checksum mismatch/);
});

test('INIT OGeo1 exposes six active curves in CrvPos morph order', () => {
  const set = listCurveSets(parseH2p(initOscTemplateBytes()))[0];
  assert.equal(set.label, 'OGeo1');
  assert.equal(set.kind, 'osc');
  assert.equal(set.curves.length, 6);
  assert.deepEqual(set.curves.map((c) => c.slotIndex), [5, 0, 2, 4, 1, 3]);
  assert.deepEqual(set.curves.map((c) => c.position), [0, 20, 40, 60, 80, 100]);
  assert.equal(set.curves[1].state, 3);
  const crv = parseCrvPos(parseH2p(initOscTemplateBytes()).chunks[set.crvPosIndex].payload, 16);
  assert.equal(crv.length, 16);
  assert.equal(parseH2p(initOscTemplateBytes()).chunks[set.crvPosIndex].payload.length, OSC_CRVPOS_BYTES);
});

test('Osc preset CrvPos reorder is lossless for curve geometry and header', () => {
  const init = initOscTemplateBytes();
  const orig = parseH2p(init);
  const order = reverseOrder([0, 1, 2, 3, 4, 5]);
  const out = exportReorderedH2p(init, 'OGeo1', order);
  const next = parseH2p(out);
  assert.equal(bytesEqual(orig.headerBytes, next.headerBytes), true);
  for (let i = 0; i < 19; i += 1) {
    assert.equal(bytesEqual(orig.chunks[i].payload, next.chunks[i].payload), true, `chunk ${i}`);
  }
  const set = listCurveSets(next)[0];
  assert.deepEqual(set.curves.map((c) => c.slotIndex), [3, 1, 4, 2, 0, 5]);
  const sortedPos = set.curves.map((c) => c.position);
  assert.deepEqual(sortedPos, [0, 20, 40, 60, 80, 100]);
  const selected = set.slots.filter((s) => s.state === 3);
  assert.equal(selected.length, 1);
});

test('full patch reorder touches only the selected oscillator CrvPos', () => {
  const patch = buildFullPatchFromInit();
  const orig = parseH2p(patch);
  assert.equal(h2pKind(orig), 'full-patch');
  const sets = listCurveSets(orig);
  assert.deepEqual(sets.map((s) => s.name), ['Osc 1', 'Osc 2', 'Osc 3', 'Osc 4']);
  const order = [1, 0, 2, 3, 4, 5];
  const out = exportReorderedH2p(patch, 'O2Geo1', order);
  const next = parseH2p(out);
  assert.equal(bytesEqual(orig.headerBytes, next.headerBytes), true);
  const o2 = sets[1];
  for (let i = 0; i < orig.chunks.length; i += 1) {
    if (i === o2.crvPosIndex) {
      assert.equal(bytesEqual(orig.chunks[i].payload, next.chunks[i].payload), false);
    } else {
      assert.equal(bytesEqual(orig.chunks[i].payload, next.chunks[i].payload), true, `chunk ${i}`);
    }
  }
  const after = listCurveSets(next);
  assert.deepEqual(after[0].curves.map((c) => c.slotIndex), sets[0].curves.map((c) => c.slotIndex));
  assert.deepEqual(after[2].curves.map((c) => c.slotIndex), sets[2].curves.map((c) => c.slotIndex));
  assert.deepEqual(after[3].curves.map((c) => c.slotIndex), sets[3].curves.map((c) => c.slotIndex));
  assert.equal(after[1].curves[0].slotIndex, sets[1].curves[1].slotIndex);
  assert.equal(after[1].curves[1].slotIndex, sets[1].curves[0].slotIndex);
});

test('wavetable to 16-curve Osc h2p writes valid A::U, CrvPos, and checksum', () => {
  const frames = Array.from({ length: 16 }, (_, i) => sineFrame(1 + (i % 5)));
  const bytes = buildOscH2pFromFrames(frames, { keyframeCount: 16, maxPoints: 128 });
  const doc = parseH2p(bytes);
  const again = encodeH2p(doc);
  assert.equal(bytesEqual(bytes, again), true);
  const set = listCurveSets(doc)[0];
  assert.equal(set.curves.length, 16);
  for (const c of set.curves) {
    assert.ok(c.curve.npoints <= MAX_SYNTH_POINTS);
    assert.equal(c.curve.npoints, 128);
    assert.equal(c.curve.payload.length, AU_PAYLOAD);
    assert.equal(c.curve.morphType, 4);
    assert.equal(c.curve.easeIn, 0);
    assert.equal(c.curve.easeOut, 0);
    const header = parseAuCurve(c.curve.payload);
    assert.equal(header.capacity, 256);
    assert.equal(header.recordSize, 36);
  }
  assert.deepEqual(set.curves.map((c) => Math.round(c.position)), [0, 7, 13, 20, 27, 33, 40, 47, 53, 60, 67, 73, 80, 87, 93, 100]);
  assert.equal(set.slots[0].state, 3);
  assert.ok(set.slots.slice(0, 16).every((s) => s.state === 1 || s.state === 3));
});

test('MSEG preset uses 8-slot CrvPos and MGeo1', () => {
  const bytes = buildMsegPreset();
  const doc = parseH2p(bytes);
  const set = listCurveSets(doc)[0];
  assert.equal(set.label, 'MGeo1');
  assert.equal(set.kind, 'mseg');
  assert.equal(set.slotCount, 8);
  assert.equal(doc.chunks[set.crvPosIndex].payload.length, MSEG_CRVPOS_BYTES);
  assert.equal(set.curves.length, 4);
  const rotated = rotateOrder([0, 1, 2, 3], 1);
  const out = exportReorderedH2p(bytes, 'MGeo1', rotated);
  const next = listCurveSets(parseH2p(out))[0];
  assert.deepEqual(next.curves.map((c) => c.slotIndex), [1, 2, 3, 0]);
  const orig = parseH2p(bytes);
  const re = parseH2p(out);
  for (let i = 0; i < 11; i += 1) {
    assert.equal(bytesEqual(orig.chunks[i].payload, re.chunks[i].payload), true);
  }
});

test('plain-text curve-set downloads use .txt rather than .h2p', () => {
  const file = zebraCurveSetFilename('factory-osc', 'h2p', 'uhe');
  assert.equal(file.filename.endsWith('.txt'), true);
  assert.equal(file.filename.endsWith('.h2p'), false);
});

test('single-keyframe Osc h2p export uses the active wavetable frame', () => {
  const frames = [sineFrame(1), sineFrame(3), sineFrame(7)];
  const first = buildOscH2pFromFrames(frames, { keyframeCount: 1, activeFrameIndex: 0 });
  const active = buildOscH2pFromFrames(frames, { keyframeCount: 1, activeFrameIndex: 2 });
  const firstCurve = listCurveSets(parseH2p(first))[0].curves[0].curve;
  const activeCurve = listCurveSets(parseH2p(active))[0].curves[0].curve;
  const mid = Math.floor(firstCurve.npoints / 4);
  assert.notEqual(firstCurve.points[mid].y, activeCurve.points[mid].y);
  assert.equal(h2pExportHelp('mseg-preset').includes('MSEG'), true);
  assert.equal(h2pExportHelp('mseg-preset').includes('Oscillator'), false);
});

test('identity export returns the original h2p bytes', () => {
  const init = initOscTemplateBytes();
  const out = exportReorderedH2p(init, 'OGeo1', [0, 1, 2, 3, 4, 5]);
  assert.equal(bytesEqual(out, init), true);
});
