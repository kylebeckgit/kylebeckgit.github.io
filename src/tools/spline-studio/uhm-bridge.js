// Two-way Hive 2 .uhm <-> Zebra 3 Oscillator Spline (SVG) converter + 32-bit float WAV exporter.
// Self-contained DSP (radix-2 FFT + safe .uhm expression evaluator) so this module has zero
// cross-dependencies with other tools.

import { fitWaveformToBezier, parseSvgToSegments, sampleSegments, serializeZebraSvg, waveformMatchPercent } from './svg.js';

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
      // Linear/morph interpolation between populated (non-zero) keyframe indices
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

/** Convert one frame from a .uhm evaluation into a Zebra 3 Oscillator SVG spline + fidelity metrics. */
export function uhmFrameToZebraSvg(frame, { maxAnchors = 16, smooth = 0 } = {}) {
  const segments = fitWaveformToBezier(frame, { maxAnchors, mode: 'osc', smooth });
  const svg = serializeZebraSvg(segments);
  const resampled = sampleSegments(segments, frame.length, { mode: 'osc', xStart: 0, xEnd: 400 });
  const match = waveformMatchPercent(frame, resampled);
  return { segments, svg, resampled, match, anchorCount: segments.length + 1 };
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

/**
 * Convert one or more Zebra 3 Oscillator SVGs into a clean Hive 2 .uhm script.
 * Preserves both harmonic magnitudes AND phases so the waveform shape matches closely.
 */
export function zebraSvgToUhm(svgInput, { harmonics = 32, numFrames = 16, name = 'Zebra 3 Spline' } = {}) {
  const inputs = Array.isArray(svgInput) ? svgInput : [svgInput];
  const parsedFrames = [];
  for (const text of inputs) {
    const { segments } = parseSvgToSegments(text);
    if (!segments.length) continue;
    const wave = sampleSegments(segments, FRAME_SIZE, { mode: 'osc' });
    parsedFrames.push({ segments, wave, harmonics: extractHarmonics(wave, harmonics) });
  }
  if (!parsedFrames.length) {
    throw new Error('Paste a valid Zebra 3 SVG curve first.');
  }

  const safeName = String(name || 'Zebra 3 Spline').replace(/"/g, '').trim() || 'Zebra 3 Spline';
  const lines = [
    `Info "${safeName} — converted from Zebra 3 SVG"`,
    `NumFrames=${Math.max(1, Math.min(256, Math.round(numFrames)))}`,
  ];

  if (parsedFrames.length === 1) {
    const active = parsedFrames[0].harmonics.filter((h) => h.amp >= 0.0025);
    const kept = active.length ? active : parsedFrames[0].harmonics.slice(0, 1);
    lines.push('Wave "0"');
    for (let i = 0; i < kept.length; i += 4) {
      const chunk = kept.slice(i, i + 4).map((h) => {
        const sign = h.phi >= 0 ? '+' : '-';
        return `${fmt4(h.amp)}*sin(2*pi*${h.k}*phase${sign}${fmt4(Math.abs(h.phi))})`;
      });
      lines.push(`Wave blend=add "${chunk.join(' + ')}"`);
    }
    lines.push('Normalize metric=peak base=each');
  } else {
    // Multi-frame morph across uploaded SVGs
    const nKey = parsedFrames.length;
    const totalFrames = Math.max(nKey, Math.min(256, Math.round(numFrames)));
    lines[1] = `NumFrames=${totalFrames}`;
    for (let idx = 0; idx < nKey; idx += 1) {
      const targetFrame = Math.round((idx / (nKey - 1)) * (totalFrames - 1));
      const active = parsedFrames[idx].harmonics.filter((h) => h.amp >= 0.0025);
      const kept = active.length ? active : parsedFrames[idx].harmonics.slice(0, 1);
      lines.push(`Wave start=${targetFrame} end=${targetFrame} "0"`);
      for (let i = 0; i < kept.length; i += 4) {
        const chunk = kept.slice(i, i + 4).map((h) => {
          const sign = h.phi >= 0 ? '+' : '-';
          return `${fmt4(h.amp)}*sin(2*pi*${h.k}*phase${sign}${fmt4(Math.abs(h.phi))})`;
        });
        lines.push(`Wave start=${targetFrame} end=${targetFrame} blend=add "${chunk.join(' + ')}"`);
      }
    }
    lines.push('Interpolate type=morph');
    lines.push('Normalize metric=peak base=each');
  }

  const script = lines.join('\n') + '\n';
  const rendered = evaluateUhmScript(script);
  // Normalize the original curve (DC-removed + peak-normalized) to match Hive's Normalize output
  const rawWave = parsedFrames[0].wave;
  const origNorm = new Float32Array(rawWave.length);
  let mean = 0;
  for (let i = 0; i < rawWave.length; i += 1) mean += rawWave[i];
  mean /= rawWave.length;
  let peak = 0;
  for (let i = 0; i < rawWave.length; i += 1) {
    origNorm[i] = rawWave[i] - mean;
    peak = Math.max(peak, Math.abs(origNorm[i]));
  }
  if (peak > 1e-8) {
    for (let i = 0; i < origNorm.length; i += 1) origNorm[i] /= peak;
  }
  const match = waveformMatchPercent(origNorm, rendered.frames[0]);
  return {
    script,
    originalWave: origNorm,
    renderedFrames: rendered.frames,
    match,
    harmonicCount: harmonics,
  };
}

/**
 * Encode an array of Float32Array(2048) frames as a 32-bit IEEE float mono 48 kHz WAV
 * (ready for Elektron Tonverk Wavefinder, Serum, Vital, and Bitwig).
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
