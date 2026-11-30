// Second-generation voice treatment for the jam-room preview, built on the
// pitch tracker (track.js) and the PSOLA voice tools (voice.js):
// - the call: the clip itself, dry, notes centred on the room scale and
//   started so its perceived onset lands on the beat;
// - the response: a small choir made from the caller's own voice that
//   echoes the call's rhythm on chord tones, right after the call;
// - the choir: once a voice has debuted, it holds chord tones under the
//   band with breaths between chords;
// - a chop fallback for voice clips with no usable pitch (laughs, claps,
//   noisy or polyphonic takes), placed on the grid instead of pitched.
// Numbers are starting points tuned by ear on the jam test samples.

import { KEY_MIDI, scaleForMood } from '../../../../workers/jam-room/src/logic.js';
import { applyBiquad, biquad, summarizeTrack } from './track.js';
import { choirSuitability, ensemblePart, hashSeed, prepareVoice, rmsOf, snapCall, voiceTone } from './voice.js';

export const VOICE_RANGE = { min: 43, max: 76 };
export const RESPONSE_MAX_NOTES = 4;
export const CHOIR_PART_CAP = 6;
export const CHOIR_BREATH_BEATS = 1.5;

export function scalePcsFor(state = {}) {
  const root = KEY_MIDI[state.keyRoot] ?? 50;
  return scaleForMood(state.mood || 'calm').map((s) => (((root + s) % 12) + 12) % 12);
}

// Perceived start of a clip: where the 5 ms envelope first reaches -9 dB of
// its peak, less 12 ms. For speech this lands near the first vowel.
export function perceptualOnset(samples, sampleRate) {
  const n = Math.max(1, Math.round(0.005 * sampleRate));
  let peak = 0;
  const env = [];
  for (let s = 0; s < samples.length; s += n) {
    let e = 0;
    for (let i = s; i < Math.min(samples.length, s + n); i++) e += samples[i] * samples[i];
    const v = Math.sqrt(e / n);
    env.push(v);
    if (v > peak) peak = v;
  }
  const limit = peak * 10 ** (-9 / 20);
  for (let k = 0; k < env.length; k++) {
    if (env[k] >= limit) return Math.max(0, (k * n) / sampleRate - 0.012);
  }
  return 0;
}

export function prepareVoiceClip(samples, sampleRate) {
  const prepared = prepareVoice(samples, sampleRate);
  const summary = summarizeTrack(prepared.track);
  const suit = choirSuitability(prepared);
  return {
    ...prepared,
    summary,
    suitability: suit,
    onset: perceptualOnset(samples, sampleRate),
    naturalMidi: prepared.stable?.midi ?? summary.midi ?? null,
    seconds: samples.length / sampleRate,
  };
}

export function voiceMode(prep) {
  if (!prep) return 'chop';
  if (prep.summary?.pitched && prep.suitability?.ok) return 'sung';
  return 'chop';
}

function normalizeTo(samples, peak) {
  let p = 0;
  for (let i = 0; i < samples.length; i++) p = Math.max(p, Math.abs(samples[i]));
  if (!(p > 0)) return samples;
  const g = peak / p;
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] * g;
  return out;
}

function normalizeStereoRms(left, right, rms) {
  let e = 0;
  for (let i = 0; i < left.length; i++) e += left[i] * left[i] + right[i] * right[i];
  const cur = Math.sqrt(e / Math.max(1, left.length * 2));
  if (!(cur > 0)) return { left, right };
  const g = rms / cur;
  for (let i = 0; i < left.length; i++) { left[i] *= g; right[i] *= g; }
  return { left, right };
}

// The dry call. Scale-snapped (keep most of the performance), light tone
// shaping, normalised by RMS so quiet phone takes and loud ones sit alike.
export function renderCallTake(prep, state = {}, options = {}) {
  const pcs = scalePcsFor(state);
  let samples;
  let notes = [];
  const pitchedCall = Boolean(voiceMode(prep) === 'sung' || (prep.summary?.pitched && prep.notes.length));
  if (pitchedCall) {
    const speechy = prep.notes.length > 3 || (prep.summary?.voicedFrac ?? 1) < 0.85;
    const snapped = snapCall(prep, pcs, { strength: options.strength ?? 1, keep: options.keep ?? (speechy ? 0.45 : 0.6) });
    samples = snapped.samples;
    notes = snapped.notes;
  } else {
    samples = new Float32Array(prep.samples);
  }
  // Unpitched calls (laughs, claps) can open with a long quiet lead-in that
  // is heard as the start, well ahead of the beat. Trim it to a short pre-roll.
  let onset = prep.onset;
  const trim = callLeadInTrim(prep, pitchedCall);
  if (trim > 0) {
    samples = samples.slice(trim);
    onset = Math.max(0, onset - trim / prep.sampleRate);
  }
  samples = voiceTone(samples, prep.sampleRate, { highPass: 90, lowPass: 9500, deEss: true, warmth: 1.5 });
  const rms = rmsOf(samples);
  const target = options.rms ?? 0.085;
  const g = rms > 0 ? Math.min(target / rms, (options.peak ?? 0.7) / Math.max(1e-6, peakOf(samples))) : 1;
  for (let i = 0; i < samples.length; i++) samples[i] *= g;
  edgeFades(samples, prep.sampleRate, trim > 0 ? CALL_TRIM_FADE_SEC : 0.004, 0.03);
  return { samples, notes, onset, seconds: samples.length / prep.sampleRate, mode: voiceMode(prep) };
}

export const CALL_LEAD_IN_MAX_SEC = 0.12;
export const CALL_PRE_ROLL_SEC = 0.04;
export const CALL_TRIM_FADE_SEC = 0.012;

// Samples to cut from the front of an unpitched call whose perceived onset
// comes more than CALL_LEAD_IN_MAX_SEC in, leaving CALL_PRE_ROLL_SEC before
// it. Pitched calls keep their pickup (a breath or consonant before a note).
export function callLeadInTrim(prep, pitchedCall = false) {
  if (!prep || pitchedCall || voiceMode(prep) === 'sung') return 0;
  const onset = Number(prep.onset) || 0;
  if (onset <= CALL_LEAD_IN_MAX_SEC) return 0;
  return Math.max(0, Math.round((onset - CALL_PRE_ROLL_SEC) * prep.sampleRate));
}

export function edgeFades(samples, sampleRate, inSec = 0.004, outSec = 0.02) {
  const a = Math.min(samples.length, Math.round(inSec * sampleRate));
  const b = Math.min(samples.length, Math.round(outSec * sampleRate));
  for (let i = 0; i < a; i++) samples[i] *= i / a;
  for (let i = 0; i < b; i++) samples[samples.length - 1 - i] *= i / b;
  return samples;
}

function peakOf(samples) {
  let p = 0;
  for (let i = 0; i < samples.length; i++) p = Math.max(p, Math.abs(samples[i]));
  return p;
}

// Chord tone for a choir slot: thirds and sevenths first (bass and pads
// already carry the root), in the octave nearest the singer's own
// register (or the slot's previous note, for voice leading).
export function choirPartTarget(slot, chord, naturalMidi, previousMidi) {
  const root = chord.rootPc;
  const tones = (chord.tones || [0, 4, 7]).map((t) => ((t % 12) + 12) % 12);
  const priority = [];
  for (const want of [3, 4, 10, 11, 7, 2, 9, 5, 6, 0]) {
    if (tones.includes(want) && !priority.includes(want)) priority.push(want);
  }
  for (const t of tones) if (!priority.includes(t)) priority.push(t);
  const interval = priority[((slot % priority.length) + priority.length) % priority.length];
  const pc = (root + interval) % 12;
  const anchor = Number.isFinite(previousMidi) ? previousMidi : Number.isFinite(naturalMidi) ? naturalMidi : 57;
  let best = null;
  let bestDist = Infinity;
  for (let m = VOICE_RANGE.min; m <= VOICE_RANGE.max; m++) {
    if (((m % 12) + 12) % 12 !== pc) continue;
    let d = Math.abs(m - anchor);
    if (Number.isFinite(naturalMidi)) d += Math.max(0, Math.abs(m - naturalMidi) - 5) * 1.5;
    if (d < bestDist) { bestDist = d; best = m; }
  }
  return best ?? anchor;
}

export function renderChoirPart(prep, targetMidi, seconds, options = {}) {
  const seed = options.seed ?? hashSeed(`${options.clipId ?? ''}:${targetMidi}:${options.slot ?? 0}`);
  const part = ensemblePart(prep, targetMidi, seconds, {
    seed,
    takes: options.takes ?? 3,
    pan: options.pan ?? 0,
    detuneCents: options.detuneCents ?? 0,
    vibratoCents: options.vibratoCents ?? 11,
    attack: options.attack ?? 0.12,
    release: options.release ?? 0.7,
    keep: options.keep ?? 0.2,
  });
  if (!part) return null;
  const tone = { highPass: 150, lowPass: options.lowPass ?? 6200, deEss: true, warmth: 1 };
  const left = voiceTone(part.left, prep.sampleRate, tone);
  const right = voiceTone(part.right, prep.sampleRate, tone);
  return normalizeStereoRms(left, right, options.rms ?? 0.05);
}

// Response plan: the call's notes, quantised to 8ths from the call's
// perceived onset, moved onto chord tones. Starts on the next half-bar
// after the call ends.
export function planResponse(callNotes, prep, beatSec, options = {}) {
  const onset = prep?.onset ?? 0;
  const lastEnd = callNotes.length ? callNotes[callNotes.length - 1].end : prep?.seconds ?? 1;
  const callBeats = Math.max(0.5, (lastEnd - onset) / beatSec);
  const grid = options.grid ?? 2;
  const startBeat = Math.min(options.maxStart ?? 6, Math.max(grid, Math.ceil((callBeats + 0.25) / grid) * grid));
  const room = (options.cellBeats ?? 8) - startBeat;
  let notes = callNotes
    .map((n) => ({ ...n, beat: Math.max(0, Math.round(((n.start - onset) / beatSec) * 2) / 2) }))
    .filter((n) => n.end - n.start >= 0.06);
  // merge notes landing on the same 8th, keep the strongest
  const byBeat = new Map();
  for (const n of notes) {
    const cur = byBeat.get(n.beat);
    if (!cur || n.energy > cur.energy) byBeat.set(n.beat, n);
  }
  notes = [...byBeat.values()].sort((a, b) => a.beat - b.beat);
  if (notes.length > RESPONSE_MAX_NOTES) {
    const keep = notes.slice().sort((a, b) => b.energy - a.energy).slice(0, RESPONSE_MAX_NOTES);
    notes = notes.filter((n) => keep.includes(n));
  }
  if (!notes.length && Number.isFinite(prep?.naturalMidi)) notes = [{ beat: 0, midi: prep.naturalMidi, target: Math.round(prep.naturalMidi) }];
  const out = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (n.beat >= room) break;
    const next = notes[i + 1];
    const maxDur = (next ? next.beat : room) - n.beat;
    const dur = Math.max(0.5, Math.min(maxDur, i === notes.length - 1 ? Math.min(room - n.beat, 3) : maxDur));
    out.push({ beat: startBeat + n.beat, dur, sourceMidi: n.target ?? Math.round(n.midi) });
  }
  return { startBeat, notes: out };
}

function nearestChordTone(midi, chord, below = false) {
  let best = midi;
  let dist = Infinity;
  for (let m = midi - 12; m <= midi + 12; m++) {
    if (!chord.pcs.includes(((m % 12) + 12) % 12)) continue;
    if (below && m >= midi) continue;
    const d = Math.abs(m - midi) + (below ? 0 : 0);
    if (d < dist) { dist = d; best = m; }
  }
  return best;
}

// Render a planned response as a 2-3 part choir of the caller's voice.
// chordAtBeat(beat) gives the chord for a beat inside the phrase.
export function renderResponse(prep, plan, chordAtBeat, beatSec, options = {}) {
  const sr = prep.sampleRate;
  const lastBeat = plan.notes.reduce((m, n) => Math.max(m, n.beat + n.dur), 0) - plan.startBeat;
  const length = Math.round((lastBeat * beatSec + 1.2) * sr);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const parts = options.parts ?? 3;
  const voices = [];
  for (const note of plan.notes) {
    const chord = chordAtBeat(note.beat + (options.cellStartBeat ?? 0));
    const lead = nearestChordTone(note.sourceMidi, chord);
    const stack = [lead];
    const low = lead < 52;
    let cur = lead;
    for (let p = 1; p < parts; p++) {
      cur = low ? nearestChordTone(cur + 3, { pcs: chord.pcs }, false) : nearestChordTone(cur, chord, true);
      if (low && cur <= stack[stack.length - 1]) cur = stack[stack.length - 1] + 3;
      stack.push(cur);
    }
    const seconds = Math.max(0.25, note.dur * beatSec * 0.92);
    const at = Math.round((note.beat - plan.startBeat) * beatSec * sr);
    stack.forEach((midi, p) => {
      const pan = p === 0 ? 0 : (p % 2 ? -0.45 : 0.45);
      const part = renderChoirPart(prep, midi, seconds, {
        seed: hashSeed(`${options.clipId ?? ''}:resp:${note.beat}:${p}`),
        takes: 2,
        pan,
        attack: 0.03,
        release: Math.min(0.35, seconds * 0.4),
        rms: p === 0 ? 0.055 : 0.04,
        keep: 0.3,
        vibratoCents: 8,
      });
      if (!part) return;
      for (let i = 0; i < part.left.length && at + i < length; i++) {
        left[at + i] += part.left[i];
        right[at + i] += part.right[i];
      }
      voices.push({ beat: note.beat, midi, part: p });
    });
  }
  return { left, right, voices, startBeat: plan.startBeat };
}

// Chop fallback: the clip's loudest 1/8-beat grains, retriggered on the
// grid with a gentle gate. For laughs, claps, breaths, noisy takes.
export function renderVoiceChop(samples, sampleRate, beatSec, options = {}) {
  const pattern = options.pattern || [0, 0.75, 1.5, 2.5, 3];
  const sliceSec = Math.min(0.42, beatSec * (options.sliceBeats ?? 0.5));
  const sliceLen = Math.round(sliceSec * sampleRate);
  // pick the loudest onset as the slice start
  const hop = Math.round(0.01 * sampleRate);
  let bestAt = 0;
  let bestRise = -Infinity;
  let prev = 0;
  for (let s = 0; s + hop < samples.length - sliceLen * 0.5; s += hop) {
    let e = 0;
    for (let i = s; i < s + hop; i++) e += samples[i] * samples[i];
    const rise = e - prev;
    prev = e;
    if (rise > bestRise) { bestRise = rise; bestAt = s; }
  }
  const total = Math.round(((pattern[pattern.length - 1] + 1) * beatSec + sliceSec) * sampleRate);
  const out = new Float32Array(total);
  pattern.forEach((beat, k) => {
    const at = Math.round(beat * beatSec * sampleRate);
    const g = k === 0 ? 1 : 0.8 - 0.06 * k;
    for (let i = 0; i < sliceLen && bestAt + i < samples.length && at + i < total; i++) {
      const t = i / sliceLen;
      const env = Math.min(1, i / (0.004 * sampleRate)) * (t > 0.7 ? (1 - t) / 0.3 : 1);
      out[at + i] += samples[bestAt + i] * env * g;
    }
  });
  let x = applyBiquad(out, biquad('lp', options.lowPass ?? 3800, sampleRate, 0.7));
  x = applyBiquad(x, biquad('hp', 140, sampleRate, 0.7));
  return edgeFades(normalizeTo(x, options.peak ?? 0.35), sampleRate);
}
