// Physical starting points for a 64-partial modal profile.
// Ratios are real series, then stiffness, brightness, damping, odd/even, and an optional seed.

export const PARTIALS = 64;

export const PRESETS = [
  { id: 'string', label: 'String' },
  { id: 'bar', label: 'Bar' },
  { id: 'bell', label: 'Bell' },
  { id: 'plate', label: 'Plate' },
  { id: 'membrane', label: 'Membrane' },
  { id: 'open-pipe', label: 'Open pipe' },
  { id: 'closed-pipe', label: 'Closed pipe' },
];

const PRESET_IDS = new Set(PRESETS.map((p) => p.id));

// Free-free bar bending eigenvalues (cos βL cosh βL = 1). Higher modes use (2n+1)π/2.
const BAR_BETA = [4.730040744862704, 7.853204624095838, 10.995607838001671, 14.137165491257464, 17.278759657399481];

// Minor-third bell, relative to the prime (Fletcher & Rossing): hum, prime, tierce, quint, nominal.
const BELL_NAMED = [0.5, 1, 1.2, 1.5, 2, 2.5, 3, 4];

// Strike levels in dB relative to the nominal. A tuned bell's nominal leads,
// the tierce is the next strongest musical partial, and the hum sits well down
// at the attack even though it rings the longest (Rossing, Acoustics of Bells).
const BELL_STRIKE_DB = [ -18, -9, -5, -12, 0, -7, -9, -14 ];

// Singing bowl (n,0) modes. Inácio, Henrique & Antunes, Acta Acustica united
// with Acustica 92 (2006), Table I, Bowl 1 (180 mm): 1, 2.8, 5.2, 8.1, 11.6,
// 15.6, 19.9 for (2,0) through (8,0). Glass bowls use the same series.
const BOWL_RATIOS = [1, 2.8, 5.2, 8.1, 11.6, 15.6, 19.9];

// Japanese bonsho, not a Western minor-third bell. Low modes are the Muromachi
// bell in Nishiguchi & Takasawa, J. Acoust. Soc. Jpn. 53 (1997) Table 1,
// divided by the (4,0) mode at 137.89 Hz. The upper partials are Obata &
// Tesima's series as quoted by Rossing, J. Acoust. Soc. Jpn. (E) 10 (1989):
// 247, 624, 850, 1100, 1380, 1640, 2050 Hz, kept only above the body modes.
const BONSHO_RATIOS = [1, 2.207, 2.906, 2.998, 3.308, 3.331, 4.068, 5.587, 6.64, 8.3, 9.45, 10.7];

// Mug. Bossart, Fleury & Apffel, arXiv:2501.01180 (2025): the handle splits the
// rim mode into 2800 and 2940 Hz, a ratio of 1.05. The modes above that follow
// the wine-glass series 2.32, 4.25, 6.63, 9.38.
const CUP_RATIOS = [1, 1.05, 2.32, 4.25, 6.63, 9.38];

function barBeta(n) {
  if (n <= BAR_BETA.length) return BAR_BETA[n - 1];
  return ((2 * n + 1) * Math.PI) / 2;
}

function besselJ(order, x) {
  let term = 1;
  for (let i = 1; i <= order; i++) term *= x / (2 * i);
  let sum = term;
  for (let k = 1; k < 60; k++) {
    term *= -(x * x) / (4 * k * (k + order));
    sum += term;
    if (Math.abs(term) < 1e-15 * (Math.abs(sum) + 1)) break;
  }
  return sum;
}

let membraneZeros = null;
function membraneAlphas() {
  if (membraneZeros) return membraneZeros;
  const zeros = [];
  for (let m = 0; m <= 24; m++) {
    let x = Math.max(0.5, m + 1);
    let guard = 0;
    while (zeros.filter((z) => z.m === m).length < 8 && guard < 400) {
      guard++;
      const j = besselJ(m, x);
      const jn = besselJ(m, x + 0.05);
      if (j === 0 || j * jn < 0) {
        let a = x;
        let b = x + 0.05;
        let fa = besselJ(m, a);
        for (let i = 0; i < 40; i++) {
          const mid = (a + b) / 2;
          const fm = besselJ(m, mid);
          if (fa * fm <= 0) b = mid;
          else { a = mid; fa = fm; }
        }
        const z = (a + b) / 2;
        if (!zeros.some((item) => Math.abs(item.z - z) < 0.02)) zeros.push({ m, z });
        x = z + 0.4;
      } else {
        x += 0.05;
      }
      if (x > 80) break;
    }
  }
  zeros.sort((a, b) => a.z - b.z);
  membraneZeros = zeros.map((item) => item.z);
  return membraneZeros;
}

function bellStrikeDb(ratio) {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < BELL_NAMED.length; i++) {
    const dist = Math.abs(Math.log(ratio / BELL_NAMED[i]));
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  if (bestDist < 0.045) return BELL_STRIKE_DB[best];
  const octaves = Math.log2(Math.max(ratio, 1e-6) / 2);
  return -6 * Math.max(octaves, 0) - 8;
}

function marimbaRatios() {
  // Undercut bar, tuned near 1:4:10. Bork, Applied Acoustics 46 (1995);
  // Rossing, Science of Percussion Instruments (1997). Higher modes stay on
  // the free-free bar once they sit above that tuned third.
  const b1 = barBeta(1);
  const free = Array.from({ length: 12 }, (_, i) => (barBeta(i + 1) / b1) ** 2);
  const tuned = [1, 4, 10];
  for (const ratio of free) if (ratio > 10.5) tuned.push(ratio);
  return tuned;
}

function crystalRatios() {
  // A bowl series with a close pair on each mode, so a chandelier shimmers
  // instead of sitting on seven still partials. The gaps are wide enough
  // that a 55-cent twin filter would keep them.
  const out = [];
  for (const ratio of BOWL_RATIOS) out.push(ratio * 0.962, ratio, ratio * 1.041);
  return out;
}

function abyssRatios() {
  // A dense pile around the body, each center split by about 12 cents so
  // the mass beats slowly. The lowness is the played note, not a ratio
  // below 1, so the voice curves still see the body at ratio 1.
  const ratios = [];
  for (let i = 0; i < 18; i++) {
    const center = 1 + i * 0.055;
    ratios.push(center * 0.9965, center * 1.007);
  }
  return ratios;
}

function rumbleRatios() {
  // Spaced low room modes. Not the black hole's slow-beating pile.
  const ratios = [];
  for (let i = 0; i < 16; i++) ratios.push(1 + i * 0.31 + (i % 3) * 0.07);
  return ratios;
}

function gongRatios() {
  // Rossing, Percussive Notes (Fall 1982): axisymmetric modes of a Japanese
  // tamtam at 39, 162, 195, 318, 854, 879 and 1000 Hz, plus the radial family
  // f = 29 m^1.17 Hz from the same article. Legge & Fletcher, J. Acoust. Soc.
  // Am. 86 (1989): the high cluster grows satellite peaks a few percent away.
  const axis = [39, 162, 195, 318, 854, 879, 1000].map((freq) => freq / 39);
  const radial = [];
  for (let m = 3; m <= 14; m++) radial.push((29 * m ** 1.17) / 39);
  const cluster = [];
  for (const ratio of axis) {
    if (ratio < 15) continue;
    cluster.push(ratio * 0.975, ratio, ratio * 1.028);
  }
  const all = [...axis, ...radial, ...cluster].sort((a, b) => a - b);
  const out = [];
  for (const ratio of all) {
    if (out.length && Math.abs(ratio - out[out.length - 1]) / out[out.length - 1] < 0.008) continue;
    out.push(ratio);
  }
  return out;
}

function shellRatios() {
  // Donnell thin-shell frequencies for a short can (L/R = 1.7, h/R = 0.012,
  // ν = 0.29). Leissa, Vibration of Shells (NASA SP-288); the ring-frequency
  // picture is Cremer, Heckl & Ungar, Structure-Borne Sound.
  const nu = 0.29;
  const hOverR = 0.012;
  const lengthOverR = 1.7;
  const beta2 = (hOverR * hOverR) / 12;
  const modes = [];
  for (let m = 1; m <= 4; m++) {
    const lambda = (m * Math.PI) / lengthOverR;
    for (let n = 2; n <= 9; n++) {
      const k2 = lambda * lambda + n * n;
      const membrane = ((1 - nu * nu) * lambda ** 4) / (k2 * k2);
      const bending = beta2 * k2 * k2;
      modes.push(Math.sqrt(membrane + bending));
    }
  }
  modes.sort((a, b) => a - b);
  const fund = modes[0];
  const ratios = [];
  for (const value of modes) {
    const ratio = value / fund;
    if (ratios.length && ratio - ratios[ratios.length - 1] < 0.02) continue;
    ratios.push(ratio);
    if (ratios.length === 20) break;
  }
  return ratios;
}

function baseRatios(preset, voice) {
  if (voice === 'glass') return BOWL_RATIOS.slice();
  if (voice === 'crystal') return crystalRatios();
  if (voice === 'abyss') return abyssRatios();
  if (voice === 'rumble') return rumbleRatios();
  if (voice === 'gong') return gongRatios();
  if (voice === 'bonsho') return BONSHO_RATIOS.slice();
  if (voice === 'marimba') return marimbaRatios();
  if (voice === 'cup') return CUP_RATIOS.slice();
  if (voice === 'shell') return shellRatios();
  if (voice === 'neutral') return [1, 2, 3, 4, 5, 6, 7, 8];
  if (preset === 'string' || preset === 'open-pipe') {
    return Array.from({ length: PARTIALS }, (_, i) => i + 1);
  }
  if (preset === 'closed-pipe') {
    return Array.from({ length: PARTIALS }, (_, i) => 1 + 2 * i);
  }
  if (preset === 'bar') {
    const b1 = barBeta(1);
    return Array.from({ length: PARTIALS }, (_, i) => (barBeta(i + 1) / b1) ** 2);
  }
  if (preset === 'bell') {
    const ratios = BELL_NAMED.slice();
    let n = 9;
    while (ratios.length < PARTIALS) {
      ratios.push(0.5 * n);
      n += 1;
    }
    return ratios.slice(0, PARTIALS);
  }
  if (preset === 'plate') {
    // Simply supported square plate: frequency ∝ m² + n², relative to the (1,1) mode.
    const modes = [];
    for (let m = 1; m <= 16; m++) {
      for (let n = 1; n <= 16; n++) modes.push(m * m + n * n);
    }
    modes.sort((a, b) => a - b);
    const fund = modes[0];
    return modes.slice(0, PARTIALS).map((value) => value / fund);
  }
  if (preset === 'membrane') {
    const zeros = membraneAlphas();
    const fund = zeros[0];
    return zeros.slice(0, PARTIALS).map((value) => value / fund);
  }
  return Array.from({ length: PARTIALS }, (_, i) => i + 1);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

export function defaultControls() {
  return {
    preset: 'string',
    stiffness: 0,
    brightness: 0,
    damping: 0.35,
    oddEven: 0,
    seed: 0,
  };
}

export function sanitizeControls(input) {
  const base = defaultControls();
  const preset = PRESET_IDS.has(input?.preset) ? input.preset : base.preset;
  const num = (value, lo, hi, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) ? clamp(n, lo, hi) : fallback;
  };
  const seedNum = Number(input?.seed);
  const countNum = Number(input?.count);
  const voices = new Set(['glass', 'gong', 'bonsho', 'marimba', 'cup', 'shell', 'neutral', 'block', 'crystal', 'abyss', 'rumble']);
  const voice = voices.has(input?.voice) ? input.voice : '';
  const variations = new Set(['bright', 'dark', 'long', 'dry', 'detune']);
  return {
    preset,
    stiffness: num(input?.stiffness, 0, 1, base.stiffness),
    brightness: num(input?.brightness, -1, 1, base.brightness),
    damping: num(input?.damping, 0, 1, base.damping),
    oddEven: num(input?.oddEven, -1, 1, base.oddEven),
    seed: Number.isFinite(seedNum) ? Math.trunc(clamp(seedNum, 0, 1_000_000_000)) : 0,
    decayScale: num(input?.decayScale, 0.2, 4, 1),
    pitchScale: num(input?.pitchScale, 0.25, 4, 1),
    voice,
    count: Number.isFinite(countNum) && countNum > 0 ? Math.round(clamp(countNum, 1, PARTIALS)) : PARTIALS,
    // Card treatments. Knob ranges cannot express them once a voice is
    // already at a brightness or decay extreme, so they ride along and are
    // applied after the voice formulas.
    variation: variations.has(input?.variation) ? input.variation : '',
    variationTilt: num(input?.variationTilt, -80, 80, 0),
    variationDecay: num(input?.variationDecay, 0.2, 4, 1),
    variationLift: num(input?.variationLift, 0, 1, 0),
  };
}

// The preset menu has no decay-scale knob. These fields ride along with the
// voice so a tiny or huge reading survives the rebuild from the knobs.
export function carryControls(controls) {
  const clean = sanitizeControls(controls);
  return {
    preset: clean.preset,
    voice: clean.voice,
    count: clean.count,
    decayScale: clean.decayScale,
    pitchScale: clean.pitchScale,
    variation: clean.variation,
    variationTilt: clean.variationTilt,
    variationDecay: clean.variationDecay,
    variationLift: clean.variationLift,
  };
}

export function controlsFromKnobs(knobs, carried) {
  const keep = carried && carried.preset === knobs?.preset;
  return sanitizeControls({
    ...knobs,
    voice: keep ? carried.voice : '',
    count: keep ? carried.count : 64,
    decayScale: keep ? carried.decayScale : 1,
    pitchScale: keep ? carried.pitchScale : 1,
    variation: keep ? carried.variation : '',
    variationTilt: keep ? carried.variationTilt : 0,
    variationDecay: keep ? carried.variationDecay : 1,
    variationLift: keep ? carried.variationLift : 0,
  });
}

export function buildPartials(rawControls, options = {}) {
  const controls = sanitizeControls(rawControls);
  let ratios = baseRatios(controls.preset, controls.voice).slice(0, controls.count).map((ratio, index) => {
    const n = index + 1;
    const b = controls.stiffness * 0.0005;
    return ratio * Math.sqrt(1 + b * n * n);
  });
  if (controls.seed > 0) {
    const rand = mulberry32(controls.seed);
    ratios = ratios.map((ratio) => ratio * (1 + (rand() - 0.5) * 0.03));
  }
  const order = ratios.map((ratio, index) => ({ ratio, index })).sort((a, b) => a.ratio - b.ratio);
  const min = order[0].ratio || 1;
  const tilt = -8 + controls.brightness * 14;
  const partials = order.map(({ ratio }, sortedIndex) => {
    const octaves = Math.log2(Math.max(ratio, 1e-6) / min);
    let gainDb = tilt * octaves;
    const odd = sortedIndex % 2 === 0;
    gainDb += controls.oddEven * (odd ? 8 : -8);
    // Decay is T60 in seconds: the time for this partial to fall 60 dB.
    const decay = (2.8 * (1.05 - 0.85 * controls.damping)) / 2 ** (octaves * (0.3 + controls.damping * 1.4));
    return {
      ratio,
      gainDb,
      decay: clamp(decay, 0.05, 30),
    };
  });
  if (controls.preset === 'bell' && !controls.voice) {
    partials.forEach((partial, index) => {
      const octaves = Math.log2(Math.max(partial.ratio, 1e-6) / min);
      partial.gainDb = bellStrikeDb(partial.ratio) + controls.brightness * 4 * octaves;
      partial.gainDb += controls.oddEven * (index % 2 === 0 ? 6 : -6);
    });
  }
  if (controls.voice === 'gong') {
    // The body is the loud part. The high wash is a quieter bloom, so a
    // gong stays dark instead of turning into a cymbal.
    for (const partial of partials) {
      const octaves = Math.log2(Math.max(partial.ratio, 1e-6));
      const body = -6.5 * Math.max(0, octaves);
      const bloom = octaves > 2.2 ? -20 - 3 * (octaves - 2.2) : -40;
      partial.gainDb = Math.max(body, bloom) + controls.brightness * 7;
    }
  }
  if (controls.voice === 'bonsho' || controls.voice === 'glass' || controls.voice === 'gong' || controls.voice === 'marimba' || controls.voice === 'cup' || controls.voice === 'shell' || controls.voice === 'neutral') {
    const fund = {
      bonsho: 14,
      glass: 9,
      gong: 12,
      marimba: 2.4,
      cup: 2.2,
      shell: 1.8,
      neutral: 1.35,
    }[controls.voice];
    const slope = controls.voice === 'marimba' || controls.voice === 'cup' || controls.voice === 'shell' ? 0.85 : 0.42;
    const scale = 1.2 - controls.damping;
    for (const partial of partials) {
      const rise = Math.max(partial.ratio - 1, 0) ** 0.85;
      partial.decay = clamp((fund * scale) / (1 + slope * rise), 0.08, 30);
    }
  }
  if (controls.voice === 'block') {
    // A hollow wood block is a short click. The body is under a third of a
    // second, and the upper partials fall even faster.
    const fund = clamp(0.26 * (1.2 - controls.damping), 0.05, 0.3);
    const slope = 1.4 + controls.damping * 2.8;
    for (const partial of partials) {
      const rise = Math.max(partial.ratio - 1, 0) ** 0.9;
      partial.decay = clamp(fund / (1 + slope * rise), 0.05, 0.3);
    }
  }
  if (controls.voice === 'crystal') {
    const fund = 10 * (1.15 - 0.55 * controls.damping);
    for (const partial of partials) {
      const rise = Math.max(partial.ratio - 1, 0) ** 0.8;
      partial.decay = clamp(fund / (1 + 0.28 * rise), 0.4, 30);
    }
  }
  if (controls.voice === 'rumble') {
    // Vast imagery stays long even after a "distant" damping nudge.
    const fund = 16 * (1.15 - 0.2 * controls.damping);
    for (const partial of partials) {
      const rise = Math.max(partial.ratio - 1, 0) ** 0.8;
      const octaves = Math.log2(Math.max(partial.ratio, 1e-6));
      partial.decay = clamp(fund / (1 + 0.4 * rise), 2, 30);
      partial.gainDb -= octaves * 5;
    }
  }
  if (controls.voice === 'abyss') {
    const fund = 16 * (1.15 - 0.35 * controls.damping);
    for (const partial of partials) {
      const rise = Math.max(partial.ratio - 1, 0) ** 0.75;
      const octaves = Math.log2(Math.max(partial.ratio, 1e-6));
      partial.decay = clamp(fund / (1 + 0.12 * rise), 1.5, 30);
      partial.gainDb -= octaves * 6;
    }
  }
  if (controls.preset === 'open-pipe') {
    const fund = partials[0].ratio || 1;
    for (const partial of partials) {
      const harm = partial.ratio / fund;
      const octaves = Math.log2(Math.max(harm, 1));
      if (harm < 1.5) partial.gainDb -= 3;
      else if (harm < 6.5) partial.gainDb += 3.5;
      partial.gainDb += octaves * 2.4;
      partial.decay = clamp(partial.decay * (1 + 0.5 * Math.min(octaves, 4)), 0.05, 30);
    }
  }
  if (controls.seed > 0) {
    const rand = mulberry32(controls.seed + 17);
    for (const partial of partials) partial.gainDb += (rand() - 0.5) * 4;
  }
  const peak = Math.max(...partials.map((partial) => partial.gainDb));
  for (const partial of partials) {
    partial.gainDb = clamp(partial.gainDb - peak, -96, 0);
    partial.decay = clamp(partial.decay * (controls.decayScale || 1), 0.05, 30);
  }
  if (options.variation === false) return partials;
  return applyVariation(partials, controls);
}

function dropCloseTwins(partials, minCents = 55) {
  // A 20 ms fit cannot separate modes a few dozen cents apart, and a quieter
  // twin still leaks into the louder one's level. Keep the lower frequency.
  if (!partials.length) return partials;
  const kept = [partials[0]];
  for (let i = 1; i < partials.length; i++) {
    const cents = 1200 * Math.log2(partials[i].ratio / kept[kept.length - 1].ratio);
    if (cents < minCents) continue;
    kept.push(partials[i]);
  }
  return kept;
}

export function previewPartials(rawControls) {
  const controls = sanitizeControls(rawControls);
  const partials = buildPartials(controls, { variation: false });
  // A plucked string rings for seconds. Fletcher & Rossing, The Physics of
  // Musical Instruments: partials stay harmonic, and internal friction plus
  // air damping take the upper ones first. Rubber is left on the short curve.
  let tuned = partials;
  if (controls.preset === 'string' && controls.voice !== 'neutral' && controls.damping < 0.7) {
    const fundRatio = partials[0]?.ratio || 1;
    const fundSeconds = 11 * (1 - 0.62 * controls.damping);
    tuned = partials.map((partial) => {
      const harm = Math.max(1, partial.ratio / fundRatio);
      // Factory String is 1/n in both columns: level −20 dB per decade, and
      // decay proportional to 1/n. The fundamental stays a few seconds so the
      // note still rings; the picture only uses the ratios.
      return {
        ...partial,
        gainDb: clamp(-20 * Math.log10(harm), -96, 0),
        decay: clamp((fundSeconds / harm) * (controls.decayScale || 1), 0.05, 30),
      };
    });
  }
  if (controls.voice === 'shell') {
    // The raw Donnell list has modes about 90–100 cents apart. A search that
    // wide locks onto the neighbor, about −90 to −100 cents, even though the
    // resonator is playing the listed frequency. Keep only modes a 20 ms fit
    // can assign, still on the shell formula.
    tuned = dropCloseTwins(tuned, 110);
  } else if (controls.preset === 'membrane' || controls.voice === 'bonsho' || controls.voice === 'glass' || controls.voice === 'gong') {
    tuned = dropCloseTwins(tuned);
  }
  return applyVariation(tuned, controls);
}

function centroidRatio(partials) {
  let weight = 0;
  let centroid = 0;
  for (const partial of partials) {
    const power = 10 ** (partial.gainDb / 10);
    weight += power;
    centroid += power * partial.ratio;
  }
  return weight > 0 ? centroid / weight : 0;
}

function tiltGains(partials, dbPerOctave) {
  if (!dbPerOctave) return partials;
  let min = Infinity;
  for (const partial of partials) min = Math.min(min, partial.ratio);
  if (!(min > 0)) return partials;
  return partials.map((partial) => {
    const octaves = Math.log2(Math.max(partial.ratio, 1e-9) / min);
    return { ...partial, gainDb: partial.gainDb + dbPerOctave * octaves };
  });
}

function peakNormalize(partials) {
  const peak = Math.max(...partials.map((partial) => partial.gainDb));
  return partials.map((partial) => ({ ...partial, gainDb: clamp(partial.gainDb - peak, -96, 0) }));
}

function seekTilt(partials, target, direction) {
  const current = centroidRatio(partials);
  if (!(current > 0) || !(target > 0)) return 0;
  if (direction > 0 && current >= target) return 0;
  if (direction < 0 && current <= target) return 0;
  let lo = 0;
  let hi = 80;
  let best = 80;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    const centroid = centroidRatio(tiltGains(partials, direction * mid));
    const reached = direction > 0 ? centroid >= target : centroid <= target;
    if (reached) {
      best = mid;
      hi = mid;
    } else lo = mid;
  }
  return direction * best;
}

function plainPartials(controls) {
  const clean = sanitizeControls({
    ...controls,
    variation: '',
    variationTilt: 0,
    variationDecay: 1,
    variationLift: 0,
  });
  // Brightness above the export cap never reaches Hear. Plan against the
  // partials the page actually plays.
  const fundamental = playedFundamental(clean.pitchScale);
  return audiblePartials(previewPartials(clean), { fundamental, sampleRate: 48000 });
}

// How far a card has to push after the voice formulas. Bright and dark are
// measured against the unvaried body, because a gong ignores the brightness
// knob and a black hole is already sitting on the clamp.
export function planVariation(baseControls, nudgedControls, key) {
  const empty = { variation: '', variationTilt: 0, variationDecay: 1, variationLift: 0 };
  if (key === 'detune') return { ...empty, variation: 'detune' };
  if (key === 'dry') return { ...empty, variation: 'dry', variationDecay: 0.5 };
  if (key !== 'bright' && key !== 'dark' && key !== 'long') return empty;
  const base = plainPartials(baseControls);
  const nudged = plainPartials(nudgedControls);
  if (!base.length || !nudged.length) return { ...empty, variation: key };
  const baseCentroid = centroidRatio(base);
  const baseLong = Math.max(...base.map((partial) => partial.decay));
  const nudgedLong = Math.max(...nudged.map((partial) => partial.decay));
  if (key === 'bright') {
    return { ...empty, variation: 'bright', variationTilt: seekTilt(nudged, baseCentroid * 1.55, 1) };
  }
  if (key === 'dark') {
    const needed = baseLong > 0 ? (baseLong * 0.58) / Math.max(nudgedLong, 0.05) : 0.58;
    return {
      ...empty,
      variation: 'dark',
      variationTilt: seekTilt(nudged, baseCentroid * 0.88, -1),
      variationDecay: clamp(needed, 0.2, 1),
    };
  }
  const cap = 30;
  if (nudgedLong * 1.6 <= cap) {
    return { ...empty, variation: 'long', variationDecay: 1.6 };
  }
  // The longest partial is already on the decay cap. Stretch it as far as
  // the cap allows, and pull the shorter partials up with it so the tail
  // keeps its upper modes instead of collapsing to one tone.
  return {
    ...empty,
    variation: 'long',
    variationDecay: clamp(cap / Math.max(nudgedLong, 0.05), 1, 1.6),
    variationLift: 0.84,
  };
}

function spreadRatios(partials) {
  let body = partials[0];
  for (const partial of partials) {
    if (Math.abs(Math.log(partial.ratio)) < Math.abs(Math.log(body.ratio))) body = partial;
  }
  return partials.map((partial) => {
    if (partial === body || !(body.ratio > 0)) return partial;
    const octaves = Math.log2(partial.ratio / body.ratio);
    const cents = 36 * Math.sign(octaves || 1) * Math.min(3, Math.abs(octaves));
    return { ...partial, ratio: partial.ratio * 2 ** (cents / 1200) };
  });
}

function inHearBand(partial, fundamental) {
  if (!(partial.ratio > 0) || !(partial.decay > 0)) return false;
  const note = fundamental > 0 ? fundamental : A4_HZ;
  if (partial.ratio * A4_HZ > ZEBRA_PARTIAL_LIMIT_HZ) return false;
  if (partial.ratio * note > 24000) return false;
  return partial.decay >= 0.005;
}

function thickenTail(partials) {
  // A fundamental already at the decay cap hides the other partials in the
  // tail. Open them a little so the longer upper modes are part of the note,
  // without turning the card into the bright variation.
  return partials.map((partial) => {
    const opened = partial.gainDb + (-10 - partial.gainDb) * 0.38;
    return { ...partial, gainDb: Math.max(partial.gainDb, opened) };
  });
}

function applyVariation(partials, controls) {
  if (!partials.length) return partials;
  const tilt = controls.variationTilt || 0;
  const decay = controls.variationDecay > 0 ? controls.variationDecay : 1;
  const lift = controls.variationLift || 0;
  const detune = controls.variation === 'detune';
  if (!detune && !tilt && decay === 1 && !lift) return partials;
  const fundamental = playedFundamental(controls.pitchScale);
  let source = detune ? spreadRatios(partials) : partials;
  const band = [];
  const rest = [];
  for (const partial of source) (inHearBand(partial, fundamental) ? band : rest).push(partial);
  let next = band;
  if (tilt) next = tiltGains(next, tilt);
  if (decay !== 1 || lift > 0) {
    const cap = 30;
    const stretch = (partial) => {
      let seconds = partial.decay * decay;
      if (lift > 0) seconds += (cap - seconds) * lift;
      return { ...partial, decay: clamp(seconds, 0.05, cap) };
    };
    next = next.map(stretch);
    for (let i = 0; i < rest.length; i++) rest[i] = stretch(rest[i]);
  }
  if (lift > 0) next = thickenTail(next);
  if (tilt || lift > 0) next = peakNormalize(next);
  return next.length ? [...next, ...rest].sort((a, b) => a.ratio - b.ratio) : partials;
}

// If stiffness moved the partial nearest ratio 1, move the note with it.
// Then ratio × fundamental is the frequency the resonator plays.
export function alignReference(partials, fundamental) {
  if (!partials.length) return { partials, fundamental };
  let ref = partials[0];
  for (const partial of partials) {
    if (Math.abs(Math.log(partial.ratio)) < Math.abs(Math.log(ref.ratio))) ref = partial;
  }
  if (!(ref.ratio > 0) || Math.abs(ref.ratio - 1) <= 1e-4) return { partials, fundamental };
  const scale = ref.ratio;
  return {
    fundamental: fundamental * scale,
    partials: partials.map((partial) => ({ ...partial, ratio: partial.ratio / scale })),
  };
}

// Zebra 3.0.2 turns the Decay column into seconds with
// min(Decay, 1) * 2^((DecayKnob - 50) / 10). Knob 50 is 1 s and knob 100 is
// 32 s; a measured build sits near 31.7 s, and anything above 1 in the column
// is clipped. Ratio stays the real partial ratio. GainDB stays relative dB.
export const A4_HZ = 440;
// Zebra rings partials above about 5 kHz longer and a few dB louder.
// 6 kHz at A4 (440 Hz) keeps the file in the range it renders faithfully.
export const ZEBRA_PARTIAL_LIMIT_HZ = 6000;
// A row is audible when it is louder than this. The keys, Hear and the
// left-out note all use it.
export const AUDIBLE_FLOOR_DB = -90;
export const ZEBRA_DECAY_MAX = 2 ** ((100 - 50) / 10);

// Zebra reads the Decay column as a fraction of its Decay knob. Measured in
// Zebra 3.0.2 with Position 0: knob = 50 + 10 * log2(longest T60 in s).
// The knob runs 0 to 100, so it reaches about 0.031 s to 32 s.
export const ZEBRA_DECAY_MIN = 2 ** ((0 - 50) / 10);

export function zebraDecayKnobExact(seconds) {
  if (!(seconds > 0)) return 50;
  return 50 + 10 * Math.log2(seconds);
}

export function zebraDecayKnob(seconds) {
  return Math.min(100, Math.max(0, Math.round(zebraDecayKnobExact(seconds))));
}

// Knob for the longest partial, and whether it had to clamp.
export function zebraDecayKnobInfo(seconds) {
  const exact = zebraDecayKnobExact(seconds);
  const knob = zebraDecayKnob(seconds);
  const clamped = exact < -0.5 ? 'short' : exact > 100.5 ? 'long' : null;
  return { knob, exact, clamped, zebraSeconds: 2 ** ((knob - 50) / 10) };
}

export function zebraDecaySeconds(unit, knob) {
  const column = Math.min(Math.max(Number(unit) || 0, 0), 1);
  const step = Math.min(100, Math.max(0, Number(knob) || 0));
  return column * 2 ** ((step - 50) / 10);
}

export function audiblePartials(partials, { fundamental = A4_HZ, sampleRate = 48000, referenceHz, limitHz } = {}) {
  const limit = limitHz > 0 ? limitHz : ZEBRA_PARTIAL_LIMIT_HZ;
  const nyquist = (sampleRate > 0 ? sampleRate : 48000) / 2;
  const note = fundamental > 0 ? fundamental : A4_HZ;
  // Materials keep the 6 kHz cap at A4, so existing rolls and files do not change.
  // An object may name a lower reference pitch so more of its series stays in range.
  const capAt = referenceHz > 0 ? referenceHz : A4_HZ;
  const kept = [];
  for (const partial of partials || []) {
    if (!(partial.ratio > 0) || !(partial.decay > 0)) continue;
    const atCap = partial.ratio * capAt;
    const atNote = partial.ratio * note;
    if (atCap > limit || atNote > nyquist) continue;
    if (!(partial.decay >= 0.005)) continue;
    kept.push({ ...partial, decay: Math.min(partial.decay, ZEBRA_DECAY_MAX) });
  }
  kept.sort((a, b) => a.ratio - b.ratio);
  if (kept.length) return kept;
  const lowest = [...(partials || [])].filter((partial) => partial.ratio > 0).sort((a, b) => a.ratio - b.ratio)[0];
  if (!lowest) return [];
  const ratio = Math.min(lowest.ratio, limit / capAt);
  return [{ ...lowest, ratio, decay: Math.min(Math.max(lowest.decay, 0.001), ZEBRA_DECAY_MAX) }];
}

export function decayKnobFromName(name) {
  // Chrome saves a second download as "name-decay79-... (1).csv". The knob is
  // the last decayN in the name. Older files used "_decay79".
  const matches = [...String(name || '').matchAll(/[-_]decay(\d+)(?=[-_.\s(]|$)/gi)];
  if (!matches.length) return null;
  const knob = Number(matches[matches.length - 1][1]);
  return knob >= 0 && knob <= 100 ? knob : null;
}

export function profileSlug(description) {
  let slug = String(description || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (slug.length > 48) slug = slug.slice(0, 48).replace(/-[^-]*$/, '');
  return slug || 'modal-profile';
}

function dateStamp(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

// Short id from the file contents: the same sound gets the same id,
// a different sound on the same day gets a different one.
export function shortId(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0').slice(0, 6);
}

// <slug>[-at-<note>]-decay<knob>-<yyyymmdd>-<id>.csv, lowercase with hyphens.
export function exportFileName(description, knob, referenceHz, { date, id } = {}) {
  const pitch = referenceHz > 0 && Math.abs(Math.log2(referenceHz / A4_HZ)) >= 0.04
    ? `-at-${noteNameFromHz(referenceHz).toLowerCase().replace('#', 's').replace(/[^a-z0-9]+/g, '')}`
    : '';
  const tail = String(id || '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 8);
  return `${profileSlug(description)}${pitch}-decay${knob}-${dateStamp(date)}${tail ? `-${tail}` : ''}.csv`;
}

// Zebra 3 measurement with the fundamental at A4 (440 Hz). Rows above
// about 3 kHz play hotter and longer. The export subtracts the dB from
// GainDB and divides T60 by the factor. Piecewise-linear in log frequency.
// Below 3 kHz the correction is zero. The 5.8 kHz value holds up to the
// 6 kHz cap.
export const ZEBRA_HIGH_ROW_BIAS = [
  { hz: 3000, db: 0, t60: 1 },
  { hz: 3500, db: 1.3, t60: 1.04 },
  { hz: 4500, db: 2.0, t60: 1.06 },
  { hz: 5300, db: 2.5, t60: 1.09 },
  { hz: 5800, db: 2.8, t60: 1.10 },
];

// Above 6 kHz (only reached when a sound raises limitHz) Zebra 3.0.2's error
// depends on absolute frequency. Level bias measured in round 4 (dB to
// subtract from GainDB) and T60 factor g(f) = 1 / cos(pi f / 48000)^1.275.
// Rows at or under 6 kHz keep the table above, so 6 kHz files do not change.
export const ZEBRA_HIGH_ROW_BIAS_EXT = [
  { hz: 6000, db: 2.5 },
  { hz: 7000, db: 2.8 },
  { hz: 8000, db: 2.4 },
  { hz: 9000, db: 1.4 },
  { hz: 10000, db: 0.23 },
  { hz: 11000, db: -2.07 },
  { hz: 12000, db: -2.5 },
  { hz: 13000, db: -5.0 },
  { hz: 14000, db: -6.95 },
  { hz: 16000, db: -9.92 },
  { hz: 17000, db: -12.6 },
];
// Highest limit the extended table covers at the reference note.
export const ZEBRA_EXTENDED_LIMIT_HZ = 14000;

export function zebraT60Factor(hz) {
  return 1 / Math.cos((Math.PI * Math.min(hz, 20000)) / 48000) ** 1.275;
}

function interpLog(table, hz) {
  if (hz <= table[0].hz) return table[0].db;
  const last = table[table.length - 1];
  if (hz >= last.hz) return last.db;
  for (let i = 1; i < table.length; i++) {
    const left = table[i - 1];
    const right = table[i];
    if (hz > right.hz) continue;
    const t = (Math.log(hz) - Math.log(left.hz)) / (Math.log(right.hz) - Math.log(left.hz));
    return left.db + (right.db - left.db) * t;
  }
  return last.db;
}

export function zebraHighRowBias(hz) {
  if (hz > ZEBRA_PARTIAL_LIMIT_HZ) return { db: interpLog(ZEBRA_HIGH_ROW_BIAS_EXT, hz), t60: zebraT60Factor(hz) };
  const table = ZEBRA_HIGH_ROW_BIAS;
  if (!(hz > 0) || hz <= table[0].hz) return { db: 0, t60: 1 };
  const last = table[table.length - 1];
  if (hz >= last.hz) return { db: last.db, t60: last.t60 };
  const x = Math.log(hz);
  for (let i = 1; i < table.length; i++) {
    const left = table[i - 1];
    const right = table[i];
    if (hz > right.hz) continue;
    const span = Math.log(right.hz) - Math.log(left.hz);
    const t = span > 0 ? (x - Math.log(left.hz)) / span : 0;
    return {
      db: left.db + (right.db - left.db) * t,
      t60: left.t60 + (right.t60 - left.t60) * t,
    };
  }
  return { db: last.db, t60: last.t60 };
}

function compensateForZebra(partial, referenceHz) {
  const at = referenceHz > 0 ? referenceHz : A4_HZ;
  const bias = zebraHighRowBias(partial.ratio * at);
  return {
    ...partial,
    gainDb: partial.gainDb - bias.db,
    decay: partial.decay / bias.t60,
  };
}

export function zebraHint(knob, fundamental = A4_HZ, referenceHz, info = null, limitHz = ZEBRA_PARTIAL_LIMIT_HZ) {
  const kHz = `${Math.round(limitHz / 1000)} kHz`;
  let text = `In Zebra's Modal Resonator, set Decay to ${knob} and Position to 0 so the ring times match this page. Leave the other modal knobs at 0.`;
  if (info?.clamped === 'short') {
    text += ` This sound is shorter than Decay 0 reaches: its longest partial rings ${formatSeconds(info.tmax)} here and about ${formatSeconds(ZEBRA_DECAY_MIN)} in Zebra.`;
  } else if (info?.capped) {
    text += ` Partials longer than ${formatSeconds(ZEBRA_DECAY_MAX)} were shortened to ${formatSeconds(ZEBRA_DECAY_MAX)}, the longest Decay 100 reaches.`;
  }
  if (referenceHz > 0 && Math.abs(Math.log2(referenceHz / A4_HZ)) >= 0.04) {
    const note = noteNameFromHz(referenceHz);
    return `${text} Play at ${note} (${Math.round(referenceHz)} Hz). Rows stay under ${kHz} at that note.`;
  }
  const base = `${text} Rows stop at ${kHz} when the fundamental is A4.`;
  if (!(fundamental > 0) || Math.abs(Math.log2(fundamental / A4_HZ)) < 0.04) return base;
  return `${base} Play the note near ${Math.round(fundamental)} Hz.`;
}

function formatSeconds(seconds) {
  if (seconds >= 10) return `${Math.round(seconds)} s`;
  if (seconds >= 0.1) return `${Number(seconds.toFixed(2))} s`;
  return `${Number(seconds.toFixed(3))} s`;
}

// Zebra's default mode count is 64, and the file always has 64 rows.
export const ZEBRA_EXPORT_ROWS = 64;
export const EXPORT_LIMITS = {
  ratio: [0.01, 1000],
  gainDb: [-96, 24],
  decay: [0.000001, 1],
};
const SILENT_DB = -96;

function clampTo(value, [low, high], fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(high, Math.max(low, n));
}

function decayCell(unit, longest) {
  if (longest) return '1.000000';
  const text = clampTo(unit, EXPORT_LIMITS.decay, EXPORT_LIMITS.decay[0]).toFixed(6);
  if (text === '1.000000') return '0.999999';
  if (text === '0.000000') return '0.000001';
  return text;
}

// One export path for every route (generator, designer, recording, Describe).
// Decay is normalized by the longest T60, so the column tops out at exactly 1
// and the hint names the Decay knob that restores the times.
export function zebraExport(partials, options = {}) {
  const referenceHz = options.referenceHz;
  const capAt = referenceHz > 0 ? referenceHz : A4_HZ;
  const limit = options.limitHz > 0 ? options.limitHz : ZEBRA_PARTIAL_LIMIT_HZ;
  const capped = (partials || []).some((partial) => partial.ratio > 0 && partial.ratio * capAt <= limit && partial.decay > ZEBRA_DECAY_MAX);
  let audible = audiblePartials(partials, options)
    .map((partial) => compensateForZebra(partial, referenceHz))
    .map((partial) => ({
      ...partial,
      ratio: clampTo(partial.ratio, EXPORT_LIMITS.ratio, 1),
      gainDb: clampTo(partial.gainDb, EXPORT_LIMITS.gainDb, SILENT_DB),
      decay: clampTo(partial.decay, [0.001, ZEBRA_DECAY_MAX], 0.001),
    }));
  // Nothing usable: write a plain 1 s fundamental so the file still loads.
  if (!audible.length) audible = [{ ratio: 1, gainDb: 0, decay: 1 }];
  if (audible.length > ZEBRA_EXPORT_ROWS) {
    audible = [...audible].sort((a, b) => b.gainDb - a.gainDb).slice(0, ZEBRA_EXPORT_ROWS).sort((a, b) => a.ratio - b.ratio);
  }
  const tmax = audible.reduce((max, partial) => Math.max(max, partial.decay), 0);
  const info = { ...zebraDecayKnobInfo(tmax), tmax, capped };
  const knob = info.knob;
  let longest = 0;
  audible.forEach((partial, index) => {
    if (partial.decay > audible[longest].decay) longest = index;
  });
  const lines = ['Ratio;GainDB;Decay'];
  audible.forEach((partial, index) => {
    const unit = tmax > 0 ? partial.decay / tmax : 1;
    lines.push(`${partial.ratio.toFixed(4)};${partial.gainDb.toFixed(2)};${decayCell(unit, index === longest)}`);
  });
  // Silent rows (-96 dB) fill the file to 64. They step up 0.001 in ratio
  // from the last printed row, so the same sound always pads the same way.
  const missing = ZEBRA_EXPORT_ROWS - audible.length;
  if (missing > 0) {
    const last = Number((audible.length ? audible[audible.length - 1].ratio : 1).toFixed(4));
    for (let k = 1; k <= missing; k++) {
      const ratio = clampTo(last + 0.001 * k, EXPORT_LIMITS.ratio, last);
      lines.push(`${ratio.toFixed(4)};${SILENT_DB.toFixed(2)};${decayCell(0.001, false)}`);
    }
  }
  const csv = lines.join('\n') + '\n';
  return {
    csv,
    knob,
    knobExact: info.exact,
    clamped: info.clamped,
    capped,
    hint: zebraHint(knob, options.fundamental, referenceHz, info, limit),
    filename: exportFileName(options.description, knob, referenceHz, { date: options.date, id: options.id ?? shortId(csv) }),
    partials: audible,
    tmax,
    limitHz: limit,
  };
}

export function toCsv(partials, options) {
  return zebraExport(partials, options).csv;
}

export function fromCsv(text, options = {}) {
  const rows = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const header = rows[0].split(/[;,]/).map((cell) => cell.trim().toLowerCase());
  const ratioAt = header.indexOf('ratio');
  const gainAt = header.indexOf('gaindb');
  const decayAt = header.indexOf('decay');
  if (ratioAt < 0 || gainAt < 0 || decayAt < 0) {
    throw new Error('The file needs columns Ratio, GainDB and Decay.');
  }
  const delimiter = rows[0].includes(';') ? ';' : ',';
  const partials = [];
  for (const line of rows.slice(1)) {
    if (line.startsWith('//')) continue;
    const cells = line.split(delimiter);
    const ratio = Number(cells[ratioAt]);
    const gainDb = Number(cells[gainAt]);
    const decay = Number(cells[decayAt]);
    if (![ratio, gainDb, decay].every(Number.isFinite) || ratio <= 0) continue;
    // Our exports pad to 64 rows with silent -96 dB rows; they carry no sound.
    if (gainDb <= -96) continue;
    partials.push({ ratio, gainDb, decay });
    if (partials.length === 256) break;
  }
  if (!partials.length) throw new Error('No partials were found in that file.');
  // Files we export store Decay as Zebra's 0–1 column and put the knob in
  // the file name. Older files store seconds and have no _decay knob.
  const knob = options.knob ?? decayKnobFromName(options.filename);
  if (knob != null && partials.every((partial) => partial.decay <= 1)) {
    for (const partial of partials) partial.decay = zebraDecaySeconds(partial.decay, knob);
  }
  return partials;
}

export const NOTE_BUTTONS = ['C4', 'C#4', 'D4', 'D#4', 'E4', 'F4', 'F#4', 'G4', 'G#4', 'A4', 'A#4', 'B4', 'C5'];

export function playedFundamental(pitchScale, baseHz = A4_HZ) {
  const scale = Number(pitchScale);
  const base = Number(baseHz);
  return (base > 0 ? base : A4_HZ) * (scale > 0 ? scale : 1);
}

// Hear holds the note long enough to reach the tail. A fixed 1.6 s clip of
// an 18 s body and a 29 s body is the same attack.
export function heardSeconds(partials, { exciter = 'mallet', zebra = false } = {}) {
  let longest = 0;
  for (const partial of partials || []) longest = Math.max(longest, partial.decay || 0);
  const body = exciter === 'bow' ? 1.1 : Math.min(7.5, Math.max(1.6, longest * 0.42));
  return zebra ? Math.max(4, body) : body;
}

export function noteFrequency(name) {
  const match = /^([A-G])(#)?(-?\d)$/.exec(name);
  if (!match) return 440;
  const semis = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 };
  const offset = semis[match[1]] + (match[2] ? 1 : 0) + (Number(match[3]) - 4) * 12;
  return 440 * 2 ** (offset / 12);
}

export function noteNameFromHz(hz) {
  if (!(hz > 0)) return 'A4';
  const midi = Math.round(12 * Math.log2(hz / A4_HZ) + 69);
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  return `${names[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}
