import test from 'node:test';
import assert from 'node:assert/strict';
import {
  arrayBufferToBase64,
  base64ToArrayBuffer,
  computeWaveformPeaks,
  detectPitchHz,
  encodePcm16MonoWav,
  encodeWavetableWav,
  extractWavetableFromAudio,
  renderWavetableReferenceClip,
  sliceAudioWindow,
  splitAttackAndTail,
} from './resynth.js';
import { SOURCE_TRAY_TOOLS, packTrayAudio, unpackTrayAudio } from './tray.js';
import { validateScript } from '../uhm-generator/validate.js';

function makeHarmonicSignal(sampleRate, durationSec, f0, morphFn) {
  const n = Math.floor(sampleRate * durationSec);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const progress = i / Math.max(1, n - 1);
    const bright = morphFn ? morphFn(progress) : 0.5;
    let v = Math.sin(2 * Math.PI * f0 * t);
    v += (0.2 + 0.6 * bright) * Math.sin(2 * Math.PI * f0 * 2 * t + 0.4);
    v += (0.05 + 0.45 * bright) * Math.sin(2 * Math.PI * f0 * 3 * t + 0.9);
    v += (0.3 * bright) * Math.sin(2 * Math.PI * f0 * 5 * t);
    out[i] = v * 0.45;
  }
  return out;
}

test('computeWaveformPeaks and sliceAudioWindow bound and normalize cleanly', () => {
  const sr = 48000;
  const sig = makeHarmonicSignal(sr, 4, 220);
  const peaks = computeWaveformPeaks(sig, 120);
  assert.equal(peaks.length, 120);
  assert.ok(peaks.some((p) => Math.max(Math.abs(p.min), Math.abs(p.max)) > 0.99));
  assert.ok(peaks.every((p) => p.min >= -1.001 && p.max <= 1.001));

  const slice = sliceAudioWindow(sig, sr, 1.0, 2.5);
  assert.ok(Math.abs(slice.duration - 1.5) < 0.01);
  assert.equal(slice.sampleRate, sr);
});

test('detectPitchHz finds fundamental frequency accurately', () => {
  const sr = 48000;
  const sig = makeHarmonicSignal(sr, 0.25, 220);
  const hz = detectPitchHz(sig, sr);
  assert.ok(hz && Math.abs(hz - 220) < 2, `expected ~220 Hz, got ${hz}`);
});

test('extractWavetableFromAudio emits strict Hive 2 .uhm that morphs across frames and encodes valid 32-bit float 48kHz WAV', () => {
  const sr = 48000;
  const sig = makeHarmonicSignal(sr, 3.0, 146.83, (p) => p);
  const res = extractWavetableFromAudio(sig, sr, {
    frames: 64,
    keyframes: 8,
    harmonics: 16,
    title: 'Bowed Bronze Drone',
    startSec: 0.5,
    endSec: 3.5,
  });

  assert.equal(res.frameCount, 64);
  assert.equal(res.keyframes, 8);
  assert.ok(Math.abs(res.detectedHz - 146.83) < 4, `expected ~146.83 Hz, got ${res.detectedHz}`);

  // Strict Hive 2 validation: <= 800 chars/line, ASCII, no Import/Export
  const check = validateScript(res.script, { maxLineLength: 800, disallowIO: true, requireSource: true });
  assert.equal(check.ok, true, check.errors.join('; '));
  assert.match(res.script, /Interpolate start=0 end=/);
  assert.match(res.script, /Normalize metric=peak db=0 base=each/);

  // Frames should actually evolve between frame 0 and frame 63
  let diff = 0;
  for (let i = 0; i < 2048; i++) diff += Math.abs(res.frames[0][i] - res.frames[63][i]);
  assert.ok(diff / 2048 > 0.05, 'wavetable frames should evolve across the scrubbed audio');

  // 32-bit float 48kHz mono WAV export (Tonverk / Serum / Vital format)
  const wavBuf = encodeWavetableWav(res.frames, 48000);
  const view = new DataView(wavBuf);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  assert.equal(magic, 'RIFF');
  assert.equal(view.getUint16(20, true), 3, 'IEEE float format');
  assert.equal(view.getUint16(22, true), 1, 'mono');
  assert.equal(view.getUint32(24, true), 48000, '48 kHz');
  assert.equal(view.getUint16(34, true), 32, '32-bit float');
  assert.equal(wavBuf.byteLength, 56 + 64 * 2048 * 4);
});

test('extractWavetableFromAudio supports zeroPhase mode and rejects silent audio', () => {
  const sr = 48000;
  const silent = new Float32Array(sr);
  assert.throws(() => extractWavetableFromAudio(silent, sr), /silent/i);

  const sig = makeHarmonicSignal(sr, 1.5, 110, (p) => 1 - p);
  const zp = extractWavetableFromAudio(sig, sr, { frames: 32, keyframes: 4, zeroPhase: true });
  assert.equal(zp.frameCount, 32);
  assert.match(zp.script, /type=zerophase/);
});

test('encodePcm16MonoWav encodes valid 24kHz PCM WAV and enforces 3.2s min duration for Lyria references', () => {
  const sr = 48000;
  const shortSig = makeHarmonicSignal(sr, 0.8, 220);
  const wav = encodePcm16MonoWav(shortSig, sr);
  assert.equal(wav.sampleRate, 24000);
  assert.equal(wav.mimeType, 'audio/wav');
  assert.ok(wav.duration >= 3.19, `expected >= 3.2s padded duration, got ${wav.duration}`);

  const view = new DataView(wav.buffer);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  assert.equal(magic, 'RIFF');
  assert.equal(view.getUint16(20, true), 1, 'PCM format');
  assert.equal(view.getUint16(22, true), 1, 'mono');
  assert.equal(view.getUint32(24, true), 24000, '24 kHz');
  assert.equal(view.getUint16(34, true), 16, '16-bit');

  // Base64 round-trip
  const b64 = arrayBufferToBase64(wav.buffer);
  const back = base64ToArrayBuffer(b64);
  assert.equal(back.byteLength, wav.buffer.byteLength);

  assert.throws(() => encodePcm16MonoWav(new Float32Array(24000), 24000), /silent/i);
});

test('renderWavetableReferenceClip renders a 4s sweep and splitAttackAndTail separates strike from decay', () => {
  const f0 = new Float32Array(2048);
  const f1 = new Float32Array(2048);
  for (let i = 0; i < 2048; i += 1) {
    const ph = (2 * Math.PI * i) / 2048;
    f0[i] = Math.sin(ph);
    f1[i] = Math.sin(ph) * 0.5 + Math.sin(3 * ph) * 0.5;
  }
  const clip = renderWavetableReferenceClip([f0, f1], { sampleRate: 24000, durationSec: 4.0 });
  assert.equal(clip.sampleRate, 24000);
  assert.ok(clip.duration >= 3.99);
  assert.ok(clip.samples.some((v) => Math.abs(v) > 0.5));

  // Struck decaying bell signal with onset at 100ms
  const sr = 48000;
  const struck = new Float32Array(sr * 2);
  const onset = Math.floor(sr * 0.1);
  for (let i = onset; i < struck.length; i += 1) {
    const dt = (i - onset) / sr;
    struck[i] = Math.sin(2 * Math.PI * 330 * dt) * Math.exp(-3 * dt);
  }
  const split = splitAttackAndTail(struck, sr, { attackMs: 75, tailOffsetMs: 35 });
  assert.ok(split.exciterMs >= 70 && split.exciterMs <= 80);
  assert.ok(split.tailSamples.length > sr);
  assert.ok(split.tailStartSec > 0.1);
});

test('Unified Source Tray pack/unpack round-trips exact Float32 samples and lists all 5 tools', () => {
  const sig = new Float32Array([0.125, -0.5, 0.75, -1, 0.25]);
  const packed = packTrayAudio(sig, 48000);
  const unpacked = unpackTrayAudio(packed);
  assert.equal(unpacked.sampleRate, 48000);
  assert.equal(unpacked.samples.length, sig.length);
  for (let i = 0; i < sig.length; i += 1) {
    assert.ok(Math.abs(unpacked.samples[i] - sig[i]) < 1e-6);
  }
  assert.equal(SOURCE_TRAY_TOOLS.length, 5);
  assert.ok(SOURCE_TRAY_TOOLS.every((t) => t.href.includes('source=tray')));
});

test('encodePcm16MonoWav tiles short references with a smooth 40 ms overlap-blend seam', () => {
  const sr = 24000;
  const ramp = new Float32Array(sr); // 1.0 s full-scale ramp from -0.9 to +0.9
  for (let i = 0; i < sr; i += 1) {
    ramp[i] = -0.9 + (1.8 * i) / (sr - 1);
  }
  const wav = encodePcm16MonoWav(ramp, sr, { targetSampleRate: sr, minDurationSec: 3.2 });
  const view = new DataView(wav.buffer);
  const dataBytes = view.getUint32(40, true);
  const n = dataBytes / 2;
  assert.ok(n >= Math.ceil(sr * 3.2));
  let worstStep = 0;
  let prev = view.getInt16(44, true) / 32768;
  for (let i = 1; i < n; i += 1) {
    const cur = view.getInt16(44 + i * 2, true) / 32768;
    const step = Math.abs(cur - prev);
    if (step > worstStep) worstStep = step;
    prev = cur;
  }
  // Old tail-append crossfade left a ~0.050 step; overlap-blend drops it to ~0.0019.
  assert.ok(worstStep < 0.005, `expected worst sample step < 0.005, got ${worstStep.toFixed(5)}`);
});
