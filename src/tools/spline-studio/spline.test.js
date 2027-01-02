import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fitWaveformToBezier, float32ToHex, hexToFloat32, parseSvgToSegments, parseUheBezierToSegments,
  parseZebraCurve, sampleSegments, serializeUheBezier, serializeZebraSvg, waveformMatchPercent,
} from './svg.js';
import {
  MSEG_STARTERS,
  buildMorphSetZip,
  euclideanPattern,
  extractAudioEnvelope,
  generateMseg,
  generateMsegMorphSet,
  morphSampledCurves,
  serializeMultiUheBezier,
} from './mseg.js';
import { encodeBitwigBwcurve, segmentsToBitwigPoints } from './bwcurve.js';
import {
  adjustTensionSegments,
  deleteAnchorAt,
  doubleTimeSegments,
  fadeSegments,
  halfTimeSegments,
  humanizeSegments,
  insertAnchorAt,
  invertSegments,
  moveAnchor,
  moveHandle,
  quantizeSegmentsX,
  reverseSegments,
} from './transforms.js';
import {
  FRAME_SIZE, UHM_SAMPLES, ZEBRA_SVG_EXAMPLE, ZEBRA_WAV_DEMOS, buildBatchExportZip,
  buildDemoZebraWavFrames, encodeBitwigWt, encodeWav32Float, evaluateUhmScript,
  extractKeyframesForZebra, framesToUhm, parseWavToFrames, parseWtToFrames,
  processWavetableFrames, resampleFrameCount, uhmFrameToZebraSvg, zebraSvgToUhm,
} from './uhm-bridge.js';
import { listZip } from '../zebra-theme/zip.js';

// Real CopySVG captured directly from u-he Zebra 3's MSEG editor.
const REAL_ZEBRA3_MSEG_SVG = `<?xml version="1.0" encoding="utf-8"?>
 <!-- Generator: u-he SVG support in Zebra3 -->
<svg version="1.2" baseProfile="tiny" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px" viewBox="0 0 100 100" overflow="visible" xml:space="preserve">
<g id="Curve">
\t<path fill="none" stroke="#00FF00" stroke-width="0.50" stroke-miterlimit="1" d="M0.00000,100.00000C15.00000,53.00000 53.00000,15.00000 100.00000,0.00000C104.00000,39.50000 142.00000,49.00000 300.00000,50.00000C310.00000,78.50000 343.00000,95.00000 400.00000,100.00000"/>
</g>
<g id="Segments">
\t<path fill="none" stroke="#FF8800" stroke-width="0.50" stroke-miterlimit="1" d=""/>
</g>
</svg>`;

test('parses and samples a real Zebra 3 CopySVG MSEG curve accurately', () => {
  const parsed = parseSvgToSegments(REAL_ZEBRA3_MSEG_SVG);
  assert.equal(parsed.segments.length, 3);
  assert.equal(parsed.xMin, 0);
  assert.equal(parsed.xMax, 400);
  const env = sampleSegments(parsed.segments, 401, { mode: 'mseg', xStart: 0, xEnd: 400 });
  assert.ok(env[0] < 0.01, 'starts at 0 (y=100)');
  assert.ok(env[100] > 0.99, 'peaks at 1.0 at beat 1 (x=100, y=0)');
  assert.ok(Math.abs(env[300] - 0.5) < 0.02, 'sustains at 0.5 at beat 3 (x=300, y=50)');
  assert.ok(env[400] < 0.01, 'returns to 0 at beat 4 (x=400, y=100)');

  const reserialized = serializeZebraSvg(parsed.segments);
  assert.match(reserialized, /Generator: u-he SVG support in Zebra3/);
  assert.match(reserialized, /viewBox="0 0 100 100" overflow="visible"/);
  assert.match(reserialized, /<g id="Curve">/);
  assert.match(reserialized, /<g id="Segments">/);
});

test('all procedural MSEG modes emit valid Zebra 3 SVG spanning 0..beats*100', () => {
  assert.deepEqual(euclideanPattern(8, 3, 0).reduce((a, b) => a + b, 0), 3);
  for (const mode of ['euclidean', 'bounce', 'polyrhythm', 'ratchet']) {
    const out = generateMseg({ mode, beats: 4 });
    assert.ok(out.segments.length >= 2, mode);
    const parsed = parseSvgToSegments(out.svg);
    assert.equal(parsed.segments.length, out.segments.length);
    assert.ok(parsed.xMin >= -1e-4 && parsed.xMax <= 400.01, `${mode} x range`);
    for (const s of parsed.segments) {
      assert.ok(s.x1 >= s.x0 - 1e-4, `${mode} monotonic x`);
    }
  }
});

test('extractAudioEnvelope turns a decaying burst into a clean Zebra 3 MSEG', () => {
  const sr = 48000;
  const samples = new Float32Array(sr);
  for (let i = 0; i < sr; i += 1) {
    samples[i] = Math.sin(2 * Math.PI * 220 * (i / sr)) * Math.exp(-5 * (i / sr));
  }
  const out = extractAudioEnvelope(samples, sr, { beats: 4, maxAnchors: 16 });
  assert.ok(out.segments.length >= 2 && out.segments.length <= 16);
  const env = sampleSegments(out.segments, 128, { mode: 'mseg', xStart: 0, xEnd: 400 });
  assert.ok(env[2] > env[100], 'envelope decays from start to end');
});

test('fits a sine wave to Zebra 3 Oscillator Bézier spline with >98% accuracy', () => {
  const sine = new Float32Array(FRAME_SIZE);
  for (let i = 0; i < FRAME_SIZE; i += 1) sine[i] = Math.sin((2 * Math.PI * i) / FRAME_SIZE);
  const segs = fitWaveformToBezier(sine, { maxAnchors: 10, mode: 'osc' });
  assert.equal(segs[0].x0, 0);
  assert.equal(segs[segs.length - 1].x1, 400);
  const resampled = sampleSegments(segs, FRAME_SIZE, { mode: 'osc', xStart: 0, xEnd: 400 });
  const match = waveformMatchPercent(sine, resampled);
  assert.ok(match >= 98, `expected >= 98% match, got ${match}%`);
});

test('UHM -> Zebra 3 SVG converter evaluates built-in samples cleanly', () => {
  for (const sample of UHM_SAMPLES) {
    const ev = evaluateUhmScript(sample.script);
    assert.equal(ev.frames.length, 16);
    const conv = uhmFrameToZebraSvg(ev.frames[8], { maxAnchors: 20 });
    assert.match(conv.svg, /<g id="Curve">/);
    assert.ok(conv.match >= 88, `${sample.id} match ${conv.match}%`);
  }
});

test('Zebra 3 SVG -> Hive 2 .uhm reproduces waveform shape and supports multi-SVG morph', () => {
  const single = zebraSvgToUhm(ZEBRA_SVG_EXAMPLE, { harmonics: 32, numFrames: 16 });
  assert.match(single.script, /NumFrames=16/);
  assert.match(single.script, /Wave blend=add/);
  assert.ok(single.match >= 94, `expected >= 94% match, got ${single.match}%`);

  const multi = zebraSvgToUhm([ZEBRA_SVG_EXAMPLE, REAL_ZEBRA3_MSEG_SVG], { harmonics: 24, numFrames: 8 });
  assert.match(multi.script, /Interpolate start=\d+ end=\d+ type=morph1/);
  assert.equal(multi.renderedFrames.length, 8);
});

test('encodeWav32Float produces a valid 32-bit IEEE float mono 48 kHz WAV header', () => {
  const frames = [new Float32Array(FRAME_SIZE), new Float32Array(FRAME_SIZE)];
  frames[0][0] = 0.5;
  const bytes = encodeWav32Float(frames, 48000);
  assert.equal(bytes.length, 44 + FRAME_SIZE * 2 * 4);
  const view = new DataView(bytes.buffer);
  assert.equal(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]), 'RIFF');
  assert.equal(String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]), 'WAVE');
  assert.equal(view.getUint16(20, true), 3, 'IEEE float format tag');
  assert.equal(view.getUint16(22, true), 1, 'mono');
  assert.equal(view.getUint32(24, true), 48000, 'sample rate');
  assert.equal(view.getUint16(34, true), 32, '32-bit depth');
  assert.equal(view.getFloat32(44, true), 0.5);
});

// Real native `Copy` pastes captured directly from Zebra 3.0.2 OSC 1.
const REAL_ZEBRA3_UHE_COSINE = `// u-he Bezier Curve
// Version 1.0
Curve ID = 1 MorphType = 'Peaks And Valleys'
PX XY = '0/0' OV = '3EBA0CFA/0' 
PX XY = '3F000000/3F800000' IV = '3F22F983/3F800000' OV = '3EBA0CFA/0' 
PX XY = '3F800000/0' IV = '3F22F983/3F800000' `;

const REAL_ZEBRA3_UHE_RAMP = `// u-he Bezier Curve
// Version 1.0
Curve ID = 1 MorphType = 'Peaks And Valleys'
PX XY = '0/3F800000' OV = '3EAAAAAB/3EAAAAAB' 
PX XY = '3F000000/0' IV = '3EAAAAAB/3EAAAAAB' `;

test('parses and round-trips real Zebra 3 native // u-he Bezier Curve text', () => {
  assert.equal(hexToFloat32('0'), 0);
  assert.equal(hexToFloat32('3F000000'), 0.5);
  assert.equal(hexToFloat32('3F800000'), 1);
  assert.equal(float32ToHex(0.5), '3F000000');
  assert.equal(float32ToHex(1), '3F800000');

  const parsed = parseZebraCurve(REAL_ZEBRA3_UHE_COSINE);
  assert.equal(parsed.format, 'uhe');
  assert.equal(parsed.morphType, 'Peaks And Valleys');
  assert.equal(parsed.segments.length, 2);
  const wave = sampleSegments(parsed.segments, FRAME_SIZE, { mode: 'osc', xStart: 0, xEnd: 400 });
  assert.ok(wave[0] < -0.95, 'starts at -1');
  assert.ok(wave[FRAME_SIZE / 2] > 0.95, 'peaks at +1 in middle');

  const serialized = serializeUheBezier(parsed.segments, { morphType: parsed.morphType, widthX: 400 });
  const reparsed = parseUheBezierToSegments(serialized, { widthX: 400 });
  const wave2 = sampleSegments(reparsed.segments, FRAME_SIZE, { mode: 'osc', xStart: 0, xEnd: 400 });
  assert.ok(waveformMatchPercent(wave, wave2) >= 99.5, 'round-trip preserves curve');

  // Direct conversion of two native Zebra 3 curves into a morphing .uhm
  const morphed = zebraSvgToUhm([REAL_ZEBRA3_UHE_COSINE, REAL_ZEBRA3_UHE_RAMP], { harmonics: 32, numFrames: 16 });
  assert.match(morphed.script, /Interpolate start=\d+ end=\d+ type=morph1/);
  assert.equal(morphed.renderedFrames.length, 16);
  // Ideal discontinuous sawtooth at 32 harmonics has ~5% Gibbs energy above harmonic 32
  assert.ok(morphed.match >= 93, `expected >= 93% match, got ${morphed.match}%`);
});

test('101-frame Zebra 3 WAV -> morphing .uhm + 64-frame Tonverk WAV round-trip', () => {
  // Simulate a 101-frame Zebra 3 wavetable export morphing from sine to 3rd harmonic
  const frames101 = [];
  for (let f = 0; f < 101; f += 1) {
    const t = f / 100;
    const arr = new Float32Array(FRAME_SIZE);
    for (let i = 0; i < FRAME_SIZE; i += 1) {
      const ph = (2 * Math.PI * i) / FRAME_SIZE;
      arr[i] = (1 - t) * Math.sin(ph) + t * Math.sin(3 * ph);
    }
    frames101.push(arr);
  }
  const wavBytes = encodeWav32Float(frames101, 48000);
  const parsed = parseWavToFrames(wavBytes);
  assert.equal(parsed.numFrames, 101);
  assert.equal(parsed.sampleRate, 48000);

  const tonverk64 = resampleFrameCount(parsed.frames, 64);
  assert.equal(tonverk64.length, 64);

  const uhm = framesToUhm(parsed.frames, { keyframes: 6, harmonics: 16, numFrames: 64 });
  assert.match(uhm.script, /NumFrames=64/);
  assert.match(uhm.script, /Interpolate start=\d+ end=\d+ type=morph1/);
  assert.ok(uhm.match >= 96, `expected >= 96% match across 101-frame morph, got ${uhm.match}%`);
});

test('extractKeyframesForZebra outputs ready-to-paste native Bezier + SVG curves across a .uhm morph', () => {
  const ev = evaluateUhmScript(UHM_SAMPLES[0].script);
  const kfs = extractKeyframesForZebra(ev.frames, { keyframeCount: 4, maxAnchors: 16, morphType: 'Crossfade' });
  assert.equal(kfs.length, 4);
  assert.equal(kfs[0].positionPct, 0);
  assert.equal(kfs[3].positionPct, 100);
  for (const kf of kfs) {
    assert.match(kf.uhe, /\/\/ u-he Bezier Curve/);
    assert.match(kf.uhe, /MorphType = 'Crossfade'/);
    assert.match(kf.svg, /<g id="Curve">/);
    assert.ok(kf.match >= 90, `kf ${kf.keyIndex} match ${kf.match}%`);
  }
});

test('built-in MSEG starters and 101-frame Zebra 3 wavetable demos convert cleanly', () => {
  for (const starter of MSEG_STARTERS) {
    const out = generateMseg(starter.params);
    assert.ok(out.segments.length >= 2, starter.id);
    assert.match(out.svg, /<g id="Curve">/);
  }
  for (const demo of ZEBRA_WAV_DEMOS) {
    const frames = buildDemoZebraWavFrames(demo.id);
    assert.equal(frames.length, 101, demo.id);
    const uhm = framesToUhm(frames, { keyframes: 8, harmonics: 28, numFrames: 64, name: demo.label });
    assert.match(uhm.script, /Interpolate start=\d+ end=\d+ type=morph1/);
    assert.ok(uhm.match >= 92, `${demo.id} match ${uhm.match}%`);
  }
});

test('Bitwig .wt binary format encodes vawt header and round-trips exact 101-frame wavetables', () => {
  const frames = buildDemoZebraWavFrames('saw-folded-bell');
  const wtBytes = encodeBitwigWt(frames);
  assert.equal(wtBytes.length, 12 + frames.length * FRAME_SIZE * 4);
  assert.equal(String.fromCharCode(wtBytes[0], wtBytes[1], wtBytes[2], wtBytes[3]), 'vawt');
  const view = new DataView(wtBytes.buffer);
  assert.equal(view.getUint32(4, true), 2048, 'WaveSize');
  assert.equal(view.getUint16(8, true), 101, 'WaveCount');
  assert.equal(view.getUint16(10, true), 0, 'float32 wavetable flags');

  const decoded = parseWtToFrames(wtBytes);
  assert.equal(decoded.numFrames, 101);
  assert.equal(decoded.frameSize, 2048);
  assert.ok(waveformMatchPercent(frames[0], decoded.frames[0]) >= 99.99);
  assert.ok(waveformMatchPercent(frames[50], decoded.frames[50]) >= 99.99);
  assert.ok(waveformMatchPercent(frames[100], decoded.frames[100]) >= 99.99);
});

test('processWavetableFrames supports DC removal, fundamental phase alignment, and ping-pong mirror', () => {
  // Create 2 phase-shifted + DC-offset sine waves
  const f0 = new Float32Array(FRAME_SIZE);
  const f1 = new Float32Array(FRAME_SIZE);
  for (let i = 0; i < FRAME_SIZE; i += 1) {
    const ph = (2 * Math.PI * i) / FRAME_SIZE;
    f0[i] = 0.25 + 0.5 * Math.sin(ph + 1.1);
    f1[i] = -0.3 + 0.4 * Math.sin(ph - 1.7);
  }
  const aligned = processWavetableFrames([f0, f1], {
    removeDcNormalize: true,
    phaseAlign: true,
    pingPong: false,
  });
  assert.equal(aligned.length, 2);
  // Both aligned frames should now closely match sin(ph) starting near 0 and rising
  assert.ok(Math.abs(aligned[0][0]) < 0.02, `f0 start ${aligned[0][0]}`);
  assert.ok(aligned[0][FRAME_SIZE / 4] > 0.98, 'f0 peaks at +1 at quarter cycle');
  assert.ok(waveformMatchPercent(aligned[0], aligned[1]) >= 99.5, 'phase-aligned frames match closely');

  const mirrored = processWavetableFrames([f0, f1, f0], {
    removeDcNormalize: true,
    phaseAlign: false,
    pingPong: true,
  });
  // [0, 1, 2] -> [0, 1, 2, 1] (4 frames, seamless loop without duplicating endpoints)
  assert.equal(mirrored.length, 4);
});

test('buildBatchExportZip batch-converts multiple tables with prep toggles into Tonverk + Bitwig + Hive 2 ZIP', async () => {
  const items = [
    { name: 'Saw to Bell', rawFrames: buildDemoZebraWavFrames('saw-folded-bell').slice(0, 16) },
    { name: 'Cosine Vocal', rawFrames: buildDemoZebraWavFrames('cosine-vocal-sweep').slice(0, 16) },
  ];
  const res = await buildBatchExportZip(items, {
    removeDcNormalize: true,
    phaseAlign: true,
    pingPong: true,
    harmonics: 20,
    keyframes: 4,
  });
  assert.equal(res.count, 2);
  assert.equal(res.fileCount, 7); // 2 * 3 formats + README.txt
  const names = listZip(res.zip).map((e) => e.name);
  assert.equal(names.filter((n) => n.includes('/Tonverk/') && n.endsWith('-64f.wav')).length, 2);
  assert.equal(names.filter((n) => n.includes('/Bitwig/') && n.endsWith('-30f.wt')).length, 2, '16f ping-pong -> 30f Bitwig .wt');
  assert.equal(names.filter((n) => n.includes('/Hive2/') && n.endsWith('.uhm')).length, 2);
  assert.ok(names.includes('wavetable-batch/README.txt'));
});

test('extractAudioEnvelope gate floor cuts low-level noise cleanly to zero', () => {
  const sr = 48000;
  const samples = new Float32Array(sr);
  for (let i = 0; i < sr; i += 1) {
    // Loud burst in first quarter, quiet 10% room hum in last half
    const amp = i < sr / 4 ? 1.0 : 0.1;
    samples[i] = amp * Math.sin(2 * Math.PI * 220 * (i / sr));
  }
  const unGated = extractAudioEnvelope(samples, sr, { beats: 4, maxAnchors: 16, gate: 0 });
  const gated = extractAudioEnvelope(samples, sr, { beats: 4, maxAnchors: 16, gate: 0.2 });
  assert.ok(unGated.envelope[200] > 0.05, 'ungated tail retains room hum');
  assert.equal(gated.envelope[200], 0, 'gated tail drops cleanly to zero');
  assert.ok(gated.envelope[10] > 0.85, 'gated peak remains loud');
});

test('generateMsegMorphSet produces multi-slot Zebra 3 SVG + native Bezier morph sets', () => {
  for (const mode of ['bounce', 'euclidean', 'polyrhythm', 'ratchet']) {
    const set = generateMsegMorphSet({ mode, beats: 4 }, { slots: 5 });
    assert.equal(set.length, 5, `${mode} slot count`);
    assert.equal(set[0].slotIndex, 1);
    assert.equal(set[4].slotIndex, 5);
    for (const slot of set) {
      assert.match(slot.svg, /<g id="Curve">/);
      assert.match(slot.uhe, /\/\/ u-he Bezier Curve/);
      assert.equal(slot.sampled.length, 256);
    }
    assert.notEqual(set[0].svg, set[4].svg, `${mode} evolves from first to last slot`);
  }

  // Audio envelope morph set (slices + detail)
  const sr = 48000;
  const samples = new Float32Array(sr * 2);
  for (let i = 0; i < samples.length; i += 1) {
    const env = i < sr ? Math.exp(-6 * (i / sr)) : Math.exp(-2 * ((i - sr) / sr));
    samples[i] = env * Math.sin(2 * Math.PI * 180 * (i / sr));
  }
  const slices = generateMsegMorphSet({ mode: 'envelope', beats: 4 }, { slots: 4, audioSamples: samples, audioRate: sr, audioAxis: 'slices' });
  assert.equal(slices.length, 4);
  assert.equal(slices[0].label, 'Slice 1/4');
  const detail = generateMsegMorphSet({ mode: 'envelope', beats: 4 }, { slots: 3, audioSamples: samples, audioRate: sr, audioAxis: 'detail' });
  assert.equal(detail.length, 3);
  assert.equal(detail[0].label, '0% detail');
  assert.equal(detail[2].label, '100% detail');

  const mid = morphSampledCurves([new Float32Array([0, 0]), new Float32Array([1, 0.5])], 0.5);
  assert.ok(Math.abs(mid[0] - 0.5) < 1e-6);
  assert.ok(Math.abs(mid[1] - 0.25) < 1e-6);
});

test('curve transforms and interactive node editing keep monotonic Zebra 3 splines', () => {
  const base = generateMseg({ mode: 'bounce', beats: 4, bounces: 5 });
  const inv = invertSegments(base.segments);
  assert.equal(inv.length, base.segments.length);
  assert.ok(Math.abs(inv[0].y0 - (100 - base.segments[0].y0)) < 1e-5);

  const rev = reverseSegments(base.segments, 4);
  assert.equal(rev.length, base.segments.length);
  assert.ok(rev[0].x0 >= 0 && rev[rev.length - 1].x1 <= 400.01);

  const dbl = doubleTimeSegments(base.segments, 4);
  assert.equal(dbl.length, base.segments.length * 2);
  assert.ok(Math.abs(dbl[dbl.length - 1].x1 - 400) < 1e-3);

  const hlf = halfTimeSegments(base.segments, 4);
  assert.ok(hlf.length >= 1);
  assert.ok(Math.abs(hlf[hlf.length - 1].x1 - 400) < 1e-2);

  const fOut = fadeSegments(base.segments, 4, 'out');
  assert.equal(fOut.length, base.segments.length);

  const sharp = adjustTensionSegments(base.segments, 0.3);
  const smooth = adjustTensionSegments(base.segments, -0.35);
  assert.equal(sharp.length, base.segments.length);
  assert.equal(smooth.length, base.segments.length);

  const quant = quantizeSegmentsX(base.segments, 4, 4);
  for (const s of quant) assert.ok(s.x1 >= s.x0, 'quantize stays monotonic');

  const hum = humanizeSegments(base.segments, 4, 0.1, 42);
  for (const s of hum) assert.ok(s.x1 >= s.x0, 'humanize stays monotonic');

  // Insert anchor via de Casteljau preserves exact curve shape
  const before = sampleSegments(base.segments, 256, { mode: 'mseg', xStart: 0, xEnd: 400 });
  const inserted = insertAnchorAt(base.segments, 123, 4);
  assert.equal(inserted.length, base.segments.length + 1);
  const after = sampleSegments(inserted, 256, { mode: 'mseg', xStart: 0, xEnd: 400 });
  assert.ok(waveformMatchPercent(before, after) >= 99.8, 'de Casteljau insert preserves shape');

  // Move anchor + handle + delete anchor
  const moved = moveAnchor(inserted, 1, 99, 20, { beats: 4, snapDiv: 4 });
  assert.equal(moved[0].x1, 100, 'snaps to 1/16 beat grid');
  assert.equal(moved[0].y1, 20);
  const handled = moveHandle(moved, 0, 'c1', 50, 10);
  assert.equal(handled[0].cx1, 50);
  const deleted = deleteAnchorAt(handled, 1);
  assert.equal(deleted.length, base.segments.length);
});

test('Step sequencer mode + full morph set ZIP and multi-curve native Bezier export', async () => {
  const stepOut = generateMseg({ mode: 'steps', beats: 4, stepValues: [1, 0, 0.5, 0, 0.8, 0, 0.3, 0] });
  assert.ok(stepOut.segments.length >= 4);
  assert.match(stepOut.svg, /<g id="Curve">/);

  const set = generateMsegMorphSet({ mode: 'steps', beats: 4 }, { slots: 4 });
  assert.equal(set.length, 4);
  const multi = serializeMultiUheBezier(set);
  assert.match(multi, /Curve ID = 1/);
  assert.match(multi, /Curve ID = 4/);

  const { zip, filename, fileCount } = await buildMorphSetZip(set, 'Test Morph');
  assert.equal(filename, 'test-morph.zip');
  assert.equal(fileCount, 4 * 3 + 2); // 4 svg + 4 bezier + 4 bitwig .bwcurve + all-slots-bezier.txt + README.txt
  const names = listZip(zip).map((e) => e.name);
  assert.equal(names.filter((n) => n.endsWith('.svg')).length, 4);
  assert.equal(names.filter((n) => n.includes('/bezier/') && n.endsWith('.txt')).length, 4);
  assert.equal(names.filter((n) => n.includes('/bitwig/') && n.endsWith('.bwcurve')).length, 4);
  assert.ok(names.includes('test-morph/all-slots-bezier.txt'));
  assert.ok(names.includes('test-morph/README.txt'));
});

test('encodeBitwigBwcurve produces valid Bitwig BtWg00030002 .bwcurve binary with exact body offset', () => {
  const bounce = generateMseg({ mode: 'bounce', beats: 4, bounces: 5, tension: 0.65 });
  const pts = segmentsToBitwigPoints(bounce.segments, 4);
  assert.equal(pts.length, bounce.segments.length + 1);
  assert.equal(pts[0].x, 0);
  assert.equal(pts[pts.length - 1].x, 1);
  assert.ok(pts.some((p) => Math.abs(p.slope) > 0.1), 'preserves Bézier curvature as Bitwig slope');

  const bytes = encodeBitwigBwcurve(bounce.segments, {
    beats: 4,
    name: 'Marble Drop',
    category: 'Envelope',
    tags: ['bounce', 'mseg'],
  });
  const header = new TextDecoder().decode(bytes.subarray(0, 42));
  assert.ok(header.startsWith('BtWg00030002'), `header: ${header}`);
  const bodyOffset = parseInt(header.slice(12, 24), 16);
  assert.equal(bytes[bodyOffset], 0x00);
  assert.equal(bytes[bodyOffset + 1], 0x12);
  assert.equal(bytes[bodyOffset + 2], 0x7f, 'body offset points directly at Bitwig curve list tag 00 12 7F');

  const ascii = new TextDecoder('latin1').decode(bytes);
  assert.ok(ascii.includes('application/bitwig-curve'));
  assert.ok(ascii.includes('Marble Drop'));
});

test('Wavetable Bridge shares the 3-free-export uhm-wavetable-exports allowance with the generator and unlocks for paid members', async () => {
  const { readFileSync } = await import('node:fs');
  const { createExportLimit } = await import('../modal-preview/export-limit.js');
  const { UHM_STORAGE_KEY } = await import('../uhm-generator/export-gate.js');
  const { createBridgeExportGate } = await import('./bridge-ui.js');

  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };

  const freeLimit = createExportLimit({ storage, storageKey: UHM_STORAGE_KEY, fetchImpl: async () => ({ ok: true, json: async () => ({ isMember: false }) }) });
  await freeLimit.ready;
  const gate = createBridgeExportGate(freeLimit);
  let ran = 0;
  let blocked = 0;
  assert.equal(await gate({ filename: 'a.wav', csv: 'wav:a' }, () => { ran++; }, () => { blocked++; }), true);
  assert.equal(await gate({ filename: 'b.wt', csv: 'wt:b' }, () => { ran++; }, () => { blocked++; }), true);
  assert.equal(await gate({ filename: 'c.uhm', csv: 'uhm:c' }, () => { ran++; }, () => { blocked++; }), true);
  assert.equal(await gate({ filename: 'd.zip', csv: 'zip:d' }, () => { ran++; }, () => { blocked++; }), false);
  assert.equal(ran, 3);
  assert.equal(blocked, 1);

  const memberLimit = createExportLimit({ storage, storageKey: UHM_STORAGE_KEY, fetchImpl: async () => ({ ok: true, json: async () => ({ isMember: true }) }) });
  await memberLimit.ready;
  const memberGate = createBridgeExportGate(memberLimit);
  assert.equal(await memberGate({ filename: 'e.zip', csv: 'zip:e' }, () => { ran++; }), true);
  assert.equal(ran, 4);

  const bridgeSrc = readFileSync(new URL('./bridge-ui.js', import.meta.url), 'utf8');
  assert.match(bridgeSrc, /pageUhmExportLimit/);
  assert.match(bridgeSrc, /gatedBridgeExport\(dlTonverkBtn, 'wav'/);
  assert.match(bridgeSrc, /gatedBridgeExport\(dlBitwigBtn, 'wt'/);
  assert.match(bridgeSrc, /gatedBridgeExport\(dlSurgeBtn, 'surge'/);
  assert.match(bridgeSrc, /encodeSurgeWavetableWav/);
  assert.match(bridgeSrc, /gatedBridgeExport\(dlUhmBtn, 'uhm'/);
  assert.match(bridgeSrc, /gatedBridgeExport\(copyUhmBtn, 'uhm'/);
  assert.match(bridgeSrc, /gatedBridgeExport\(wtBatchZipBtn, 'zip'/);

  const genUiSrc = readFileSync(new URL('../uhm-generator/ui.js', import.meta.url), 'utf8');
  assert.match(genUiSrc, /sendBtn\.addEventListener\('click', \(\) => gatedExport\(/);
});

test('tool selects and spline intro use the shared Figtree treatment', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../../styles/tools.css', import.meta.url), 'utf8');
  const page = await readFile(new URL('../../pages/tools/zebra-spline-studio/index.astro', import.meta.url), 'utf8');
  assert.match(css, /html body\.tool-page select \{/);
  assert.match(css, /appearance:\s*none/);
  assert.match(css, /select:focus-visible/);
  assert.match(css, /min-height:\s*44px/);
  assert.match(page, /Bitwig \.bwcurve files\. Or sculpt/);
  assert.doesNotMatch(page, /<code>\.bwcurve<\/code> files/);
  const intro = page.slice(page.indexOf('tool-lede'), page.indexOf('id="spline-app"'));
  assert.doesNotMatch(intro, /—/);
  assert.doesNotMatch(intro, /<code>/);
});

test('spline studio uses the shared shell, phone mode menu, and export after controls', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('./spline.css', import.meta.url), 'utf8');
  const page = await readFile(new URL('../../pages/tools/zebra-spline-studio/index.astro', import.meta.url), 'utf8');
  assert.match(css, /#spline-app section \{\s*margin-top:\s*0;/);
  assert.match(page, /data-mseg-mode-select/);
  assert.match(page, /class="sp-row sp-audition-row"/);
  assert.match(page, /class="tool-export sp-export-row"/);
  assert.match(page, /Show paste notes/);
  const controlsAt = page.indexOf('class="sp-controls"');
  const exportAt = page.indexOf('sp-export-row');
  assert.ok(controlsAt > 0 && exportAt > controlsAt, 'shape controls come before export in document order');
});
