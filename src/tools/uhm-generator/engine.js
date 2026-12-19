// Hive 2 .uhm wavetable generator engine (pure, deterministic, no DOM).
//
// Emission approach: each preset is written as one time-domain `Wave` formula
// whose shape changes with `table` (the frame position, 0 to 1). The browser
// preview evaluates the same formula on the same 2048 phases per frame, so what
// you see and hear is what Hive computes when it loads the script. Baking raw
// samples is not possible because the documented language has no sample-list
// syntax, and a Spectrum amplitude list per frame would need per-frame phase
// data too. Every command, parameter, variable and function used below is in
// u-he's Hive-Wavetables reference (Info, NumFrames, Seed, Wave, Spectrum,
// Normalize; phase, table, frame; sin, cos, asin, abs, floor, frac, exp, pow,
// tanh, sqrt).

export const FRAME_SIZE = 2048;
export const MAX_FRAMES = 256;
export const MAX_HARMONICS = 64;

export const MODES = [
  { id: 'harmonic-morph', name: 'Harmonic morph' },
  { id: 'fm-bell', name: 'FM bell' },
  { id: 'formant-sweep', name: 'Formant sweep' },
  { id: 'wavefold-pwm', name: 'Wavefold / PWM' },
  { id: 'additive-organ', name: 'Additive organ' },
  { id: 'evolving-pad', name: 'Evolving pad' },
];

export const CONTROLS = [
  { id: 'frames', name: 'Frame count', min: 2, max: 256, step: 1 },
  { id: 'morph', name: 'Morph depth', min: 0, max: 1, step: 0.01 },
  { id: 'brightness', name: 'Brightness', min: 0, max: 1, step: 0.01 },
  { id: 'balance', name: 'Odd/even balance', min: -1, max: 1, step: 0.01 },
  { id: 'fold', name: 'Fold/FM amount', min: 0, max: 1, step: 0.01 },
  { id: 'spread', name: 'Phase spread', min: 0, max: 1, step: 0.01 },
];

export const DEFAULTS = Object.freeze({
  mode: 'harmonic-morph',
  frames: 32,
  morph: 0.8,
  brightness: 0.5,
  balance: 0,
  fold: 0.5,
  spread: 0.25,
  seed: 1000,
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function normalizeParams(input = {}) {
  const p = { ...DEFAULTS, ...input };
  if (!MODES.some((m) => m.id === p.mode)) p.mode = DEFAULTS.mode;
  for (const c of CONTROLS) {
    let v = Number(p[c.id]);
    if (!Number.isFinite(v)) v = DEFAULTS[c.id];
    v = clamp(v, c.min, c.max);
    p[c.id] = c.step === 1 ? Math.round(v) : Math.round(v * 100) / 100;
  }
  let s = Math.floor(Number(p.seed));
  if (!Number.isFinite(s)) s = DEFAULTS.seed;
  p.seed = ((s % 2147483647) + 2147483647) % 2147483647 || 1;
  return { mode: p.mode, frames: p.frames, morph: p.morph, brightness: p.brightness, balance: p.balance, fold: p.fold, spread: p.spread, seed: p.seed };
}

// mulberry32: small seeded PRNG so Randomize is repeatable for a seed.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomize(current, seed) {
  const base = normalizeParams(current);
  const s = normalizeParams({ seed }).seed;
  const r = rng(s);
  const pick = (lo, hi, step) => {
    const v = lo + r() * (hi - lo);
    return step === 1 ? Math.round(v) : Math.round(v * 100) / 100;
  };
  return normalizeParams({
    ...base,
    seed: s,
    frames: pick(8, 128, 1),
    morph: pick(0.3, 1, 0.01),
    brightness: pick(0.15, 0.9, 0.01),
    balance: pick(-0.7, 0.7, 0.01),
    fold: pick(0.1, 0.9, 0.01),
    spread: pick(0, 0.8, 0.01),
  });
}

const r3 = (v) => {
  const x = Math.round(v * 1000) / 1000;
  return Object.is(x, -0) ? 0 : x;
};
const num = (v) => {
  const x = r3(v);
  return x < 0 ? `(${x})` : `${x}`;
};
const lerp = (a, b, t) => a + (b - a) * t;

// Odd/even gains. balance > 0 favors odd harmonics, < 0 favors even.
function oeGains(balance) {
  return { odd: r3(1 - Math.max(0, -balance)), even: r3(1 - Math.max(0, balance)) };
}
function gainFor(k, g) {
  return k % 2 === 1 ? g.odd : g.even;
}

// Builders return a list of terms. Each term: { coef, expr, js(phase, table) }
// or { coefExpr, coefJs(table), expr, js }.

function harmonicMorph(p) {
  const g = oeGains(p.balance);
  const tilt = r3(lerp(2.4, 0.3, p.brightness));
  const terms = [{ coef: 1, expr: 'sin(2*pi*phase)', js: (ph) => Math.sin(2 * Math.PI * ph) }];
  for (let k = 2; k <= 32; k++) {
    const a = r3(p.morph * gainFor(k, g) * Math.pow(k, -tilt));
    if (a < 0.002) continue;
    const s = r3(p.spread * (k - 1) * 0.5);
    const ph = s ? `+${num(s)}*pi*table` : '';
    const phJs = s ? s * Math.PI : 0;
    terms.push({
      coefExpr: `${num(a)}*table`, coefJs: (t) => a * t,
      expr: `sin(${k}*2*pi*phase${ph})`,
      js: (phase, table) => Math.sin(k * 2 * Math.PI * phase + phJs * table),
    });
  }
  return terms;
}

// Additive term for harmonic k with a coefficient that depends on table.
function harmonicTerm(k, coefExpr, coefJs, s) {
  const ph = s ? `+${num(s)}*pi*table` : '';
  const phJs = s * Math.PI;
  return {
    coefExpr,
    coefJs,
    expr: `sin(${k === 1 ? '' : `${k}*`}2*pi*phase${ph})`,
    js: (phase, table) => Math.sin(k * 2 * Math.PI * phase + phJs * table),
  };
}

// Organ: warm 16'/8' registration (with a sub octave) at frame 0, opening to
// the upper drawbars by the last frame, so the spectrum brightens across table.
function additiveOrgan(p) {
  const g = oeGains(p.balance);
  const bright = r3(lerp(0.6, 1.4, p.brightness));
  const depth = r3(p.morph);
  // [harmonic, start level, end level]
  const bars = [
    [1, 0.55, 0.3], [2, 1, 0.7], [3, 0.8, 0.7], [4, 0.45, 0.8],
    [6, 0.12, 0.75], [8, 0.04, 0.7], [12, 0, 0.55], [16, 0, 0.4],
  ];
  const terms = [];
  bars.forEach(([k, a, b], i) => {
    const upper = k >= 6 ? bright : 1;
    const c0 = r3(gainFor(k, g) * a);
    const c1 = r3(gainFor(k, g) * b * upper);
    const end = r3(c0 + depth * (c1 - c0));
    const slope = r3(end - c0);
    if (c0 < 0.002 && Math.abs(slope) < 0.002) return;
    const s = r3(p.spread * i * 0.3);
    const coefExpr = slope === 0 ? `${num(c0)}` : `${num(c0)}+${num(slope)}*table`;
    terms.push(harmonicTerm(k, coefExpr, (t) => c0 + slope * t, s));
  });
  return terms;
}

// Evolving pad: a warm, dark spectrum at frame 0 that opens into the upper
// harmonics across the table, with a slow seeded shimmer on each partial and
// phase motion that grows with the harmonic number.
function evolvingPad(p) {
  const g = oeGains(p.balance);
  const tilt = r3(lerp(1.3, 0.6, p.brightness));
  const rand = rng(p.seed);
  const terms = [];
  for (let k = 1; k <= 24; k++) {
    const shimmerRate = 1 + Math.floor(rand() * 2);
    const shimmerOff = r3(rand());
    const open = r3(Math.min(1, ((k - 1) / 14) ** 1.2)); // 0 for the fundamental, 1 for high partials
    const startLevel = r3(Math.pow(k, -2.6));
    const endLevel = r3(Math.pow(k, -tilt));
    const amp = r3((k === 1 ? 1 : 0.9) * gainFor(k, g));
    const depth = r3(p.morph);
    const c0 = r3(amp * startLevel);
    const c1 = r3(amp * (startLevel + depth * (endLevel - startLevel)));
    const slope = r3(c1 - c0);
    if (c0 < 0.002 && Math.abs(slope) < 0.002 && c1 < 0.002) continue;
    const shimmer = r3(k === 1 ? 0 : 0.25 * p.morph);
    const s = r3(p.spread * (k - 1) * 0.12);
    let base = slope === 0 ? `${num(c0)}` : `${num(c0)}+${num(slope)}*table`;
    let baseJs = (t) => c0 + slope * t;
    if (shimmer > 0) {
      const env = `(0.5+0.5*cos(2*pi*(${shimmerRate}*table+${num(shimmerOff)})))`;
      base = `(${base})*(1-${num(shimmer)}+${num(shimmer)}*${env})`;
      const prev = baseJs;
      baseJs = (t) => prev(t) * (1 - shimmer + shimmer * (0.5 + 0.5 * Math.cos(2 * Math.PI * (shimmerRate * t + shimmerOff))));
    }
    void open;
    terms.push(harmonicTerm(k, base, baseJs, s));
  }
  return terms;
}

// FM bell: integer modulator ratios only, so every frame closes exactly at the
// loop point. Brightness and odd/even balance step through 1..7.
function fmBell(p) {
  const ratios = [1, 2, 3, 4, 5, 7];
  const pick = Math.min(ratios.length - 1, Math.max(0, Math.round(p.brightness * (ratios.length - 1) + p.balance * 1.5)));
  const ratio = ratios[pick];
  const index = r3(lerp(0.2, 7, p.fold));
  const depth = r3(p.morph);
  const s = r3(p.spread);
  // Index falls across the table (a bell losing its clang), scaled by morph depth.
  const env = depth === 0 ? '1' : `(1-${num(depth)}*table)`;
  const envJs = (t) => (depth === 0 ? 1 : 1 - depth * t);
  const modPh = s ? `+${num(s)}*2*pi*table` : '';
  const modPhJs = s * 2 * Math.PI;
  const expr = `sin(2*pi*phase+${num(index)}*${env}*sin(${ratio}*2*pi*phase${modPh}))`;
  return [{
    coef: 1,
    expr,
    js: (phase, table) => Math.sin(2 * Math.PI * phase + index * envJs(table) * Math.sin(ratio * 2 * Math.PI * phase + modPhJs * table)),
  }];
}

// Formant sweep: integer harmonics weighted by a smooth bell curve whose center
// rises steadily across the table, plus a steady fundamental. Every partial is
// periodic, so frames close at the loop point and the timbre moves smoothly.
function formantSweep(p) {
  const g = oeGains(p.balance);
  const c0 = r3(lerp(2, 4, p.brightness));
  const c1 = r3(c0 + lerp(3, 12, p.morph));
  const width = r3(lerp(3.2, 1.3, p.fold)); // Fold/FM amount narrows the formant
  const w2 = r3(2 * width * width);
  const terms = [];
  const top = Math.min(48, Math.ceil(c1 + 3 * width));
  for (let k = 1; k <= top; k++) {
    const gain = r3(gainFor(k, g));
    if (gain < 0.002) continue;
    const center = c1 === c0 ? `${num(c0)}` : `${num(c0)}+${num(r3(c1 - c0))}*table`;
    const centerJs = (t) => c0 + r3(c1 - c0) * t;
    const coefExpr = `${num(gain)}*exp(0-(${k}-(${center}))^2/${num(w2)})`;
    terms.push(harmonicTerm(k, coefExpr, (t) => gain * Math.exp(-((k - centerJs(t)) ** 2) / w2), 0));
  }
  // Phase spread: a second, quieter copy of the low partials drifting in phase.
  const s = r3(p.spread);
  if (s > 0) {
    for (let k = 1; k <= 4; k++) {
      terms.push(harmonicTerm(k, `${num(r3(0.25 * s / k))}`, () => r3(0.25 * s / k), r3(s * k * 0.5)));
    }
  }
  terms.push(harmonicTerm(1, `${num(r3(0.3 + 0.3 * (1 - p.brightness)))}`, () => r3(0.3 + 0.3 * (1 - p.brightness)), 0));
  return terms;
}

// Wavefold / PWM: a pulse centered in the cycle, so both ends of every frame
// sit at the same level and the loop point stays closed. The pulse narrows
// across the table and has rounded edges (tanh), then runs through a smooth
// sine fold. It is blended with a warm triangle; brightness tilts toward the
// folded pulse, and odd/even balance adds an octave pulse (even) or trims it.
function wavefoldPwm(p) {
  const pw = r3(lerp(0.45, 0.12, p.fold) + 0.1 * (1 - p.morph)); // Fold/FM amount narrows the pulse
  const narrow = r3(0.25 * p.morph); // and narrows it further across the table
  const drive = r3(lerp(1.2, 3.2, p.fold));
  const tilt = r3(lerp(0.3, 0.9, p.brightness));
  const g = oeGains(p.balance);
  const s = r3(p.spread * 0.5);
  const edge = 40;
  // Half-width of the centered pulse at table t.
  const halfExpr = narrow === 0 ? `${num(r3(pw / 2))}` : `(${num(r3(pw / 2))}-${num(r3((narrow * pw) / 2))}*table)`;
  const halfJs = (t) => (narrow === 0 ? r3(pw / 2) : r3(pw / 2) - r3((narrow * pw) / 2) * t);
  const shift = s ? `+${num(s)}*table` : '';
  const shiftJs = s;
  // Centered soft pulse of q in [0,1): +1 where |q-0.5| < half, -1 outside.
  const pulseExpr = (q) => `(tanh(${edge}*((${q})-(0.5-${halfExpr})))-tanh(${edge}*((${q})-(0.5+${halfExpr})))-1)`;
  const pulseJs = (q, t) => Math.tanh(edge * (q - (0.5 - halfJs(t)))) - Math.tanh(edge * (q - (0.5 + halfJs(t)))) - 1;
  const q1 = shift ? `(frac(phase${shift}))` : `phase`;
  const q1Js = (phase, table) => frac(phase + shiftJs * table);
  const d = `(1+${num(drive)}*table)`;
  const dJs = (t) => 1 + drive * t;
  const foldedExpr = `sin(${d}*1.5708*${pulseExpr(q1)})`;
  const foldedJs = (phase, table) => Math.sin(dJs(table) * 1.5708 * pulseJs(q1Js(phase, table), table));
  const triExpr = `(2/pi)*asin(sin(2*pi*${q1}))`;
  const triJs = (phase, table) => (2 / Math.PI) * Math.asin(Math.sin(2 * Math.PI * q1Js(phase, table)));
  const terms = [
    { coef: r3(tilt * g.odd), expr: foldedExpr, js: foldedJs },
    { coef: r3((1 - tilt) * (0.5 + 0.5 * g.odd)), expr: triExpr, js: triJs },
  ];
  if (g.even < 0.999) {
    // Even-heavy balance: add an octave copy of the folded pulse.
    const q2 = `(frac(2*phase${shift}))`;
    const octExpr = `sin(${d}*1.5708*${pulseExpr(q2)})`;
    const octJs = (phase, table) => Math.sin(dJs(table) * 1.5708 * pulseJs(frac(2 * phase + shiftJs * table), table));
    terms.push({ coef: r3(0.6 * (1 - g.even) + 0.0001), expr: octExpr, js: octJs });
  }
  return terms;
}

function frac(x) { return x - Math.floor(x); }

const BUILDERS = {
  'harmonic-morph': harmonicMorph,
  'fm-bell': fmBell,
  'formant-sweep': formantSweep,
  'wavefold-pwm': wavefoldPwm,
  'additive-organ': additiveOrgan,
  'evolving-pad': evolvingPad,
};

function termFormula(t) {
  let c = t.coefExpr ?? num(t.coef);
  // A sum like 1+(-0.16)*table must be grouped before it multiplies the term.
  if (t.coefExpr && /[+\-]/.test(c.slice(1)) && !(c.startsWith('(') && c.endsWith(')'))) c = `(${c})`;
  if (c === '1') return t.expr;
  if (c === '0') return null;
  return `${c}*${t.expr}`;
}

export function formulaFor(params) {
  const p = normalizeParams(params);
  const parts = [];
  for (const t of BUILDERS[p.mode](p)) {
    const f = termFormula(t);
    if (f) parts.push(f);
  }
  return parts.join('+').replace(/\+-/g, '-');
}

export function evalFor(params) {
  const p = normalizeParams(params);
  const terms = BUILDERS[p.mode](p).map((t) => ({
    c: t.coefJs ?? (() => t.coef),
    js: t.js,
  }));
  return (phase, table) => {
    let v = 0;
    for (const t of terms) v += t.c(table) * t.js(phase, table);
    return v;
  };
}

// Compute all frames the way the script does: evaluate, remove DC, normalize
// each frame to peak 1 (Normalize metric=Peak), matching the emitted script.
export function renderFrames(params) {
  const p = normalizeParams(params);
  const f = evalFor(p);
  const frames = [];
  for (let fr = 0; fr < p.frames; fr++) {
    const table = p.frames > 1 ? fr / (p.frames - 1) : 0;
    const buf = new Float64Array(FRAME_SIZE);
    let mean = 0;
    for (let i = 0; i < FRAME_SIZE; i++) {
      buf[i] = f(i / FRAME_SIZE, table);
      mean += buf[i];
    }
    mean /= FRAME_SIZE;
    let peak = 0;
    for (let i = 0; i < FRAME_SIZE; i++) {
      buf[i] -= mean;
      peak = Math.max(peak, Math.abs(buf[i]));
    }
    if (peak > 0) for (let i = 0; i < FRAME_SIZE; i++) buf[i] /= peak;
    frames.push(buf);
  }
  return frames;
}

// Harmonic amplitudes (sine/cosine magnitude) for a frame, used to build the
// playback PeriodicWave. Index 0 is DC.
export function harmonics(frame, count = MAX_HARMONICS) {
  const real = new Float32Array(count + 1);
  const imag = new Float32Array(count + 1);
  const n = frame.length;
  for (let k = 1; k <= count; k++) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * k * i) / n;
      re += frame[i] * Math.cos(a);
      im += frame[i] * Math.sin(a);
    }
    real[k] = (2 / n) * re; // cosine coefficient
    imag[k] = (2 / n) * im; // sine coefficient
  }
  return { real, imag };
}

export function modeName(id) {
  return (MODES.find((m) => m.id === id) || MODES[0]).name;
}

export function infoText(params) {
  const p = normalizeParams(params);
  return `Kyle Beck UHM generator: ${modeName(p.mode)}, ${p.frames} frames, seed ${p.seed}`;
}

export function fileName(params) {
  const p = normalizeParams(params);
  return `kb-${p.mode}-${p.frames}f-seed${p.seed}.uhm`;
}

// Hive 2 fails with a parse error on lines around 1,000 characters, so long
// additive sums are split across several Wave lines. The first line replaces
// the buffer and each later line adds to it (Blend=add), as in Sound Studio's
// hand-split files that loaded cleanly in Hive 2.1.2.
export const MAX_WAVE_LINE = 800;

export function formulaParts(params) {
  const p = normalizeParams(params);
  const parts = [];
  for (const t of BUILDERS[p.mode](p)) {
    const f = termFormula(t);
    if (f) parts.push(f);
  }
  return parts;
}

export function waveLines(params) {
  const parts = formulaParts(params);
  const lines = [];
  let cur = '';
  const prefix = () => (lines.length ? 'Wave Blend=add "' : 'Wave "');
  for (const part of parts) {
    const joined = cur ? `${cur}+${part}` : part;
    if (cur && (prefix() + joined + '"').length > MAX_WAVE_LINE) {
      lines.push(`${prefix()}${cur}"`);
      cur = part;
    } else {
      cur = joined;
    }
  }
  lines.push(`${prefix()}${cur || '0'}"`);
  return lines;
}

export function generateScript(params) {
  const p = normalizeParams(params);
  const lines = [
    `/********************************************************************`,
    `      ${infoText(p)}`,
    `      Made with the kyle-beck.com Hive 2 wavetable generator.`,
    `********************************************************************/`,
    ``,
    `Info "${infoText(p)}"`,
    `NumFrames = ${p.frames}`,
    `Seed = ${p.seed}`,
    ``,
    `// ${modeName(p.mode)}: table runs from 0 to 1 across the frames`,
    ...waveLines(p),
    ``,
    `Spectrum lowest=0 highest=0 "0" // DC removal`,
    `Normalize metric=Peak db=0`,
    ``,
  ];
  return lines.join('\n');
}
