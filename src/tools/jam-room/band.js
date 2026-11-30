// Backing band for the jam room: drums, bass, pads and soft keys, written
// as deterministic per-phrase plans (same seed and phrase index, same notes
// on every client) plus small synth renderers. Patterns, chords and levels
// are starting points tuned by ear against popular lofi streams, not
// measured from any one record.

import { KEY_MIDI, phraseRng } from '../../../workers/jam-room/src/logic.js';
import { applyBiquad, biquad } from './upload/track.js';

// Chords per mood: root offset from the key root and the chord tones as
// semitones above that root. Four chords, two bars each, one 8-bar phrase.
export const PROGRESSIONS = {
  calm: [
    [[0, [0, 4, 7, 11, 14]], [9, [0, 3, 7, 10, 14]], [5, [0, 4, 7, 11, 14]], [7, [0, 5, 7, 10, 14]]],
    [[0, [0, 4, 7, 11, 14]], [4, [0, 3, 7, 10]], [9, [0, 3, 7, 10, 14]], [5, [0, 4, 7, 11, 18]]],
  ],
  bright: [
    [[0, [0, 4, 7, 11, 18]], [2, [0, 4, 7, 9, 14]], [9, [0, 3, 7, 10, 14]], [7, [0, 4, 7, 11, 14]]],
    [[0, [0, 4, 7, 11, 14]], [7, [0, 4, 7, 11]], [2, [0, 4, 7, 14]], [11, [0, 3, 7, 10]]],
  ],
  drift: [
    [[0, [0, 3, 7, 10, 14]], [5, [0, 4, 7, 10, 14]], [0, [0, 3, 7, 10, 14]], [10, [0, 4, 7, 11, 14]]],
    [[0, [0, 3, 7, 10, 14]], [3, [0, 4, 7, 11, 14]], [5, [0, 4, 7, 10]], [10, [0, 4, 7, 9]]],
  ],
  dark: [
    [[0, [0, 3, 7, 10, 14]], [8, [0, 4, 7, 11, 14]], [3, [0, 4, 7, 11, 14]], [10, [0, 4, 7, 9, 14]]],
    [[0, [0, 3, 7, 10, 14]], [5, [0, 3, 7, 10]], [8, [0, 4, 7, 11]], [7, [0, 3, 7, 10]]],
  ],
  tense: [
    [[0, [0, 3, 7, 10]], [1, [0, 4, 7, 11]], [0, [0, 3, 7, 10]], [10, [0, 3, 7, 10]]],
    [[0, [0, 3, 7]], [1, [0, 4, 7, 11]], [3, [0, 4, 7]], [1, [0, 4, 7, 11]]],
  ],
};

export const BAND_LEVEL = {
  kick: 0.62,
  snare: 0.4,
  rim: 0.24,
  hat: 0.085,
  ohat: 0.07,
  shaker: 0.045,
  bass: 0.4,
  pad: 0.2,
  keys: 0.17,
};

export const BAND_PAN = { kick: 0, snare: 0.04, rim: -0.12, hat: 0.22, ohat: 0.26, shaker: -0.3, bass: 0, keys: -0.18 };

export const SWING = 0.18; // offbeat 8th delay, as a fraction of an 8th

export function chordsPerPhrase(state = {}) {
  const bars = state.barsPerPhrase || 8;
  return Math.max(1, Math.min(4, Math.floor(bars / 2)));
}

// The progression repeats every phrase (so it can be remembered); every
// fourth phrase uses the alternate turnaround.
export function phraseProgression(state = {}) {
  const sets = PROGRESSIONS[state.mood] || PROGRESSIONS.calm;
  const phrase = Number(state.phraseIndex) || 0;
  return sets[phrase % 4 === 3 ? 1 : 0];
}

export function chordBeats(state = {}) {
  return ((state.beatsPerBar || 4) * (state.barsPerPhrase || 8)) / chordsPerPhrase(state);
}

export function chordAt(state = {}, beatInPhrase = 0) {
  const prog = phraseProgression(state);
  const per = chordBeats(state);
  const idx = Math.max(0, Math.min(prog.length - 1, Math.floor(beatInPhrase / per)));
  const [offset, tones] = prog[idx];
  const keyMidi = KEY_MIDI[state.keyRoot] ?? 50;
  const rootPc = (((keyMidi + offset) % 12) + 12) % 12;
  return {
    index: idx,
    startBeat: idx * per,
    endBeat: (idx + 1) * per,
    rootPc,
    rootMidi: 36 + ((rootPc - 0 + 12) % 12) + (rootPc < 4 ? 12 : 0),
    tones,
    pcs: [...new Set(tones.map((t) => (rootPc + t) % 12))],
  };
}

// Close voicing between lo and hi, nearest to the previous voicing.
export function voiceChord(chord, previous, lo = 52, hi = 71) {
  const pcs = chord.tones.length >= 4 ? chord.tones.slice(1).map((t) => (chord.rootPc + t) % 12) : chord.pcs;
  const options = [];
  for (let base = lo; base <= lo + 11; base++) {
    const notes = [];
    for (const pc of pcs) {
      let m = base + ((pc - base) % 12 + 12) % 12;
      while (m > hi) m -= 12;
      notes.push(m);
    }
    notes.sort((a, b) => a - b);
    options.push(notes);
  }
  if (!previous?.length) return options[Math.floor(options.length / 2)];
  let best = options[0];
  let bestCost = Infinity;
  for (const notes of options) {
    let cost = 0;
    for (const n of notes) cost += Math.min(...previous.map((p) => Math.abs(p - n)));
    const centre = notes.reduce((a, b) => a + b, 0) / notes.length;
    cost += Math.abs(centre - 62) * 0.3;
    if (cost < bestCost) { bestCost = cost; best = notes; }
  }
  return best;
}

const DRUMS = {
  // beats in a 4/4 bar; s = snare, k = kick
  calm: { kick: [0, 1.75, 2.5], snare: [1, 3], ghost: [3.75], hats: 'eighths' },
  bright: { kick: [0, 2, 2.5], snare: [1, 3], ghost: [1.75], hats: 'eighths-plus' },
  drift: { kick: [0, 0.75, 2.5], snare: [1, 3], ghost: [2.75], hats: 'eighths' },
  dark: { kick: [0, 1.5, 2.75], snare: [2], ghost: [3.5], hats: 'quarters' },
  tense: { kick: [0, 1.5, 2.75], snare: [1, 3], ghost: [0.75], hats: 'sixteenths' },
};

function swingBeat(beat, swing = SWING) {
  const frac = beat - Math.floor(beat);
  if (Math.abs(frac - 0.5) < 1e-6) return beat + swing * 0.5;
  if (Math.abs(frac - 0.75) < 1e-6) return beat + swing * 0.25;
  if (Math.abs(frac - 0.25) < 1e-6) return beat + swing * 0.1;
  return beat;
}

export function planBandPhrase(state = {}) {
  const s = { beatsPerBar: 4, barsPerPhrase: 8, density: 2, mood: 'calm', keyRoot: 'D', seed: 1, phraseIndex: 0, ...state };
  const bar = s.beatsPerBar;
  const total = bar * s.barsPerPhrase;
  const density = Number(s.density) || 0;
  const dropBars = s.pending?.drop ? 2 : 0;
  const rng = phraseRng(s.seed, s.phraseIndex, 'band');
  const hookRng = phraseRng(s.seed, 0, 'band-hook');
  const pattern = DRUMS[s.mood] || DRUMS.calm;
  const events = [];
  const chords = [];
  const per = chordBeats(s);
  let prevVoicing = null;
  for (let c = 0; c < chordsPerPhrase(s); c++) {
    const chord = chordAt(s, c * per);
    const voicing = voiceChord(chord, prevVoicing);
    prevVoicing = voicing;
    chords.push({ ...chord, voicing });
    events.push({ inst: 'pad', beat: c * per, dur: per, midis: voicing, vel: 0.8 });
  }

  const human = () => (rng() * 2 - 1) * 0.012;
  if (density >= 1) {
    for (let b = 0; b < s.barsPerPhrase; b++) {
      const start = b * bar;
      const fillBar = b === s.barsPerPhrase - 1 || (b === 3 && rng() < 0.5);
      if (b < dropBars) continue;
      for (const k of pattern.kick) {
        if (fillBar && k > 2.4 && density >= 2) continue;
        events.push({ inst: 'kick', beat: start + swingBeat(k) + (k === 0 ? 0 : human()), vel: k === 0 ? 1 : 0.78 + rng() * 0.12 });
      }
      if (b % 2 === 1 && rng() < 0.35) events.push({ inst: 'kick', beat: start + swingBeat(3.5), vel: 0.6 });
      for (const sn of pattern.snare) events.push({ inst: 'snare', beat: start + sn + human() + 0.008, vel: 0.9 + rng() * 0.1 });
      if (density >= 2) {
        for (const g of pattern.ghost) if (rng() < 0.6) events.push({ inst: 'rim', beat: start + swingBeat(g) + human(), vel: 0.35 + rng() * 0.2 });
        const hatStep = pattern.hats === 'quarters' ? 1 : pattern.hats === 'sixteenths' && density >= 3 ? 0.25 : 0.5;
        for (let h = 0; h < bar; h += hatStep) {
          if (fillBar && h >= 2.5) continue;
          const accent = Math.abs(h - Math.round(h)) < 1e-6 ? 1 : 0.62;
          if (density === 2 && hatStep < 0.5 && Math.abs((h * 4) % 2 - 1) < 1e-6 && rng() < 0.5) continue;
          const open = h === bar - 0.5 && b % 4 === 1;
          events.push({ inst: open ? 'ohat' : 'hat', beat: start + swingBeat(h) + human() * 0.5, vel: accent * (0.75 + rng() * 0.25) });
        }
        if (pattern.hats === 'eighths-plus' && density >= 3) {
          events.push({ inst: 'hat', beat: start + swingBeat(3.75), vel: 0.4 });
        }
        if (fillBar) {
          const steps = [2.5, 2.75, 3, 3.25, 3.5, 3.75];
          steps.forEach((t, i) => {
            if (rng() < 0.25 && i < 4) return;
            events.push({ inst: i >= 4 ? 'snare' : 'rim', beat: start + swingBeat(t) + human(), vel: 0.45 + i * 0.08 });
          });
        }
        if (density >= 4) {
          for (let h = 0.25; h < bar; h += 0.5) events.push({ inst: 'shaker', beat: start + swingBeat(h) + human(), vel: 0.5 + rng() * 0.3 });
        }
      }
    }
    // bass: root on the one, a push into beat 3, approach note into the next chord
    for (let c = 0; c < chords.length; c++) {
      const chord = chords[c];
      const next = chords[(c + 1) % chords.length];
      const root = 36 + chord.rootPc + (chord.rootPc < 5 ? 12 : 0);
      const fifth = root + 7 > 52 ? root - 5 : root + 7;
      const start = c * per;
      if (start < dropBars * bar) continue;
      events.push({ inst: 'bass', beat: start, dur: 1.4, midi: root, vel: 1 });
      events.push({ inst: 'bass', beat: start + swingBeat(1.75), dur: 0.6, midi: root, vel: 0.7 });
      events.push({ inst: 'bass', beat: start + 2.5 + human(), dur: 1.0, midi: hookRng() < 0.5 ? fifth : root + 12, vel: 0.75 });
      if (per >= 8) {
        events.push({ inst: 'bass', beat: start + bar, dur: 1.4, midi: root, vel: 0.9 });
        events.push({ inst: 'bass', beat: start + bar + 2.5, dur: 0.6, midi: fifth, vel: 0.7 });
        const nextRoot = 36 + next.rootPc + (next.rootPc < 5 ? 12 : 0);
        const approach = nextRoot + (nextRoot > root ? -1 : 2);
        events.push({ inst: 'bass', beat: start + bar + swingBeat(3.5), dur: 0.45, midi: approach, vel: 0.65 });
      }
    }
  }
  // soft keys: a 2-bar comp rhythm fixed by the room seed, so it repeats
  if (density >= 2) {
    const rhythms = [
      [[0.5, 0.4], [2.5, 0.5], [3.75, 0.3]],
      [[0, 0.9], [1.5, 0.4], [3.5, 0.4]],
      [[0.75, 0.4], [2, 0.7], [3.5, 0.3]],
    ];
    const rhythm = rhythms[Math.floor(hookRng() * rhythms.length)];
    for (let c = 0; c < chords.length; c++) {
      const chord = chords[c];
      for (let half = 0; half < per / bar; half++) {
        for (const [t, d] of rhythm) {
          if (density === 2 && half === 1 && t > 2) continue;
          const at = c * per + half * bar + swingBeat(t);
          const top = chord.voicing.slice(-3).map((m) => m + 12);
          events.push({ inst: 'keys', beat: at + human(), dur: d, midis: top, vel: 0.55 + rng() * 0.2 });
        }
      }
    }
  }
  events.sort((a, b) => a.beat - b.beat);
  return { events, chords, totalBeats: total, dropBars };
}

// ---------- synth voices ----------

function noise(rng) {
  return rng() * 2 - 1;
}

function makeRng(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a ^= a << 13; a >>>= 0;
    a ^= a >> 17;
    a ^= a << 5; a >>>= 0;
    return a / 4294967296;
  };
}

function midiHz(m) {
  return 440 * 2 ** ((m - 69) / 12);
}

export function renderKick(sampleRate, vel = 1) {
  const n = Math.round(0.42 * sampleRate);
  const out = new Float32Array(n);
  let phase = 0;
  const rng = makeRng(11);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const f = 48 + 92 * Math.exp(-t / 0.035);
    phase += (2 * Math.PI * f) / sampleRate;
    const body = Math.sin(phase) * Math.exp(-t / 0.2);
    const click = noise(rng) * Math.exp(-t / 0.0025) * 0.35;
    const knock = Math.sin(phase * 2.1) * Math.exp(-t / 0.03) * 0.25;
    out[i] = Math.tanh((body + knock + click) * 1.6) * vel;
  }
  return applyBiquad(out, biquad('lp', 4200, sampleRate, 0.7));
}

export function renderSnare(sampleRate, vel = 1, kind = 'snare') {
  const n = Math.round((kind === 'rim' ? 0.12 : 0.3) * sampleRate);
  const rng = makeRng(kind === 'rim' ? 23 : 17);
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) raw[i] = noise(rng);
  let nz = applyBiquad(raw, biquad('bp', kind === 'rim' ? 2600 : 1900, sampleRate, kind === 'rim' ? 2.2 : 0.8));
  nz = applyBiquad(nz, biquad('lp', 7000, sampleRate, 0.7));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    if (kind === 'rim') {
      out[i] = (Math.sin(2 * Math.PI * 820 * t) * 0.6 * Math.exp(-t / 0.012) + nz[i] * 1.6 * Math.exp(-t / 0.02)) * vel;
    } else {
      const tone = (Math.sin(2 * Math.PI * 185 * t) + 0.5 * Math.sin(2 * Math.PI * 330 * t)) * Math.exp(-t / 0.05);
      out[i] = Math.tanh((tone * 0.9 + nz[i] * 2.4 * Math.exp(-t / 0.085)) * 1.2) * vel;
    }
  }
  return out;
}

export function renderHat(sampleRate, vel = 1, open = false, shaker = false) {
  const n = Math.round((open ? 0.42 : shaker ? 0.09 : 0.07) * sampleRate);
  const rng = makeRng(open ? 31 : shaker ? 41 : 29);
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) raw[i] = noise(rng);
  let x = applyBiquad(raw, biquad('hp', shaker ? 4500 : 6800, sampleRate, 0.7));
  x = applyBiquad(x, biquad('lp', 10500, sampleRate, 0.7));
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const env = shaker ? Math.sin(Math.PI * Math.min(1, t / 0.09)) : Math.exp(-t / (open ? 0.16 : 0.018));
    x[i] *= env * vel * 1.6;
  }
  return x;
}

export function renderBass(sampleRate, midi, seconds, vel = 1) {
  const n = Math.round((seconds + 0.12) * sampleRate);
  const out = new Float32Array(n);
  const f = midiHz(midi);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    ph += (2 * Math.PI * f) / sampleRate;
    const env = Math.min(1, t / 0.006) * Math.exp(-t / 0.9) * (t > seconds ? Math.exp(-(t - seconds) / 0.04) : 1);
    const tone = Math.sin(ph) + 0.28 * Math.sin(2 * ph) + 0.08 * Math.sin(3 * ph);
    out[i] = Math.tanh(tone * 1.3) * env * vel;
  }
  return applyBiquad(out, biquad('lp', 700, sampleRate, 0.8));
}

// Warm detuned pad, tape wobble, slow attack. seed changes the detune so
// two renders can be panned for width.
export function renderPad(sampleRate, midis, seconds, vel = 1, seed = 1) {
  const n = Math.round((seconds + 0.9) * sampleRate);
  const out = new Float32Array(n);
  const rng = makeRng(seed * 97 + 5);
  for (const m of midis) {
    for (let v = 0; v < 3; v++) {
      const det = (v - 1) * (6 + rng() * 4);
      const f = midiHz(m + det / 100);
      let ph = rng();
      const wobRate = 0.35 + rng() * 0.3;
      for (let i = 0; i < n; i++) {
        const t = i / sampleRate;
        const wob = 1 + 0.0028 * Math.sin(2 * Math.PI * wobRate * t + v);
        ph += (f * wob) / sampleRate;
        ph -= Math.floor(ph);
        // soft saw-triangle blend
        const saw = 2 * ph - 1;
        const tri = 1 - 4 * Math.abs(ph - 0.5);
        out[i] += (saw * 0.45 + tri * 0.55) / (midis.length * 3);
      }
    }
  }
  let x = applyBiquad(out, biquad('lp', 1500, sampleRate, 0.6));
  x = applyBiquad(x, biquad('lp', 2600, sampleRate, 0.6));
  x = applyBiquad(x, biquad('hp', 110, sampleRate, 0.7));
  const att = 0.35 * sampleRate;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    let g = i < att ? (1 - Math.cos((Math.PI * i) / att)) / 2 : 1;
    if (t > seconds) g *= Math.exp(-(t - seconds) / 0.35);
    x[i] *= g * vel * 2.2;
  }
  return x;
}

// Soft FM electric piano: sine carrier, decaying 1:1 modulator, short tine.
export function renderKeys(sampleRate, midis, seconds, vel = 1) {
  const n = Math.round((seconds + 0.6) * sampleRate);
  const out = new Float32Array(n);
  for (const m of midis) {
    const f = midiHz(m);
    let pc = 0;
    let pm = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sampleRate;
      pm += (2 * Math.PI * f) / sampleRate;
      const index = 1.5 * Math.exp(-t / 0.25) * vel + 0.15;
      pc += (2 * Math.PI * f) / sampleRate;
      const tine = Math.sin(pm * 13.8) * 0.08 * Math.exp(-t / 0.03);
      const env = Math.min(1, t / 0.003) * Math.exp(-t / 1.1) * (t > seconds ? Math.exp(-(t - seconds) / 0.12) : 1);
      out[i] += (Math.sin(pc + index * Math.sin(pm)) + tine) * env / midis.length;
    }
  }
  return applyBiquad(out, biquad('lp', 3800, sampleRate, 0.7));
}

// Cache key for an event's rendered body: drums are one sample each; pitched
// parts depend on notes, length and tempo. Level and pan are applied at play.
export function bandBodyKey(event, beatSec) {
  return event.inst === 'kick' || event.inst === 'snare' || event.inst === 'rim' || event.inst === 'hat' || event.inst === 'ohat' || event.inst === 'shaker'
    ? `${event.inst}`
    : `${event.inst}:${event.midi ?? (event.midis || []).join(',')}:${(event.dur || 0).toFixed(3)}:${beatSec.toFixed(4)}`;
}

export function bandEventMix(event) {
  return { gain: (BAND_LEVEL[event.inst] ?? 0.2) * (event.vel ?? 1), pan: BAND_PAN[event.inst] ?? 0 };
}

export function renderBandEvent(event, sampleRate, beatSec, cache) {
  const key = bandBodyKey(event, beatSec);
  let body = cache?.get(key);
  if (!body) {
    switch (event.inst) {
      case 'kick': body = renderKick(sampleRate, 1); break;
      case 'snare': body = renderSnare(sampleRate, 1, 'snare'); break;
      case 'rim': body = renderSnare(sampleRate, 1, 'rim'); break;
      case 'hat': body = renderHat(sampleRate, 1, false); break;
      case 'ohat': body = renderHat(sampleRate, 1, true); break;
      case 'shaker': body = renderHat(sampleRate, 1, false, true); break;
      case 'bass': body = renderBass(sampleRate, event.midi, (event.dur || 1) * beatSec, 1); break;
      case 'pad': body = renderPad(sampleRate, event.midis || [], (event.dur || 8) * beatSec, 1, 1); break;
      case 'keys': body = renderKeys(sampleRate, event.midis || [], (event.dur || 0.5) * beatSec, 1); break;
      default: return null;
    }
    cache?.set(key, body);
  }
  const mix = bandEventMix(event);
  return { samples: body, gain: mix.gain, pan: mix.pan };
}

// Offline render of one phrase: stereo, with a kick-keyed duck on pads and
// keys, gentle tape saturation and a little hiss. Used by the bounce; the
// page schedules the same events one by one.
export function renderBandPhrase(state, sampleRate, options = {}) {
  const beatSec = 60 / (state.bpm || 84);
  const plan = options.plan || planBandPhrase(state);
  const length = Math.round((plan.totalBeats * beatSec + (options.tail ?? 2)) * sampleRate);
  const L = new Float32Array(length);
  const R = new Float32Array(length);
  const padL = new Float32Array(length);
  const padR = new Float32Array(length);
  const cache = options.cache || new Map();
  const kicks = [];
  for (const ev of plan.events) {
    const at = Math.round(ev.beat * beatSec * sampleRate);
    if (ev.inst === 'pad') {
      for (const [seed, pan] of [[1, -0.55], [2, 0.55]]) {
        const body = renderPad(sampleRate, ev.midis, ev.dur * beatSec, 1, seed + (options.padSeed || 0));
        const g = BAND_LEVEL.pad * (ev.vel ?? 1);
        const gl = Math.cos(((pan + 1) * Math.PI) / 4) * g;
        const gr = Math.sin(((pan + 1) * Math.PI) / 4) * g;
        for (let i = 0; i < body.length && at + i < length; i++) {
          padL[at + i] += body[i] * gl;
          padR[at + i] += body[i] * gr;
        }
      }
      continue;
    }
    const r = renderBandEvent(ev, sampleRate, beatSec, cache);
    if (!r) continue;
    if (ev.inst === 'kick') kicks.push(at);
    const gl = Math.cos(((r.pan + 1) * Math.PI) / 4) * r.gain * Math.SQRT2;
    const gr = Math.sin(((r.pan + 1) * Math.PI) / 4) * r.gain * Math.SQRT2;
    const dst = ev.inst === 'keys' ? [padL, padR] : [L, R];
    for (let i = 0; i < r.samples.length && at + i < length; i++) {
      if (at + i < 0) continue;
      dst[0][at + i] += r.samples[i] * gl;
      dst[1][at + i] += r.samples[i] * gr;
    }
  }
  // kick duck on the pad/keys bus
  const duck = new Float32Array(length).fill(1);
  const depth = options.duckDepth ?? 0.3;
  for (const k of kicks) {
    for (let i = 0; i < 0.32 * sampleRate && k + i < length; i++) {
      const t = i / sampleRate;
      const g = 1 - depth * (t < 0.01 ? t / 0.01 : Math.exp(-(t - 0.01) / 0.12));
      if (k + i >= 0) duck[k + i] = Math.min(duck[k + i], g);
    }
  }
  const rng = makeRng(77 + (state.phraseIndex || 0));
  const hiss = options.hiss ?? 0.0025;
  for (let i = 0; i < length; i++) {
    const n = (rng() * 2 - 1) * hiss;
    L[i] = Math.tanh((L[i] + padL[i] * duck[i]) * 1.15) / 1.15 + n;
    R[i] = Math.tanh((R[i] + padR[i] * duck[i]) * 1.15) / 1.15 + n * 0.9;
  }
  return { left: applyBiquad(L, biquad('lp', 11000, sampleRate, 0.7)), right: applyBiquad(R, biquad('lp', 11000, sampleRate, 0.7)), plan, beatSec };
}
