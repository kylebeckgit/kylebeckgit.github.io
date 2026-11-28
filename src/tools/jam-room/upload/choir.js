// Voice treatment for the jam room preview: a dry call on first play,
// then a growing choir pitched to the room chord. Voice never goes
// through the modal resonator.

import { bedPartials, KEY_MIDI, noteName, scaleForMood } from '../../../../workers/jam-room/src/logic.js';
import { scaleToPeak } from '../../modal-preview/resonator.js';
import { createImpulse } from '../../modal-preview/stream.js';
import { analyzePitchYin, hzToMidi, shiftSamples } from './dsp.js';
import { resolvePlaybackRate } from './player.js';

export const CHOIR_MAX_VOICES = 12;
export const CHOIR_RANGE = { min: 43, max: 72 };
// Two calls per phrase, each on the downbeat of a 4-bar cell, so every call
// has room for its choir answer before the next one.
export const CALLS_PER_PHRASE = 2;
export const CALL_CELL_BEATS = 16;
export const CALL_PEAK = 0.22;
export const CHOIR_VOICE_PEAK = 0.12;
export const CHOIR_STACK_PEAK = 0.34;
export const DUCK_GAIN = 0.28;
// Duck depth for the band under a dry call when the full band (drums,
// bass, pads) is playing: about -6 dB, so the groove keeps moving.
export const CALL_DUCK_GAIN = 0.5;
export const DUCK_ATTACK = 0.08;
export const DUCK_RELEASE = 0.45;
export const SOFT_ATTACK_MS = 45;
export const DETUNE_CENTS = 7;
export const SPREAD_PAN = 0.72;

export function clipHasSpeech(clip, meta) {
  const source = clip && typeof clip === 'object' && !Array.isArray(clip) ? clip : {};
  const m = meta || source.meta || {};
  if ('speech' in source || 'hasSpeech' in source) {
    return Boolean(source.speech || source.hasSpeech);
  }
  return Boolean(m.speech || m.hasSpeech);
}

export function createDebutSet(ids) {
  return new Set(ids || []);
}

export function isClipDebut(debuted, clipId) {
  if (clipId == null || clipId === '') return false;
  return !debuted?.has?.(clipId);
}

export function recordClipDebut(debuted, clipId) {
  const set = debuted instanceof Set ? debuted : new Set(debuted || []);
  if (clipId != null && clipId !== '') set.add(clipId);
  return set;
}

export function voicePlayRole(clip, debuted) {
  if (!clipHasSpeech(clip)) return 'instrument';
  return isClipDebut(debuted, clip?.id) ? 'call' : 'choir';
}

export function chordToneIntervals(roomState = {}) {
  const bed = bedPartials(roomState.mood || 'calm').slice();
  const scale = scaleForMood(roomState.mood || 'calm');
  const third = scale.find((semi) => semi >= 3 && semi <= 4)
    ?? scale.find((semi) => semi >= 2 && semi <= 5)
    ?? 4;
  const tones = [];
  for (const semi of [...bed, third]) {
    const wrapped = ((semi % 12) + 12) % 12;
    if (!tones.includes(wrapped)) tones.push(wrapped);
  }
  if (!tones.length) tones.push(0, 7);
  tones.sort((a, b) => a - b);
  return tones;
}

function wrapToRange(midi, min = CHOIR_RANGE.min, max = CHOIR_RANGE.max) {
  let value = midi;
  while (value < min) value += 12;
  while (value > max) value -= 12;
  return value;
}

export function choirTargetMidi(slot, roomState = {}, recordedMidi) {
  const tones = chordToneIntervals(roomState);
  const root = KEY_MIDI[roomState.keyRoot] ?? 50;
  const interval = tones[((slot % tones.length) + tones.length) % tones.length];
  const octaveShift = Math.floor(Math.max(0, slot) / tones.length);
  const pc = ((root + interval) % 12 + 12) % 12;

  let midi;
  if (Number.isFinite(Number(recordedMidi))) {
    const recorded = Number(recordedMidi);
    let best = pc + 48;
    let bestDist = Infinity;
    for (let oct = 2; oct <= 6; oct++) {
      const cand = pc + oct * 12;
      if (cand < CHOIR_RANGE.min - 6 || cand > CHOIR_RANGE.max + 6) continue;
      const dist = Math.abs(cand - recorded);
      if (dist < bestDist) {
        best = cand;
        bestDist = dist;
      }
    }
    midi = best;
  } else {
    const bases = [0, 12, -12];
    midi = root + interval + (bases[octaveShift % bases.length] || 0);
  }

  if (octaveShift === 1 && midi + 12 <= CHOIR_RANGE.max) midi += 12;
  else if (octaveShift === 2 && midi - 12 >= CHOIR_RANGE.min) midi -= 12;
  else if (octaveShift >= 3 && midi + 12 <= CHOIR_RANGE.max) midi += 12;

  return wrapToRange(midi);
}

export function choirDetuneCents(clipId, slot = 0) {
  const text = String(clipId ?? '');
  let hash = 2166136261 + (slot * 16777619);
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const span = DETUNE_CENTS * 2 + 1;
  return (Math.abs(hash) % span) - DETUNE_CENTS;
}

export function choirPanForSlot(slot, count = 1) {
  const n = Math.max(1, count);
  if (n === 1) return 0;
  const i = ((slot % n) + n) % n;
  const t = n === 1 ? 0.5 : i / (n - 1);
  return (t * 2 - 1) * SPREAD_PAN;
}

export function choirMixGain(voiceCount) {
  const n = Math.max(1, voiceCount);
  // Incomplete 1/sqrt compensation so the stack still grows, but stays safe.
  return Math.min(1, 0.92 / n ** 0.38);
}

export function callSlotBeat(debutIndex, state = {}) {
  const phraseBeats = (state.beatsPerBar || 4) * (state.barsPerPhrase || 8) || 32;
  const beat = (Math.max(0, debutIndex) * CALL_CELL_BEATS) % phraseBeats;
  if (beat >= phraseBeats) return Math.max(0, phraseBeats - CALL_CELL_BEATS);
  return beat;
}

export function callSchedulePlan(clipId, state = {}, targetPhrase = 0, debutIndex = 0) {
  const phraseBeats = (state.beatsPerBar || 4) * (state.barsPerPhrase || 8) || 32;
  const beatInPhrase = callSlotBeat(debutIndex, state);
  const current = Number(state.phraseIndex) || 0;
  const phrase = Number(targetPhrase) || 0;
  return {
    key: `${phrase}:${beatInPhrase}:upload:${clipId}`,
    beat: beatInPhrase + (phrase - current) * phraseBeats,
    targetPhrase: phrase,
    beatInPhrase,
    clipId,
    role: 'call',
  };
}

export function duckEnvelope(start, duration, options = {}) {
  const attack = options.attack ?? DUCK_ATTACK;
  const release = options.release ?? DUCK_RELEASE;
  const floor = options.floor ?? DUCK_GAIN;
  const hold = Math.max(0.05, Number(duration) || 0);
  const t0 = start - attack;
  return {
    start: t0,
    points: [
      { at: t0, gain: 1 },
      { at: start, gain: floor },
      { at: start + hold, gain: floor },
      { at: start + hold + release, gain: 1 },
    ],
    attack,
    release,
    floor,
    hold,
    end: start + hold + release,
  };
}

export function applySoftAttack(samples, sampleRate, attackMs = SOFT_ATTACK_MS) {
  if (!samples?.length) return samples || new Float32Array(0);
  const out = new Float32Array(samples);
  const fade = Math.max(1, Math.floor((sampleRate * attackMs) / 1000));
  const n = Math.min(fade, out.length);
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const w = 0.5 - 0.5 * Math.cos(Math.PI * t);
    out[i] *= w;
  }
  return out;
}

function hann(i, n) {
  if (n <= 1) return 1;
  return 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
}

function localPeak(samples, center, radius) {
  let best = center;
  let bestAbs = -1;
  const start = Math.max(1, Math.floor(center - radius));
  const end = Math.min(samples.length - 2, Math.ceil(center + radius));
  for (let i = start; i <= end; i++) {
    const a = Math.abs(samples[i]);
    if (a > bestAbs) {
      bestAbs = a;
      best = i;
    }
  }
  return best;
}

function localPositivePeak(samples, center, radius) {
  let best = Math.round(center);
  let bestVal = -Infinity;
  const start = Math.max(1, Math.floor(center - radius));
  const end = Math.min(samples.length - 2, Math.ceil(center + radius));
  for (let i = start; i <= end; i++) {
    const v = samples[i];
    if (v > bestVal && v >= samples[i - 1] && v >= samples[i + 1]) {
      bestVal = v;
      best = i;
    }
  }
  if (bestVal === -Infinity) return localPeak(samples, center, radius);
  return best;
}

export function pitchMarks(samples, sampleRate, f0Hz) {
  const f0 = Number(f0Hz);
  if (!samples?.length || !(f0 > 0) || !(sampleRate > 0)) return [];
  const period = sampleRate / f0;
  if (!(period >= 8) || period > samples.length / 2) return [];
  const radius = Math.max(4, period * 0.25);
  const first = localPositivePeak(samples, period, period);
  const marks = [first];
  let t = first + period;
  while (t < samples.length - period * 0.5) {
    const mark = localPositivePeak(samples, t, radius);
    if (mark - marks[marks.length - 1] > period * 0.55) marks.push(mark);
    t = marks[marks.length - 1] + period;
  }
  return marks;
}

export function formantSafeShift(samples, sampleRate, rate, f0Hz) {
  const r = Number(rate);
  if (!samples?.length) return samples || new Float32Array(0);
  if (!Number.isFinite(r) || r <= 0 || Math.abs(r - 1) < 1e-3) return samples;

  const analysis = Number.isFinite(Number(f0Hz)) && Number(f0Hz) > 0
    ? { f0Hz: Number(f0Hz) }
    : analyzePitchYin(samples, sampleRate);
  const f0 = analysis.f0Hz;
  if (!(f0 > 0)) return shiftSamples(samples, r);

  const marks = pitchMarks(samples, sampleRate, f0);
  if (marks.length < 3) return shiftSamples(samples, r);

  const period = sampleRate / f0;
  const grain = Math.max(16, Math.floor(period * 2));
  const half = Math.floor(grain / 2);
  const outPeriod = period / r;
  const out = new Float32Array(samples.length);

  const window = new Float32Array(grain);
  for (let i = 0; i < grain; i++) window[i] = hann(i, grain);

  let syn = marks[0];
  let markIndex = 0;
  while (syn < samples.length) {
    while (markIndex + 1 < marks.length && Math.abs(marks[markIndex + 1] - syn) < Math.abs(marks[markIndex] - syn)) {
      markIndex += 1;
    }
    const src = marks[markIndex];
    const start = Math.floor(syn) - half;
    const srcStart = src - half;
    for (let i = 0; i < grain; i++) {
      const dst = start + i;
      const srcI = srcStart + i;
      if (dst < 0 || dst >= out.length) continue;
      const s = srcI < 0 || srcI >= samples.length ? 0 : samples[srcI];
      out[dst] += s * window[i];
    }
    syn += outPeriod;
  }

  // Normalize overlap gain toward the source peak so the shift stays even.
  let srcPeak = 0;
  let outPeak = 0;
  for (let i = 0; i < samples.length; i++) {
    srcPeak = Math.max(srcPeak, Math.abs(samples[i]));
    outPeak = Math.max(outPeak, Math.abs(out[i]));
  }
  if (outPeak > 1e-6 && srcPeak > 1e-6) {
    const g = srcPeak / outPeak;
    for (let i = 0; i < out.length; i++) out[i] *= g;
  }
  const expected = f0 * r;
  const measured = estimatePeriodHz(out, sampleRate, expected);
  if (measured && Math.abs(measured - expected) / expected > 0.08) {
    return shiftSamples(samples, r);
  }
  return out;
}

function estimatePeriodHz(samples, sampleRate, aroundHz) {
  if (!(aroundHz > 0)) return 0;
  const center = sampleRate / aroundHz;
  const minP = Math.max(8, Math.floor(center * 0.5));
  const maxP = Math.min(Math.floor(samples.length / 3), Math.ceil(center * 1.5));
  let best = 0;
  let bestCorr = -Infinity;
  for (let p = minP; p <= maxP; p++) {
    let sum = 0;
    const last = Math.min(samples.length - p, Math.floor(sampleRate * 0.25));
    for (let i = 0; i < last; i++) sum += samples[i] * samples[i + p];
    if (sum > bestCorr) {
      bestCorr = sum;
      best = p;
    }
  }
  return best ? sampleRate / best : 0;
}

export function recordedMidiFromMeta(meta, samples, sampleRate) {
  if (Number.isFinite(Number(meta?.recordedMidi))) return Number(meta.recordedMidi);
  if (Number.isFinite(Number(meta?.f0Hz)) && Number(meta.f0Hz) > 0) return hzToMidi(Number(meta.f0Hz));
  if (samples && sampleRate) {
    const pitch = analyzePitchYin(samples, sampleRate);
    if (pitch.pitched && pitch.f0Hz) return hzToMidi(pitch.f0Hz);
  }
  return 50;
}

export function renderDryCall(samples, sampleRate, meta, roomState, options = {}) {
  const play = resolvePlaybackRate(meta, roomState, options.degree || 0);
  const f0 = Number(meta?.f0Hz) || (Number.isFinite(Number(meta?.recordedMidi))
    ? 440 * 2 ** ((Number(meta.recordedMidi) - 69) / 12)
    : 0);
  const tuned = formantSafeShift(samples, sampleRate, play.rate, f0);
  const peak = options.peak ?? CALL_PEAK;
  return {
    samples: scaleToPeak(tuned, peak),
    midi: play.midi,
    note: noteName(play.midi),
    rate: play.rate,
    role: 'call',
    pan: 0,
    detuneCents: 0,
    mix: 0,
  };
}

export function renderChoirVoice(samples, sampleRate, meta, roomState, options = {}) {
  const slot = Math.max(0, options.slot || 0);
  const recorded = recordedMidiFromMeta(meta, samples, sampleRate);
  const target = options.midi ?? choirTargetMidi(slot, roomState, recorded);
  const detune = options.detuneCents ?? choirDetuneCents(options.clipId ?? slot, slot);
  const targetHz = 440 * 2 ** ((target + detune / 100 - 69) / 12);
  const sourceHz = 440 * 2 ** ((recorded - 69) / 12);
  const rate = sourceHz > 0 ? targetHz / sourceHz : 1;
  const f0 = Number(meta?.f0Hz) || sourceHz;
  const shifted = formantSafeShift(samples, sampleRate, rate, f0);
  const faded = applySoftAttack(shifted, sampleRate, options.attackMs ?? SOFT_ATTACK_MS);
  const peak = options.peak ?? CHOIR_VOICE_PEAK;
  return {
    samples: scaleToPeak(faded, peak),
    midi: target,
    note: noteName(target),
    rate,
    role: 'choir',
    pan: options.pan ?? choirPanForSlot(slot, options.count || CHOIR_MAX_VOICES),
    detuneCents: detune,
    mix: 0,
  };
}

function convolve(input, ir, gain = 1) {
  const out = new Float32Array(input.length);
  // Direct (non-FFT) convolution is too slow for long files; use a sparse
  // FIR of decaying taps, plus a short true head, for a shared hall.
  const head = Math.min(512, ir.length);
  for (let i = 0; i < input.length; i++) {
    let sum = 0;
    const max = Math.min(head, i + 1, ir.length);
    for (let k = 0; k < max; k++) sum += input[i - k] * ir[k];
    out[i] = sum * gain;
  }
  // Add a few longer taps from the impulse for tail.
  const taps = [0.03, 0.055, 0.08, 0.11, 0.16, 0.22, 0.3].map((sec, i) => {
    const at = Math.min(ir.length - 1, Math.floor(sec * (ir.length / 1.6)));
    return { at: Math.max(head, at), g: ir[Math.max(head, at)] * (0.7 - i * 0.08) };
  });
  for (const tap of taps) {
    if (!(tap.at > 0)) continue;
    for (let i = tap.at; i < input.length; i++) {
      out[i] += input[i - tap.at] * tap.g * gain;
    }
  }
  return out;
}

export function mixChoirStack(voices, sampleRate, options = {}) {
  const list = (voices || []).filter((v) => v?.samples?.length);
  const length = list.reduce((max, v) => Math.max(max, v.samples.length), 0);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const gain = options.gain ?? choirMixGain(list.length || 1);
  for (let v = 0; v < list.length; v++) {
    const pan = Math.max(-1, Math.min(1, Number(list[v].pan) || 0));
    const leftG = Math.min(1, Math.cos((pan + 1) * Math.PI / 4)) * gain;
    const rightG = Math.min(1, Math.sin((pan + 1) * Math.PI / 4)) * gain;
    const samples = list[v].samples;
    for (let i = 0; i < samples.length; i++) {
      left[i] += samples[i] * leftG;
      right[i] += samples[i] * rightG;
    }
  }

  const wet = options.wet ?? 0.28;
  if (wet > 0 && length > 0) {
    const ir = options.impulse || createImpulse(sampleRate, 1.6, () => 0.5);
    const wetL = convolve(left, ir, 0.9);
    const wetR = convolve(right, ir, 0.9);
    const dry = 1 - wet;
    for (let i = 0; i < length; i++) {
      left[i] = left[i] * dry + wetL[i] * wet;
      right[i] = right[i] * dry + wetR[i] * wet;
    }
  }

  let peak = 0;
  for (let i = 0; i < length; i++) {
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  const cap = options.peak ?? CHOIR_STACK_PEAK;
  if (peak > cap && peak > 0) {
    const g = cap / peak;
    for (let i = 0; i < length; i++) {
      left[i] *= g;
      right[i] *= g;
    }
  }
  return { left, right, voiceCount: list.length, gain, peak: Math.min(peak, cap) };
}

export function renderVoiceClip(samples, sampleRate, meta, roomState, options = {}) {
  const role = options.role || 'choir';
  if (role === 'call') return renderDryCall(samples, sampleRate, meta, roomState, options);
  return renderChoirVoice(samples, sampleRate, meta, roomState, options);
}
