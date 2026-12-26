import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOrder, createOrderHistory, identityOrder, isIdentityOrder, reverseOrder, sameOrder, shuffleOrder,
} from './frame-order.js';
import {
  curvesToFrames, parseZebraCurveSet, serializeZebraCurveSet,
} from './zebra-curve-set.js';
import { parseUheBezierToSegments, serializeUheBezier, serializeZebraSvg } from './svg.js';
import {
  encodeBitwigWt, encodeWav32Float, evaluateUhmScript, framesToUhm, parseWavToFrames, parseWtToFrames,
  processWavetableFrames, UHM_SAMPLES,
} from './uhm-bridge.js';

function curveText(shape, curveId = 1, morphType = 'Peaks And Valleys') {
  const segs = shape === 'saw'
    ? [{ x0: 0, y0: 90, cx1: 130, cy1: 80, cx2: 270, cy2: 20, x1: 400, y1: 10 }]
    : shape === 'tri'
      ? [{ x0: 0, y0: 50, cx1: 60, cy1: 10, cx2: 140, cy2: 10, x1: 200, y1: 10 }, { x0: 200, y0: 10, cx1: 260, cy1: 90, cx2: 340, cy2: 90, x1: 400, y1: 50 }]
      : shape === 'square'
        ? [{ x0: 0, y0: 10, cx1: 60, cy1: 10, cx2: 140, cy2: 10, x1: 200, y1: 10 }, { x0: 200, y0: 90, cx1: 260, cy1: 90, cx2: 340, cy2: 90, x1: 400, y1: 90 }]
        : [{ x0: 0, y0: 50, cx1: 100, cy1: 0, cx2: 300, cy2: 0, x1: 400, y1: 50 }];
  return serializeUheBezier(segs, { curveId, morphType });
}

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

function frameKey(frames) {
  return frames.map((f) => Array.from(f.slice(0, 32)).map((v) => v.toFixed(5)).join(',')).sort();
}

test('shuffle preserves the set and changes order for n >= 2', () => {
  const rng = seeded(7);
  for (let n = 2; n <= 16; n += 1) {
    let order = identityOrder(n);
    for (let k = 0; k < 40; k += 1) {
      const next = shuffleOrder(order, { rng });
      assert.equal(next.length, n);
      assert.deepEqual([...next].sort((a, b) => a - b), identityOrder(n));
      assert.equal(sameOrder(next, order), false, `shuffle returned same order for n=${n}`);
      order = next;
    }
  }
});

test('shuffle handles n = 0 and n = 1', () => {
  assert.deepEqual(shuffleOrder([], {}), []);
  assert.deepEqual(shuffleOrder([0], {}), [0]);
  const h = createOrderHistory(1);
  assert.equal(h.shuffle(), false);
  assert.equal(h.reverse(), false);
  assert.deepEqual(h.order, [0]);
});

test('shuffle is unbiased across permutations of 3 items', () => {
  const rng = seeded(99);
  const counts = new Map();
  const trials = 6000;
  for (let i = 0; i < trials; i += 1) {
    const next = shuffleOrder([0, 1, 2], { rng });
    const key = next.join('');
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  // 5 possible results (identity excluded). Each should be near 1/5.
  assert.equal(counts.has('012'), false);
  assert.equal(counts.size, 5);
  for (const c of counts.values()) {
    assert.ok(c > trials / 5 * 0.8 && c < trials / 5 * 1.2, `skewed count ${c}`);
  }
});

test('shuffle avoids a visually identical order when duplicates exist', () => {
  const labels = ['a', 'b', 'a'];
  const rng = seeded(3);
  for (let i = 0; i < 30; i += 1) {
    const next = shuffleOrder([0, 1, 2], { rng, signature: (idx) => labels[idx] });
    const sig = next.map((idx) => labels[idx]).join('');
    assert.notEqual(sig, 'aba');
  }
});

test('reverse reverses and double reverse restores', () => {
  const order = [2, 0, 3, 1];
  const rev = reverseOrder(order);
  assert.deepEqual(rev, [1, 3, 0, 2]);
  assert.deepEqual(reverseOrder(rev), order);
  const h = createOrderHistory(4);
  h.reverse();
  assert.deepEqual(h.order, [3, 2, 1, 0]);
  h.reverse();
  assert.deepEqual(h.order, [0, 1, 2, 3]);
});

test('undo steps back one reorder and reset restores original order', () => {
  const h = createOrderHistory(5);
  assert.equal(h.canUndo, false);
  h.reverse();
  const afterReverse = h.order;
  h.shuffle({ rng: seeded(1) });
  const afterShuffle = h.order;
  assert.equal(h.canUndo, true);
  h.undo();
  assert.deepEqual(h.order, afterReverse);
  h.undo();
  assert.deepEqual(h.order, identityOrder(5));
  assert.equal(h.canUndo, false);
  assert.equal(h.undo(), false);

  h.shuffle({ rng: seeded(2) });
  h.reverse();
  assert.equal(h.resetOrder(), true);
  assert.equal(h.isOriginal, true);
  h.undo();
  assert.notEqual(isIdentityOrder(h.order), true);
  assert.equal(afterShuffle.length, 5);

  h.reset(3);
  assert.deepEqual(h.order, [0, 1, 2]);
  assert.equal(h.canUndo, false);
  assert.equal(h.isOriginal, true);
});

test('applyOrder reorders frames without changing frame data', () => {
  const frames = ['a', 'b', 'c', 'd'];
  assert.deepEqual(applyOrder(frames, [3, 1, 0, 2]), ['d', 'b', 'a', 'c']);
  assert.deepEqual(frames, ['a', 'b', 'c', 'd']);
});

test('curve set parser round-trips concatenated native blocks exactly', () => {
  const blocks = [curveText('saw', 1), curveText('tri', 2, 'Crossfade'), curveText('sine', 3), curveText('square', 4)];
  const text = blocks.join('');
  const parsed = parseZebraCurveSet(text, { filename: 'set.z3c' });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.curves.length, 4);
  assert.equal(serializeZebraCurveSet(parsed.curves), text);
  parsed.curves.forEach((c, i) => assert.equal(c.text, blocks[i]));
  assert.equal(parsed.curves[1].morphType, 'Crossfade');
});

test('reordering a loaded curve set exports native curves in the new order', () => {
  const blocks = [curveText('saw', 1), curveText('tri', 2), curveText('sine', 3), curveText('square', 4)];
  const parsed = parseZebraCurveSet(blocks.join(''), { filename: 'set.z3osc' });
  const frames = curvesToFrames(parsed.curves, 2048);
  const h = createOrderHistory(frames.length);
  h.reverse();
  const orderedCurves = applyOrder(parsed.curves, h.order);
  const orderedFrames = applyOrder(frames, h.order);
  assert.equal(serializeZebraCurveSet(orderedCurves), [blocks[3], blocks[2], blocks[1], blocks[0]].join(''));
  const reparsed = parseZebraCurveSet(serializeZebraCurveSet(orderedCurves));
  assert.deepEqual(reparsed.curves.map((c) => c.text), [blocks[3], blocks[2], blocks[1], blocks[0]]);

  const processed = processWavetableFrames(orderedFrames, { removeDcNormalize: true });
  const wav = encodeWav32Float(processed, 48000);
  const wavBack = parseWavToFrames(wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength), { frameSize: 2048 });
  assert.equal(wavBack.frames.length, 4);
  const wt = encodeBitwigWt(processed);
  const wtBack = parseWtToFrames(wt.buffer.slice(wt.byteOffset, wt.byteOffset + wt.byteLength));
  assert.equal(wtBack.frames.length, 4);
  // First exported frame should match the previously last curve, not the original first.
  const origProcessed = processWavetableFrames(frames, { removeDcNormalize: true });
  const corr = (a, b) => {
    let s = 0;
    for (let i = 0; i < a.length; i += 1) s += Math.abs(a[i] - b[i]);
    return s;
  };
  assert.ok(corr(wavBack.frames[0], origProcessed[3]) < corr(wavBack.frames[0], origProcessed[0]));
  assert.ok(corr(wtBack.frames[0], origProcessed[3]) < corr(wtBack.frames[0], origProcessed[0]));

  const uhm = framesToUhm(processed, { keyframes: 4, harmonics: 16, numFrames: 64, name: 'curves' });
  const uhmOrig = framesToUhm(origProcessed, { keyframes: 4, harmonics: 16, numFrames: 64, name: 'curves' });
  assert.notEqual(uhm.script, uhmOrig.script);
  const ev = evaluateUhmScript(uhm.script);
  assert.ok(ev.frames.length > 1);
});

test('svg curve sets split into one curve per svg document', () => {
  const a = serializeZebraSvg(parseUheBezierToSegments(curveText('saw')).segments);
  const b = serializeZebraSvg(parseUheBezierToSegments(curveText('tri')).segments);
  const parsed = parseZebraCurveSet(a + b, { filename: 'curves.svg' });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.curves.length, 2);
  assert.equal(parsed.format, 'svg');
});

test('#Curve delimited sets parse', () => {
  const px = curveText('saw').split('\n').filter((l) => l.startsWith('PX')).join('\n');
  const px2 = curveText('tri').split('\n').filter((l) => l.startsWith('PX')).join('\n');
  const text = `#Curve 1\n${px}\n#Curve 2\n${px2}\n`;
  const parsed = parseZebraCurveSet(text, { filename: 'set.z3w' });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.curves.length, 2);
});

test('full plain-text preset picks the primary oscillator curve set', () => {
  const osc1 = curveText('saw', 1) + curveText('tri', 2);
  const text = [
    '/*@Meta',
    "Author:",
    "'Kyle'",
    '*/',
    '#AM=Zebra3',
    '#cm=M1Geo1',
    curveText('sine', 1).trimEnd(),
    '#cm=O1Geo1',
    osc1.trimEnd(),
    '#cm=O2Geo1',
    curveText('square', 1).trimEnd(),
    '// Section for ugly compressed binary Data',
    '$$$$123',
    '',
  ].join('\n');
  const parsed = parseZebraCurveSet(text, { filename: 'preset.h2p' });
  assert.equal(parsed.ok, true, parsed.error);
  assert.equal(parsed.groups.length, 3);
  assert.equal(parsed.groups[parsed.groupIndex].name, 'Osc 1 curve set');
  assert.equal(parsed.curves.length, 2);
  const other = parseZebraCurveSet(text, { filename: 'preset.h2p', groupIndex: 2 });
  assert.equal(other.curves.length, 1);
});

test('compressed or curveless h2p presets fail with a friendly error', () => {
  const compressed = '#AM=Zebra3\n#cm=Osc1\n// Section for ugly compressed binary Data\n$$$$99\nabc\n';
  const a = parseZebraCurveSet(compressed, { filename: 'full.h2p' });
  assert.equal(a.ok, false);
  assert.match(a.error, /binary Zebra 3 \.h2p preset/);
  const empty = '#AM=Zebra3\n#cm=Osc1\nVol=1\n';
  const b = parseZebraCurveSet(empty, { filename: 'empty.h2p' });
  assert.equal(b.ok, false);
  assert.match(b.error, /no readable Bezier curve data/);
});

test('.uhm scripts still evaluate to frames', () => {
  const ev = evaluateUhmScript(UHM_SAMPLES[2].script);
  assert.ok(ev.frames.length >= 2);
  const h = createOrderHistory(ev.frames.length);
  h.reverse();
  const ordered = applyOrder(ev.frames, h.order);
  assert.equal(ordered.length, ev.frames.length);
  assert.deepEqual(frameKey(ordered), frameKey(ev.frames));
  const uhm = framesToUhm(processWavetableFrames(ordered), { name: 'uhm' });
  assert.match(uhm.script, /NumFrames|Wave|Spectrum/);
});

test('export after shuffle keeps the same frames', () => {
  const ev = evaluateUhmScript(UHM_SAMPLES[0].script);
  const h = createOrderHistory(ev.frames.length);
  h.shuffle({ rng: seeded(11) });
  const ordered = applyOrder(ev.frames, h.order);
  assert.deepEqual(frameKey(ordered), frameKey(ev.frames));
  assert.notEqual(h.order.join(','), identityOrder(ev.frames.length).join(','));
});

import { describeOrder } from './frame-order.js';
import { serializeNativeCurveSet, renumberCurveId } from './zebra-curve-set.js';
import { serializeMultiUheBezier, generateMsegMorphSet } from './mseg.js';
import { sampleSegments } from './svg.js';

function pxLines(text) {
  return String(text).split(/\r?\n/).filter((l) => /^\s*PX\b/.test(l));
}
function curveIds(text) {
  return [...String(text).matchAll(/Curve ID = (\d+)/g)].map((m) => Number(m[1]));
}

test('shared-header multi-curve export re-imports as all curves', () => {
  const set = generateMsegMorphSet({ mode: 'steps', beats: 4 }, { slots: 4 });
  const multi = serializeMultiUheBezier(set);
  assert.equal((multi.match(/\/\/ u-he Bezier Curve/g) || []).length, 1);
  const parsed = parseZebraCurveSet(multi, { filename: 'all-slots-bezier.txt' });
  assert.equal(parsed.ok, true, parsed.error);
  assert.equal(parsed.curves.length, 4);
  const exported = serializeNativeCurveSet(parsed.curves);
  const again = parseZebraCurveSet(exported);
  assert.equal(again.curves.length, 4);
  parsed.curves.forEach((c, i) => assert.deepEqual(pxLines(again.curves[i].text), pxLines(c.text)));
});

test('repeated-header curve sets still split into separate curves', () => {
  const blocks = [curveText('saw', 1), curveText('tri', 2), curveText('sine', 3)];
  const parsed = parseZebraCurveSet(blocks.join(''));
  assert.equal(parsed.curves.length, 3);
});

test('native export renumbers Curve ID sequentially after reverse and shuffle', () => {
  const blocks = [curveText('saw', 1), curveText('tri', 2), curveText('sine', 3), curveText('square', 4)];
  const parsed = parseZebraCurveSet(blocks.join(''));
  const h = createOrderHistory(4);
  h.reverse();
  const reversed = serializeNativeCurveSet(applyOrder(parsed.curves, h.order));
  assert.deepEqual(curveIds(reversed), [1, 2, 3, 4]);
  const revParsed = parseZebraCurveSet(reversed);
  assert.deepEqual(pxLines(revParsed.curves[0].text), pxLines(blocks[3]));
  assert.match(revParsed.curves[0].text, /MorphType = 'Peaks And Valleys'/);

  h.shuffle({ rng: seeded(5) });
  const shuffledCurves = applyOrder(parsed.curves, h.order);
  const shuffled = serializeNativeCurveSet(shuffledCurves);
  assert.deepEqual(curveIds(shuffled), [1, 2, 3, 4]);
  const shParsed = parseZebraCurveSet(shuffled);
  shuffledCurves.forEach((c, i) => assert.deepEqual(pxLines(shParsed.curves[i].text), pxLines(c.text)));
});

test('SVG curves exported as native get sequential Curve IDs', () => {
  const a = serializeZebraSvg(parseUheBezierToSegments(curveText('saw')).segments);
  const b = serializeZebraSvg(parseUheBezierToSegments(curveText('tri')).segments);
  const parsed = parseZebraCurveSet(a + b + a);
  assert.equal(parsed.curves.length, 3);
  const native = serializeNativeCurveSet([...parsed.curves].reverse());
  assert.deepEqual(curveIds(native), [1, 2, 3]);
  assert.equal(parseZebraCurveSet(native).curves.length, 3);
});

test('renumberCurveId changes only the Curve ID number', () => {
  const src = curveText('tri', 4, 'Crossfade');
  const out = renumberCurveId(src, 2);
  assert.equal(out, src.replace('Curve ID = 4', 'Curve ID = 2'));
});

test('order history snapshot restores order and undo stack', () => {
  const h = createOrderHistory(4);
  h.reverse();
  h.shuffle({ rng: seeded(9) });
  const snap = h.snapshot();
  const other = createOrderHistory(4);
  other.restore(snap);
  assert.deepEqual(other.order, h.order);
  assert.equal(other.undoDepth, h.undoDepth);
  other.undo();
  h.undo();
  assert.deepEqual(other.order, h.order);
  assert.deepEqual(other.order, [3, 2, 1, 0]);
});

test('order readout stays concise for large sets and exact for small sets', () => {
  assert.equal(describeOrder(identityOrder(101)), 'Original order (101 frames)');
  assert.equal(describeOrder(identityOrder(4)), 'Original order');
  const rev = identityOrder(101).reverse();
  assert.equal(describeOrder(rev), 'Reversed (101 frames)');
  const shuffled = [41, 6, 88, ...identityOrder(101).filter((i) => ![41, 6, 88].includes(i))];
  const text = describeOrder(shuffled, { lastAction: 'shuffle' });
  assert.equal(text, 'Shuffled (101 frames, starts 42, 7, 89...)');
  assert.ok(text.length < 48);
  assert.equal(describeOrder([3, 2, 1, 0]), 'Reversed: 4, 3, 2, 1');
  assert.equal(describeOrder([1, 0, 2, 3], { kind: 'curves' }), 'Reordered: 2, 1, 3, 4');
});

test('MSEG sections are sampled as unipolar envelopes, oscillator sections as bipolar waves', () => {
  const ramp = curveText('saw', 1);
  const text = ['/*@Meta*/', '#AM=Zebra3', '#cm=M1Geo1', ramp.trimEnd(), '#cm=O1Geo1', curveText('tri', 1).trimEnd(), ''].join('\n');
  const parsed = parseZebraCurveSet(text, { filename: 'p.h2p', groupIndex: 0 });
  assert.equal(parsed.groups[0].kind, 'mseg');
  assert.equal(parsed.curves[0].kind, 'mseg');
  const msegFrame = curvesToFrames(parsed.curves, 256)[0];
  const env = sampleSegments(parsed.curves[0].segments, 256, { mode: 'mseg' });
  for (let i = 0; i < 256; i += 8) assert.ok(Math.abs(msegFrame[i] - (env[i] * 2 - 1)) < 1e-6);
  const osc = parsed.groups[1];
  assert.equal(osc.kind, 'osc');
  const oscFrame = curvesToFrames(osc.curves, 256)[0];
  const direct = sampleSegments(osc.curves[0].segments, 256, { mode: 'osc' });
  for (let i = 0; i < 256; i += 8) assert.ok(Math.abs(oscFrame[i] - direct[i]) < 1e-6);
});

test('plain-text parser asks to drop binary h2p files instead of rejecting the format', () => {
  const compressed = '#AM=Zebra3\n#cm=Osc1\n// Section for ugly compressed binary Data\n$$$$99\nabc\n';
  const a = parseZebraCurveSet(compressed, { filename: 'full.h2p' });
  assert.equal(a.ok, false);
  assert.match(a.error, /binary Zebra 3 \.h2p preset/);
  assert.match(a.error, /Drop the \.h2p file/);
});

import { formatNativeCurveBlock, formatLoadFailures } from './zebra-curve-set.js';

function singleCopyChecks(text, id) {
  assert.match(text, /^\/\/ u-he Bezier Curve\n/);
  assert.deepEqual(curveIds(text), [id]);
}

test('Copy #N and Copy active frame include header and sequential Curve ID after reorder', () => {
  const standalone = [curveText('saw', 1), curveText('tri', 2), curveText('sine', 3), curveText('square', 4)].join('');
  const shared = serializeMultiUheBezier(generateMsegMorphSet({ mode: 'steps', beats: 4 }, { slots: 4 }));
  for (const source of [standalone, shared]) {
    const parsed = parseZebraCurveSet(source);
    assert.equal(parsed.curves.length, 4);
    const h = createOrderHistory(4);
    h.reverse();
    let ordered = applyOrder(parsed.curves, h.order);
    // Copy #1 after reverse is original curve 4, exported as position 1 with header.
    const copy1 = formatNativeCurveBlock(ordered[0], 1);
    singleCopyChecks(copy1, 1);
    assert.deepEqual(pxLines(copy1), pxLines(parsed.curves[3].text));
    // Copy active frame on the last position exports position 4.
    const active = formatNativeCurveBlock(ordered[3], 4);
    singleCopyChecks(active, 4);
    assert.deepEqual(pxLines(active), pxLines(parsed.curves[0].text));
    // Copy #3 after reverse.
    const copy3 = formatNativeCurveBlock(ordered[2], 3);
    singleCopyChecks(copy3, 3);
    assert.deepEqual(pxLines(copy3), pxLines(parsed.curves[1].text));

    h.shuffle({ rng: seeded(21) });
    ordered = applyOrder(parsed.curves, h.order);
    ordered.forEach((c, i) => {
      const text = formatNativeCurveBlock(c, i + 1);
      singleCopyChecks(text, i + 1);
      assert.deepEqual(pxLines(text), pxLines(c.text));
      assert.equal(parseZebraCurveSet(text).curves.length, 1);
    });
  }
});

test('single-curve copy of an SVG curve writes native header and position Curve ID', () => {
  const svg = serializeZebraSvg(parseUheBezierToSegments(curveText('tri')).segments);
  const parsed = parseZebraCurveSet(svg + svg);
  const text = formatNativeCurveBlock(parsed.curves[1], 2);
  singleCopyChecks(text, 2);
});

test('multiple binary h2p failures are grouped into one explanation', () => {
  const reason = (name) => `${'a '}binary Zebra 3 .h2p preset. Drop the .h2p file onto Wavetable Bridge to load its oscillator curves.`;
  const msg = formatLoadFailures([
    { name: 'one.h2p', reason: reason('one.h2p') },
    { name: 'two.h2p', reason: reason('two.h2p') },
    { name: 'three.h2p', reason: reason('three.h2p') },
  ]);
  assert.match(msg, /^Could not load 3 binary \.h2p presets: "one\.h2p", "two\.h2p", "three\.h2p"\./);
  assert.equal((msg.match(/Drop each \.h2p file/g) || []).length, 1);
  const mixed = formatLoadFailures([
    { name: 'one.h2p', reason: reason('one.h2p') },
    { name: 'two.h2p', reason: reason('two.h2p') },
    { name: 'bad.txt', reason: 'could not be read' },
  ]);
  assert.match(mixed, /Could not load 2 binary \.h2p presets: "one\.h2p", "two\.h2p"/);
  assert.match(mixed, /Could not load 1 file: "bad\.txt": could not be read/);
  const single = formatLoadFailures([{ name: 'one.h2p', reason: reason('one.h2p') }]);
  assert.match(single, /^Could not load 1 file: "one\.h2p": a binary/);
});

import { formatSingleCurveCopy } from './zebra-curve-set.js';

function svgCopyChecks(text, curve) {
  assert.match(text, /<svg\b/);
  assert.doesNotMatch(text, /\/\/ u-he Bezier Curve/);
  assert.equal(text, serializeZebraSvg(curve.segments));
  assert.equal(parseZebraCurveSet(text).curves.length, 1);
}

test('Copy #N and Copy active frame honor native and SVG paste formats on native curves', () => {
  const standalone = [curveText('saw', 1), curveText('tri', 2), curveText('sine', 3), curveText('square', 4)].join('');
  const shared = serializeMultiUheBezier(generateMsegMorphSet({ mode: 'steps', beats: 4 }, { slots: 4 }));
  for (const [kind, source] of [['standalone', standalone], ['shared-header', shared]]) {
    const parsed = parseZebraCurveSet(source);
    assert.equal(parsed.curves.length, 4, kind);
    assert.ok(parsed.curves.every((c) => c.format !== 'svg'), kind);
    const h = createOrderHistory(4);
    h.reverse();
    const orders = [h.order.slice()];
    h.shuffle({ rng: seeded(33) });
    orders.push(h.order.slice());
    for (const order of orders) {
      const ordered = applyOrder(parsed.curves, order);
      ordered.forEach((c, i) => {
        const id = i + 1;
        // Copy #N
        const nativeN = formatSingleCurveCopy(c, id, 'uhe');
        singleCopyChecks(nativeN, id);
        assert.deepEqual(pxLines(nativeN), pxLines(c.text));
        const svgN = formatSingleCurveCopy(c, id, 'svg');
        svgCopyChecks(svgN, c);
        // Copy active frame uses the same single-curve formatter at the active position.
        const nativeActive = formatSingleCurveCopy(c, id, 'uhe');
        singleCopyChecks(nativeActive, id);
        const svgActive = formatSingleCurveCopy(c, id, 'svg');
        svgCopyChecks(svgActive, c);
      });
      // Curves 2..N specifically, including shared-header sources.
      for (const i of [1, 2, 3]) {
        const svg = formatSingleCurveCopy(ordered[i], i + 1, 'svg');
        svgCopyChecks(svg, ordered[i]);
        const native = formatSingleCurveCopy(ordered[i], i + 1, 'uhe');
        singleCopyChecks(native, i + 1);
      }
    }
  }
});

import { zebraCurveSetFilename, zebraCopyStatus } from './zebra-curve-set.js';

test('plain-text curve downloads never use the .h2p preset extension', () => {
  const native = zebraCurveSetFilename('lead', 'h2p', 'uhe');
  assert.equal(native.filename, 'lead-curves.txt');
  assert.equal(native.ext, 'txt');
  const svg = zebraCurveSetFilename('lead', 'h2p', 'svg');
  assert.equal(svg.filename, 'lead-curves.svg');
});

test('curve-set download extension and MIME follow the active paste format', () => {
  const cases = [
    ['lead', 'h2p', 'svg', 'lead-curves.svg', 'image/svg+xml'],
    ['lead', 'z3c', 'svg', 'lead-curves.svg', 'image/svg+xml'],
    ['lead', 'svg', 'svg', 'lead-curves.svg', 'image/svg+xml'],
    ['lead', 'txt', 'svg', 'lead-curves.svg', 'image/svg+xml'],
    ['lead', '', 'svg', 'lead-curves.svg', 'image/svg+xml'],
    ['lead', 'h2p', 'uhe', 'lead-curves.txt', 'text/plain;charset=utf-8'],
    ['lead', 'z3c', 'uhe', 'lead-curves.z3c', 'text/plain;charset=utf-8'],
    ['lead', 'txt', 'uhe', 'lead-curves.txt', 'text/plain;charset=utf-8'],
    ['lead', 'svg', 'uhe', 'lead-curves.txt', 'text/plain;charset=utf-8'],
    ['lead', '', 'uhe', 'lead-curves.txt', 'text/plain;charset=utf-8'],
    ['lead', 'wav', 'uhe', 'lead-curves.txt', 'text/plain;charset=utf-8'],
  ];
  for (const [name, ext, format, filename, mime] of cases) {
    const out = zebraCurveSetFilename(name, ext, format);
    assert.equal(out.filename, filename, `${ext} ${format}`);
    assert.equal(out.mime, mime, `${ext} ${format} mime`);
  }
});

test('undo restores lastOrderAction for large sets, including snapshot restore', () => {
  const h = createOrderHistory(101);
  h.shuffle({ rng: seeded(4) });
  assert.equal(h.lastAction, 'shuffle');
  const shuffled = h.order;
  h.reverse();
  assert.equal(h.lastAction, 'reverse');
  h.undo();
  assert.deepEqual(h.order, shuffled);
  assert.equal(h.lastAction, 'shuffle');
  assert.match(describeOrder(h.order, { lastAction: h.lastAction }), /^Shuffled \(101 frames/);

  const h2 = createOrderHistory(101);
  h2.reverse();
  assert.equal(h2.lastAction, 'reverse');
  h2.shuffle({ rng: seeded(8) });
  assert.equal(h2.lastAction, 'shuffle');
  h2.undo();
  assert.equal(h2.lastAction, 'reverse');
  assert.equal(describeOrder(h2.order, { lastAction: h2.lastAction }), 'Reversed (101 frames)');

  const snap = h.snapshot();
  const other = createOrderHistory(101);
  other.restore(snap);
  assert.equal(other.lastAction, 'shuffle');
  other.reverse();
  other.undo();
  assert.equal(other.lastAction, 'shuffle');
  assert.deepEqual(other.order, shuffled);
});

test('describeOrder names curves when fewer than 2 curves are loaded', () => {
  assert.equal(describeOrder([0], { kind: 'curves' }), 'Needs at least 2 curves');
  assert.equal(describeOrder([], { kind: 'curves' }), 'Needs at least 2 curves');
  assert.equal(describeOrder([0], { kind: 'frames' }), 'Needs at least 2 frames');
  assert.equal(describeOrder([0]), 'Needs at least 2 frames');
});

test('copy status wording says SVG only when SVG is copied', () => {
  assert.match(zebraCopyStatus({ kind: 'copy', format: 'svg', index: 1, total: 4 }), /^Copied Zebra 3 SVG curve #1 of 4/);
  assert.match(zebraCopyStatus({ kind: 'copy', format: 'uhe', index: 1, total: 4 }), /^Copied native Zebra 3 curve 1 of 4/);
  assert.equal(zebraCopyStatus({ kind: 'active', format: 'svg', index: 4, total: 4 }), 'Copied Zebra 3 SVG curve for active frame 4 of 4.');
  assert.equal(zebraCopyStatus({ kind: 'active', format: 'uhe', index: 4, total: 4 }), 'Copied native Zebra 3 curve 4 of 4.');
  assert.match(zebraCopyStatus({ kind: 'set', format: 'svg', nativeCurves: true }), /^Copied Zebra 3 SVG curves/);
  assert.match(zebraCopyStatus({ kind: 'set', format: 'uhe', nativeCurves: true }), /^Copied Zebra 3 curves in the current order/);
});
