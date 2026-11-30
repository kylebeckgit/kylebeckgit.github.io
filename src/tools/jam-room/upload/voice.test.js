import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { choirSuitability, ensemblePart, prepareVoice, psola, snapCall, sustainedNote } from './voice.js';
import { summarizeTrack, trackPitch } from './track.js';

const SR = 22050;

function voiceLike(hzAt, seconds) {
  const n = Math.floor(SR * seconds);
  const out = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const hz = typeof hzAt === 'function' ? hzAt(i / SR) : hzAt;
    ph += (2 * Math.PI * hz) / SR;
    let s = 0;
    for (let h = 1; h <= 14; h++) {
      const f = hz * h;
      const formant = Math.exp(-((f - 700) ** 2) / (2 * 250 ** 2)) + 0.5 * Math.exp(-((f - 1200) ** 2) / (2 * 300 ** 2));
      s += Math.sin(ph * h) * (0.2 + formant) / h;
    }
    out[i] = s * 0.2;
  }
  return out;
}

const midiOf = (samples) => summarizeTrack(trackPitch(samples, SR)).midi;

describe('psola voice tools', () => {
  it('reconstructs the source when no shift is asked for', () => {
    const src = voiceLike(200, 0.6);
    const prep = prepareVoice(src, SR);
    const out = psola(src, prep.marks, src.length, {});
    assert.ok(Math.abs(midiOf(out) - midiOf(src)) < 0.1);
  });

  it('snaps an out-of-key note onto the scale', () => {
    // 277 Hz is about C#4 + 0.3 st; with only D major naturals allowed below C# (C natural excluded) it must land on C# (pc 1) or D (pc 2)
    const src = voiceLike(270, 0.8); // between C#4 (277) and C4 (262)
    const prep = prepareVoice(src, SR);
    const out = snapCall(prep, [2, 4, 6, 7, 9, 11, 1], { strength: 1, keep: 0.5 });
    const m = midiOf(out.samples);
    assert.ok(Math.abs(m - 61) < 0.15, `snapped to ${m}`);
  });

  it('holds a target note for longer than the source and keeps the level even', () => {
    const src = voiceLike((t) => 220 * 2 ** ((Math.sin(2 * Math.PI * 5.5 * t) * 0.15) / 12), 0.7);
    const prep = prepareVoice(src, SR);
    const held = sustainedNote(prep, 62, 3, { seed: 4 });
    assert.equal(held.length, 3 * SR);
    assert.ok(Math.abs(midiOf(held) - 62) < 0.2, `${midiOf(held)}`);
    const rms = (a, b) => { let e = 0; for (let i = a; i < b; i++) e += held[i] * held[i]; return Math.sqrt(e / (b - a)); };
    const r1 = rms(0.5 * SR, 1.0 * SR);
    const r2 = rms(1.5 * SR, 2.0 * SR);
    assert.ok(Math.abs(20 * Math.log10(r1 / r2)) < 2, `level drift ${r1} ${r2}`);
  });

  it('marks a steady voice as choir-ready and a noisy one as not', () => {
    const good = prepareVoice(voiceLike(180, 0.8), SR);
    assert.equal(choirSuitability(good).ok, true);
    let a = 9;
    const nz = new Float32Array(SR);
    for (let i = 0; i < nz.length; i++) { a = (a * 1664525 + 1013904223) >>> 0; nz[i] = (a / 4294967296 - 0.5) * 0.5; }
    assert.equal(choirSuitability(prepareVoice(nz, SR)).ok, false);
  });

  it('builds a stereo ensemble part with width', () => {
    const prep = prepareVoice(voiceLike(200, 0.8), SR);
    const part = ensemblePart(prep, 59, 2, { seed: 2, pan: 0 });
    let diff = 0;
    for (let i = 0; i < part.left.length; i++) diff += Math.abs(part.left[i] - part.right[i]);
    assert.ok(diff > 1, 'takes should differ between channels');
  });
});

describe('jumpy pitch tracks', () => {
  it('flags takes whose notes mostly jump by more than an octave', async () => {
    const { octaveJumpFraction, choirSuitability, JUMPY_NOTE_FRACTION } = await import('./voice.js');
    const steady = [60, 62, 64, 62, 60, 67].map((midi) => ({ midi }));
    const trio = [58, 75, 58, 57, 69, 71, 59, 76, 47, 44, 75].map((midi) => ({ midi }));
    assert.equal(octaveJumpFraction(steady), 0);
    assert.ok(octaveJumpFraction(trio) >= JUMPY_NOTE_FRACTION);
    assert.equal(octaveJumpFraction(trio.slice(0, 3)), 0, 'too few notes to judge');
    // a jumpy take is not used for sustained choir notes, whatever its stable region
    const track = { conf: new Float32Array(40).fill(0.97) };
    const stable = { from: 0, to: 30, start: 0.1, end: 0.4, midi: 59 };
    assert.equal(choirSuitability({ track, stable, notes: steady }).ok, true);
    const jumpy = choirSuitability({ track, stable, notes: trio });
    assert.equal(jumpy.ok, false);
    assert.match(jumpy.reason, /octaves/);
  });
});
