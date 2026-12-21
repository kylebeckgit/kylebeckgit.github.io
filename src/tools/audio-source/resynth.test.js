import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeWaveformPeaks,
  detectPitchHz,
  encodeWavetableWav,
  extractWavetableFromAudio,
  sliceAudioWindow,
} from './resynth.js';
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
