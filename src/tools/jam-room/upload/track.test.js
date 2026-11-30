import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { detectChord, fftInPlace, repairTrack, segmentNotes, stableRegion, summarizeTrack, tonalPeak, trackPitch } from './track.js';

const SR = 22050;

function tone(hzAt, seconds, { harmonics = 6, amp = 0.3 } = {}) {
  const n = Math.floor(SR * seconds);
  const out = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const hz = typeof hzAt === 'function' ? hzAt(i / SR) : hzAt;
    ph += (2 * Math.PI * hz) / SR;
    let s = 0;
    for (let h = 1; h <= harmonics; h++) s += Math.sin(ph * h) / h;
    out[i] = s * amp;
  }
  return out;
}

function noise(seconds, seed = 3) {
  let a = seed;
  const n = Math.floor(SR * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) { a = (a * 1664525 + 1013904223) >>> 0; out[i] = (a / 4294967296 - 0.5) * 0.6; }
  return out;
}

describe('fft', () => {
  it('finds a single bin for a pure tone', () => {
    const n = 256;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * 8 * i) / n);
    fftInPlace(re, im);
    assert.ok(Math.abs(Math.hypot(re[8], im[8]) - n / 2) < 1e-6);
    assert.ok(Math.hypot(re[9], im[9]) < 1e-6);
  });
});

describe('pitch tracking', () => {
  it('tracks a steady harmonic tone within a few cents', () => {
    const track = trackPitch(tone(220, 1), SR);
    const sum = summarizeTrack(track);
    assert.ok(sum.pitched);
    assert.ok(Math.abs(sum.midi - 57) < 0.1, `midi ${sum.midi}`);
    assert.ok(sum.voicedFrac > 0.9);
  });

  it('does not report pitch for noise', () => {
    const sum = summarizeTrack(trackPitch(noise(1), SR));
    assert.equal(sum.pitched, false);
  });

  it('splits a two-note phrase into two notes', () => {
    const t = tone((t) => (t < 0.5 ? 220 : 293.66), 1);
    const notes = segmentNotes(trackPitch(t, SR));
    assert.equal(notes.length, 2);
    assert.ok(Math.abs(notes[0].midi - 57) < 0.3);
    assert.ok(Math.abs(notes[1].midi - 62) < 0.3);
  });

  it('repairs single-frame octave jumps', () => {
    const t = tone(196, 0.8);
    const track = trackPitch(t, SR);
    const mid = Math.floor(track.count / 2);
    track.f0[mid] *= 2;
    repairTrack(track);
    assert.ok(Math.abs(track.f0[mid] - 196) < 4, `${track.f0[mid]}`);
  });

  it('finds a stable region inside a vibrato note', () => {
    const t = tone((t) => 261.63 * 2 ** ((Math.sin(2 * Math.PI * 5 * t) * 0.2) / 12), 1.2);
    const region = stableRegion(trackPitch(t, SR));
    assert.ok(region);
    assert.ok(region.end - region.start > 0.2);
    assert.ok(Math.abs(region.midi - 60) < 0.3);
  });
});

describe('chords and peaks', () => {
  it('reads the root of a strummed minor chord from chroma', () => {
    const n = SR;
    const out = new Float32Array(n);
    for (const midi of [45, 52, 57, 60, 64]) {
      const hz = 440 * 2 ** ((midi - 69) / 12);
      for (let i = 0; i < n; i++) out[i] += Math.sin((2 * Math.PI * hz * i) / SR) * 0.1 * Math.exp(-i / SR);
    }
    const chord = detectChord(out, SR);
    assert.equal(chord.rootPc, 9);
    assert.ok(chord.quality.startsWith('min'), chord.quality);
  });

  it('finds a narrow bell partial above noise', () => {
    const n = noise(1);
    for (let i = 0; i < n.length; i++) n[i] = n[i] * 0.05 + Math.sin((2 * Math.PI * 1700 * i) / SR) * 0.3;
    const peak = tonalPeak(n, SR);
    assert.ok(Math.abs(peak.hz - 1700) < 6, `${peak.hz}`);
    assert.ok(peak.prominenceDb > 20);
  });
});
