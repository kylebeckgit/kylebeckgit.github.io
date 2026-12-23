/**
 * Curated free "Flow Source Pool" (48 kHz mono textures) shared across every
 * kyle-beck.com audio tool so visitors can scrub, resynthesize, slice chains,
 * extract multisamples, and trace MSEG grooves immediately — zero account or
 * API cost required.
 *
 * Each entry can optionally specify `url` (e.g. a hosted pre-generated Lyria 4
 * recording under /audio/flow-pool/). When `url` is absent, a deterministic
 * 48 kHz studio texture is synthesized locally in <20 ms.
 */

export const POOL_SAMPLE_RATE = 48000;

export const FLOW_SOURCE_POOL = [
  {
    id: 'bowed-glass-choir',
    label: 'Bowed glass choir',
    kind: 'wavetable',
    durationSec: 6.0,
    blurb: 'Evolving bowed C3 overtone drone morphing into crystalline glass harmonics.',
  },
  {
    id: 'throat-formant-glide',
    label: 'Vowel formant glide',
    kind: 'wavetable',
    durationSec: 6.0,
    blurb: 'Steady A2 formant drone gliding smoothly oo → oh → ah → eh → ee.',
  },
  {
    id: 'temple-bronze-bell',
    label: 'Temple bronze bell',
    kind: 'modal',
    durationSec: 5.0,
    blurb: 'Struck bronze temple bell with crisp mallet attack and shimmering inharmonic partials.',
  },
  {
    id: 'swung-woodblock-groove',
    label: 'Swung woodblock 120',
    kind: 'groove',
    durationSec: 4.0,
    blurb: 'Dry 120 BPM syncopated woodblock & ghost-accent groove with crisp silent valleys.',
  },
  {
    id: 'ceramic-metal-kit',
    label: 'Ceramic & metal kit (16 hits)',
    kind: 'chain',
    durationSec: 8.8,
    blurb: '16 cohesive dry ceramic, wood, sub-thump, and brushed metal hits spaced for instant slicing.',
  },
  {
    id: 'prepared-piano-harp',
    label: 'Prepared piano harp (6 notes)',
    kind: 'multisample',
    durationSec: 12.6,
    blurb: '6 clean sustained notes (C2–C4) with metallic overtones spaced for Tonverk .elmulti mapping.',
  },
  {
    id: 'cathedral-ice-ir',
    label: 'Ice cathedral reverb (IR)',
    kind: 'ir',
    durationSec: 4.5,
    blurb: 'Crisp impulse transient blooming into a 4.5s shimmering crystalline hall decay for convolution reverb.',
  },
];

function mulberry32(seed) {
  let a = (seed | 0) >>> 0 || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalizePeak(samples, target = 0.88) {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
  }
  if (peak > 1e-6) {
    const g = target / peak;
    for (let i = 0; i < samples.length; i += 1) samples[i] *= g;
  }
  return samples;
}

function synthBowedGlassChoir(sr, durSec) {
  const n = Math.round(sr * durSec);
  const out = new Float32Array(n);
  const f0 = 130.8128; // C3
  const harmonics = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16];
  for (let i = 0; i < n; i += 1) {
    const t = i / sr;
    const p = i / Math.max(1, n - 1);
    const vib = 1 + 0.0028 * Math.sin(2 * Math.PI * 4.8 * t);
    const env = Math.min(1, t / 0.18) * Math.min(1, (durSec - t) / 0.25);
    let s = 0;
    const center = 2.2 + 9.5 * (0.5 - 0.5 * Math.cos(Math.PI * p));
    for (let k = 0; k < harmonics.length; k += 1) {
      const h = harmonics[k];
      const dist = h - center;
      const formant = Math.exp(-(dist * dist) / (5.5 + 3.0 * p));
      const baseRoll = 1 / Math.pow(h, 0.72);
      const shimmer = 0.7 + 0.3 * Math.sin(2 * Math.PI * (0.35 + k * 0.17) * t + k);
      const amp = (0.35 * baseRoll + 0.9 * formant * baseRoll) * shimmer;
      s += amp * Math.sin(2 * Math.PI * f0 * h * vib * t + k * 0.4);
    }
    out[i] = s * env;
  }
  return normalizePeak(out, 0.88);
}

function synthThroatFormantGlide(sr, durSec) {
  const n = Math.round(sr * durSec);
  const out = new Float32Array(n);
  const f0 = 110.0; // A2
  // Vowel targets [F1, F2, F3] in Hz: oo -> oh -> ah -> eh -> ee
  const vowels = [
    [310, 870, 2240],
    [450, 920, 2410],
    [730, 1120, 2550],
    [530, 1840, 2600],
    [290, 2290, 3010],
  ];
  for (let i = 0; i < n; i += 1) {
    const t = i / sr;
    const p = i / Math.max(1, n - 1);
    const seg = p * (vowels.length - 1);
    const idx = Math.min(vowels.length - 2, Math.floor(seg));
    const frac = seg - idx;
    const f1 = vowels[idx][0] + (vowels[idx + 1][0] - vowels[idx][0]) * frac;
    const f2 = vowels[idx][1] + (vowels[idx + 1][1] - vowels[idx][1]) * frac;
    const f3 = vowels[idx][2] + (vowels[idx + 1][2] - vowels[idx][2]) * frac;
    const env = Math.min(1, t / 0.12) * Math.min(1, (durSec - t) / 0.18);
    let s = 0;
    for (let h = 1; h <= 24; h += 1) {
      const hz = f0 * h;
      const g1 = Math.exp(-Math.pow((hz - f1) / 110, 2));
      const g2 = 0.78 * Math.exp(-Math.pow((hz - f2) / 160, 2));
      const g3 = 0.45 * Math.exp(-Math.pow((hz - f3) / 220, 2));
      const amp = (0.12 / h) + (g1 + g2 + g3) / Math.pow(h, 0.35);
      s += amp * Math.sin(2 * Math.PI * hz * t);
    }
    out[i] = s * env;
  }
  return normalizePeak(out, 0.88);
}

function synthTempleBronzeBell(sr, durSec) {
  const n = Math.round(sr * durSec);
  const out = new Float32Array(n);
  const rng = mulberry32(4109);
  const strikes = [
    { start: 0.12, f0: 220.0, amp: 1.0 },
    { start: 2.65, f0: 220.0, amp: 0.78 },
  ];
  const modes = [
    [1.0, 1.0, 0.52],
    [1.003, 0.55, 0.58],
    [2.0, 0.72, 0.85],
    [2.756, 0.65, 1.15],
    [4.07, 0.48, 1.65],
    [5.404, 0.36, 2.2],
    [6.76, 0.25, 2.8],
    [8.21, 0.18, 3.6],
    [10.12, 0.12, 4.4],
  ];
  for (const st of strikes) {
    const startIdx = Math.floor(st.start * sr);
    for (let i = startIdx; i < n; i += 1) {
      const dt = (i - startIdx) / sr;
      if (dt > 2.4) break;
      // Mallet transient click in first 18ms
      let v = 0;
      if (dt < 0.022) {
        const noise = (rng() * 2 - 1) * Math.exp(-dt * 240);
        const thud = Math.sin(2 * Math.PI * 190 * dt) * Math.exp(-dt * 120);
        v += (0.55 * noise + 0.65 * thud);
      }
      const att = Math.min(1, dt / 0.004);
      for (let m = 0; m < modes.length; m += 1) {
        const [ratio, gain, decay] = modes[m];
        v += gain * Math.exp(-dt * decay) * Math.sin(2 * Math.PI * st.f0 * ratio * dt);
      }
      out[i] += v * att * st.amp;
    }
  }
  return normalizePeak(out, 0.9);
}

function synthSwungWoodblockGroove(sr, durSec) {
  const n = Math.round(sr * durSec);
  const out = new Float32Array(n);
  const rng = mulberry32(9021);
  // 120 BPM -> 0.5s/beat -> 16th note = 0.125s -> 32 steps over 4s
  const stepSec = 0.125;
  const pattern = [
    1.0, 0, 0.35, 0.72, 0, 0.4, 0.85, 0,
    0.92, 0, 0.3, 0.65, 0.45, 0, 0.78, 0.28,
    1.0, 0.25, 0, 0.8, 0, 0.42, 0.7, 0.32,
    0.95, 0, 0.5, 0.75, 0, 0.38, 0.88, 0,
  ];
  for (let step = 0; step < pattern.length; step += 1) {
    const vel = pattern[step];
    if (!(vel > 0)) continue;
    const swing = step % 2 === 1 ? 0.018 : 0;
    const t0 = step * stepSec + swing;
    const startIdx = Math.floor(t0 * sr);
    const pitch = step % 4 === 0 ? 520 : step % 3 === 0 ? 780 : 1040;
    const len = Math.floor(sr * 0.095);
    for (let j = 0; j < len && startIdx + j < n; j += 1) {
      const dt = j / sr;
      const body = Math.sin(2 * Math.PI * pitch * dt) * Math.exp(-dt * 42)
        + 0.45 * Math.sin(2 * Math.PI * pitch * 2.13 * dt) * Math.exp(-dt * 75);
      const click = (rng() * 2 - 1) * Math.exp(-dt * 260) * 0.45;
      out[startIdx + j] += (body + click) * vel;
    }
  }
  return normalizePeak(out, 0.9);
}

function synthCeramicMetalKit(sr, durSec) {
  const n = Math.round(sr * durSec);
  const out = new Float32Array(n);
  const rng = mulberry32(7731);
  // 16 distinct percussive hits spaced every 0.52s with clean silent gaps
  const hits = [
    { kind: 'sub', f: 68, dec: 8.5 },
    { kind: 'ceramic', f: 340, dec: 18 },
    { kind: 'metal', f: 860, dec: 12 },
    { kind: 'click', f: 1420, dec: 48 },
    { kind: 'sub', f: 92, dec: 10 },
    { kind: 'ceramic', f: 480, dec: 22 },
    { kind: 'shaker', f: 3400, dec: 24 },
    { kind: 'metal', f: 1180, dec: 9 },
    { kind: 'ceramic', f: 260, dec: 15 },
    { kind: 'click', f: 1950, dec: 55 },
    { kind: 'sub', f: 56, dec: 7.5 },
    { kind: 'metal', f: 620, dec: 10.5 },
    { kind: 'shaker', f: 4200, dec: 30 },
    { kind: 'ceramic', f: 610, dec: 20 },
    { kind: 'click', f: 1120, dec: 38 },
    { kind: 'metal', f: 1560, dec: 8.5 },
  ];
  for (let h = 0; h < hits.length; h += 1) {
    const item = hits[h];
    const startIdx = Math.floor((0.15 + h * 0.52) * sr);
    const maxLen = Math.floor(0.38 * sr);
    for (let j = 0; j < maxLen && startIdx + j < n; j += 1) {
      const dt = j / sr;
      const att = Math.min(1, dt / 0.002);
      let v = 0;
      if (item.kind === 'sub') {
        const pitchEnv = item.f * (1 + 2.4 * Math.exp(-dt * 45));
        v = Math.sin(2 * Math.PI * pitchEnv * dt) * Math.exp(-dt * item.dec);
      } else if (item.kind === 'ceramic') {
        v = (
          Math.sin(2 * Math.PI * item.f * dt)
          + 0.45 * Math.sin(2 * Math.PI * item.f * 2.41 * dt)
          + 0.25 * (rng() * 2 - 1) * Math.exp(-dt * 120)
        ) * Math.exp(-dt * item.dec);
      } else if (item.kind === 'metal') {
        v = (
          Math.sin(2 * Math.PI * item.f * dt)
          + 0.6 * Math.sin(2 * Math.PI * item.f * 1.48 * dt)
          + 0.4 * Math.sin(2 * Math.PI * item.f * 2.71 * dt)
          + 0.25 * Math.sin(2 * Math.PI * item.f * 3.92 * dt)
        ) * Math.exp(-dt * item.dec);
      } else if (item.kind === 'shaker') {
        const burst = (rng() * 2 - 1) * Math.sin(2 * Math.PI * item.f * dt);
        v = burst * Math.exp(-dt * item.dec) * (0.4 + 0.6 * Math.min(1, dt / 0.015));
      } else {
        v = (Math.sin(2 * Math.PI * item.f * dt) + 0.6 * (rng() * 2 - 1)) * Math.exp(-dt * item.dec);
      }
      const tailFade = j > maxLen - 400 ? (maxLen - j) / 400 : 1;
      out[startIdx + j] += v * att * tailFade;
    }
  }
  return normalizePeak(out, 0.9);
}

function synthPreparedPianoHarp(sr, durSec) {
  const n = Math.round(sr * durSec);
  const out = new Float32Array(n);
  const rng = mulberry32(2049);
  // 6 distinct notes: C2(36), G2(43), C3(48), E3(52), G3(55), C4(60)
  const midis = [36, 43, 48, 52, 55, 60];
  const slotSec = 2.05;
  for (let idx = 0; idx < midis.length; idx += 1) {
    const f0 = 440 * Math.pow(2, (midis[idx] - 69) / 12);
    const startIdx = Math.floor((0.18 + idx * slotSec) * sr);
    const noteLen = Math.floor(1.72 * sr);
    for (let j = 0; j < noteLen && startIdx + j < n; j += 1) {
      const dt = j / sr;
      const att = Math.min(1, dt / 0.008);
      const rel = j > noteLen - Math.floor(sr * 0.14) ? (noteLen - j) / Math.floor(sr * 0.14) : 1;
      let v = 0;
      for (let h = 1; h <= 8; h += 1) {
        const stretch = 1 + 0.00045 * h * h;
        const decay = 0.45 + h * 0.32;
        const amp = (1 / Math.pow(h, 0.92)) * Math.exp(-dt * decay);
        v += amp * Math.sin(2 * Math.PI * f0 * h * stretch * dt);
      }
      if (dt < 0.018) v += 0.25 * (rng() * 2 - 1) * Math.exp(-dt * 210);
      out[startIdx + j] += v * att * rel;
    }
  }
  return normalizePeak(out, 0.88);
}

function synthCathedralIceIr(sr, durSec) {
  const n = Math.floor(sr * durSec);
  const out = new Float32Array(n);
  const rng = mulberry32(8821);
  // Crisp initial impulse + early reflections + shimmering resonant ice hall tail
  const erTimes = [0.0, 0.011, 0.019, 0.031, 0.047, 0.068, 0.095];
  const erGains = [1.0, 0.58, 0.44, 0.38, 0.31, 0.24, 0.19];
  for (let k = 0; k < erTimes.length; k += 1) {
    const idx = Math.floor(erTimes[k] * sr);
    for (let j = 0; j < 24 && idx + j < n; j += 1) {
      out[idx + j] += erGains[k] * Math.exp(-j * 0.22) * (j === 0 ? 1 : (rng() * 2 - 1) * 0.6);
    }
  }
  const modes = [196, 293.66, 440, 659.25, 987.77, 1480, 2217.5];
  let lp = 0;
  for (let i = 0; i < n; i += 1) {
    const t = i / sr;
    const env = Math.exp(-t * 1.18) * (1 - Math.exp(-t * 120));
    const white = rng() * 2 - 1;
    const damp = 0.08 + 0.34 * Math.exp(-t * 0.85);
    lp += damp * (white - lp);
    let modal = 0;
    for (let m = 0; m < modes.length; m += 1) {
      modal += (0.045 / (m + 1)) * Math.sin(2 * Math.PI * modes[m] * t + m * 0.9) * Math.exp(-t * (0.65 + m * 0.22));
    }
    out[i] += (lp * 0.52 + modal) * env;
  }
  return normalizePeak(out, 0.92);
}

export function getPoolItemsForTarget(target = 'wavetable') {
  const t = String(target || 'wavetable').toLowerCase();
  const preferred = FLOW_SOURCE_POOL.filter((item) => item.kind === t);
  const rest = FLOW_SOURCE_POOL.filter((item) => item.kind !== t);
  return [...preferred, ...rest];
}

export function synthesizePoolSource(id) {
  const item = FLOW_SOURCE_POOL.find((p) => p.id === id);
  if (!item) throw new Error(`Unknown Flow Source Pool item: ${id}`);
  const sr = POOL_SAMPLE_RATE;
  let samples;
  if (id === 'bowed-glass-choir') samples = synthBowedGlassChoir(sr, item.durationSec);
  else if (id === 'throat-formant-glide') samples = synthThroatFormantGlide(sr, item.durationSec);
  else if (id === 'temple-bronze-bell') samples = synthTempleBronzeBell(sr, item.durationSec);
  else if (id === 'swung-woodblock-groove') samples = synthSwungWoodblockGroove(sr, item.durationSec);
  else if (id === 'ceramic-metal-kit') samples = synthCeramicMetalKit(sr, item.durationSec);
  else if (id === 'cathedral-ice-ir') samples = synthCathedralIceIr(sr, item.durationSec);
  else samples = synthPreparedPianoHarp(sr, item.durationSec);
  return {
    id: item.id,
    title: item.label,
    samples,
    sampleRate: sr,
    duration: samples.length / sr,
    kind: item.kind,
  };
}

export async function loadPoolSource(id, audioCtx) {
  const item = FLOW_SOURCE_POOL.find((p) => p.id === id);
  if (!item) throw new Error(`Unknown Flow Source Pool item: ${id}`);
  if (item.url && typeof fetch === 'function' && audioCtx) {
    const res = await fetch(item.url);
    if (res.ok) {
      const buf = await audioCtx.decodeAudioData(await res.arrayBuffer());
      const length = buf.length;
      const ch = buf.numberOfChannels;
      const mono = new Float32Array(length);
      for (let c = 0; c < ch; c += 1) {
        const d = buf.getChannelData(c);
        for (let i = 0; i < length; i += 1) mono[i] += d[i] / ch;
      }
      return {
        id: item.id,
        title: item.label,
        samples: mono,
        sampleRate: buf.sampleRate,
        duration: mono.length / buf.sampleRate,
        kind: item.kind,
      };
    }
  }
  return synthesizePoolSource(id);
}
