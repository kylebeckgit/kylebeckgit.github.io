// Two-way Hive 2 .uhm <-> Zebra 3 Oscillator Spline (SVG) converter + 32-bit float WAV exporter.
// Self-contained DSP (radix-2 FFT + safe .uhm expression evaluator) so this module has zero
// cross-dependencies with other tools.

import {
  fitWaveformToBezier, parseZebraCurve, sampleSegments,
  serializeUheBezier, serializeZebraSvg, waveformMatchPercent,
} from './svg.js';
import { zipFiles } from '../zebra-theme/zip.js';

export const FRAME_SIZE = 2048;

export const UHM_SAMPLES = [
  {
    id: 'folded-saw',
    label: 'Folded saw',
    script: `Info "Folded Analog Saw"
NumFrames=16
Wave "sin(2*pi*phase + 2.4*table*sin(2*pi*phase)) - 0.45*sin(4*pi*phase) + 0.22*sin(6*pi*phase)"
Normalize metric=peak base=each`,
  },
  {
    id: 'vocal-morph',
    label: 'Vocal formant',
    script: `Info "Vocal Formant Sweep"
NumFrames=16
Wave "0.6*sin(2*pi*phase) + 0.5*sin(2*pi*(3+4*table)*phase)*exp(-2.2*abs(phase-0.5)) + 0.25*sin(2*pi*2*phase)"
Normalize metric=peak base=each`,
  },
  {
    id: 'sync-lead',
    label: 'Hard sync sweep',
    script: `Info "Hard Sync Sweep"
NumFrames=16
Wave "sin(2*pi*phase*(1+3.5*table))*(1-phase)"
Normalize metric=peak base=each`,
  },
  {
    id: 'glass-bell',
    label: 'Glassy harmonic',
    script: `Info "Glassy Harmonic Morph"
NumFrames=16
Wave "sin(2*pi*phase) + (0.45*(1-table))*sin(2*pi*3*phase) + (0.55*table)*sin(2*pi*5*phase) + 0.2*sin(2*pi*7*phase)"
Normalize metric=peak base=each`,
  },
];

export const ZEBRA_SVG_EXAMPLE = `<?xml version="1.0" encoding="utf-8"?>
 <!-- Generator: u-he SVG support in Zebra3 -->
<svg version="1.2" baseProfile="tiny" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px" viewBox="0 0 100 100" overflow="visible" xml:space="preserve">
<g id="Curve">
\t<path fill="none" stroke="#00FF00" stroke-width="0.50" stroke-miterlimit="1" d="M0.00000,50.00000C40.00000,0.00000 88.00000,0.00000 128.00000,32.00000C160.00000,58.00000 180.00000,14.00000 200.00000,50.00000C220.00000,86.00000 240.00000,42.00000 272.00000,68.00000C312.00000,100.00000 360.00000,100.00000 400.00000,50.00000"/>
</g>
<g id="Segments">
\t<path fill="none" stroke="#FF8800" stroke-width="0.50" stroke-miterlimit="1" d=""/>
</g>
</svg>`;

export const ZEBRA_WAV_DEMOS = [
  { id: 'saw-folded-bell', label: 'Demo: Saw → Folded Bell (101f)' },
  { id: 'cosine-vocal-sweep', label: 'Demo: Cosine → Vocal Sweep (101f)' },
];

/**
 * Generate a musical 101-frame Zebra 3-style wavetable (matching Zebra 3's
 * 101-frame .wav export) for instant zero-upload demoing.
 */
export function buildDemoZebraWavFrames(demoId = 'saw-folded-bell') {
  const numFrames = 101;
  const frames = [];
  for (let f = 0; f < numFrames; f += 1) {
    const t = f / (numFrames - 1);
    const arr = new Float32Array(FRAME_SIZE);
    let peak = 0;
    for (let i = 0; i < FRAME_SIZE; i += 1) {
      const ph = (2 * Math.PI * i) / FRAME_SIZE;
      let v = 0;
      if (demoId === 'cosine-vocal-sweep') {
        // Warm cosine evolving into shifting vowel formant clusters (oo -> ah -> ee)
        const f1 = 2 + 4 * t;
        const f2 = 6 + 10 * t * t;
        const base = -Math.cos(ph);
        const vowel = 0.55 * Math.sin(Math.round(f1) * ph) * (1 - 0.3 * Math.cos(ph))
          + 0.42 * Math.sin(Math.round(f2) * ph + 0.7 * t)
          + 0.25 * Math.sin((Math.round(f1) + 1) * ph);
        v = (1 - t * 0.72) * base + t * vowel;
      } else {
        // Bandlimited warm sawtooth -> asymmetric wavefold -> metallic bell harmonics
        let saw = 0;
        for (let k = 1; k <= 12; k += 1) saw += Math.sin(k * ph) / k;
        const folded = Math.sin(saw * (1.2 + 2.4 * t) + 0.6 * t * Math.sin(2 * ph));
        const bell = 0.75 * Math.sin(ph)
          + 0.45 * Math.sin(3 * ph + 0.4)
          + 0.38 * Math.sin(5 * ph)
          + 0.28 * Math.sin(7 * ph - 0.5)
          + 0.18 * Math.sin(11 * ph);
        const wSaw = Math.max(0, 1 - t * 1.6);
        const wFold = Math.sin(Math.PI * t);
        const wBell = Math.max(0, (t - 0.35) / 0.65);
        v = wSaw * saw * 0.65 + wFold * folded * 0.85 + wBell * bell * 0.7;
      }
      arr[i] = v;
      peak = Math.max(peak, Math.abs(v));
    }
    if (peak > 1e-8) {
      for (let i = 0; i < FRAME_SIZE; i += 1) arr[i] /= peak;
    }
    frames.push(arr);
  }
  return frames;
}

// --- Self-contained radix-2 FFT ---
const fftCache = new Map();
function fftPlan(n) {
  let plan = fftCache.get(n);
  if (plan) return plan;
  const bits = Math.log2(n) | 0;
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i += 1) {
    let x = i; let y = 0;
    for (let b = 0; b < bits; b += 1) { y = (y << 1) | (x & 1); x >>>= 1; }
    rev[i] = y;
  }
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i += 1) {
    const a = (-2 * Math.PI * i) / n;
    cos[i] = Math.cos(a);
    sin[i] = Math.sin(a);
  }
  plan = { n, rev, cos, sin };
  fftCache.set(n, plan);
  return plan;
}

export function fft(re, im, inverse = false) {
  const n = re.length;
  const { rev, cos, sin } = fftPlan(n);
  for (let i = 0; i < n; i += 1) {
    const j = rev[i];
    if (j > i) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  const sign = inverse ? -1 : 1;
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >>> 1;
    const step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = 0; j < half; j += 1) {
        const k = j * step;
        const wr = cos[k];
        const wi = sign * sin[k];
        const idx = i + j + half;
        const tr = wr * re[idx] - wi * im[idx];
        const ti = wr * im[idx] + wi * re[idx];
        re[idx] = re[i + j] - tr;
        im[idx] = im[i + j] - ti;
        re[i + j] += tr;
        im[i + j] += ti;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i += 1) { re[i] /= n; im[i] /= n; }
  }
}

// --- Safe recursive-descent expression parser for Hive 2 .uhm formulas ---
function compileUhmExpr(expr) {
  const tokens = tokenizeExpr(expr);
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  function parseTernary() {
    let node = parseCompare();
    if (peek()?.t === '?') {
      next();
      const yes = parseTernary();
      if (peek()?.t === ':') next();
      const no = parseTernary();
      const cond = node;
      node = (env) => (cond(env) > 0 ? yes(env) : no(env));
    }
    return node;
  }

  function parseCompare() {
    let left = parseAdd();
    while (peek() && ['<', '>', '<=', '>=', '==', '!='].includes(peek().t)) {
      const op = next().t;
      const right = parseAdd();
      const a = left;
      left = (env) => {
        const l = a(env); const r = right(env);
        if (op === '<') return l < r ? 1 : 0;
        if (op === '>') return l > r ? 1 : 0;
        if (op === '<=') return l <= r ? 1 : 0;
        if (op === '>=') return l >= r ? 1 : 0;
        if (op === '==') return Math.abs(l - r) < 1e-9 ? 1 : 0;
        return Math.abs(l - r) >= 1e-9 ? 1 : 0;
      };
    }
    return left;
  }

  function parseAdd() {
    let left = parseMul();
    while (peek() && (peek().t === '+' || peek().t === '-')) {
      const op = next().t;
      const right = parseMul();
      const a = left;
      left = op === '+' ? (env) => a(env) + right(env) : (env) => a(env) - right(env);
    }
    return left;
  }

  function parseMul() {
    let left = parsePow();
    while (peek() && (peek().t === '*' || peek().t === '/' || peek().t === '%')) {
      const op = next().t;
      const right = parsePow();
      const a = left;
      left = op === '*'
        ? (env) => a(env) * right(env)
        : op === '/'
          ? (env) => { const d = right(env); return Math.abs(d) < 1e-12 ? 0 : a(env) / d; }
          : (env) => { const d = right(env); return Math.abs(d) < 1e-12 ? 0 : a(env) % d; };
    }
    return left;
  }

  function parsePow() {
    let left = parseUnary();
    if (peek()?.t === '^') {
      next();
      const right = parsePow();
      const a = left;
      left = (env) => Math.pow(a(env), right(env));
    }
    return left;
  }

  function parseUnary() {
    if (peek()?.t === '-') { next(); const a = parseUnary(); return (env) => -a(env); }
    if (peek()?.t === '+') { next(); return parseUnary(); }
    return parsePrimary();
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) return () => 0;
    if (tok.t === 'num') { next(); const v = tok.v; return () => v; }
    if (tok.t === '(') {
      next();
      const inner = parseTernary();
      if (peek()?.t === ')') next();
      return inner;
    }
    if (tok.t === 'id') {
      next();
      const name = tok.v.toLowerCase();
      if (peek()?.t === '(') {
        next();
        const args = [];
        while (peek() && peek().t !== ')') {
          args.push(parseTernary());
          if (peek()?.t === ',') next();
        }
        if (peek()?.t === ')') next();
        return makeFn(name, args);
      }
      return makeVar(name);
    }
    next();
    return () => 0;
  }

  return parseTernary();
}

function tokenizeExpr(expr) {
  const out = [];
  const s = String(expr || '');
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    const two = s.slice(i, i + 2);
    if (['<=', '>=', '==', '!='].includes(two)) { out.push({ t: two }); i += 2; continue; }
    if ('+-*/%^(),?:<>'.includes(ch)) { out.push({ t: ch }); i += 1; continue; }
    if (/[0-9.]/.test(ch)) {
      const m = s.slice(i).match(/^(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/);
      if (m) { out.push({ t: 'num', v: Number(m[0]) }); i += m[0].length; continue; }
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const m = s.slice(i).match(/^[a-zA-Z_][a-zA-Z0-9_]*/);
      if (m) { out.push({ t: 'id', v: m[0] }); i += m[0].length; continue; }
    }
    i += 1;
  }
  return out;
}

function makeVar(name) {
  if (name === 'pi') return () => Math.PI;
  if (name === 'e') return () => Math.E;
  if (name === 'phase') return (e) => e.phase;
  if (name === 'frame') return (e) => e.frame;
  if (name === 'table') return (e) => e.table;
  if (name === 'index') return (e) => e.index;
  if (name === 'x') return (e) => e.x;
  if (name === 'y') return (e) => e.y;
  if (name === 'rand') return (e) => e.rand();
  if (name === 'randf') return (e) => e.randf;
  return (e) => (name in e.vars ? e.vars[name] : 0);
}

function makeFn(name, args) {
  const a0 = args[0] || (() => 0);
  const a1 = args[1] || (() => 0);
  const a2 = args[2] || (() => 0);
  switch (name) {
    case 'sin': return (e) => Math.sin(a0(e));
    case 'cos': return (e) => Math.cos(a0(e));
    case 'tan': return (e) => Math.tan(a0(e));
    case 'asin': return (e) => Math.asin(Math.max(-1, Math.min(1, a0(e))));
    case 'acos': return (e) => Math.acos(Math.max(-1, Math.min(1, a0(e))));
    case 'atan': return (e) => Math.atan(a0(e));
    case 'sinh': return (e) => Math.sinh(a0(e));
    case 'cosh': return (e) => Math.cosh(a0(e));
    case 'tanh': return (e) => Math.tanh(a0(e));
    case 'abs': return (e) => Math.abs(a0(e));
    case 'sqrt': return (e) => Math.sqrt(Math.max(0, a0(e)));
    case 'exp': return (e) => Math.exp(Math.max(-40, Math.min(40, a0(e))));
    case 'log': return (e) => Math.log(Math.max(1e-12, a0(e)));
    case 'log10': return (e) => Math.log10(Math.max(1e-12, a0(e)));
    case 'floor': return (e) => Math.floor(a0(e));
    case 'ceil': return (e) => Math.ceil(a0(e));
    case 'round': return (e) => Math.round(a0(e));
    case 'frac': return (e) => { const v = a0(e); return v - Math.floor(v); };
    case 'sign': return (e) => Math.sign(a0(e));
    case 'pow': return (e) => Math.pow(a0(e), a1(e));
    case 'min': return (e) => Math.min(a0(e), a1(e));
    case 'max': return (e) => Math.max(a0(e), a1(e));
    case 'select': return (e) => (a0(e) > 0 ? a2(e) : a1(e));
    case 'lowpass': return (e) => {
      const x = a0(e); const c = Math.max(0.001, Math.min(1, a1(e)));
      e.lp += c * (x - e.lp);
      return e.lp;
    };
    case 'highpass': return (e) => {
      const x = a0(e); const c = Math.max(0.001, Math.min(1, a1(e)));
      e.hp += c * (x - e.hp);
      return x - e.hp;
    };
    case 'main_fi': return (e) => {
      const fi = Math.max(0, Math.min(e.numFrames - 1, Math.round(a0(e))));
      const idx = ((Math.round(a1(e)) % FRAME_SIZE) + FRAME_SIZE) % FRAME_SIZE;
      return e.frames[fi][idx];
    };
    case 'main_fx': return (e) => {
      const fi = Math.max(0, Math.min(e.numFrames - 1, Math.round(a0(e))));
      const idx = ((Math.floor(a1(e) * FRAME_SIZE) % FRAME_SIZE) + FRAME_SIZE) % FRAME_SIZE;
      return e.frames[fi][idx];
    };
    default: return () => 0;
  }
}

function parseAttrs(line) {
  const attrs = {};
  for (const m of line.matchAll(/(\w+)\s*=\s*([^\s"]+)/g)) {
    attrs[m[1].toLowerCase()] = m[2];
  }
  const q = line.match(/"([^"]*)"/);
  return { attrs, formula: q ? q[1] : '' };
}

function applyBlend(prev, val, mode) {
  if (mode === 'add') return prev + val;
  if (mode === 'sub') return prev - val;
  if (mode === 'multiply') return prev * val;
  if (mode === 'multiplyabs') return prev * Math.abs(val);
  if (mode === 'min') return Math.min(prev, val);
  if (mode === 'max') return Math.max(prev, val);
  return val;
}

/**
 * Evaluate a Hive 2 .uhm script into an array of Float32Array(2048) frames.
 */
export function evaluateUhmScript(script) {
  const lines = String(script || '').split(/\r?\n/).map((l) => l.replace(/\/\/.*$/, '').trim()).filter(Boolean);
  let numFrames = 16;
  let info = 'UHM Wavetable';

  for (const line of lines) {
    const nf = line.match(/^NumFrames\s*=\s*(\d+)/i);
    if (nf) numFrames = Math.max(1, Math.min(256, Number(nf[1])));
    const inf = line.match(/^Info\s+"([^"]*)"/i);
    if (inf) info = inf[1] || info;
  }

  const frames = Array.from({ length: numFrames }, () => new Float32Array(FRAME_SIZE));
  let seed = 1337;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };

  for (const line of lines) {
    const cmd = (line.match(/^([A-Za-z]+)/)?.[1] || '').toLowerCase();
    if (!cmd || cmd === 'info' || cmd === 'numframes' || cmd === 'seed' || cmd === 'export') continue;
    const { attrs, formula } = parseAttrs(line);
    const start = Math.max(0, Math.min(numFrames - 1, attrs.start != null ? Number(attrs.start) : 0));
    const end = Math.max(start, Math.min(numFrames - 1, attrs.end != null ? Number(attrs.end) : numFrames - 1));
    const blend = (attrs.blend || 'replace').toLowerCase();

    if (cmd === 'wave' && formula) {
      const fn = compileUhmExpr(formula);
      for (let f = start; f <= end; f += 1) {
        const table = numFrames > 1 ? f / (numFrames - 1) : 0;
        const nextFrame = new Float32Array(FRAME_SIZE);
        const env = { phase: 0, frame: f, table, index: 0, x: 0, y: 0, rand, randf: rand(), lp: 0, hp: 0, vars: {}, frames, numFrames };
        for (let i = 0; i < FRAME_SIZE; i += 1) {
          env.index = i;
          env.phase = i / FRAME_SIZE;
          env.x = frames[f][i];
          const val = fn(env);
          const safe = Number.isFinite(val) ? val : 0;
          nextFrame[i] = applyBlend(frames[f][i], safe, blend);
          env.y = nextFrame[i];
        }
        frames[f] = nextFrame;
      }
    } else if ((cmd === 'spectrum' || cmd === 'phase') && formula) {
      const fn = compileUhmExpr(formula);
      const lowest = Math.max(1, Number(attrs.lowest ?? 1));
      const highest = Math.min(FRAME_SIZE / 2 - 1, Number(attrs.highest ?? 256));
      for (let f = start; f <= end; f += 1) {
        const table = numFrames > 1 ? f / (numFrames - 1) : 0;
        const re = new Float64Array(FRAME_SIZE);
        const im = new Float64Array(FRAME_SIZE);
        re.set(frames[f]);
        fft(re, im, false);
        const env = { phase: 0, frame: f, table, index: 0, x: 0, y: 0, rand, randf: rand(), lp: 0, hp: 0, vars: {}, frames, numFrames };
        for (let k = lowest; k <= highest; k += 1) {
          env.index = k;
          env.phase = k / Math.max(1, highest);
          const mag = Math.hypot(re[k], im[k]) / (FRAME_SIZE / 2);
          const ang = Math.atan2(im[k], re[k]);
          env.x = cmd === 'spectrum' ? mag : ang;
          const outVal = fn(env);
          const safe = Number.isFinite(outVal) ? outVal : 0;
          const nextMag = cmd === 'spectrum' ? Math.max(0, applyBlend(mag, safe, blend)) : mag;
          const nextAng = cmd === 'phase' ? applyBlend(ang, safe, blend) : ang;
          re[k] = nextMag * (FRAME_SIZE / 2) * Math.cos(nextAng);
          im[k] = nextMag * (FRAME_SIZE / 2) * Math.sin(nextAng);
          re[FRAME_SIZE - k] = re[k];
          im[FRAME_SIZE - k] = -im[k];
        }
        fft(re, im, true);
        for (let i = 0; i < FRAME_SIZE; i += 1) frames[f][i] = re[i];
      }
    } else if (cmd === 'interpolate') {
      // Linear/morph interpolation between start..end if specified, else populated keyframes
      if (attrs.start != null || attrs.end != null) {
        const f0 = start;
        const f1 = end;
        for (let f = f0 + 1; f < f1; f += 1) {
          const t = (f - f0) / (f1 - f0);
          for (let i = 0; i < FRAME_SIZE; i += 1) {
            frames[f][i] = frames[f0][i] * (1 - t) + frames[f1][i] * t;
          }
        }
      } else {
        const keys = [];
        for (let f = 0; f < numFrames; f += 1) {
          let energy = 0;
          for (let i = 0; i < FRAME_SIZE; i += 1) energy += Math.abs(frames[f][i]);
          if (energy > 1e-6) keys.push(f);
        }
        for (let k = 0; k < keys.length - 1; k += 1) {
          const f0 = keys[k];
          const f1 = keys[k + 1];
          for (let f = f0 + 1; f < f1; f += 1) {
            const t = (f - f0) / (f1 - f0);
            for (let i = 0; i < FRAME_SIZE; i += 1) {
              frames[f][i] = frames[f0][i] * (1 - t) + frames[f1][i] * t;
            }
          }
        }
      }
    } else if (cmd === 'normalize') {
      const base = (attrs.base || 'each').toLowerCase();
      if (base === 'all') {
        let peak = 0;
        for (let f = start; f <= end; f += 1) {
          for (let i = 0; i < FRAME_SIZE; i += 1) peak = Math.max(peak, Math.abs(frames[f][i]));
        }
        if (peak > 1e-8) {
          for (let f = start; f <= end; f += 1) {
            for (let i = 0; i < FRAME_SIZE; i += 1) frames[f][i] /= peak;
          }
        }
      } else {
        for (let f = start; f <= end; f += 1) {
          let mean = 0;
          for (let i = 0; i < FRAME_SIZE; i += 1) mean += frames[f][i];
          mean /= FRAME_SIZE;
          let peak = 0;
          for (let i = 0; i < FRAME_SIZE; i += 1) {
            frames[f][i] -= mean;
            peak = Math.max(peak, Math.abs(frames[f][i]));
          }
          if (peak > 1e-8) {
            for (let i = 0; i < FRAME_SIZE; i += 1) frames[f][i] /= peak;
          }
        }
      }
    }
  }

  return { info, numFrames, frames };
}

/** Convert one frame from a .uhm evaluation into Zebra 3 Oscillator SVG + native u-he Bezier Curve. */
export function uhmFrameToZebraSvg(frame, { maxAnchors = 16, smooth = 0, morphType = 'Peaks And Valleys', curveId = 1 } = {}) {
  const segments = fitWaveformToBezier(frame, { maxAnchors, mode: 'osc', smooth });
  const svg = serializeZebraSvg(segments);
  const uhe = serializeUheBezier(segments, { morphType, curveId, widthX: 400 });
  const resampled = sampleSegments(segments, frame.length, { mode: 'osc', xStart: 0, xEnd: 400 });
  const match = waveformMatchPercent(frame, resampled);
  return { segments, svg, uhe, resampled, match, anchorCount: segments.length + 1 };
}

/**
 * Extract K evenly spaced keyframes across an entire wavetable movement (.uhm or .wav),
 * returning ready-to-paste Zebra 3 native Bezier + SVG curves for each keyframe.
 */
export function extractKeyframesForZebra(frames, {
  keyframeCount = 4,
  maxAnchors = 16,
  smooth = 0,
  morphType = 'Peaks And Valleys',
} = {}) {
  if (!frames?.length) return [];
  const total = frames.length;
  const k = Math.max(1, Math.min(total, Math.min(16, Math.round(keyframeCount))));
  const out = [];
  for (let i = 0; i < k; i += 1) {
    const frameIndex = k === 1 ? 0 : Math.round((i / (k - 1)) * (total - 1));
    const positionPct = k === 1 ? 0 : Math.round((i / (k - 1)) * 100);
    const fit = uhmFrameToZebraSvg(frames[frameIndex], { maxAnchors, smooth, morphType, curveId: i + 1 });
    out.push({
      keyIndex: i,
      frameIndex,
      positionPct,
      original: frames[frameIndex],
      ...fit,
    });
  }
  return out;
}

/** Extract harmonic cosine/sine coefficients (a_k, b_k) from a 2048-sample periodic frame. */
export function extractHarmonics(frame, maxHarmonics = 32) {
  const n = frame.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re.set(frame);
  fft(re, im, false);
  const count = Math.max(1, Math.min(Math.floor(n / 2) - 1, Math.round(maxHarmonics)));
  const scale = 2 / n;
  const list = [];
  for (let k = 1; k <= count; k += 1) {
    const a = re[k] * scale; // cos(2*pi*k*phase)
    const b = -im[k] * scale; // sin(2*pi*k*phase)
    const amp = Math.hypot(a, b);
    const phi = Math.atan2(a, b); // so a*cos + b*sin = amp * sin(2*pi*k*phase + phi)
    list.push({ k, a, b, amp, phi });
  }
  return list;
}

function fmt4(n) {
  return (Math.abs(n) < 5e-5 ? 0 : n).toFixed(4);
}

function normalizeFrame(raw) {
  const out = new Float32Array(raw.length);
  let mean = 0;
  for (let i = 0; i < raw.length; i += 1) mean += raw[i];
  mean /= raw.length || 1;
  let peak = 0;
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = raw[i] - mean;
    peak = Math.max(peak, Math.abs(out[i]));
  }
  if (peak > 1e-8) {
    for (let i = 0; i < out.length; i += 1) out[i] /= peak;
  }
  return out;
}

/**
 * Convert an array of wavetable frames (e.g. from Zebra 3's 101-frame .wav export
 * or multiple pasted Zebra 3 curves) into a morphing Hive 2 .uhm script.
 */
export function framesToUhm(frames, {
  keyframes = 8,
  harmonics = 28,
  numFrames = 64,
  name = 'Zebra 3 Morph',
} = {}) {
  if (!frames?.length) throw new Error('No wavetable frames to convert.');
  const total = frames.length;
  const targetFrames = Math.max(1, Math.min(256, Math.round(numFrames)));
  const kCount = total === 1 ? 1 : Math.max(2, Math.min(total, Math.min(16, Math.round(keyframes))));
  const safeName = String(name || 'Zebra 3 Morph')
    .replace(/→/g, 'to')
    .replace(/[—–]/g, '-')
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/"/g, '')
    .replace(/\s+/g, ' ')
    .trim() || 'Zebra 3 Morph';

  const lines = [
    `Info "${safeName} - converted via Wavetable Bridge"`,
    `NumFrames=${targetFrames}`,
  ];

  const pickedOrig = [];
  for (let idx = 0; idx < kCount; idx += 1) {
    const srcIdx = kCount === 1 ? 0 : Math.round((idx / (kCount - 1)) * (total - 1));
    const dstIdx = kCount === 1 ? 0 : Math.round((idx / (kCount - 1)) * (targetFrames - 1));
    const norm = normalizeFrame(frames[srcIdx]);
    pickedOrig.push({ dstIdx, norm });
    const list = extractHarmonics(norm, harmonics);
    const active = list.filter((h) => h.amp >= 0.003);
    const kept = active.length ? active : list.slice(0, 1);
    const scope = kCount === 1 ? '' : ` start=${dstIdx} end=${dstIdx}`;
    lines.push(`Wave${scope} "0"`);
    for (let i = 0; i < kept.length; i += 4) {
      const chunk = kept.slice(i, i + 4).map((h) => {
        const sign = h.phi >= 0 ? '+' : '-';
        return `${fmt4(h.amp)}*sin(2*pi*${h.k}*phase${sign}${fmt4(Math.abs(h.phi))})`;
      });
      lines.push(`Wave${scope} blend=add "${chunk.join(' + ')}"`);
    }
  }
  if (kCount > 1) {
    for (let i = 0; i < pickedOrig.length - 1; i += 1) {
      const a = pickedOrig[i].dstIdx;
      const b = pickedOrig[i + 1].dstIdx;
      if (b - a > 1) lines.push(`Interpolate start=${a} end=${b} type=morph1`);
    }
  }
  lines.push('Normalize metric=peak base=each');

  const script = lines.join('\n') + '\n';
  const rendered = evaluateUhmScript(script);
  let matchSum = 0;
  for (const p of pickedOrig) {
    matchSum += waveformMatchPercent(p.norm, rendered.frames[p.dstIdx]);
  }
  const match = Math.round((matchSum / pickedOrig.length) * 10) / 10;
  const origResampled = resampleFrameCount(frames.map(normalizeFrame), targetFrames);
  return {
    script,
    originalFrames: origResampled,
    originalWave: origResampled[0],
    renderedFrames: rendered.frames,
    match,
    harmonicCount: harmonics,
    keyframeCount: kCount,
  };
}

/**
 * Convert one or more Zebra 3 Oscillator curves (CopySVG OR native `// u-he Bezier Curve`)
 * into a clean Hive 2 .uhm script.
 */
export function zebraSvgToUhm(curveInput, { harmonics = 32, numFrames = 16, name = 'Zebra 3 Spline' } = {}) {
  const inputs = Array.isArray(curveInput) ? curveInput : [curveInput];
  const waves = [];
  for (const text of inputs) {
    const { segments } = parseZebraCurve(text);
    if (!segments.length) continue;
    waves.push(sampleSegments(segments, FRAME_SIZE, { mode: 'osc' }));
  }
  if (!waves.length) {
    throw new Error('Paste a valid Zebra 3 curve (Copy or CopySVG) first.');
  }
  return framesToUhm(waves, {
    keyframes: waves.length,
    harmonics,
    numFrames,
    name,
  });
}

/**
 * Resample an array of wavetable frames to an exact target frame count (e.g. Zebra 3's
 * 101-frame export -> 64 frames for Elektron Tonverk Wavefinder).
 */
export function resampleFrameCount(frames, targetCount = 64) {
  if (!frames?.length) return [];
  const k = Math.max(1, Math.min(512, Math.round(targetCount)));
  if (frames.length === k) return frames.map((f) => new Float32Array(f));
  if (frames.length === 1) return Array.from({ length: k }, () => new Float32Array(frames[0]));
  const len = frames[0].length;
  const out = [];
  for (let i = 0; i < k; i += 1) {
    const pos = k === 1 ? 0 : (i / (k - 1)) * (frames.length - 1);
    const i0 = Math.floor(pos);
    const i1 = Math.min(frames.length - 1, i0 + 1);
    const t = pos - i0;
    const frame = new Float32Array(len);
    const a = frames[i0];
    const b = frames[i1];
    for (let s = 0; s < len; s += 1) frame[s] = a[s] * (1 - t) + b[s] * t;
    out.push(frame);
  }
  return out;
}

/**
 * Pure-JS RIFF WAV parser supporting 16-bit PCM, 24-bit PCM, 32-bit PCM, and 32-bit IEEE float
 * (mono or stereo), sliced into equal-length wavetable frames (default 2048 samples/frame).
 */
export function parseWavToFrames(buffer, { frameSize = FRAME_SIZE } = {}) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 44) throw new Error('WAV file is too short.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const str4 = (off) => String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
  if (str4(0) !== 'RIFF' || str4(8) !== 'WAVE') throw new Error('Not a valid RIFF/WAVE file.');

  let fmtTag = 1;
  let channels = 1;
  let sampleRate = 48000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataBytes = 0;
  let clmFrameSize = 0;
  let srgeFrameSize = 0;

  let pos = 12;
  while (pos + 8 <= bytes.byteLength) {
    const id = str4(pos);
    const size = view.getUint32(pos + 4, true);
    const chunkStart = pos + 8;
    if (id === 'fmt ' && size >= 16) {
      fmtTag = view.getUint16(chunkStart, true);
      channels = view.getUint16(chunkStart + 2, true);
      sampleRate = view.getUint32(chunkStart + 4, true);
      bitsPerSample = view.getUint16(chunkStart + 14, true);
      // Handle WAVE_FORMAT_EXTENSIBLE (0xFFFE): real subformat is first 2 bytes of SubFormat GUID at +24
      if (fmtTag === 0xFFFE && size >= 40) {
        fmtTag = view.getUint16(chunkStart + 24, true);
      }
    } else if (id === 'clm ' && size >= 7) {
      const len = Math.min(size, bytes.byteLength - chunkStart, 64);
      let txt = '';
      for (let i = 0; i < len; i += 1) txt += String.fromCharCode(bytes[chunkStart + i]);
      const m = txt.match(/<!>(\d+)/);
      if (m) {
        const parsed = Number(m[1]);
        if (parsed >= 64 && parsed <= 8192) clmFrameSize = parsed;
      }
    } else if (id === 'srge' && size >= 8 && chunkStart + 8 <= bytes.byteLength) {
      const parsed = view.getInt32(chunkStart + 4, true);
      if (parsed >= 2 && parsed <= 4096 && (parsed & (parsed - 1)) === 0) srgeFrameSize = parsed;
    } else if (id === 'data') {
      dataOffset = chunkStart;
      dataBytes = Math.min(size, bytes.byteLength - chunkStart);
    }
    pos = chunkStart + size + (size % 2);
  }
  if (dataOffset < 0 || dataBytes <= 0) throw new Error('WAV file has no audio data chunk.');

  const bytesPerSample = bitsPerSample / 8;
  const frameStride = bytesPerSample * channels;
  const sampleCount = Math.floor(dataBytes / frameStride);
  if (sampleCount < 64) throw new Error('WAV file has too few samples for a wavetable.');

  const mono = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch += 1) {
      const off = dataOffset + i * frameStride + ch * bytesPerSample;
      let v = 0;
      if (fmtTag === 3 && bitsPerSample === 32) {
        v = view.getFloat32(off, true);
      } else if (fmtTag === 1 && bitsPerSample === 16) {
        v = view.getInt16(off, true) / 32768;
      } else if (fmtTag === 1 && bitsPerSample === 24) {
        let s = bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16);
        if (s & 0x800000) s |= 0xFF000000;
        v = s / 8388608;
      } else if (fmtTag === 1 && bitsPerSample === 32) {
        v = view.getInt32(off, true) / 2147483648;
      } else {
        throw new Error(`Unsupported WAV format (tag ${fmtTag}, ${bitsPerSample}-bit).`);
      }
      sum += Number.isFinite(v) ? v : 0;
    }
    mono[i] = sum / channels;
  }

  // Detect frame size: honor Serum `clm ` first, then Surge `srge`, then requested frameSize
  let fSize = clmFrameSize || srgeFrameSize || frameSize;
  if (sampleCount < fSize) {
    fSize = [1024, 512, 256, 128].find((s) => sampleCount >= s) || sampleCount;
  }
  const numFrames = Math.max(1, Math.min(256, Math.floor(sampleCount / fSize)));
  const frames = [];
  for (let f = 0; f < numFrames; f += 1) {
    const slice = new Float32Array(FRAME_SIZE);
    const start = f * fSize;
    if (fSize === FRAME_SIZE) {
      for (let i = 0; i < FRAME_SIZE; i += 1) slice[i] = mono[start + i];
    } else {
      for (let i = 0; i < FRAME_SIZE; i += 1) {
        const p = (i / FRAME_SIZE) * fSize;
        const i0 = Math.floor(p);
        const i1 = (i0 + 1) % fSize;
        const t = p - i0;
        slice[i] = mono[start + i0] * (1 - t) + mono[start + i1] * t;
      }
    }
    frames.push(slice);
  }
  return { frames, sampleRate, frameSize: fSize, numFrames };
}

/**
 * Encode an array of Float32Array(2048) frames as a clean 32-bit IEEE float mono 48 kHz WAV
 * (native 64-frame Elektron Tonverk Wavefinder / Waveswarmer format).
 */
export function encodeWav32Float(frames, sampleRate = 48000) {
  const totalSamples = frames.reduce((sum, f) => sum + f.length, 0);
  const dataBytes = totalSamples * 4;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM/float fmt chunk size
  view.setUint16(20, 3, true); // 3 = IEEE float
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true); // byte rate
  view.setUint16(32, 4, true); // block align
  view.setUint16(34, 32, true); // 32-bit float
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (const frame of frames) {
    for (let i = 0; i < frame.length; i += 1) {
      view.setFloat32(offset, frame[i], true);
      offset += 4;
    }
  }
  return new Uint8Array(buffer);
}

/**
 * Encode an array of wavetable frames into Bitwig Studio / Surge XT native `.wt` binary format
 * (`vawt` 12-byte header + 32-bit IEEE float samples). Explicitly encodes frame size (2048)
 * and frame count so Bitwig Polymer & The Grid never mis-slice the table.
 */
export function encodeBitwigWt(frames, { frameSize = FRAME_SIZE } = {}) {
  if (!frames?.length) throw new Error('No wavetable frames to encode.');
  const count = Math.max(1, Math.min(512, frames.length));
  const fSize = frames[0].length || frameSize;
  const headerBytes = 12;
  const dataBytes = count * fSize * 4;
  const buffer = new ArrayBuffer(headerBytes + dataBytes);
  const view = new DataView(buffer);
  // Magic 'vawt'
  view.setUint8(0, 0x76); // v
  view.setUint8(1, 0x61); // a
  view.setUint8(2, 0x77); // w
  view.setUint8(3, 0x74); // t
  view.setUint32(4, fSize, true); // WaveSize (2048)
  view.setUint16(8, count, true); // WaveCount
  view.setUint16(10, 0, true); // Flags: 0 = 32-bit float wavetable

  let off = headerBytes;
  for (let f = 0; f < count; f += 1) {
    const src = frames[f];
    for (let i = 0; i < fSize; i += 1) {
      view.setFloat32(off, src[i] || 0, true);
      off += 4;
    }
  }
  return new Uint8Array(buffer);
}

/**
 * Decode a Bitwig Studio / Surge XT `.wt` binary wavetable file into Float32Array(2048) frames.
 */
export function parseWtToFrames(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 16) throw new Error('.wt file is too short.');
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'vawt') throw new Error('Not a valid Bitwig / Surge .wt file (missing vawt header).');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const waveSize = view.getUint32(4, true);
  const waveCount = view.getUint16(8, true);
  const flags = view.getUint16(10, true);
  if (waveSize < 16 || waveSize > 16384 || waveCount < 1 || waveCount > 512) {
    throw new Error(`Invalid .wt dimensions (${waveCount} frames × ${waveSize} samples).`);
  }
  const avail = bytes.byteLength - 12;
  const isInt16 = Boolean(flags & 0x0004) || (avail >= waveSize * waveCount * 2 && avail < waveSize * waveCount * 4);
  const bytesPerSample = isInt16 ? 2 : 4;
  const maxFrames = Math.min(waveCount, Math.floor(avail / (waveSize * bytesPerSample)));
  if (maxFrames < 1) throw new Error('.wt file contains no complete frames.');
  const int16Scale = (flags & 0x0008) ? 32768 : 16384;

  const frames = [];
  for (let f = 0; f < maxFrames; f += 1) {
    const raw = new Float32Array(waveSize);
    const base = 12 + f * waveSize * bytesPerSample;
    for (let i = 0; i < waveSize; i += 1) {
      raw[i] = isInt16
        ? Math.max(-1, Math.min(1, view.getInt16(base + i * 2, true) / int16Scale))
        : view.getFloat32(base + i * 4, true);
    }
    if (waveSize === FRAME_SIZE) {
      frames.push(raw);
    } else {
      const resampled = new Float32Array(FRAME_SIZE);
      for (let i = 0; i < FRAME_SIZE; i += 1) {
        const p = (i / FRAME_SIZE) * waveSize;
        const i0 = Math.floor(p);
        const i1 = (i0 + 1) % waveSize;
        const t = p - i0;
        resampled[i] = raw[i0] * (1 - t) + raw[i1] * t;
      }
      frames.push(resampled);
    }
  }
  return { frames, frameSize: waveSize, numFrames: frames.length };
}

/**
 * Circularly align a frame so its fundamental (1st harmonic) sine phase starts at 0.
 * Reduces hollow phase cancellation when morphing across wavetable frames.
 */
function alignFramePhase(frame) {
  const n = frame.length;
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i += 1) {
    const a = (2 * Math.PI * i) / n;
    re += frame[i] * Math.cos(a);
    im += frame[i] * Math.sin(a);
  }
  let shift = 0;
  if (Math.hypot(re, im) > 1e-4) {
    // Fundamental component is re*cos(a) + im*sin(a) = R*sin(a + phi) where phi = atan2(re, im)
    const phi = Math.atan2(re, im);
    shift = Math.round(((-phi) / (2 * Math.PI)) * n);
  } else {
    // Fallback: first rising zero-crossing
    for (let i = 0; i < n; i += 1) {
      if (frame[(i - 1 + n) % n] <= 0 && frame[i] > 0) { shift = i; break; }
    }
  }
  const out = new Float32Array(n);
  const offset = ((shift % n) + n) % n;
  for (let i = 0; i < n; i += 1) {
    out[i] = frame[(i + offset) % n];
  }
  return out;
}

/**
 * Clean & shape a wavetable before export:
 * - removeDcNormalize: DC-remove & peak-normalize every frame
 * - phaseAlign: align fundamental phase across frames to prevent morph cancellation
 * - pingPong: mirror table forward-then-back for seamless looping
 */
export function processWavetableFrames(frames, {
  removeDcNormalize = true,
  phaseAlign = false,
  pingPong = false,
} = {}) {
  if (!frames?.length) return [];
  let list = frames.map((f) => {
    let cur = removeDcNormalize ? normalizeFrame(f) : new Float32Array(f);
    if (phaseAlign) cur = alignFramePhase(cur);
    return cur;
  });
  if (pingPong && list.length > 1) {
    const mirrored = [...list];
    for (let i = list.length - 2; i >= 1; i -= 1) {
      mirrored.push(new Float32Array(list[i]));
    }
    list = mirrored;
  }
  return list;
}

function batchSlug(text, fallback = 'wavetable') {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 44) || fallback;
}

/**
 * Batch-convert an array of `{ name, rawFrames }` wavetables using the chosen prep toggles
 * into a single organized .zip containing:
 *   - Tonverk/<name>-64f.wav (64f x 2048, 48 kHz mono 32-bit float)
 *   - Bitwig/<name>-<N>f.wt  (native float32 .wt preserving exact frame count)
 *   - Hive2/<name>.uhm       (strict morphing .uhm script)
 *   - README.txt
 */
export async function buildBatchExportZip(items, {
  removeDcNormalize = true,
  phaseAlign = false,
  pingPong = false,
  harmonics = 28,
  keyframes = 8,
} = {}) {
  if (!Array.isArray(items) || !items.length) {
    throw new Error('No wavetables in batch to export.');
  }
  const enc = new TextEncoder();
  const files = [];
  const usedSlugs = new Map();
  const manifest = [];

  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx];
    if (!item?.rawFrames?.length) continue;
    const processed = processWavetableFrames(item.rawFrames, {
      removeDcNormalize,
      phaseAlign,
      pingPong,
    });
    const base = batchSlug(item.name, `table-${idx + 1}`);
    const seen = usedSlugs.get(base) || 0;
    usedSlugs.set(base, seen + 1);
    const stem = seen ? `${base}-${seen + 1}` : base;

    const tvFrames = resampleFrameCount(processed, 64);
    const wavBytes = encodeWav32Float(tvFrames, 48000);
    const bwFrames = processed.length > 512 ? resampleFrameCount(processed, 256) : processed;
    const wtBytes = encodeBitwigWt(bwFrames);
    const uhm = framesToUhm(processed, {
      keyframes,
      harmonics,
      numFrames: processed.length === 1 ? 1 : 64,
      name: item.name || stem,
    });

    files.push({ name: `wavetable-batch/Tonverk/${stem}-64f.wav`, data: wavBytes });
    files.push({ name: `wavetable-batch/Bitwig/${stem}-${bwFrames.length}f.wt`, data: wtBytes });
    files.push({ name: `wavetable-batch/Hive2/${stem}.uhm`, data: enc.encode(uhm.script) });
    manifest.push(`  - ${stem}: ${processed.length}f source -> Tonverk 64f .wav, Bitwig ${bwFrames.length}f .wt, Hive 2 .uhm`);
  }

  if (!files.length) throw new Error('No valid wavetable frames in batch.');
  const flags = [
    removeDcNormalize ? 'DC-clean + normalized' : 'raw gain',
    phaseAlign ? 'phase-aligned' : 'original phase',
    pingPong ? 'ping-pong mirrored' : 'one-way',
  ].join(', ');
  const readme = [
    `Wavetable Bridge Batch Export (${manifest.length} wavetables)`,
    `Generated with kyle-beck.com/tools/wavetable-bridge/`,
    `Prep settings: ${flags}`,
    '',
    'Included tables:',
    ...manifest,
    '',
  ].join('\n');
  files.push({ name: 'wavetable-batch/README.txt', data: enc.encode(readme) });

  const zip = await zipFiles(files);
  return {
    zip,
    filename: `wavetable-batch-${manifest.length}tables.zip`,
    count: manifest.length,
    fileCount: files.length,
  };
}
