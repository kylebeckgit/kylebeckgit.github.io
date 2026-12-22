// Procedural MSEG curve generators + audio envelope extractor for Zebra 3.
// Every generator produces Zebra 3 SVG cubic Bézier segments (100 units per beat,
// y=100 floor, y=0 peak) ready for CopySVG / Paste into Zebra 3's MSEG editor.

import { fitWaveformToBezier, msegPointsToSegments, sampleSegments, serializeUheBezier, serializeZebraSvg } from './svg.js';
import { encodeBitwigBwcurve } from './bwcurve.js';
import { zipFiles } from '../zebra-theme/zip.js';

export const DEFAULT_STEP_VALUES = [
  1.0, 0.0, 0.55, 0.25, 0.85, 0.0, 0.45, 0.7,
  1.0, 0.2, 0.6, 0.0, 0.8, 0.35, 0.5, 0.15,
];

export const MSEG_MODES = [
  { id: 'envelope', name: 'Audio to MSEG', note: 'Trace any drum loop, vocal phrase, mic recording, or AI groove into a clean Zebra 3 MSEG spline.' },
  { id: 'bounce', name: 'Bouncing ball', note: 'Gravity-accelerated or decelerated bounces with elastic amplitude decay.' },
  { id: 'euclidean', name: 'Euclidean groove', note: 'Evenly distributed rhythmic pulses with accent swing and adjustable decay curve.' },
  { id: 'polyrhythm', name: 'Polyrhythm gate', note: 'Two competing pulse rates blended into one interlocking modulation shape.' },
  { id: 'steps', name: 'Step sequencer', note: 'Paint rhythmic accent bars directly, then sculpt gate length and curve tension.' },
  { id: 'ratchet', name: 'Ratchet & gate', note: 'Accelerating stutter ratchets, stepped risers, and gated rhythmic bursts.' },
];

export const MSEG_STARTERS = [
  {
    id: 'marble-drop',
    label: 'Marble drop',
    params: { mode: 'bounce', beats: 4, bounces: 7, gravity: 0.72, direction: 'accel', tension: 0.55, floor: 0, bpm: 118, target: 'both' },
  },
  {
    id: 'groove-5-16',
    label: '5/16 groove',
    params: { mode: 'euclidean', beats: 4, steps: 16, pulses: 5, rotation: 0, tension: 0.5, accent: 0.45, floor: 0, bpm: 122, target: 'both' },
  },
  {
    id: 'poly-5-7',
    label: '5:7 polyrhythm',
    params: { mode: 'polyrhythm', beats: 4, polyA: 5, polyB: 7, polyMix: 0.5, tension: 0.5, floor: 0, bpm: 114, target: 'filter' },
  },
  {
    id: 'poly-3-4',
    label: '3:4 polyrhythm',
    params: { mode: 'polyrhythm', beats: 4, polyA: 3, polyB: 4, polyMix: 0.55, tension: 0.45, floor: 0, bpm: 116, target: 'filter' },
  },
  {
    id: 'ratchet-trill',
    label: 'Ratchet trill',
    params: { mode: 'ratchet', beats: 4, ratchetStyle: 'trill', tension: 0.5, floor: 0, bpm: 120, target: 'both' },
  },
];

export const MSEG_DEFAULTS = {
  mode: 'bounce',
  beats: 4,
  steps: 16,
  pulses: 5,
  rotation: 0,
  tension: 0.45,
  accent: 0.35,
  floor: 0.0,
  bounces: 7,
  gravity: 0.72,
  direction: 'accel', // accel | decel | pendulum
  polyA: 3,
  polyB: 4,
  polyMix: 0.55,
  ratchetStyle: 'trill', // trill | riser | stutter | pump
  stepValues: [...DEFAULT_STEP_VALUES],
  stepGate: 0.82,
  seed: 1,
};

function mulberry32(seed) {
  let a = (Number(seed) | 0) >>> 0 || 1;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bjorklund / Bresenham Euclidean rhythm pattern of length `steps` with `pulses` hits. */
export function euclideanPattern(steps, pulses, rotation = 0) {
  const n = Math.max(2, Math.min(32, Math.round(steps)));
  const k = Math.max(1, Math.min(n, Math.round(pulses)));
  const raw = [];
  for (let i = 0; i < n; i += 1) {
    raw.push(Math.floor(((i + 1) * k) / n) > Math.floor((i * k) / n) ? 1 : 0);
  }
  const rot = ((Math.round(rotation) % n) + n) % n;
  return raw.map((_, i) => raw[(i - rot + n) % n]);
}

function generateEuclidean(p) {
  const beats = Math.max(1, Math.min(16, Number(p.beats) || 4));
  const pattern = euclideanPattern(p.steps, p.pulses, p.rotation);
  const stepLen = beats / pattern.length;
  const floor = Math.max(0, Math.min(0.6, Number(p.floor) || 0));
  const accent = Math.max(0, Math.min(1, Number(p.accent) || 0));
  const tension = Math.max(-0.95, Math.min(0.95, Number(p.tension) || 0));
  const rng = mulberry32(p.seed);
  const attackFrac = 0.04;

  const pts = [{ x: 0, y: floor, tension: 0 }];
  let hitIdx = 0;
  for (let i = 0; i < pattern.length; i += 1) {
    if (!pattern[i]) continue;
    const xStart = i * stepLen;
    // Extend decay until next hit (or end of pattern)
    let nextHit = pattern.length;
    for (let j = i + 1; j < pattern.length; j += 1) {
      if (pattern[j]) { nextHit = j; break; }
    }
    const span = (nextHit - i) * stepLen;
    const isDownbeat = hitIdx === 0;
    const jitter = (rng() - 0.5) * 0.14 * accent;
    const peak = isDownbeat
      ? 1.0
      : Math.max(floor + 0.18, Math.min(1.0, 1.0 - accent * (hitIdx % 2 === 1 ? 0.35 : 0.15) + jitter));
    hitIdx += 1;

    if (xStart > 1e-4) {
      pts.push({ x: xStart, y: floor, tension: 0 });
    }
    const xPeak = Math.min(beats - 1e-4, xStart + Math.min(stepLen * 0.18, span * attackFrac));
    pts.push({ x: xPeak, y: peak, tension });
    const xEnd = Math.min(beats, xStart + span - 0.002);
    if (xEnd > xPeak + 1e-4) {
      pts.push({ x: xEnd, y: floor, tension: 0 });
    }
  }
  if (pts[pts.length - 1].x < beats - 1e-4) {
    pts.push({ x: beats, y: floor, tension: 0 });
  }
  const segments = msegPointsToSegments(pts, beats);
  return {
    beats,
    segments,
    svg: serializeZebraSvg(segments),
    summary: `Euclidean ${p.pulses}/${p.steps} (${beats} beats)`,
  };
}

function generateBounce(p) {
  const beats = Math.max(1, Math.min(16, Number(p.beats) || 4));
  const count = Math.max(2, Math.min(16, Math.round(p.bounces) || 7));
  const gravity = Math.max(0.45, Math.min(0.92, Number(p.gravity) || 0.72));
  const tension = Math.max(-0.95, Math.min(0.95, Number(p.tension) || 0.35));
  const floor = Math.max(0, Math.min(0.5, Number(p.floor) || 0));
  const dir = p.direction || 'accel';

  // Compute raw durations of each bounce interval
  let durs = [];
  for (let i = 0; i < count; i += 1) {
    durs.push(gravity ** i);
  }
  if (dir === 'decel') durs.reverse();
  if (dir === 'pendulum') {
    const half = Math.max(1, Math.floor(count / 2));
    durs = [];
    for (let i = 0; i < count; i += 1) {
      const dist = Math.abs(i - half);
      durs.push(gravity ** (half - dist));
    }
  }
  const totalDur = durs.reduce((s, d) => s + d, 0);
  const scale = beats / totalDur;

  const pts = [{ x: 0, y: floor, tension: 0 }];
  let cursor = 0;
  for (let i = 0; i < count; i += 1) {
    const dur = durs[i] * scale;
    const heightRatio = dir === 'decel'
      ? (gravity ** (count - 1 - i))
      : dir === 'pendulum'
        ? Math.sin(((i + 0.5) / count) * Math.PI)
        : (gravity ** (i * 0.85));
    const peak = Math.max(floor + 0.08, Math.min(1, floor + (1 - floor) * heightRatio));
    const xMid = Math.min(beats - 1e-4, cursor + dur * 0.14);
    const xEnd = Math.min(beats, cursor + dur);
    pts.push({ x: xMid, y: peak, tension });
    pts.push({ x: xEnd, y: floor, tension: 0 });
    cursor = xEnd;
  }
  const segments = msegPointsToSegments(pts, beats);
  return {
    beats,
    segments,
    svg: serializeZebraSvg(segments),
    summary: `Bouncing ball ×${count} (${dir}, ${beats} beats)`,
  };
}

function generatePolyrhythm(p) {
  const beats = Math.max(1, Math.min(16, Number(p.beats) || 4));
  const a = Math.max(2, Math.min(12, Math.round(p.polyA) || 3));
  const b = Math.max(2, Math.min(12, Math.round(p.polyB) || 4));
  const mix = Math.max(0, Math.min(1, Number(p.polyMix) ?? 0.55));
  const tension = Math.max(-0.95, Math.min(0.95, Number(p.tension) || 0.4));
  const floor = Math.max(0, Math.min(0.5, Number(p.floor) || 0));

  // Collect all unique hit positions from both pulse layers
  const events = new Map();
  const addLayer = (count, weight) => {
    for (let i = 0; i < count; i += 1) {
      const x = Number(((i / count) * beats).toFixed(4));
      events.set(x, Math.min(1, (events.get(x) || 0) + weight));
    }
  };
  addLayer(a, 1 - mix * 0.45);
  addLayer(b, 0.35 + mix * 0.65);

  const times = [...events.keys()].sort((u, v) => u - v);
  const maxVal = Math.max(0.01, ...events.values());
  const pts = [{ x: 0, y: floor, tension: 0 }];

  for (let i = 0; i < times.length; i += 1) {
    const x0 = times[i];
    const xNext = i + 1 < times.length ? times[i + 1] : beats;
    const span = xNext - x0;
    const peak = floor + (1 - floor) * (events.get(x0) / maxVal);
    if (x0 > 1e-4) pts.push({ x: x0, y: floor, tension: 0 });
    const xPeak = Math.min(beats - 1e-4, x0 + Math.min(0.06, span * 0.12));
    pts.push({ x: xPeak, y: peak, tension });
    pts.push({ x: Math.min(beats, xNext - 0.002), y: floor, tension: 0 });
  }
  const segments = msegPointsToSegments(pts, beats);
  return {
    beats,
    segments,
    svg: serializeZebraSvg(segments),
    summary: `Polyrhythm ${a}:${b} (${beats} beats)`,
  };
}

function generateRatchet(p) {
  const beats = Math.max(1, Math.min(16, Number(p.beats) || 4));
  const style = p.ratchetStyle || 'pump';
  const tension = Math.max(-0.95, Math.min(0.95, Number(p.tension) || 0.45));
  const floor = Math.max(0, Math.min(0.6, Number(p.floor) || 0));
  const steps = Math.max(2, Math.min(24, Math.round(p.steps) || 8));

  const pts = [];
  if (style === 'pump') {
    // Classic sidechain ducking pump on every beat
    const pumps = Math.max(1, Math.round(beats));
    for (let i = 0; i < pumps; i += 1) {
      const x0 = i;
      const xDuck = x0 + 0.03;
      const xRise = x0 + 0.88;
      const xEnd = i + 1;
      pts.push({ x: x0, y: i === 0 ? floor : 0.95, tension: 0 });
      pts.push({ x: xDuck, y: floor, tension: -Math.abs(tension) });
      pts.push({ x: xRise, y: 1.0, tension: 0.2 });
      pts.push({ x: xEnd - 0.002, y: i === pumps - 1 ? floor : 0.95, tension: 0 });
    }
  } else if (style === 'riser') {
    // Stepped rhythmic riser that climbs to 1.0
    const len = beats / steps;
    pts.push({ x: 0, y: floor, tension: 0 });
    for (let i = 0; i < steps; i += 1) {
      const x0 = i * len;
      const level = floor + (1 - floor) * ((i + 1) / steps);
      pts.push({ x: x0 + len * 0.08, y: level, tension });
      pts.push({ x: (i + 1) * len - 0.002, y: floor + (level - floor) * 0.35, tension: 0 });
    }
    pts.push({ x: beats, y: floor, tension: 0 });
  } else if (style === 'trill') {
    // Accelerating ratchet trill (1x -> 2x -> 4x -> 8x)
    const freqs = [1, 2, 4, 8];
    const segBeat = beats / freqs.length;
    pts.push({ x: 0, y: floor, tension: 0 });
    let cursor = 0;
    for (let g = 0; g < freqs.length; g += 1) {
      const n = freqs[g];
      const w = segBeat / n;
      for (let k = 0; k < n; k += 1) {
        const x0 = cursor + k * w;
        const peak = 0.65 + 0.35 * ((g + k / n) / freqs.length);
        pts.push({ x: x0 + w * 0.08, y: peak, tension });
        pts.push({ x: Math.min(beats, x0 + w - 0.002), y: floor, tension: 0 });
      }
      cursor += segBeat;
    }
  } else {
    // Stutter gate with alternating half/full heights
    const len = beats / steps;
    const rng = mulberry32(p.seed);
    pts.push({ x: 0, y: floor, tension: 0 });
    for (let i = 0; i < steps; i += 1) {
      const x0 = i * len;
      const on = i % 3 !== 2 || rng() > 0.45;
      const peak = on ? (i % 4 === 0 ? 1.0 : 0.65 + rng() * 0.3) : floor;
      pts.push({ x: x0 + len * 0.06, y: peak, tension });
      pts.push({ x: (i + 1) * len - 0.002, y: floor, tension: 0 });
    }
  }

  const segments = msegPointsToSegments(pts, beats);
  return {
    beats,
    segments,
    svg: serializeZebraSvg(segments),
    summary: `${style[0].toUpperCase() + style.slice(1)} (${beats} beats)`,
  };
}

function generateStepSequencer(p) {
  const beats = Math.max(1, Math.min(16, Number(p.beats) || 4));
  const rawSteps = Array.isArray(p.stepValues) && p.stepValues.length >= 4
    ? p.stepValues
    : DEFAULT_STEP_VALUES;
  const count = Math.max(4, Math.min(32, rawSteps.length));
  const stepLen = beats / count;
  const floor = Math.max(0, Math.min(0.5, Number(p.floor) || 0));
  const tension = Math.max(-0.95, Math.min(0.95, Number(p.tension) || 0.45));
  const gate = Math.max(0.2, Math.min(1.0, Number(p.stepGate) || 0.82));

  const pts = [{ x: 0, y: floor, tension: 0 }];
  let activeCount = 0;
  for (let i = 0; i < count; i += 1) {
    const val = Math.max(0, Math.min(1, Number(rawSteps[i]) || 0));
    if (val < 0.04) continue;
    activeCount += 1;
    const x0 = i * stepLen;
    const peak = floor + (1 - floor) * val;
    if (x0 > 1e-4) pts.push({ x: x0, y: floor, tension: 0 });
    const xPeak = Math.min(beats - 1e-4, x0 + stepLen * 0.09);
    const xEnd = Math.min(beats, x0 + stepLen * gate - 0.002);
    pts.push({ x: xPeak, y: peak, tension });
    if (xEnd > xPeak + 1e-4) pts.push({ x: xEnd, y: floor, tension: 0 });
  }
  if (pts[pts.length - 1].x < beats - 1e-4) {
    pts.push({ x: beats, y: floor, tension: 0 });
  }
  const segments = msegPointsToSegments(pts, beats);
  return {
    beats,
    segments,
    svg: serializeZebraSvg(segments),
    summary: `Step sequencer (${activeCount}/${count} hits, ${beats} beats)`,
  };
}

/** Generate MSEG segments & Zebra 3 SVG from declarative parameters. */
export function generateMseg(params = {}) {
  const p = { ...MSEG_DEFAULTS, ...params };
  if (p.mode === 'bounce') return generateBounce(p);
  if (p.mode === 'polyrhythm') return generatePolyrhythm(p);
  if (p.mode === 'steps') return generateStepSequencer(p);
  if (p.mode === 'ratchet') return generateRatchet(p);
  return generateEuclidean(p);
}

/**
 * Extract a smooth unipolar envelope [0..1] from mono audio samples and fit it
 * into Zebra 3 MSEG cubic Bézier segments.
 */
export function extractAudioEnvelope(samples, sampleRate, { beats = 4, maxAnchors = 24, smooth = 0.25, gate = 0 } = {}) {
  if (!samples?.length || !(sampleRate > 0)) {
    throw new Error('No audio samples to analyze.');
  }
  const bins = 256;
  const env = new Float32Array(bins);
  const hop = samples.length / bins;
  let peak = 0;
  for (let i = 0; i < bins; i += 1) {
    const start = Math.floor(i * hop);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * hop)));
    let sumSq = 0;
    let localPeak = 0;
    for (let j = start; j < end; j += 1) {
      const v = Math.abs(samples[j]);
      sumSq += v * v;
      if (v > localPeak) localPeak = v;
    }
    const rms = Math.sqrt(sumSq / (end - start));
    // Blend RMS + peak so transients stay punchy while tails stay smooth
    const val = 0.55 * rms + 0.45 * localPeak;
    env[i] = val;
    if (val > peak) peak = val;
  }
  const gateFloor = Math.max(0, Math.min(0.75, Number(gate) || 0));
  if (peak > 1e-6) {
    for (let i = 0; i < bins; i += 1) {
      let norm = Math.min(1, env[i] / peak);
      if (gateFloor > 0) {
        norm = norm <= gateFloor ? 0 : (norm - gateFloor) / (1 - gateFloor);
      }
      env[i] = norm;
    }
  }
  const segments = fitWaveformToBezier(env, { maxAnchors, mode: 'mseg', beats, smooth });
  return {
    beats,
    envelope: env,
    segments,
    svg: serializeZebraSvg(segments),
    summary: `Audio envelope (${segments.length} curves, ${beats} beats)`,
  };
}

/**
 * Generate a multi-slot morph set (2..7 curves) for Zebra 3's MSEG timeline.
 * Each slot evolves a meaningful musical axis (bounce gravity/density, Euclidean
 * pulse density, polyrhythm meter crossfade, ratchet energy, or audio slices/detail)
 * so the user can paste slots 1..N into Zebra 3 and sweep the MSEG Morph knob.
 */
export function generateMsegMorphSet(params = {}, {
  slots = 4,
  audioSamples = null,
  audioRate = 44100,
  audioAxis = 'slices', // slices | detail
} = {}) {
  const p = { ...MSEG_DEFAULTS, ...params };
  const count = Math.max(2, Math.min(7, Math.round(slots) || 4));
  const beats = Math.max(1, Math.min(16, Number(p.beats) || 4));
  const widthX = beats * 100;
  const lerp = (a, b, t) => a + (b - a) * t;
  const out = [];

  for (let i = 0; i < count; i += 1) {
    const t = count > 1 ? i / (count - 1) : 0;
    let res;
    let label;

    if (p.mode === 'envelope' && audioSamples?.length) {
      const maxAnchors = Math.max(6, Math.min(48, Math.round(p.maxAnchors) || 24));
      const smooth = Math.max(0, Math.min(1, Number(p.smooth) ?? 0.25));
      const gate = Math.max(0, Math.min(0.75, Number(p.gate) || 0));
      if (audioAxis === 'slices' && audioSamples.length >= count * 256) {
        const sliceLen = Math.floor(audioSamples.length / count);
        const start = i * sliceLen;
        const end = i === count - 1 ? audioSamples.length : start + sliceLen;
        res = extractAudioEnvelope(audioSamples.subarray(start, end), audioRate, {
          beats,
          maxAnchors,
          smooth,
          gate,
        });
        label = `Slice ${i + 1}/${count}`;
      } else {
        const slotSmooth = Number(lerp(0.65, 0.04, t).toFixed(2));
        const slotAnchors = Math.max(6, Math.round(lerp(Math.min(10, maxAnchors), maxAnchors, t)));
        res = extractAudioEnvelope(audioSamples, audioRate, {
          beats,
          maxAnchors: slotAnchors,
          smooth: slotSmooth,
          gate,
        });
        label = `${Math.round(t * 100)}% detail`;
      }
    } else if (p.mode === 'bounce') {
      const baseBounces = Math.max(2, Math.min(14, Math.round(p.bounces) || 7));
      const baseGravity = Math.max(0.5, Math.min(0.9, Number(p.gravity) || 0.72));
      const loB = Math.max(2, baseBounces - 3);
      const hiB = Math.min(14, Math.max(loB + 2, baseBounces + 3));
      const loG = Math.max(0.5, baseGravity - 0.14);
      const hiG = Math.min(0.9, Math.max(loG + 0.12, baseGravity + 0.14));
      const slotBounces = Math.round(lerp(loB, hiB, t));
      const slotGravity = Number(lerp(loG, hiG, t).toFixed(2));
      res = generateMseg({ ...p, bounces: slotBounces, gravity: slotGravity });
      label = `${slotBounces}× · g=${slotGravity.toFixed(2)}`;
    } else if (p.mode === 'polyrhythm') {
      const mix = Number(t.toFixed(2));
      res = generateMseg({ ...p, polyMix: mix });
      label = `${p.polyA}:${p.polyB} (${Math.round(t * 100)}%)`;
    } else if (p.mode === 'steps') {
      const base = Array.isArray(p.stepValues) && p.stepValues.length >= 4 ? p.stepValues : DEFAULT_STEP_VALUES;
      // Evolve from sparse accented hits -> full painted groove -> tighter energetic gate
      const thresh = lerp(0.65, 0.0, t);
      const slotSteps = base.map((v) => (v >= thresh ? Math.min(1, v * lerp(0.85, 1.12, t)) : 0));
      const slotGate = Number(lerp(0.95, Math.max(0.35, (p.stepGate || 0.82) * 0.65), t).toFixed(2));
      res = generateMseg({ ...p, mode: 'steps', stepValues: slotSteps, stepGate: slotGate });
      label = `Steps ${Math.round(t * 100)}%`;
    } else if (p.mode === 'ratchet') {
      const baseSteps = Math.max(3, Math.min(24, Math.round(p.steps) || 12));
      const loS = Math.max(3, Math.round(baseSteps * 0.5));
      const hiS = Math.min(24, Math.max(loS + 2, Math.round(baseSteps * 1.5)));
      const slotSteps = Math.round(lerp(loS, hiS, t));
      const slotTension = Number(lerp(-0.25, 0.75, t).toFixed(2));
      res = generateMseg({ ...p, steps: slotSteps, tension: slotTension });
      label = `${p.ratchetStyle} · ${slotSteps}st`;
    } else {
      // Euclidean (or envelope fallback): ramp pulse density from sparse to dense
      const steps = Math.max(3, Math.min(24, Math.round(p.steps) || 16));
      const basePulses = Math.max(1, Math.min(steps, Math.round(p.pulses) || 5));
      const loP = Math.max(1, Math.min(steps - 1, Math.round(basePulses * 0.45)));
      const hiP = Math.min(steps, Math.max(loP + 1, Math.round(basePulses * 1.65)));
      const slotPulses = Math.max(1, Math.min(steps, Math.round(lerp(loP, hiP, t))));
      res = generateMseg({ ...p, mode: 'euclidean', steps, pulses: slotPulses });
      label = `E(${slotPulses},${steps})`;
    }

    const sampled = sampleSegments(res.segments, 256, { mode: 'mseg', xStart: 0, xEnd: widthX });
    out.push({
      slotIndex: i + 1,
      totalSlots: count,
      label,
      beats: res.beats,
      segments: res.segments,
      svg: res.svg,
      uhe: serializeUheBezier(res.segments, { curveId: i + 1, widthX }),
      summary: res.summary,
      sampled,
    });
  }

  return out;
}

/** Linearly morph between an ordered array of sampled Float32Array curves at position `pos` in [0..1]. */
export function morphSampledCurves(curves, pos = 0) {
  if (!curves?.length) return new Float32Array(0);
  if (curves.length === 1) return curves[0];
  const clamped = Math.max(0, Math.min(1, Number(pos) || 0));
  const scaled = clamped * (curves.length - 1);
  const i0 = Math.floor(scaled);
  const i1 = Math.min(curves.length - 1, i0 + 1);
  const frac = scaled - i0;
  const a = curves[i0];
  const b = curves[i1];
  const len = Math.min(a.length, b.length);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = a[i] * (1 - frac) + b[i] * frac;
  }
  return out;
}

/** Combine an array of morph slots into one multi-curve `// u-he Bezier Curve` block (Curve ID = 1..N). */
export function serializeMultiUheBezier(morphSet) {
  if (!morphSet?.length) return '';
  const blocks = ['// u-he Bezier Curve', '// Version 1.0'];
  morphSet.forEach((slot, idx) => {
    const widthX = (slot.beats || 4) * 100;
    const single = serializeUheBezier(slot.segments, { curveId: idx + 1, widthX });
    const body = single.split(/\r?\n/).slice(2).join('\n').trim();
    if (body) blocks.push(body);
  });
  return blocks.join('\n') + '\n';
}

/** Package an entire edited Morph Set into a downloadable .zip (SVG + native Bezier + Bitwig .bwcurve + README). */
export async function buildMorphSetZip(morphSet, baseName = 'zebra3-morph-set', { bitwigCategory = 'Envelope' } = {}) {
  if (!morphSet?.length) throw new Error('No morph set slots to export.');
  const enc = new TextEncoder();
  const safeBase = String(baseName || 'zebra3-morph-set')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'zebra3-morph-set';
  const files = [];
  const readmeLines = [
    `Zebra 3 & Bitwig Spline Studio — Morph Set (${morphSet.length} slots)`,
    `Generated by https://kyle-beck.com/tools/zebra-spline-studio/`,
    '',
    'How to load into u-he Zebra 3 MSEG:',
    '1. Open an MSEG in Zebra 3 and create/select curve slots 1..' + morphSet.length + ' on the MSEG timeline.',
    '2. For each slot, open the matching file in svg/ (or bezier/), copy its full text,',
    '   right-click Zebra 3\'s MSEG curve display, and choose Paste.',
    '3. Modulate the MSEG Morph parameter to sweep smoothly through all ' + morphSet.length + ' curves.',
    '',
    'How to load into Bitwig Studio (Curves, Segments, Slopes, Scrawl, Transfer):',
    '1. Drag any .bwcurve file from bitwig/ straight onto Bitwig\'s curve editor,',
    '   or copy the folder into ~/Documents/Bitwig Studio/Library/Curves/.',
    '',
    'Included slots:',
  ];

  morphSet.forEach((slot, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    const lbl = String(slot.label || `slot-${num}`)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || `slot-${num}`;
    const beats = slot.beats || 4;
    const widthX = beats * 100;
    const svg = slot.svg || serializeZebraSvg(slot.segments);
    const uhe = slot.uhe || serializeUheBezier(slot.segments, { curveId: idx + 1, widthX });
    const bwcurve = encodeBitwigBwcurve(slot.segments, {
      beats,
      name: `${safeBase} Slot ${idx + 1} (${slot.label || lbl})`,
      category: bitwigCategory,
      tags: ['spline-studio', 'morph-set'],
    });
    files.push({ name: `${safeBase}/svg/slot-${num}-${lbl}.svg`, data: enc.encode(svg) });
    files.push({ name: `${safeBase}/bezier/slot-${num}-${lbl}.txt`, data: enc.encode(uhe) });
    files.push({ name: `${safeBase}/bitwig/slot-${num}-${lbl}.bwcurve`, data: bwcurve });
    readmeLines.push(`  - Slot ${idx + 1}: ${slot.label || lbl} (${slot.segments?.length || 0} Bézier segments)`);
  });

  files.push({
    name: `${safeBase}/all-slots-bezier.txt`,
    data: enc.encode(serializeMultiUheBezier(morphSet)),
  });
  files.push({
    name: `${safeBase}/README.txt`,
    data: enc.encode(readmeLines.join('\n') + '\n'),
  });

  const zip = await zipFiles(files);
  return { zip, filename: `${safeBase}.zip`, fileCount: files.length };
}
