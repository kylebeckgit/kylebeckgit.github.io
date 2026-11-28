import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { choirPartTarget, perceptualOnset, planResponse, prepareVoiceClip, renderCallTake, renderResponse, renderVoiceChop, scalePcsFor, voiceMode, VOICE_RANGE } from './choir-voices.js';
import { chordAt } from '../band.js';
import { summarizeTrack, trackPitch } from './track.js';

const SR = 22050;
const room = { keyRoot: 'D', mood: 'calm', bpm: 84, beatsPerBar: 4, barsPerPhrase: 8, seed: 3, phraseIndex: 0 };

function sung(notes, lead = 0.1) {
  // notes: [hz, seconds]
  const total = lead + notes.reduce((s, n) => s + n[1], 0);
  const out = new Float32Array(Math.floor(total * SR));
  let ph = 0;
  let i = Math.floor(lead * SR);
  for (const [hz, sec] of notes) {
    const end = i + Math.floor(sec * SR);
    for (; i < end; i++) {
      ph += (2 * Math.PI * hz) / SR;
      let s = 0;
      for (let h = 1; h <= 10; h++) s += Math.sin(ph * h) * Math.exp(-(((hz * h) - 650) ** 2) / (2 * 300 ** 2) ) / h + Math.sin(ph * h) * 0.05;
      out[i] = s * 0.25;
    }
  }
  return out;
}

describe('jam choir voices', () => {
  it('finds the perceived onset after leading silence', () => {
    const clip = sung([[220, 0.5]], 0.3);
    const onset = perceptualOnset(clip, SR);
    assert.ok(onset > 0.25 && onset < 0.32, `${onset}`);
  });

  it('treats a sung clip as sung and noise as a chop', () => {
    assert.equal(voiceMode(prepareVoiceClip(sung([[220, 0.8]]), SR)), 'sung');
    let a = 5;
    const nz = new Float32Array(SR);
    for (let i = 0; i < nz.length; i++) { a = (a * 1664525 + 1013904223) >>> 0; nz[i] = (a / 4294967296 - 0.5) * 0.4; }
    assert.equal(voiceMode(prepareVoiceClip(nz, SR)), 'chop');
  });

  it('puts the call on the room scale', () => {
    const prep = prepareVoiceClip(sung([[270, 0.7]]), SR);
    const take = renderCallTake(prep, room);
    const m = summarizeTrack(trackPitch(take.samples, SR)).midi;
    const pc = ((Math.round(m) % 12) + 12) % 12;
    assert.ok(scalePcsFor(room).includes(pc), `pc ${pc}`);
    assert.ok(Math.abs(m - Math.round(m)) < 0.15);
  });

  it('assigns choir parts to chord tones near the singer, avoiding the root first', () => {
    const chord = chordAt(room, 0);
    const t0 = choirPartTarget(0, chord, 57);
    assert.ok(chord.pcs.includes(t0 % 12));
    assert.notEqual(t0 % 12, chord.rootPc);
    assert.ok(Math.abs(t0 - 57) <= 6);
    for (let slot = 0; slot < 8; slot++) {
      const t = choirPartTarget(slot, chord, 50);
      assert.ok(t >= VOICE_RANGE.min && t <= VOICE_RANGE.max);
    }
  });

  it('answers a two-note call right after it, on chord tones', () => {
    const clip = sung([[220, 0.35], [246.94, 0.35]]);
    const prep = prepareVoiceClip(clip, SR);
    const take = renderCallTake(prep, room);
    const beatSec = 60 / 84;
    const plan = planResponse(take.notes, prep, beatSec, { cellBeats: 16 });
    assert.equal(plan.startBeat, 2);
    assert.equal(plan.notes.length, 2);
    assert.equal(plan.notes[1].beat - plan.notes[0].beat, 0.5);
    const resp = renderResponse(prep, plan, (b) => chordAt(room, b), beatSec, { clipId: 't' });
    assert.ok(resp.voices.length >= 4);
    for (const v of resp.voices) assert.ok(chordAt(room, v.beat).pcs.includes(((v.midi % 12) + 12) % 12));
  });

  it('chops an unpitched clip onto the grid without clicks at the edges', () => {
    let a = 2;
    const nz = new Float32Array(SR);
    for (let i = 0; i < nz.length; i++) { a = (a * 1664525 + 1013904223) >>> 0; nz[i] = (a / 4294967296 - 0.5) * (i > 4000 && i < 9000 ? 0.8 : 0.05); }
    const chop = renderVoiceChop(nz, SR, 60 / 84);
    assert.ok(chop.length > SR);
    assert.ok(Math.abs(chop[0]) < 1e-3 && Math.abs(chop[chop.length - 1]) < 1e-3);
  });
});
