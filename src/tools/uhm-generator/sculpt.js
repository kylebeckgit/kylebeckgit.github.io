// Harmonic Painter (32-partial Start A -> End B additive morph) and Animated Modifier Rack
// (Wavefold, Spectral tilt, Sub lock, Grit) emitting 100% valid native Hive 2 .uhm commands.
// Pure, deterministic, zero DOM.

export const PAINTER_HARMONICS = 32;
export const MAX_LINE = 760;

export const MODIFIER_DEFAULTS = Object.freeze({
  fold: 0,    // 0..1 West Coast wavefold ramping across morph
  tilt: 0,    // -1..1 spectral brightness tilt across morph
  sub: 0,     // 0..1 fundamental sine lock
  grit: 0,    // 0..1 progressive bit/level crush across morph
});

export const MODIFIER_CONTROLS = [
  { id: 'fold', name: 'Wavefold', min: 0, max: 1, step: 0.01 },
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
  return {
    fold: r3(clamp(Number(input.fold) || 0, 0, 1)),
    tilt: r3(clamp(Number(input.tilt) || 0, -1, 1)),
    sub: r3(clamp(Number(input.sub) || 0, 0, 1)),
    grit: r3(clamp(Number(input.grit) || 0, 0, 1)),
  };
}

export function hasActiveModifiers(mods) {
  const m = normalizeModifiers(mods);
  return m.fold > 0.001 || Math.abs(m.tilt) > 0.005 || m.sub > 0.001 || m.grit > 0.001;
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
 * Append native Hive 2 .uhm modifier lines (Wavefold, Spectral tilt, Sub lock, Grit)
 * right before the final DC removal + Normalize pass. Returns the original script untouched
 * when all modifiers are zero.
 */
export function appendModifiersToScript(script, mods) {
  const m = normalizeModifiers(mods);
  if (!hasActiveModifiers(m)) return script;

  const extra = [];
  // Normalize before non-linear modifiers so Wavefold / Grit behave predictably on any input
  if (m.fold > 0.001 || m.grit > 0.001 || m.sub > 0.001) {
    extra.push('Normalize metric=Peak db=0 base=each');
  }
  if (Math.abs(m.tilt) > 0.005) {
    // Tilt upper harmonics across the morph: positive brightens, negative warms/darkens
    const expScale = r3(m.tilt * 0.85);
    extra.push(`Spectrum lowest=2 highest=64 Blend=multiply "pow(index,${num(expScale)}*(0.3+0.7*table))"`);
  }
  if (m.fold > 0.001) {
    const drive = r3(m.fold * 3.4);
    extra.push(`Wave "sin((1+${num(drive)}*table)*1.5708*x)"`);
  }
  if (m.grit > 0.001) {
    // Progressive bit/step quantization ramping across the table
    const minSteps = r3(Math.max(2.5, 22 - m.grit * 19.5));
    const span = r3(24 - minSteps);
    extra.push(`Wave "round(x*(24-${num(span)}*table))/(24-${num(span)}*table)"`);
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
