import test from 'node:test';
import assert from 'node:assert/strict';
import { fitWaveformToBezier, parseSvgToSegments, sampleSegments, serializeZebraSvg, waveformMatchPercent } from './svg.js';
import { euclideanPattern, extractAudioEnvelope, generateMseg } from './mseg.js';
import { FRAME_SIZE, UHM_SAMPLES, ZEBRA_SVG_EXAMPLE, encodeWav32Float, evaluateUhmScript, uhmFrameToZebraSvg, zebraSvgToUhm } from './uhm-bridge.js';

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
  assert.match(multi.script, /Interpolate type=morph/);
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
