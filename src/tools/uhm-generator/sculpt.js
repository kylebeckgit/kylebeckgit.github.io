// Harmonic Painter (32-partial Start A -> End B additive morph) and Animated Modifier Rack
// (Wavefold, Spectral tilt, Sub lock, Grit) emitting 100% valid native Hive 2 .uhm commands.
// Pure, deterministic, zero DOM.

import { encodeWavetableWav, frameSpectrum, fromSpectrum, resampleFrameLength } from './dsp.js';
import { encodeBitwigWt, framesToUhm, resampleFrameCount } from '../spline-studio/uhm-bridge.js';
import { encodeSurgeWavetableWav } from '../wavetable-shared/surge-wav.js';
import { zipFiles } from '../zebra-theme/zip.js';

export const PAINTER_HARMONICS = 32;
export const MAX_LINE = 760;

export const WAV_EXPORT_FORMATS = [
  { id: 'serum', label: 'Serum / Vital / Pigments (256f)', frames: 256, sampleSize: 2048, sampleRate: 44100, pcm16: false, clm: true, suffix: '-serum-vital-256f.wav', note: '256f × 2048, 44.1 kHz float32 + clm header' },
  { id: 'tonverk', label: 'Elektron Tonverk (64f)', frames: 64, sampleSize: 2048, sampleRate: 48000, pcm16: false, clm: false, suffix: '-tonverk-64f.wav', note: '64f × 2048, 48 kHz float32' },
  { id: 'zebra', label: 'Zebra 3 / Phase Plant (101f)', frames: 101, sampleSize: 2048, sampleRate: 48000, pcm16: false, clm: true, suffix: '-101f.wav', note: '101f × 2048, 48 kHz float32 + clm header' },
  { id: 'eurorack', label: 'Eurorack / WaveEdit (64×256)', frames: 64, sampleSize: 256, sampleRate: 44100, pcm16: true, clm: false, suffix: '-eurorack-64x256.wav', note: '64f × 256, 44.1 kHz 16-bit PCM' },
  { id: 'surge', label: 'Surge XT (native frames)', frames: 0, sampleSize: 0, sampleRate: 48000, pcm16: false, clm: false, srge: true, suffix: '-surge.wav', note: 'native frame count, 48 kHz float32 + srge chunk, Surge XT 1.4 or later' },
];

export function encodeWavForTarget(frames, targetId = 'serum') {
  const fmt = WAV_EXPORT_FORMATS.find((f) => f.id === targetId) || WAV_EXPORT_FORMATS[0];
  if (fmt.srge) {
    const encoded = encodeSurgeWavetableWav(frames, fmt.sampleRate);
    return { bytes: encoded.bytes, format: fmt, frameCount: encoded.frameCount, frameSize: encoded.frameSize };
  }
  let out = resampleFrameCount(frames, fmt.frames);
  if (out.length && out[0].length !== fmt.sampleSize) {
    out = out.map((fr) => resampleFrameLength(fr, fmt.sampleSize));
  }
  const bytes = encodeWavetableWav(out, fmt.sampleRate, {
    pcm16: fmt.pcm16,
    clmFrameSize: fmt.clm ? fmt.sampleSize : 0,
  });
  return { bytes, format: fmt };
}

export const HARMONIC_SCALES = [
  { id: 'all', name: 'All partials', keep: null },
  { id: 'octaves', name: 'Octaves', keep: new Set([1, 2, 4, 8, 16, 32]) },
  { id: 'fifths', name: 'Octaves + 5ths', keep: new Set([1, 2, 3, 4, 6, 8, 12, 16, 24, 32]) },
  { id: 'major', name: 'Major chord', keep: new Set([1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 16, 20, 24, 30, 32]) },
  { id: 'minor', name: 'Minor / 7th', keep: new Set([1, 2, 3, 4, 6, 8, 10, 12, 15, 19, 24, 30]) },
  { id: 'sus2', name: 'Sus2 / 9th', keep: new Set([1, 2, 3, 4, 6, 8, 9, 12, 16, 18, 24, 27, 32]) },
  { id: 'odd', name: 'Odd only (hollow)', keep: new Set([1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31]) },
  { id: 'even', name: 'Root + even', keep: new Set([1, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32]) },
  { id: 'primes', name: 'Prime bell', keep: new Set([1, 2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31]) },
];

export function applyHarmonicScale(bars, scaleId = 'all') {
  const out = Float32Array.from(bars || []);
  const def = HARMONIC_SCALES.find((s) => s.id === scaleId);
  if (!def || !def.keep) return out;
  let energy = 0;
  for (let i = 0; i < out.length; i += 1) {
    if (!def.keep.has(i + 1)) out[i] = 0;
    else energy += out[i];
  }
  if (energy < 0.01 && out.length) out[0] = 0.85;
  return out;
}

export const MODIFIER_CURVES = [
  { id: 'ramp', name: 'Ramp 0 → 1' },
  { id: 'bell', name: 'Bell peak (mid)' },
  { id: 'fade', name: 'Fade 1 → 0' },
  { id: 'hold', name: 'Constant (all)' },
];

export const MODIFIER_ORDERS = [
  { id: 'wave-spec-filt', name: 'Wave → Spectral → Filter', stages: ['wave', 'spec', 'filt'] },
  { id: 'spec-wave-filt', name: 'Spectral → Wave → Filter', stages: ['spec', 'wave', 'filt'] },
  { id: 'filt-wave-spec', name: 'Filter → Wave → Spectral', stages: ['filt', 'wave', 'spec'] },
  { id: 'wave-filt-spec', name: 'Wave → Filter → Spectral', stages: ['wave', 'filt', 'spec'] },
];

export const BODY_IMPRINTS = [
  { id: 'none', name: 'None (pure synth)' },
  // Mode peaks [harmonicCenter, weight, widthSq] derived from real modal body spectra
  { id: 'bronze-plate', name: 'Struck bronze plate', peaks: [[1, 0.55, 1.5], [3.2, 0.9, 2.2], [7.4, 1.15, 3.8], [13.8, 1.0, 6.5], [23.5, 0.75, 11]] },
  { id: 'marimba-wood', name: 'Hollow marimba wood', peaks: [[1, 1.1, 1.4], [4.0, 1.15, 2.0], [9.8, 0.65, 4.2], [18.5, 0.35, 8]] },
  { id: 'glass-bowl', name: 'Bowed glass bowl', peaks: [[1, 0.75, 1.2], [2.8, 0.95, 1.8], [6.2, 1.15, 2.8], [11.6, 1.0, 4.5], [19.4, 0.85, 8]] },
  { id: 'brass-pipe', name: 'Resonant brass pipe', peaks: [[1, 0.85, 1.8], [2.5, 1.05, 2.5], [5.2, 1.15, 3.5], [9.5, 0.85, 5.5], [15.5, 0.5, 9]] },
  { id: 'string-body', name: 'Acoustic string body', peaks: [[1, 0.9, 1.6], [2.2, 1.1, 2.2], [4.6, 0.95, 3.2], [8.8, 0.75, 5.0], [16.2, 0.45, 9]] },
];

export const MODIFIER_DEFAULTS = Object.freeze({
  fold: 0,      // 0..1 West Coast wavefold ramping across morph
  bend: 0,      // -1..1 asymmetric phase skew / PWM warp across morph
  sync: 0,      // 0..1 windowed hard-sync ratio sweep across morph
  pd: 0,        // 0..1 self-modulated sine phase distortion across morph
  disperse: 0,  // 0..1 nonlinear allpass phase dispersion (laser/liquid smear)
  comb: 0,      // -1..1 negative = sweeping vowel formant, positive = spectral comb phaser
  sparse: 0,    // 0..1 spectral expander/gate carving crystalline harmonic gaps
  shift: 0,     // -1..1 negative = sub-octave stretch, positive = metallic harmonic sideband shift
  filter: 0,    // -1..1 negative = sweeping resonant highpass, positive = sweeping resonant lowpass
  tilt: 0,      // -1..1 spectral brightness tilt across morph
  sub: 0,       // 0..1 fundamental sine lock
  grit: 0,      // 0..1 progressive bit/level crush across morph
  body: 'none', // physical modal resonance imprint
  curve: 'ramp', // morph curve: ramp | bell | fade | hold
  order: 'wave-spec-filt', // FX routing order
});

export const MODIFIER_CONTROLS = [
  { id: 'fold', name: 'Wavefold', min: 0, max: 1, step: 0.01 },
  { id: 'bend', name: 'Pulse bend', min: -1, max: 1, step: 0.02 },
  { id: 'sync', name: 'Hard sync', min: 0, max: 1, step: 0.01 },
  { id: 'pd', name: 'Phase warp', min: 0, max: 1, step: 0.01 },
  { id: 'disperse', name: 'Phase disperse', min: 0, max: 1, step: 0.01 },
  { id: 'comb', name: 'Vowel / Comb', min: -1, max: 1, step: 0.02 },
  { id: 'sparse', name: 'Harmonic thin', min: 0, max: 1, step: 0.01 },
  { id: 'shift', name: 'Harmonic shift', min: -1, max: 1, step: 0.02 },
  { id: 'filter', name: 'Resonant sweep', min: -1, max: 1, step: 0.02 },
  { id: 'tilt', name: 'Spectral tilt', min: -1, max: 1, step: 0.02 },
  { id: 'sub', name: 'Sub lock', min: 0, max: 1, step: 0.01 },
  { id: 'grit', name: 'Grit / crush', min: 0, max: 1, step: 0.01 },
];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r3 = (v) => {
  const x = Math.round(v * 1000) / 1000;
  return Object.is(x, -0) ? 0 : x;
};
const num = (v) => {
  const x = r3(v);
  return x < 0 ? `(${x})` : `${x}`;
};

export function normalizeModifiers(input = {}) {
  const bodyId = BODY_IMPRINTS.some((b) => b.id === input.body) ? input.body : 'none';
  const curveId = MODIFIER_CURVES.some((c) => c.id === input.curve) ? input.curve : 'ramp';
  const orderId = MODIFIER_ORDERS.some((o) => o.id === input.order) ? input.order : 'wave-spec-filt';
  return {
    fold: r3(clamp(Number(input.fold) || 0, 0, 1)),
    bend: r3(clamp(Number(input.bend) || 0, -1, 1)),
    sync: r3(clamp(Number(input.sync) || 0, 0, 1)),
    pd: r3(clamp(Number(input.pd) || 0, 0, 1)),
    disperse: r3(clamp(Number(input.disperse) || 0, 0, 1)),
    comb: r3(clamp(Number(input.comb) || 0, -1, 1)),
    sparse: r3(clamp(Number(input.sparse) || 0, 0, 1)),
    shift: r3(clamp(Number(input.shift) || 0, -1, 1)),
    filter: r3(clamp(Number(input.filter) || 0, -1, 1)),
    tilt: r3(clamp(Number(input.tilt) || 0, -1, 1)),
    sub: r3(clamp(Number(input.sub) || 0, 0, 1)),
    grit: r3(clamp(Number(input.grit) || 0, 0, 1)),
    body: bodyId,
    curve: curveId,
    order: orderId,
  };
}

export function hasActiveModifiers(mods) {
  const m = normalizeModifiers(mods);
  return (
    m.fold > 0.001
    || Math.abs(m.bend) > 0.005
    || m.sync > 0.001
    || m.pd > 0.001
    || m.disperse > 0.001
    || Math.abs(m.comb) > 0.005
    || m.sparse > 0.001
    || Math.abs(m.shift) > 0.005
    || Math.abs(m.filter) > 0.005
    || Math.abs(m.tilt) > 0.005
    || m.sub > 0.001
    || m.grit > 0.001
    || m.body !== 'none'
  );
}

/** Generate 32-harmonic preset macro arrays for the Harmonic Painter. */
export function harmonicMacro(preset = 'saw', count = PAINTER_HARMONICS) {
  const arr = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const k = i + 1;
    if (preset === 'saw') {
      arr[i] = 1 / k;
    } else if (preset === 'square') {
      arr[i] = k % 2 === 1 ? 1 / k : 0;
    } else if (preset === 'octaves') {
      arr[i] = (k & (k - 1)) === 0 ? 1 / Math.sqrt(k) : 0;
    } else if (preset === 'vocal') {
      // Vowel "ah -> ee" formant peaks around k=3, k=8, k=16
      const f1 = Math.exp(-((k - 3) ** 2) / 3.5);
      const f2 = 0.72 * Math.exp(-((k - 9) ** 2) / 6);
      const f3 = 0.42 * Math.exp(-((k - 18) ** 2) / 10);
      arr[i] = clamp((k === 1 ? 0.65 : 0) + f1 + f2 + f3, 0, 1);
    } else if (preset === 'bell') {
      // Bright metallic partials (1, 2, 3, 5, 7, 11, 13, 19, 23)
      const primes = new Set([1, 2, 3, 5, 7, 11, 13, 17, 19, 23, 29]);
      arr[i] = primes.has(k) ? clamp(0.95 / Math.pow(k, 0.42), 0, 1) : 0;
    } else if (preset === 'sub-air') {
      arr[i] = k === 1 ? 1 : (k === 2 ? 0.35 : (k >= 12 && k <= 24 ? 0.28 * Math.exp(-((k - 18) ** 2) / 18) : 0));
    } else if (preset === 'clear') {
      arr[i] = k === 1 ? 0.8 : 0;
    } else if (preset === 'random') {
      arr[i] = k === 1 ? 0.85 : (Math.random() < 0.42 ? Math.random() * (1 / Math.pow(k, 0.38)) : 0);
    } else {
      arr[i] = k === 1 ? 1 : 0;
    }
  }
  return arr;
}

/**
 * Emit a valid, Hive 2-compatible .uhm script from Start (barsA) -> End (barsB) painted harmonics.
 * Every line stays strictly <= 760 chars using Wave + Wave Blend=add.
 */
export function buildPaintedScript(barsA, barsB, {
  numFrames = 64,
  phaseSpread = 0.15,
  title = 'Painted Harmonic Morph',
} = {}) {
  const frames = Math.max(2, Math.min(256, Math.round(numFrames)));
  const count = Math.min(PAINTER_HARMONICS, barsA?.length || 0, barsB?.length || 0);
  const spread = r3(clamp(Number(phaseSpread) || 0, 0, 1));
  const terms = [];

  for (let i = 0; i < count; i += 1) {
    const k = i + 1;
    const a = r3(clamp(Number(barsA[i]) || 0, 0, 1));
    const b = r3(clamp(Number(barsB[i]) || 0, 0, 1));
    if (a < 0.005 && b < 0.005) continue;
    const diff = r3(b - a);
    const coef = Math.abs(diff) < 0.002
      ? num(a)
      : (a < 0.002 ? `${num(diff)}*table` : `(${num(a)}+${num(diff)}*table)`);
    const ph = spread > 0 && k > 1 ? `+${num(r3(spread * (k - 1) * 0.28))}*pi*table` : '';
    const sine = `sin(${k === 1 ? '' : `${k}*`}2*pi*phase${ph})`;
    terms.push(coef === '1' ? sine : `${coef}*${sine}`);
  }
  if (!terms.length) terms.push('sin(2*pi*phase)');

  const waveLines = [];
  let cur = '';
  const prefix = () => (waveLines.length ? 'Wave Blend=add "' : 'Wave "');
  for (const part of terms) {
    const joined = cur ? `${cur}+${part}` : part;
    if (cur && (prefix() + joined + '"').length > MAX_LINE) {
      waveLines.push(`${prefix()}${cur}"`);
      cur = part;
    } else {
      cur = joined;
    }
  }
  waveLines.push(`${prefix()}${cur || 'sin(2*pi*phase)'}"`);

  const safeTitle = String(title || 'Painted Harmonic Morph').replace(/[^\x20-\x7e]/g, ' ').replace(/"/g, "'").trim();
  return [
    `Info "${safeTitle} (${frames} frames)"`,
    `NumFrames = ${frames}`,
    `Seed = 1000`,
    '',
    '// Painted Start -> End harmonic morph',
    ...waveLines,
    '',
    'Spectrum lowest=0 highest=0 "0"',
    'Normalize metric=Peak db=0',
    '',
  ].join('\n');
}

/**
 * Fast, zero-AST renderer for the 32-Partial Harmonic Painter matching `buildPaintedScript`
 * so dragging across harmonic bars runs in ~5 ms instead of ~300 ms.
 */
export function renderPaintedFramesFast(barsA, barsB, {
  numFrames = 64,
  phaseSpread = 0.15,
  frameSize = 2048,
} = {}) {
  const frames = Math.max(2, Math.min(256, Math.round(numFrames)));
  const count = Math.min(PAINTER_HARMONICS, barsA?.length || 0, barsB?.length || 0);
  const spread = r3(clamp(Number(phaseSpread) || 0, 0, 1));
  const half = frameSize >>> 1;
  const active = [];
  for (let i = 0; i < count; i += 1) {
    const a = r3(clamp(Number(barsA[i]) || 0, 0, 1));
    const b = r3(clamp(Number(barsB[i]) || 0, 0, 1));
    if (a < 0.005 && b < 0.005) continue;
    active.push({ k: i + 1, a, diff: r3(b - a), phRate: spread > 0 && i > 0 ? r3(spread * i * 0.28) * Math.PI : 0 });
  }
  if (!active.length) active.push({ k: 1, a: 1, diff: 0, phRate: 0 });

  const out = new Array(frames);
  for (let f = 0; f < frames; f += 1) {
    const table = frames > 1 ? f / (frames - 1) : 0;
    const mag = new Float64Array(half + 1);
    const phase = new Float64Array(half + 1);
    for (let j = 0; j < active.length; j += 1) {
      const term = active[j];
      const coef = term.a + term.diff * table;
      // sin(k*2*pi*phase + phi) = cos(k*2*pi*phase + phi - pi/2) -> FFT phase = -(phi - pi/2)?
      // Wait: fromSpectrum uses re[k]=mag*cos(phase), im[k]=mag*sin(phase) -> inverse FFT gives
      // cos(2*pi*k*n/N + phase) for positive phase? Actually re*cos(2*pi*k*i/N) - im*sin(2*pi*k*i/N)
      // = mag * cos(2*pi*k*i/N + phase). Since sin(theta) = cos(theta - pi/2), phase = term.phRate*table - pi/2.
      const ang = term.phRate * table - Math.PI / 2;
      if (coef >= 0) {
        mag[term.k] = coef;
        phase[term.k] = ang;
      } else {
        mag[term.k] = -coef;
        phase[term.k] = ang + Math.PI;
      }
    }
    const buf = fromSpectrum(mag, phase, frameSize);
    let peak = 0;
    for (let i = 0; i < frameSize; i += 1) {
      const a = Math.abs(buf[i]);
      if (a > peak) peak = a;
    }
    if (peak > 1e-12) {
      const inv = 1 / peak;
      for (let i = 0; i < frameSize; i += 1) buf[i] *= inv;
    }
    out[f] = buf;
  }
  return out;
}

/** Create a keyframe { mag: Float32Array(32), phase: Float32Array(32) } from a macro preset. */
export function makeKeyframe(preset = 'saw', count = PAINTER_HARMONICS) {
  return {
    mag: harmonicMacro(preset, count),
    phase: new Float32Array(count),
  };
}

/** Convert a freehand single-cycle waveform array into a 32-harmonic { mag, phase } keyframe. */
export function waveformToKeyframe(samples, count = PAINTER_HARMONICS) {
  const src = samples && samples.length ? samples : [0, 1, 0, -1];
  const n = 2048;
  const buf = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const pos = (i / n) * src.length;
    const i0 = Math.floor(pos) % src.length;
    const i1 = (i0 + 1) % src.length;
    const t = pos - Math.floor(pos);
    buf[i] = src[i0] * (1 - t) + src[i1] * t;
  }
  const { mag: spMag, phase: spPhase } = frameSpectrum(buf);
  const mag = new Float32Array(count);
  const phase = new Float32Array(count);
  let peak = 0;
  for (let i = 0; i < count; i += 1) {
    const m = spMag[i + 1] || 0;
    if (m > peak) peak = m;
  }
  const inv = peak > 1e-9 ? 1 / peak : 0;
  for (let i = 0; i < count; i += 1) {
    const m = (spMag[i + 1] || 0) * inv;
    mag[i] = m > 0.004 ? clamp(m, 0, 1) : 0;
    if (mag[i] > 0) {
      // Convert cosine-FFT phase back to sine-relative phase: sin(theta + ph) = cos(theta + ph - pi/2)
      let ph = (spPhase[i + 1] || 0) + Math.PI / 2;
      while (ph > Math.PI) ph -= 2 * Math.PI;
      while (ph < -Math.PI) ph += 2 * Math.PI;
      phase[i] = ph;
    }
  }
  if (peak <= 1e-9) mag[0] = 1;
  return { mag, phase };
}

/** Synthesize a normalized single-cycle waveform from a { mag, phase } keyframe. */
export function keyframeToWaveform(kf, frameSize = 2048) {
  const half = frameSize >>> 1;
  const mag = new Float64Array(half + 1);
  const phase = new Float64Array(half + 1);
  const count = Math.min(PAINTER_HARMONICS, kf?.mag?.length || 0);
  let any = false;
  for (let i = 0; i < count; i += 1) {
    const a = r3(clamp(Number(kf.mag[i]) || 0, 0, 1));
    if (a < 0.005) continue;
    any = true;
    const ph = r3(clamp(Number(kf.phase?.[i]) || 0, -Math.PI, Math.PI));
    mag[i + 1] = a;
    phase[i + 1] = ph - Math.PI / 2;
  }
  if (!any) {
    mag[1] = 1;
    phase[1] = -Math.PI / 2;
  }
  const buf = fromSpectrum(mag, phase, frameSize);
  let peak = 0;
  for (let i = 0; i < frameSize; i += 1) {
    const a = Math.abs(buf[i]);
    if (a > peak) peak = a;
  }
  if (peak > 1e-12) {
    const inv = 1 / peak;
    for (let i = 0; i < frameSize; i += 1) buf[i] *= inv;
  }
  return buf;
}

function keyframeWaveLines(kf, frameIdx) {
  const count = Math.min(PAINTER_HARMONICS, kf?.mag?.length || 0);
  const terms = [];
  for (let i = 0; i < count; i += 1) {
    const k = i + 1;
    const a = r3(clamp(Number(kf.mag[i]) || 0, 0, 1));
    if (a < 0.005) continue;
    const ph = r3(clamp(Number(kf.phase?.[i]) || 0, -Math.PI, Math.PI));
    const phStr = Math.abs(ph) > 0.002 ? (ph > 0 ? `+${ph}` : `${ph}`) : '';
    const sine = `sin(${k === 1 ? '' : `${k}*`}2*pi*phase${phStr})`;
    terms.push(a === 1 ? sine : `${num(a)}*${sine}`);
  }
  if (!terms.length) terms.push('sin(2*pi*phase)');

  const lines = [];
  let cur = '';
  const prefix = () => (lines.length
    ? `Wave start=${frameIdx} end=${frameIdx} Blend=add "`
    : `Wave start=${frameIdx} end=${frameIdx} "`);
  for (const part of terms) {
    const joined = cur ? `${cur}+${part}` : part;
    if (cur && (prefix() + joined + '"').length > MAX_LINE) {
      lines.push(`${prefix()}${cur}"`);
      cur = part;
    } else {
      cur = joined;
    }
  }
  lines.push(`${prefix()}${cur || 'sin(2*pi*phase)'}"`);
  return lines;
}

function keyframeIndices(kfCount, numFrames) {
  const k = Math.max(2, kfCount);
  const out = [];
  for (let i = 0; i < k; i += 1) {
    out.push(Math.round((i * (numFrames - 1)) / (k - 1)));
  }
  return out;
}

/**
 * Emit a strict Hive 2 .uhm script from 2..8 { mag, phase } keyframes using
 * Wave start=f end=f + Interpolate type=morph1 + optional Phase drift.
 */
export function buildKeyframeTableScript(keyframes, {
  numFrames = 64,
  phaseSpread = 0.15,
  title = 'Drawn Wavetable',
} = {}) {
  const frames = Math.max(2, Math.min(256, Math.round(numFrames)));
  const kfs = Array.isArray(keyframes) && keyframes.length >= 2
    ? keyframes.slice(0, 8)
    : [makeKeyframe('saw'), makeKeyframe('vocal')];
  const spread = r3(clamp(Number(phaseSpread) || 0, 0, 1));
  const idxs = keyframeIndices(kfs.length, frames);

  const lines = [];
  for (let i = 0; i < kfs.length; i += 1) {
    lines.push(...keyframeWaveLines(kfs[i], idxs[i]));
  }
  for (let i = 0; i < idxs.length - 1; i += 1) {
    if (idxs[i + 1] - idxs[i] > 1) {
      lines.push(`Interpolate start=${idxs[i]} end=${idxs[i + 1]} type=morph1`);
    }
  }
  if (spread > 0.001) {
    const spreadRate = r3(spread * 0.28 * Math.PI);
    lines.push(`Phase lowest=2 highest=32 Blend=add "${num(spreadRate)}*(index-1)*table"`);
  }

  const safeTitle = String(title || 'Drawn Wavetable').replace(/[^\x20-\x7e]/g, ' ').replace(/"/g, "'").trim();
  return [
    `Info "${safeTitle} (${kfs.length} keyframes, ${frames} frames)"`,
    `NumFrames = ${frames}`,
    `Seed = 1000`,
    '',
    '// Multi-keyframe harmonic / waveform morph',
    ...lines,
    '',
    'Spectrum lowest=0 highest=0 "0"',
    'Normalize metric=Peak db=0 base=each',
    '',
  ].join('\n');
}

/**
 * Fast, zero-AST renderer matching `validateAndRender(buildKeyframeTableScript(...))` bit-for-bit.
 */
export function renderKeyframeTableFast(keyframes, {
  numFrames = 64,
  phaseSpread = 0.15,
  frameSize = 2048,
} = {}) {
  const frames = Math.max(2, Math.min(256, Math.round(numFrames)));
  const kfs = Array.isArray(keyframes) && keyframes.length >= 2
    ? keyframes.slice(0, 8)
    : [makeKeyframe('saw'), makeKeyframe('vocal')];
  const spread = r3(clamp(Number(phaseSpread) || 0, 0, 1));
  const spreadRate = r3(spread * 0.28 * Math.PI);
  const idxs = keyframeIndices(kfs.length, frames);
  const half = frameSize >>> 1;

  const out = new Array(frames);
  for (let i = 0; i < kfs.length; i += 1) {
    const kf = kfs[i];
    const mag = new Float64Array(half + 1);
    const phase = new Float64Array(half + 1);
    const count = Math.min(PAINTER_HARMONICS, kf?.mag?.length || 0);
    let any = false;
    for (let j = 0; j < count; j += 1) {
      const a = r3(clamp(Number(kf.mag[j]) || 0, 0, 1));
      if (a < 0.005) continue;
      any = true;
      const ph = r3(clamp(Number(kf.phase?.[j]) || 0, -Math.PI, Math.PI));
      mag[j + 1] = a;
      phase[j + 1] = ph - Math.PI / 2;
    }
    if (!any) {
      mag[1] = 1;
      phase[1] = -Math.PI / 2;
    }
    out[idxs[i]] = fromSpectrum(mag, phase, frameSize);
  }

  for (let seg = 0; seg < idxs.length - 1; seg += 1) {
    const s = idxs[seg];
    const e = idxs[seg + 1];
    if (e - s <= 1) continue;
    const spA = frameSpectrum(out[s]);
    const spB = frameSpectrum(out[e]);
    const bins = spA.mag.length;
    for (let f = s + 1; f < e; f += 1) {
      const t = (f - s) / (e - s);
      const mag = new Float64Array(bins);
      const ph = new Float64Array(bins);
      for (let k = 0; k < bins; k += 1) {
        mag[k] = spA.mag[k] * (1 - t) + spB.mag[k] * t;
        let diff = spB.phase[k] - spA.phase[k];
        while (diff > Math.PI) diff -= 2 * Math.PI;
        while (diff < -Math.PI) diff += 2 * Math.PI;
        ph[k] = spA.phase[k] + diff * t;
      }
      out[f] = fromSpectrum(mag, ph, frameSize);
    }
  }

  for (let f = 0; f < frames; f += 1) {
    let buf = out[f] || new Float64Array(frameSize);
    if (spread > 0.001) {
      const table = frames > 1 ? f / (frames - 1) : 0;
      const { mag, phase } = frameSpectrum(buf);
      for (let k = 2; k <= 32; k += 1) phase[k] += spreadRate * (k - 1) * table;
      buf = fromSpectrum(mag, phase, frameSize);
    }
    let mean = 0;
    for (let i = 0; i < frameSize; i += 1) mean += buf[i];
    mean /= frameSize;
    let peak = 0;
    for (let i = 0; i < frameSize; i += 1) {
      buf[i] -= mean;
      const a = Math.abs(buf[i]);
      if (a > peak) peak = a;
    }
    if (peak > 1e-12) {
      const inv = 1 / peak;
      for (let i = 0; i < frameSize; i += 1) buf[i] *= inv;
    }
    out[f] = buf;
  }
  return out;
}

export const IMAGE_STARTER_PATTERNS = [
  { id: 'ridge', name: 'Mountain ridge' },
  { id: 'spiral', name: 'Harmonic spiral' },
  { id: 'horizon', name: 'Neon horizon' },
];

/** Generate a deterministic procedural grayscale image grid (0..1) for 1-click Image -> Wavetable demos. */
export function generateStarterImageLuma(patternId = 'ridge', width = 64, height = 64) {
  const luma = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const ny = y / Math.max(1, height - 1);
    for (let x = 0; x < width; x += 1) {
      const nx = x / Math.max(1, width - 1);
      let v = 0;
      if (patternId === 'spiral') {
        const dx = nx - 0.5;
        const dy = ny - 0.5;
        const r = Math.hypot(dx, dy);
        const a = Math.atan2(dy, dx);
        v = 0.5 + 0.5 * Math.cos(r * 22 - a * 3);
        v *= Math.exp(-nx * 1.4) * 0.8 + 0.2;
      } else if (patternId === 'horizon') {
        const band1 = Math.exp(-((nx - (0.08 + 0.45 * ny)) ** 2) / 0.008);
        const band2 = 0.75 * Math.exp(-((nx - (0.68 - 0.35 * ny)) ** 2) / 0.015);
        const shimmer = 0.28 * (0.5 + 0.5 * Math.sin(nx * 28 + ny * 9)) * ny;
        v = clamp(0.65 * Math.exp(-nx * 5) + band1 + band2 + shimmer, 0, 1);
      } else {
        // ridge: sweeping harmonic mountain peaks across rows
        const peak1 = Math.exp(-((nx - (0.12 + 0.52 * ny)) ** 2) / 0.014);
        const peak2 = 0.7 * Math.exp(-((nx - (0.35 + 0.38 * Math.sin(ny * Math.PI))) ** 2) / 0.02);
        const base = 0.55 * Math.exp(-nx * 4.5);
        v = clamp(base + peak1 + peak2, 0, 1);
      }
      luma[y * width + x] = clamp(v, 0, 1);
    }
  }
  return { luma, width, height };
}

/**
 * Convert a grayscale image grid (width x height, 0..1 luminance) into 2..8 { mag, phase } keyframes.
 * - mode === 'spectral': horizontal columns map to partials 1..harmonics
 * - mode === 'waveform': horizontal luminance traces a time-domain cycle converted via FFT
 */
export function imageLumaToKeyframes(luma, width, height, {
  mode = 'spectral',
  keyframes = 6,
  harmonics = PAINTER_HARMONICS,
  contrast = 1.0,
} = {}) {
  const w = Math.max(4, Math.round(width || 0));
  const h = Math.max(2, Math.round(height || 0));
  const kfCount = Math.max(2, Math.min(8, Math.round(keyframes || 6)));
  const count = Math.max(8, Math.min(PAINTER_HARMONICS, Math.round(harmonics || PAINTER_HARMONICS)));
  const gamma = clamp(Number(contrast) || 1, 0.4, 2.6);
  const out = [];

  for (let k = 0; k < kfCount; k += 1) {
    const rowCenter = (k / (kfCount - 1)) * (h - 1);
    const r0 = Math.max(0, Math.floor(rowCenter - 1));
    const r1 = Math.min(h - 1, Math.ceil(rowCenter + 1));
    const row = new Float64Array(w);
    const rows = r1 - r0 + 1;
    for (let r = r0; r <= r1; r += 1) {
      const off = r * w;
      for (let x = 0; x < w; x += 1) row[x] += luma[off + x] || 0;
    }
    for (let x = 0; x < w; x += 1) row[x] /= rows;

    if (mode === 'waveform') {
      let mean = 0;
      for (let x = 0; x < w; x += 1) mean += row[x];
      mean /= w;
      const wave = new Float64Array(w);
      for (let x = 0; x < w; x += 1) {
        const centered = (row[x] - mean) * 2;
        wave[x] = Math.sign(centered) * Math.pow(Math.abs(centered), gamma);
      }
      out.push(waveformToKeyframe(wave, count));
    } else {
      const mag = new Float32Array(count);
      const phase = new Float32Array(count);
      let peak = 0;
      for (let p = 0; p < count; p += 1) {
        const x0 = Math.floor((p / count) * w);
        const x1 = Math.max(x0 + 1, Math.floor(((p + 1) / count) * w));
        let sum = 0;
        for (let x = x0; x < Math.min(w, x1); x += 1) sum += row[x];
        const avg = sum / Math.max(1, Math.min(w, x1) - x0);
        // Gentle harmonic rolloff weighting so upper image noise stays musical
        const weighted = Math.pow(clamp(avg, 0, 1), gamma) / Math.pow(p + 1, 0.22);
        mag[p] = weighted;
        if (weighted > peak) peak = weighted;
      }
      if (peak > 1e-6) {
        for (let p = 0; p < count; p += 1) mag[p] = clamp(mag[p] / peak, 0, 1);
      } else {
        mag[0] = 1;
      }
      // Guarantee usable fundamental presence so pitch tracks cleanly
      if (mag[0] < 0.25) mag[0] = 0.25;
      out.push({ mag, phase });
    }
  }
  return out;
}

function sampleLinear(buf, samplePos) {
  const n = buf.length;
  const wrapped = ((samplePos % n) + n) % n;
  const i0 = Math.floor(wrapped);
  const i1 = (i0 + 1) % n;
  const t = wrapped - i0;
  return buf[i0] * (1 - t) + buf[i1] * t;
}

function applySvfFrame(buf, cutoff, resonance, mode) {
  const n = buf.length;
  const c = clamp(cutoff, 0.002, 0.96);
  const r = clamp(resonance, 0, 0.98);
  const g = Math.tan(Math.PI * c * 0.48);
  const k = 2 * (1 - r * 0.96);
  const a1 = 1 / (1 + g * (g + k));
  const a2 = g * a1;
  const a3 = g * a2;
  let ic1 = 0;
  let ic2 = 0;
  // 1-cycle pre-warm matches validate.js so periodic filtered waves close cleanly
  for (let i = 0; i < n; i += 1) {
    const v3 = buf[i] - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
  }
  const out = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const inp = buf[i];
    const v3 = inp - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    out[i] = mode === 'lowpass' ? v2 : (mode === 'bandpass' ? v1 : inp - k * v1 - v2);
  }
  return out;
}

function needsPreNorm(m) {
  return (
    Math.abs(m.bend) > 0.005
    || m.sync > 0.001
    || m.pd > 0.001
    || Math.abs(m.shift) > 0.005
    || Math.abs(m.filter) > 0.005
    || m.fold > 0.001
    || m.grit > 0.001
    || m.sub > 0.001
  );
}

function curveExpr(curveId) {
  if (curveId === 'bell') return '(4*table*(1-table))';
  if (curveId === 'fade') return '(1-table)';
  if (curveId === 'hold') return '1';
  return 'table';
}

function evalCurve(curveId, table) {
  if (curveId === 'bell') return 4 * table * (1 - table);
  if (curveId === 'fade') return 1 - table;
  if (curveId === 'hold') return 1;
  return table;
}

function orderStages(orderId) {
  return (MODIFIER_ORDERS.find((o) => o.id === orderId) || MODIFIER_ORDERS[0]).stages;
}

/**
 * Append native Hive 2 .uhm modifier lines right before the final DC removal + Normalize pass.
 * Returns the original script untouched when all modifiers are zero.
 */
export function appendModifiersToScript(script, mods) {
  const m = normalizeModifiers(mods);
  if (!hasActiveModifiers(m)) return script;

  const nfMatch = /^\s*NumFrames\s*=\s*(\d+)/m.exec(script);
  const numFrames = nfMatch ? Math.max(1, Math.min(256, Number(nfMatch[1]))) : 256;
  const moveMainToAux1 = `Move start=0 end=${numFrames - 1} to=0 source=main target=aux1`;

  const t = curveExpr(m.curve);
  const extra = [];
  if (needsPreNorm(m)) {
    extra.push('Normalize metric=Peak db=0 base=each');
  }

  const waveLines = [];
  if (Math.abs(m.bend) > 0.005) {
    const bendExp = r3(-m.bend * 1.65);
    waveLines.push(moveMainToAux1);
    waveLines.push(`Wave "aux1_fp(frame,pow(phase,pow(2,${num(bendExp)}*(0.2+0.8*${t}))))"`);
  }
  if (m.sync > 0.001) {
    const syncRate = r3(m.sync * 4.5);
    waveLines.push(moveMainToAux1);
    waveLines.push(`Wave "aux1_fp(frame,frac(phase*(1+${num(syncRate)}*${t})))*(1-${t}+${t}*sin(pi*phase))"`);
  }
  if (m.pd > 0.001) {
    const pdAmt = r3(m.pd * 4.5);
    waveLines.push(`Wave "sin(2*pi*phase+${num(pdAmt)}*(0.15+0.85*${t})*x)"`);
  }
  if (m.shift > 0.005) {
    const kShift = Math.max(1, Math.round(m.shift * 5));
    const mix = r3(m.shift * 0.85);
    waveLines.push(`Wave "x*(1-${num(mix)}*${t}+${num(mix)}*${t}*cos(${kShift}*2*pi*phase))"`);
  } else if (m.shift < -0.005) {
    const mix = r3(Math.abs(m.shift) * 0.85);
    waveLines.push(moveMainToAux1);
    waveLines.push(`Wave "x*(1-${num(mix)}*${t})+${num(mix)}*${t}*aux1_fp(frame,frac(0.5*phase))*sin(pi*phase)"`);
  }
  if (m.fold > 0.001) {
    const drive = r3(m.fold * 3.4);
    waveLines.push(`Wave "sin((1+${num(drive)}*${t})*1.5708*x)"`);
  }
  if (m.grit > 0.001) {
    const minSteps = r3(Math.max(2.5, 22 - m.grit * 19.5));
    const span = r3(24 - minSteps);
    waveLines.push(`Wave "round(x*(24-${num(span)}*${t}))/(24-${num(span)}*${t})"`);
  }

  const specLines = [];
  if (m.body && m.body !== 'none') {
    const bodyDef = BODY_IMPRINTS.find((b) => b.id === m.body);
    if (bodyDef?.peaks?.length) {
      const peakExpr = bodyDef.peaks
        .map(([c, w, w2]) => `${num(w)}*exp(0-(index-${num(c)})^2/${num(w2)})`)
        .join('+');
      specLines.push(`Spectrum lowest=1 highest=48 Blend=multiply "(1-(0.25+0.75*${t}))+(0.25+0.75*${t})*(0.12+${peakExpr})"`);
    }
  }
  if (Math.abs(m.tilt) > 0.005) {
    const expScale = r3(m.tilt * 0.85);
    specLines.push(`Spectrum lowest=2 highest=64 Blend=multiply "pow(index,${num(expScale)}*(0.3+0.7*${t}))"`);
  }
  if (m.comb > 0.005) {
    const amt = r3(m.comb * 0.92);
    const dry = r3(1 - amt);
    specLines.push(`Spectrum lowest=2 highest=64 Blend=multiply "${num(dry)}+${num(amt)}*(0.5+0.5*cos(index*(0.45+0.95*${t})))"`);
  } else if (m.comb < -0.005) {
    const amt = r3(Math.abs(m.comb));
    const dry = r3(1 - amt * 0.86);
    const boost = r3(amt * 1.65);
    specLines.push(`Spectrum lowest=2 highest=64 Blend=multiply "${num(dry)}+${num(boost)}*exp(0-(index-(3+13*${t}))^2/9)"`);
  }
  if (m.sparse > 0.001) {
    const sparseExp = r3(m.sparse * 2.4);
    specLines.push(`Spectrum lowest=2 highest=64 "pow(abs(x),1+${num(sparseExp)}*(0.25+0.75*${t}))"`);
  }
  if (m.disperse > 0.001) {
    const dAmt = r3(m.disperse * 0.55);
    specLines.push(`Phase lowest=2 highest=64 Blend=add "${num(dAmt)}*pow(index,1.45)*(0.2+0.8*${t})"`);
  }

  const filtLines = [];
  if (m.filter > 0.005) {
    const start = r3(0.022 - m.filter * 0.019);
    const span = r3(0.018 + m.filter * 0.038);
    const res = r3(0.25 + m.filter * 0.62);
    filtLines.push(`Wave "lowpass(x,${num(start)}+${num(span)}*${t}*${t},${num(res)})"`);
  } else if (m.filter < -0.005) {
    const amt = Math.abs(m.filter);
    const start = r3(0.002 + amt * 0.004);
    const span = r3(0.008 + amt * 0.028);
    const res = r3(0.25 + amt * 0.58);
    filtLines.push(`Wave "highpass(x,${num(start)}+${num(span)}*${t},${num(res)})"`);
  }

  const buckets = { wave: waveLines, spec: specLines, filt: filtLines };
  for (const stage of orderStages(m.order)) {
    extra.push(...buckets[stage]);
  }
  if (m.sub > 0.001) {
    const subAmt = r3(m.sub * 0.9);
    extra.push(`Wave Blend=add "${num(subAmt)}*sin(2*pi*phase)"`);
  }
  extra.push('Spectrum lowest=0 highest=0 "0"');
  extra.push('Normalize metric=Peak db=0 base=each');

  const trimmed = String(script || '').trimEnd();
  return `${trimmed}\n\n// Sculpted modifiers\n${extra.join('\n')}\n`;
}

/**
 * Fast, zero-AST typed-array implementation of the exact Modifier Rack pipeline.
 * Runs ~200x faster than re-interpreting the full .uhm AST on every slider tick while
 * matching `validateAndRender(appendModifiersToScript(...))` bit-for-bit.
 */
export function applyModifiersFast(baseFrames, mods) {
  if (!Array.isArray(baseFrames) || !baseFrames.length) return [];
  const m = normalizeModifiers(mods);
  if (!hasActiveModifiers(m)) return baseFrames;

  const numFrames = baseFrames.length;
  const n = baseFrames[0].length;
  const preNorm = needsPreNorm(m);
  const bodyDef = m.body !== 'none' ? BODY_IMPRINTS.find((b) => b.id === m.body) : null;
  const hasSpectral = Boolean(bodyDef?.peaks?.length)
    || Math.abs(m.tilt) > 0.005
    || Math.abs(m.comb) > 0.005
    || m.sparse > 0.001
    || m.disperse > 0.001;
  const stages = orderStages(m.order);

  const bendExp = r3(-m.bend * 1.65);
  const syncRate = r3(m.sync * 4.5);
  const pdAmt = r3(m.pd * 4.5);
  const shiftK = Math.max(1, Math.round(m.shift * 5));
  const shiftMixPos = r3(m.shift * 0.85);
  const shiftMixNeg = r3(Math.abs(m.shift) * 0.85);
  const expScale = r3(m.tilt * 0.85);
  const combAmt = r3(m.comb * 0.92);
  const combDry = r3(1 - combAmt);
  const vowelAmt = r3(Math.abs(m.comb));
  const vowelDry = r3(1 - vowelAmt * 0.86);
  const vowelBoost = r3(vowelAmt * 1.65);
  const sparseExp = r3(m.sparse * 2.4);
  const dispAmt = r3(m.disperse * 0.55);
  const lpStart = r3(0.022 - m.filter * 0.019);
  const lpSpan = r3(0.018 + m.filter * 0.038);
  const lpRes = r3(0.25 + m.filter * 0.62);
  const hpAmt = Math.abs(m.filter);
  const hpStart = r3(0.002 + hpAmt * 0.004);
  const hpSpan = r3(0.008 + hpAmt * 0.028);
  const hpRes = r3(0.25 + hpAmt * 0.58);
  const foldDrive = r3(m.fold * 3.4);
  const minSteps = r3(Math.max(2.5, 22 - m.grit * 19.5));
  const gritSpan = r3(24 - minSteps);
  const subAmt = r3(m.sub * 0.9);

  const out = new Array(numFrames);
  for (let f = 0; f < numFrames; f += 1) {
    const rawTable = numFrames > 1 ? f / (numFrames - 1) : 0;
    const mt = evalCurve(m.curve, rawTable);
    let buf = new Float64Array(baseFrames[f]);

    if (preNorm) {
      let pk = 0;
      for (let i = 0; i < n; i += 1) {
        const a = Math.abs(buf[i]);
        if (a > pk) pk = a;
      }
      if (pk > 1e-12) {
        const inv = 1 / pk;
        for (let i = 0; i < n; i += 1) buf[i] *= inv;
      }
    }

    for (let s = 0; s < stages.length; s += 1) {
      const stage = stages[s];
      if (stage === 'wave') {
        if (Math.abs(m.bend) > 0.005) {
          const pwr = Math.pow(2, bendExp * (0.2 + 0.8 * mt));
          const next = new Float64Array(n);
          for (let i = 0; i < n; i += 1) {
            next[i] = sampleLinear(buf, Math.pow(i / n, pwr) * n);
          }
          buf = next;
        }
        if (m.sync > 0.001) {
          const ratio = 1 + syncRate * mt;
          const next = new Float64Array(n);
          for (let i = 0; i < n; i += 1) {
            const ph = i / n;
            const p = ph * ratio;
            const wrapped = p - Math.floor(p);
            const win = 1 - mt + mt * Math.sin(Math.PI * ph);
            next[i] = sampleLinear(buf, wrapped * n) * win;
          }
          buf = next;
        }
        if (m.pd > 0.001) {
          const depth = pdAmt * (0.15 + 0.85 * mt);
          const step = (2 * Math.PI) / n;
          for (let i = 0; i < n; i += 1) {
            buf[i] = Math.sin(step * i + depth * buf[i]);
          }
        }
        if (m.shift > 0.005) {
          const w = shiftMixPos * mt;
          const dry = 1 - w;
          const step = (2 * Math.PI * shiftK) / n;
          for (let i = 0; i < n; i += 1) {
            buf[i] *= dry + w * Math.cos(step * i);
          }
        } else if (m.shift < -0.005) {
          const w = shiftMixNeg * mt;
          const dry = 1 - w;
          const next = new Float64Array(n);
          for (let i = 0; i < n; i += 1) {
            const ph = i / n;
            const p = 0.5 * ph;
            const wrapped = p - Math.floor(p);
            next[i] = buf[i] * dry + w * sampleLinear(buf, wrapped * n) * Math.sin(Math.PI * ph);
          }
          buf = next;
        }
        if (m.fold > 0.001) {
          const kFold = (1 + foldDrive * mt) * 1.5708;
          for (let i = 0; i < n; i += 1) buf[i] = Math.sin(kFold * buf[i]);
        }
        if (m.grit > 0.001) {
          const steps = 24 - gritSpan * mt;
          const invSteps = 1 / steps;
          for (let i = 0; i < n; i += 1) buf[i] = Math.round(buf[i] * steps) * invSteps;
        }
      } else if (stage === 'spec' && hasSpectral) {
        const { mag, phase } = frameSpectrum(buf);
        if (bodyDef?.peaks?.length) {
          const w = 0.25 + 0.75 * mt;
          const dry = 1 - w;
          const peaks = bodyDef.peaks;
          for (let k = 1; k <= 48; k += 1) {
            let sum = 0.12;
            for (let p = 0; p < peaks.length; p += 1) {
              const [c, wt, w2] = peaks[p];
              const d = k - c;
              sum += wt * Math.exp(-(d * d) / w2);
            }
            mag[k] *= dry + w * sum;
          }
        }
        if (Math.abs(m.tilt) > 0.005) {
          const exp = expScale * (0.3 + 0.7 * mt);
          for (let k = 2; k <= 64; k += 1) mag[k] *= Math.pow(k, exp);
        }
        if (m.comb > 0.005) {
          const rate = 0.45 + 0.95 * mt;
          for (let k = 2; k <= 64; k += 1) mag[k] *= combDry + combAmt * (0.5 + 0.5 * Math.cos(k * rate));
        } else if (m.comb < -0.005) {
          const center = 3 + 13 * mt;
          for (let k = 2; k <= 64; k += 1) {
            const d = k - center;
            mag[k] *= vowelDry + vowelBoost * Math.exp(-(d * d) / 9);
          }
        }
        if (m.sparse > 0.001) {
          const pwr = 1 + sparseExp * (0.25 + 0.75 * mt);
          for (let k = 2; k <= 64; k += 1) mag[k] = Math.pow(Math.abs(mag[k]), pwr);
        }
        if (m.disperse > 0.001) {
          const scale = dispAmt * (0.2 + 0.8 * mt);
          for (let k = 2; k <= 64; k += 1) phase[k] += scale * Math.pow(k, 1.45);
        }
        buf = fromSpectrum(mag, phase, n);
      } else if (stage === 'filt') {
        if (m.filter > 0.005) {
          buf = applySvfFrame(buf, lpStart + lpSpan * mt * mt, lpRes, 'lowpass');
        } else if (m.filter < -0.005) {
          buf = applySvfFrame(buf, hpStart + hpSpan * mt, hpRes, 'highpass');
        }
      }
    }

    if (m.sub > 0.001) {
      const step = (2 * Math.PI) / n;
      for (let i = 0; i < n; i += 1) buf[i] += subAmt * Math.sin(step * i);
    }

    // Final DC removal + peak normalization (matches trailing Spectrum 0 + Normalize Peak)
    let mean = 0;
    for (let i = 0; i < n; i += 1) mean += buf[i];
    mean /= n;
    let peak = 0;
    for (let i = 0; i < n; i += 1) {
      buf[i] -= mean;
      const a = Math.abs(buf[i]);
      if (a > peak) peak = a;
    }
    if (peak > 1e-12) {
      const inv = 1 / peak;
      for (let i = 0; i < n; i += 1) buf[i] *= inv;
    }
    out[f] = buf;
  }
  return out;
}

function wrapAngleDiff(a, b) {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

/**
 * Spectrally morph two completely independent wavetables (Slot A -> Slot B) across
 * frame position 0..1 using magnitude + shortest-path phase interpolation, and emit
 * a strict Hive 2 .uhm script so the hybrid works across Hive 2, Tonverk, Bitwig, and Zebra 3.
 */
export function buildHybridMorphScript(framesA, framesB, {
  numFrames = 64,
  keyframes = 8,
  harmonics = 28,
  name = 'Hybrid Morph A to B',
} = {}) {
  if (!framesA?.length || !framesB?.length) {
    throw new Error('Both Slot A and Slot B need a wavetable before morphing.');
  }
  const count = Math.max(2, Math.min(256, Math.round(numFrames)));
  const n = framesA[0].length;
  const half = n >>> 1;
  const morphed = [];

  for (let f = 0; f < count; f += 1) {
    const t = count > 1 ? f / (count - 1) : 0;
    const idxA = Math.min(framesA.length - 1, Math.round(t * (framesA.length - 1)));
    const idxB = Math.min(framesB.length - 1, Math.round(t * (framesB.length - 1)));
    const specA = frameSpectrum(framesA[idxA]);
    const specB = frameSpectrum(framesB[idxB]);
    const mag = new Float64Array(half + 1);
    const phase = new Float64Array(half + 1);
    mag[0] = 0;
    for (let k = 1; k < half; k += 1) {
      mag[k] = specA.mag[k] * (1 - t) + specB.mag[k] * t;
      phase[k] = specA.phase[k] + wrapAngleDiff(specA.phase[k], specB.phase[k]) * t;
    }
    const wave = fromSpectrum(mag, phase, n);
    let peak = 0;
    for (let i = 0; i < n; i += 1) peak = Math.max(peak, Math.abs(wave[i]));
    const out = new Float32Array(n);
    const inv = peak > 1e-8 ? 1 / peak : 1;
    for (let i = 0; i < n; i += 1) out[i] = wave[i] * inv;
    morphed.push(out);
  }

  const res = framesToUhm(morphed, {
    keyframes,
    harmonics,
    numFrames: count,
    name,
  });
  return { script: res.script, frames: morphed, match: res.match };
}

export const VARIATION_PRESETS = [
  { slug: '01-clean', label: 'Clean', mods: {} },
  { slug: '02-folded', label: 'West Coast Fold', mods: { fold: 0.62, tilt: 0.15 } },
  { slug: '03-laser-dispersed', label: 'Laser Dispersed', mods: { disperse: 0.78, tilt: 0.2 } },
  { slug: '04-vowel-sweep', label: 'Vowel Sweep', mods: { comb: -0.82, sub: 0.25 } },
  { slug: '05-bronze-body', label: 'Bronze Body', mods: { body: 'bronze-plate', disperse: 0.35 } },
  { slug: '06-sub-locked', label: 'Sub-Locked Grit', mods: { sub: 0.65, grit: 0.42, fold: 0.3 } },
];

function safeSlug(text, fallback = 'wavetable') {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || fallback;
}

/**
 * Build a ready-to-drop 6-variation wavetable pack ZIP from the current sound:
 *   - Tonverk/ : 6 x 64-frame, 48 kHz mono 32-bit float .wav
 *   - Bitwig/  : 6 x native float32 .wt (preserving exact frame count)
 *   - Hive2/   : 6 x strict native .uhm scripts
 *   - README.txt
 */
export async function buildVariationPackZip({
  baseFrames,
  baseScript,
  name = 'Wavetable',
  currentMods = MODIFIER_DEFAULTS,
} = {}) {
  if (!baseFrames?.length || !baseScript) {
    throw new Error('No wavetable loaded to package.');
  }
  const stem = safeSlug(name, 'wavetable');
  const enc = new TextEncoder();
  const files = [];
  const active = normalizeModifiers(currentMods);
  const hasCurrent = hasActiveModifiers(active);

  // If the user already dialed in custom modifiers, bake them into the starting base first
  const rootFrames = hasCurrent ? applyModifiersFast(baseFrames, active) : baseFrames;
  const rootScript = hasCurrent ? appendModifiersToScript(baseScript, active) : baseScript;
  const bwCount = Math.min(512, rootFrames.length);

  for (const preset of VARIATION_PRESETS) {
    const vFrames = applyModifiersFast(rootFrames, preset.mods);
    const vScript = appendModifiersToScript(rootScript, preset.mods);
    const fileStem = `${stem}-${preset.slug}`;

    const tvFrames = resampleFrameCount(vFrames, 64);
    const wavBytes = encodeWavetableWav(tvFrames, 48000);
    const bwFrames = vFrames.length > 512 ? resampleFrameCount(vFrames, 256) : vFrames;
    const wtBytes = encodeBitwigWt(bwFrames);

    files.push({ name: `${stem}-pack/Tonverk/${fileStem}-64f.wav`, data: wavBytes });
    files.push({ name: `${stem}-pack/Bitwig/${fileStem}-${bwFrames.length}f.wt`, data: wtBytes });
    files.push({ name: `${stem}-pack/Hive2/${fileStem}.uhm`, data: enc.encode(vScript) });
  }

  const readme = [
    `${name} - 6-Variation Wavetable Pack`,
    `Generated with kyle-beck.com/tools/wavetable-generator/`,
    '',
    'Folders:',
    `  Tonverk/  64-frame x 2048, 48 kHz mono 32-bit float .wav (Wavefinder / Waveswarmer)`,
    `  Bitwig/   ${bwCount}-frame x 2048, native float32 .wt (Polymer, Poly Grid, Wavetable LFO)`,
    `  Hive2/    Native .uhm scripts (copy into u-he Hive 2 Wavetables folder)`,
    '',
    'Variations included:',
    ...VARIATION_PRESETS.map((p) => `  - ${p.slug}: ${p.label}`),
    '',
  ].join('\n');
  files.push({ name: `${stem}-pack/README.txt`, data: enc.encode(readme) });

  const zip = await zipFiles(files);
  return {
    zip,
    filename: `${stem}-variation-pack.zip`,
    fileCount: files.length,
    variationCount: VARIATION_PRESETS.length,
  };
}
