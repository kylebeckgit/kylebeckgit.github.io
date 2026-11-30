// Pitch-synchronous voice rendering for the jam-room choir: time-varying
// TD-PSOLA retuning (formants stay put), note snapping for the dry call,
// sustained "frozen vowel" choir notes, and a small ensemble per voice.
// All amounts are starting points tuned by ear on the test samples.

import { applyBiquad, biquad, bandLimit, hzToMidiFloat, segmentNotes, stableRegion, trackPitch } from './track.js';

const UNVOICED_MS = 5;

export function seededRng(seed) {
  let a = (Number(seed) >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(text) {
  let h = 2166136261;
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function trackIndex(track, sample) {
  const i = Math.round((sample - track.frame / 2) / track.hop);
  return Math.max(0, Math.min(track.count - 1, i));
}

export function f0AtSample(track, sample) {
  if (!track?.count) return 0;
  const pos = (sample - track.frame / 2) / track.hop;
  const i = Math.floor(pos);
  if (i < 0) return track.voiced[0] ? track.f0[0] : 0;
  if (i >= track.count - 1) return track.voiced[track.count - 1] ? track.f0[track.count - 1] : 0;
  const a = track.voiced[i] ? track.f0[i] : 0;
  const b = track.voiced[i + 1] ? track.f0[i + 1] : 0;
  if (a && b) {
    const t = pos - i;
    return 2 ** (Math.log2(a) * (1 - t) + Math.log2(b) * t);
  }
  return a || b;
}

// Smoothed (about 120 ms) log-pitch contour, for separating vibrato and
// jitter from the underlying note.
export function smoothContour(track, seconds = 0.12) {
  const radius = Math.max(1, Math.round((seconds * track.sampleRate) / track.hop / 2));
  const out = new Float32Array(track.count);
  for (let i = 0; i < track.count; i++) {
    if (!track.voiced[i]) continue;
    let sum = 0;
    let n = 0;
    for (let j = Math.max(0, i - radius); j <= Math.min(track.count - 1, i + radius); j++) {
      if (!track.voiced[j]) continue;
      sum += Math.log2(track.f0[j]);
      n++;
    }
    out[i] = n ? 2 ** (sum / n) : track.f0[i];
  }
  return out;
}

// Analysis marks: pitch-synchronous in voiced regions, fixed 5 ms steps
// elsewhere. Each mark carries its period in samples and a voiced flag.
export function analysisMarks(samples, sampleRate, track) {
  const marks = [];
  const lp = bandLimit(samples, sampleRate, 60, 1500);
  const step = Math.max(16, Math.round((UNVOICED_MS / 1000) * sampleRate));
  let t = 0;
  while (t < samples.length) {
    const f0 = f0AtSample(track, t);
    if (f0 > 0) {
      const period = sampleRate / f0;
      const prev = marks[marks.length - 1];
      let best = Math.round(t);
      if (prev && prev.voiced) {
        // align to the previous period by cross-correlation so every grain
        // starts at the same phase of the waveform (no clicks on reuse)
        const half = Math.floor(period / 2);
        const radius = Math.max(2, Math.floor(period * 0.2));
        let bestCorr = -Infinity;
        const centre = Math.round(prev.at + period);
        for (let c = centre - radius; c <= centre + radius; c++) {
          let num = 0, ea = 0, eb = 0;
          for (let i = -half; i < half; i += 2) {
            const a = lp[prev.at + i] ?? 0;
            const b = lp[c + i] ?? 0;
            num += a * b; ea += a * a; eb += b * b;
          }
          const corr = num / Math.sqrt(ea * eb + 1e-12);
          if (corr > bestCorr) { bestCorr = corr; best = c; }
        }
      } else {
        const radius = Math.max(2, Math.floor(period * 0.5));
        let bestVal = -Infinity;
        for (let i = Math.max(0, Math.round(t)); i <= Math.min(samples.length - 1, Math.round(t + radius * 2)); i++) {
          if (lp[i] > bestVal) { bestVal = lp[i]; best = i; }
        }
      }
      marks.push({ at: best, period, voiced: true });
      t = best + period;
    } else {
      marks.push({ at: Math.round(t), period: step, voiced: false });
      t += step;
    }
  }
  // per-mark level (RMS over one period) for level-smoothed sustains
  for (const m of marks) {
    const half = Math.floor(m.period / 2);
    let e = 0, n = 0;
    for (let i = m.at - half; i < m.at + half; i++) {
      if (i < 0 || i >= samples.length) continue;
      e += samples[i] * samples[i]; n++;
    }
    m.rms = Math.sqrt(e / Math.max(1, n));
  }
  return marks;
}

function nearestMark(marks, at) {
  let lo = 0;
  let hi = marks.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (marks[mid].at <= at) lo = mid; else hi = mid;
  }
  return Math.abs(marks[lo].at - at) <= Math.abs(marks[hi].at - at) ? lo : hi;
}

// Core synthesis. timeMap(tOut) -> source sample position; pitchAt(srcIndex,
// tOut) -> output/source frequency ratio for voiced marks. jitter picks a
// neighbouring mark at random during sustains so loops do not buzz.
export function psola(samples, marks, length, { timeMap, ratioAt, jitter, rng, levelTo } = {}) {
  const out = new Float32Array(length);
  if (!marks.length || !length) return out;
  const map = timeMap || ((t) => t);
  const rand = rng || Math.random;
  let tOut = 0;
  let guard = 0;
  while (tOut < length && guard++ < length) {
    const src = map(tOut);
    let idx = nearestMark(marks, src);
    const j = jitter ? jitter(tOut) : 0;
    if (j > 0 && marks[idx].voiced) {
      const k = idx + Math.round((rand() * 2 - 1) * j);
      if (k >= 0 && k < marks.length && marks[k].voiced) idx = k;
    }
    const mark = marks[idx];
    const P = Math.max(8, mark.period);
    const ratio = mark.voiced ? Math.max(0.25, Math.min(4, (ratioAt ? ratioAt(idx, tOut) : 1))) : 1;
    const stepOut = mark.voiced ? P / ratio : P;
    const half = Math.floor(P);
    let gain = Math.min(1.5, stepOut / P);
    const lv = levelTo && mark.voiced && mark.rms > 1e-6 ? levelTo(tOut) : null;
    if (lv) gain *= Math.max(0.5, Math.min(2, lv / mark.rms));
    const centreOut = Math.round(tOut);
    for (let i = -half; i <= half; i++) {
      const s = mark.at + i;
      const d = centreOut + i;
      if (s < 0 || s >= samples.length || d < 0 || d >= length) continue;
      const w = 0.5 + 0.5 * Math.cos((Math.PI * i) / (half + 1));
      out[d] += samples[s] * w * gain;
    }
    tOut += Math.max(4, stepOut);
  }
  return out;
}

export function choirSuitability(prepared) {
  const { track, stable } = prepared;
  if (!stable) return { ok: false, reason: 'no stable voiced region', score: 0 };
  let conf = 0;
  let n = 0;
  for (let i = stable.from; i < stable.to; i++) { conf += track.conf[i]; n++; }
  conf = n ? conf / n : 0;
  const seconds = stable.end - stable.start;
  const score = Math.min(1, seconds / 0.2) * Math.max(0, (conf - 0.6) / 0.35);
  const jumps = octaveJumpFraction(prepared.notes);
  const jumpy = jumps >= JUMPY_NOTE_FRACTION;
  const ok = seconds >= 0.09 && conf >= 0.78 && !jumpy;
  let reason = null;
  if (!ok) reason = seconds < 0.09 ? 'stable region too short' : jumpy ? 'pitch jumps by octaves (several voices, or an unreliable track)' : 'too noisy or polyphonic';
  return { ok, score: jumpy ? 0 : score, conf, seconds, jumps, reason };
}

// A take whose note-to-note moves are mostly over an octave is several
// voices at once (the archival whistling trio) or a track flipping between
// octaves. Sustaining a choir from its short stable region comes out jumpy,
// so such voices answer with grid chops; their calls are still snapped.
export const JUMPY_NOTE_FRACTION = 0.4;
export const JUMPY_MIN_NOTES = 5;

export function octaveJumpFraction(notes = []) {
  if (!Array.isArray(notes) || notes.length < JUMPY_MIN_NOTES) return 0;
  let big = 0;
  for (let i = 1; i < notes.length; i++) if (Math.abs(notes[i].midi - notes[i - 1].midi) > 12) big++;
  return big / (notes.length - 1);
}

export function prepareVoice(samples, sampleRate, options = {}) {
  const track = options.track || trackPitch(samples, sampleRate);
  const marks = analysisMarks(samples, sampleRate, track);
  const smooth = smoothContour(track);
  const notes = segmentNotes(track);
  const stable = stableRegion(track) || null;
  return { samples, sampleRate, track, marks, smooth, notes, stable };
}

function midiToHz(m) {
  return 440 * 2 ** ((m - 69) / 12);
}

// Dry call: keep the performance, centre each sung or spoken note on the
// nearest allowed pitch class. strength 0..1 (1 = notes centred fully),
// keep = fraction of in-note movement (vibrato, glides) that survives.
export function snapCall(prepared, allowedPcs, options = {}) {
  const { samples, sampleRate, track, marks, smooth, notes } = prepared;
  const strength = options.strength ?? 0.85;
  const keep = options.keep ?? 0.8;
  const shift = options.transpose ?? 0;
  const pcs = allowedPcs && allowedPcs.length ? allowedPcs : [0, 2, 4, 5, 7, 9, 11];
  const noteTargets = notes.map((n) => {
    const m = n.midi + shift;
    let best = Math.round(m);
    let dist = Infinity;
    for (let c = Math.floor(m) - 2; c <= Math.ceil(m) + 2; c++) {
      if (!pcs.includes(((c % 12) + 12) % 12)) continue;
      const dd = Math.abs(c - m);
      if (dd < dist) { dist = dd; best = c; }
    }
    return { ...n, target: best };
  });
  const xfade = Math.max(1, Math.round((0.03 * sampleRate) / track.hop));
  const correction = new Float32Array(track.count);
  for (let i = 0; i < track.count; i++) {
    if (!track.voiced[i]) continue;
    let target = null;
    let near = Infinity;
    for (const n of noteTargets) {
      const d = i < n.from ? n.from - i : i >= n.to ? i - n.to + 1 : 0;
      if (d < near) { near = d; target = n; }
    }
    const f = track.f0[i];
    const centre = smooth[i] || f;
    const base = hzToMidiFloat(centre);
    const goal = target && near <= xfade * 4 ? target.target : Math.round(base + shift);
    // move the smoothed centre toward the goal, keep part of the detail
    const centreShift = (goal - (base + shift)) * strength + shift;
    const detail = hzToMidiFloat(f) - base;
    correction[i] = centreShift + detail * (keep - 1);
  }
  const ratioAt = (idx) => {
    const ti = trackIndex(track, marks[idx].at);
    return 2 ** (correction[ti] / 12);
  };
  const body = psola(samples, marks, samples.length, { ratioAt });
  return { samples: body, notes: noteTargets };
}

// Sustained choir note at a fixed target MIDI note. Uses the most stable
// voiced region, wandering through its periods so the hold does not loop
// audibly. keep = fraction of the original pitch detail (natural jitter).
export function sustainedNote(prepared, targetMidi, seconds, options = {}) {
  const { samples, sampleRate, track, marks, smooth, stable } = prepared;
  const length = Math.max(1, Math.round(seconds * sampleRate));
  const rng = seededRng(options.seed ?? 1);
  const keep = options.keep ?? 0.2;
  const detune = (options.detuneCents ?? 0) / 100;
  const vibRate = options.vibratoHz ?? (4.8 + rng() * 0.9);
  const vibDepth = (options.vibratoCents ?? 14) / 100;
  const vibDelay = options.vibratoDelay ?? 0.35;
  const region = stable || options.region;
  if (!region) return null;
  const a = Math.round(region.start * sampleRate);
  const b = Math.max(a + 1, Math.round(region.end * sampleRate));
  const span = b - a;
  const attackSrc = options.keepOnset ? Math.min(a, Math.round(0.25 * sampleRate)) : 0;
  const onsetFrom = a - attackSrc;
  const speed = options.wanderSpeed ?? 0.6;
  // smooth random-walk pointer through the stable region, precomputed at
  // 10 ms steps (no fixed loop period, so no audible cycle)
  const stepS = Math.round(0.01 * sampleRate);
  const steps = Math.ceil(length / stepS) + 2;
  const path = new Float64Array(steps);
  let pos = a + span * rng();
  let vel = (rng() < 0.5 ? -1 : 1) * speed;
  for (let k = 0; k < steps; k++) {
    path[k] = pos;
    vel += (rng() * 2 - 1) * 0.25 * speed;
    vel = Math.max(-speed, Math.min(speed, vel));
    if (Math.abs(vel) < 0.2 * speed) vel = Math.sign(vel || 1) * 0.2 * speed;
    pos += vel * stepS;
    if (pos < a) { pos = a + (a - pos); vel = Math.abs(vel); }
    if (pos > b) { pos = b - (pos - b); vel = -Math.abs(vel); }
    pos = Math.max(a, Math.min(b, pos));
  }
  const timeMap = (t) => {
    if (t < attackSrc) return onsetFrom + t;
    const u = (t - attackSrc) / stepS;
    const k = Math.min(steps - 2, Math.floor(u));
    const f = u - k;
    return path[k] * (1 - f) + path[k + 1] * f;
  };
  let regionRms = 0;
  let regionN = 0;
  for (const m of marks) {
    if (m.voiced && m.at >= a && m.at <= b) { regionRms += m.rms; regionN++; }
  }
  regionRms = regionN ? regionRms / regionN : 0;
  const levelTo = regionRms > 0 ? (t) => (t < attackSrc ? Infinity : regionRms) : null;
  const jitter = (t) => (t < attackSrc ? 0 : (options.jitter ?? 1));
  const ratioAt = (idx, tOut) => {
    const ti = trackIndex(track, marks[idx].at);
    const f = track.voiced[ti] ? track.f0[ti] : midiToHz(region.midi);
    const centre = smooth[ti] || f;
    const tSec = tOut / sampleRate;
    const vibAmt = Math.min(1, Math.max(0, (tSec - vibDelay) / 0.6));
    const vib = Math.sin(2 * Math.PI * vibRate * tSec) * vibDepth * vibAmt;
    const goal = targetMidi + detune + vib + (hzToMidiFloat(f) - hzToMidiFloat(centre)) * keep;
    return 2 ** ((goal - hzToMidiFloat(f)) / 12);
  };
  const body = psola(samples, marks, length, { timeMap, ratioAt, jitter, rng, levelTo: levelTo && ((t) => { const v = levelTo(t); return Number.isFinite(v) ? v : null; }) });
  // envelope: soft attack (or onset kept), long release
  const att = Math.round((options.attack ?? (options.keepOnset ? 0.01 : 0.09)) * sampleRate);
  const rel = Math.round(Math.min(seconds * 0.45, options.release ?? 0.6) * sampleRate);
  for (let i = 0; i < length; i++) {
    let g = 1;
    if (i < att) g = 0.5 - 0.5 * Math.cos((Math.PI * i) / att);
    if (i > length - rel) g *= 0.5 + 0.5 * Math.cos((Math.PI * (i - (length - rel))) / rel);
    body[i] *= g;
  }
  return body;
}

export function voiceTone(samples, sampleRate, options = {}) {
  let x = applyBiquad(samples, biquad('hp', options.highPass ?? 130, sampleRate, 0.7));
  x = applyBiquad(x, biquad('lp', options.lowPass ?? 7200, sampleRate, 0.7));
  if (options.deEss !== false) x = applyBiquad(x, biquad('peak', 6500, sampleRate, 1.2, -5));
  if (options.warmth) x = applyBiquad(x, biquad('peak', 320, sampleRate, 0.8, options.warmth));
  return x;
}

export function rmsOf(samples) {
  let s = 0;
  for (let i = 0; i < samples.length; i++) s += samples[i] * samples[i];
  return Math.sqrt(s / Math.max(1, samples.length));
}

// A single choir part: two or three doubled takes of the same voice with
// small detune and timing offsets, which is what makes a section sound like
// several singers rather than one copied voice.
export function ensemblePart(prepared, targetMidi, seconds, options = {}) {
  const sampleRate = prepared.sampleRate;
  const takes = options.takes ?? 3;
  const length = Math.round(seconds * sampleRate) + Math.round(0.05 * sampleRate);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const rng = seededRng(options.seed ?? 3);
  const pan = options.pan ?? 0;
  for (let k = 0; k < takes; k++) {
    const detune = (options.detuneCents ?? 0) + (k === 0 ? 0 : (k % 2 ? 1 : -1) * (5 + rng() * 5));
    const delay = k === 0 ? 0 : Math.round((0.012 + rng() * 0.026) * sampleRate);
    const note = sustainedNote(prepared, targetMidi, seconds, {
      ...options,
      seed: (options.seed ?? 3) * 31 + k * 7919,
      detuneCents: detune,
      vibratoHz: 4.6 + rng() * 1.1,
      vibratoCents: (options.vibratoCents ?? 12) * (0.7 + rng() * 0.6),
    });
    if (!note) return null;
    const p = Math.max(-1, Math.min(1, pan + (k === 0 ? 0 : (k % 2 ? 0.18 : -0.18))));
    const gl = Math.cos(((p + 1) * Math.PI) / 4) * (k === 0 ? 1 : 0.72);
    const gr = Math.sin(((p + 1) * Math.PI) / 4) * (k === 0 ? 1 : 0.72);
    for (let i = 0; i < note.length && i + delay < length; i++) {
      left[i + delay] += note[i] * gl;
      right[i + delay] += note[i] * gr;
    }
  }
  return { left, right };
}
