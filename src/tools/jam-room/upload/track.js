// Frame-wise pitch tracking for jam-room uploads. Fast YIN (FFT based
// difference function), smoothing, octave-jump repair, note segmentation,
// a stable-region finder for sustained choir notes, and chroma / spectral
// peak helpers for sounds YIN cannot read (strummed chords, bells).
// Thresholds are starting points tuned on the jam test samples, not
// measured standards.

export const TRACK_HOP = 256;
export const TRACK_FRAME = 2048;
export const TRACK_MIN_HZ = 60;
export const TRACK_MAX_HZ = 1400;
export const VOICED_CONF = 0.62;
export const LOUD_FLOOR_DB = -38;

export function fftInPlace(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

function nextPow2(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

// Two-pole band limit so hiss (old recordings) and rumble do not steer YIN.
export function bandLimit(samples, sampleRate, lowHz = 70, highHz = 1800) {
  const out = new Float32Array(samples.length);
  const hp = biquad('hp', lowHz, sampleRate, 0.707);
  const lp = biquad('lp', highHz, sampleRate, 0.707);
  let h1 = 0, h2 = 0, hy1 = 0, hy2 = 0, l1 = 0, l2 = 0, ly1 = 0, ly2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = hp.b0 * x + hp.b1 * h1 + hp.b2 * h2 - hp.a1 * hy1 - hp.a2 * hy2;
    h2 = h1; h1 = x; hy2 = hy1; hy1 = y;
    const z = lp.b0 * y + lp.b1 * l1 + lp.b2 * l2 - lp.a1 * ly1 - lp.a2 * ly2;
    l2 = l1; l1 = y; ly2 = ly1; ly1 = z;
    out[i] = z;
  }
  return out;
}

export function biquad(type, freq, sampleRate, q = 0.707, gainDb = 0) {
  const w = (2 * Math.PI * Math.min(freq, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lp') {
    b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else if (type === 'hp') {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else if (type === 'bp') {
    b0 = alpha; b1 = 0; b2 = -alpha;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else {
    // peaking
    const A = 10 ** (gainDb / 40);
    b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
    a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

export function applyBiquad(samples, coeffs) {
  const out = new Float32Array(samples.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const { b0, b1, b2, a1, a2 } = coeffs;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    out[i] = y;
  }
  return out;
}

function median(values) {
  if (!values.length) return 0;
  const s = values.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

export function hzToMidiFloat(hz) {
  return 69 + 12 * Math.log2(hz / 440);
}

// Returns per-frame f0 (0 when unvoiced), confidence, level, and voicing.
// Pitch tracking runs on a band-limited copy decimated to about 16 kHz:
// the band limit already removes everything above 1.8 kHz, and the
// tracker is 3 to 4 times cheaper there. The returned track keeps the
// caller's sample rate, so hops and frames are in original samples.
export const TRACK_RATE = 16000;

function decimateFor(samples, sampleRate, factor) {
  let x = bandLimit(samples, sampleRate, 65, 1800);
  const aa = biquad('lp', 0.3 * (sampleRate / factor), sampleRate, 0.707);
  x = applyBiquad(x, aa);
  const out = new Float32Array(Math.floor(x.length / factor));
  for (let i = 0; i < out.length; i++) out[i] = x[i * factor];
  return out;
}

export function trackPitch(samples, sampleRate, options = {}) {
  const factor = options.raw ? 1 : (options.decimate ?? Math.max(1, Math.floor(sampleRate / TRACK_RATE)));
  if (factor > 1 && samples?.length) {
    const hop0 = options.hop || Math.max(64, Math.round((TRACK_HOP * sampleRate) / 44100));
    const frame0 = options.frame || nextPow2(Math.round((TRACK_FRAME * sampleRate) / 44100));
    const rate = sampleRate / factor;
    const hop = Math.max(16, Math.round(hop0 / factor));
    const frame = nextPow2(Math.round(frame0 / factor));
    const xd = decimateFor(samples, sampleRate, factor);
    const t = trackPitch(xd, rate, { ...options, raw: true, decimate: 1, hop, frame });
    t.hop = hop * factor;
    t.frame = frame * factor;
    t.sampleRate = sampleRate;
    return t;
  }
  const hop = options.hop || Math.max(64, Math.round((TRACK_HOP * sampleRate) / 44100));
  const frame = options.frame || nextPow2(Math.round((TRACK_FRAME * sampleRate) / 44100));
  const minHz = options.minHz || TRACK_MIN_HZ;
  const maxHz = options.maxHz || TRACK_MAX_HZ;
  const empty = { hop, frame, sampleRate, count: 0, f0: new Float32Array(0), conf: new Float32Array(0), levelDb: new Float32Array(0), voiced: new Uint8Array(0) };
  if (!samples?.length || samples.length < frame) return empty;
  const x = options.raw ? samples : bandLimit(samples, sampleRate, 65, 1800);
  const tauMax = Math.min(Math.floor(sampleRate / minHz), frame / 2);
  const tauMin = Math.max(2, Math.floor(sampleRate / maxHz));
  const W = frame - tauMax;
  const count = Math.floor((samples.length - frame) / hop) + 1;
  const f0 = new Float32Array(count);
  const conf = new Float32Array(count);
  const levelDb = new Float32Array(count);
  const n = nextPow2(frame * 2);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const kre = new Float64Array(n);
  const kim = new Float64Array(n);
  const d = new Float64Array(tauMax + 1);
  // prefix sums of squares for the energy terms
  const sq = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) sq[i + 1] = sq[i] + x[i] * x[i];
  let peakLevel = -Infinity;
  for (let f = 0; f < count; f++) {
    const s = f * hop;
    // r(tau) = sum_{j<W} x[s+j] x[s+j+tau], via FFT cross-correlation
    // One complex FFT carries both real inputs: z = frame + i * window.
    kre.fill(0); kim.fill(0);
    for (let j = 0; j < frame; j++) kre[j] = x[s + j];
    for (let j = 0; j < W; j++) kim[j] = x[s + j];
    fftInPlace(kre, kim);
    // X = (Z[k] + conj Z[n-k]) / 2, K = (Z[k] - conj Z[n-k]) / 2i; then conj(K) * X
    for (let k = 0; k < n; k++) {
      const m = (n - k) & (n - 1);
      const zr = kre[k], zi = kim[k], wr = kre[m], wi = -kim[m];
      const xr = 0.5 * (zr + wr), xi = 0.5 * (zi + wi);
      const kr = 0.5 * (zi - wi), ki = -0.5 * (zr - wr);
      const ar = kr, ai = -ki;
      re[k] = ar * xr - ai * xi;
      im[k] = ar * xi + ai * xr;
    }
    // inverse FFT via conjugation
    for (let k = 0; k < n; k++) im[k] = -im[k];
    fftInPlace(re, im);
    const e0 = sq[s + W] - sq[s];
    levelDb[f] = 10 * Math.log10(e0 / Math.max(1, W) + 1e-12);
    if (levelDb[f] > peakLevel) peakLevel = levelDb[f];
    d[0] = 0;
    let running = 0;
    let best = -1;
    let bestVal = 1;
    for (let tau = 1; tau <= tauMax; tau++) {
      const r = re[tau] / n;
      const eTau = sq[s + tau + W] - sq[s + tau];
      d[tau] = Math.max(0, e0 + eTau - 2 * r);
      running += d[tau];
      const cm = running > 0 ? (d[tau] * tau) / running : 1;
      d[tau] = cm;
    }
    const thresh = options.threshold ?? 0.2;
    for (let tau = tauMin; tau < tauMax; tau++) {
      if (d[tau] < thresh) {
        while (tau + 1 < tauMax && d[tau + 1] < d[tau]) tau++;
        best = tau;
        bestVal = d[tau];
        break;
      }
    }
    if (best < 0) {
      // global minimum as a low-confidence fallback
      for (let tau = tauMin; tau < tauMax; tau++) {
        if (d[tau] < bestVal) { bestVal = d[tau]; best = tau; }
      }
    }
    if (best > 0) {
      const a = d[best - 1], b = d[best], c = d[best + 1] ?? b;
      const den = a - 2 * b + c;
      const shift = Math.abs(den) > 1e-12 ? 0.5 * (a - c) / den : 0;
      const tau = best + Math.max(-1, Math.min(1, shift));
      f0[f] = sampleRate / tau;
      conf[f] = Math.max(0, Math.min(1, 1 - bestVal));
    }
  }
  const voiced = new Uint8Array(count);
  const floor = peakLevel + (options.loudFloorDb ?? LOUD_FLOOR_DB);
  for (let f = 0; f < count; f++) {
    voiced[f] = conf[f] >= (options.voicedConf ?? VOICED_CONF) && levelDb[f] >= floor && f0[f] >= minHz && f0[f] <= maxHz ? 1 : 0;
  }
  const track = { hop, frame, sampleRate, count, f0, conf, levelDb, voiced, peakLevelDb: peakLevel };
  repairTrack(track);
  return track;
}

// Median smoothing, octave-jump folding, and removal of very short runs.
export function repairTrack(track, options = {}) {
  const { f0, voiced, count } = track;
  const radius = options.radius ?? 7;
  const fixed = new Float32Array(f0);
  for (let i = 0; i < count; i++) {
    if (!voiced[i]) continue;
    const ctx = [];
    for (let j = Math.max(0, i - radius); j <= Math.min(count - 1, i + radius); j++) {
      if (voiced[j] && j !== i) ctx.push(Math.log2(f0[j]));
    }
    if (ctx.length < 3) continue;
    const m = median(ctx);
    let v = Math.log2(f0[i]);
    const diff = v - m;
    if (Math.abs(Math.abs(diff) - 1) < 0.12) v -= Math.sign(diff);
    else if (Math.abs(Math.abs(diff) - Math.log2(3)) < 0.06) v -= Math.sign(diff) * Math.log2(3);
    fixed[i] = 2 ** v;
  }
  // 3-point median on log pitch within voiced runs
  const out = new Float32Array(fixed);
  for (let i = 1; i < count - 1; i++) {
    if (voiced[i - 1] && voiced[i] && voiced[i + 1]) {
      out[i] = median([fixed[i - 1], fixed[i], fixed[i + 1]]);
    }
  }
  const minRun = options.minRun ?? Math.max(3, Math.round(0.035 * track.sampleRate / track.hop));
  let i = 0;
  while (i < count) {
    if (!voiced[i]) { i++; continue; }
    let j = i;
    while (j < count && voiced[j]) j++;
    if (j - i < minRun) for (let k = i; k < j; k++) voiced[k] = 0;
    i = j;
  }
  for (let k = 0; k < count; k++) track.f0[k] = voiced[k] ? out[k] : 0;
  return track;
}

export function frameTime(track, index) {
  return (index * track.hop + track.frame / 2) / track.sampleRate;
}

export function voicedRuns(track) {
  const runs = [];
  let i = 0;
  while (i < track.count) {
    if (!track.voiced[i]) { i++; continue; }
    let j = i;
    while (j < track.count && track.voiced[j]) j++;
    runs.push({ from: i, to: j });
    i = j;
  }
  return runs;
}

// Split voiced runs into notes where the pitch moves away from its running
// centre by more than splitCents.
export function segmentNotes(track, options = {}) {
  const splitCents = options.splitCents ?? 85;
  const minFrames = options.minFrames ?? Math.max(4, Math.round(0.06 * track.sampleRate / track.hop));
  const notes = [];
  for (const run of voicedRuns(track)) {
    let start = run.from;
    let acc = [];
    const flush = (end) => {
      if (end - start >= minFrames && acc.length) {
        const midi = median(acc);
        let energy = 0;
        for (let k = start; k < end; k++) energy += 10 ** (track.levelDb[k] / 10);
        notes.push({
          from: start,
          to: end,
          start: frameTime(track, start) - track.frame / 2 / track.sampleRate,
          end: frameTime(track, end - 1) + track.hop / track.sampleRate,
          midi,
          energy,
        });
      }
    };
    for (let k = run.from; k < run.to; k++) {
      const m = hzToMidiFloat(track.f0[k]);
      const centre = acc.length ? median(acc.slice(-6)) : m;
      if (acc.length >= minFrames && Math.abs(m - centre) * 100 > splitCents) {
        flush(k);
        start = k;
        acc = [];
      }
      acc.push(m);
    }
    flush(run.to);
  }
  return notes;
}

export function summarizeTrack(track) {
  let loud = 0;
  let voicedCount = 0;
  const weighted = [];
  const floor = (track.peakLevelDb ?? 0) + LOUD_FLOOR_DB;
  for (let i = 0; i < track.count; i++) {
    if (track.levelDb[i] >= floor) loud++;
    if (track.voiced[i]) {
      voicedCount++;
      const w = Math.max(1, Math.round((track.levelDb[i] - floor) / 6));
      for (let k = 0; k < w; k++) weighted.push(hzToMidiFloat(track.f0[i]));
    }
  }
  const voicedSeconds = (voicedCount * track.hop) / track.sampleRate;
  const voicedFrac = loud ? voicedCount / loud : 0;
  const midi = weighted.length ? median(weighted) : null;
  const notes = segmentNotes(track);
  return {
    voicedFrac,
    voicedSeconds,
    pitched: voicedSeconds >= 0.12 && voicedFrac >= 0.3,
    midi,
    f0Hz: midi == null ? null : 440 * 2 ** ((midi - 69) / 12),
    notes,
  };
}

// Longest stretch where pitch stays within maxCents of its median and the
// level is within 9 dB of the loudest voiced frame. Used to sustain a voice.
export function stableRegion(track, options = {}) {
  const maxCents = options.maxCents ?? 45;
  const minFrames = options.minFrames ?? Math.max(4, Math.round(0.05 * track.sampleRate / track.hop));
  let loudest = -Infinity;
  for (let i = 0; i < track.count; i++) if (track.voiced[i] && track.levelDb[i] > loudest) loudest = track.levelDb[i];
  let best = null;
  for (const run of voicedRuns(track)) {
    let a = run.from;
    for (let b = run.from; b < run.to; b++) {
      while (a < b) {
        const seg = [];
        for (let k = a; k <= b; k++) seg.push(hzToMidiFloat(track.f0[k]));
        const m = median(seg);
        const spread = Math.max(...seg.map((v) => Math.abs(v - m))) * 100;
        if (spread <= maxCents) break;
        a++;
      }
      if (track.levelDb[b] < loudest - 12) { a = b + 1; continue; }
      const len = b - a + 1;
      if (len >= minFrames) {
        let energy = 0;
        for (let k = a; k <= b; k++) energy += 10 ** (track.levelDb[k] / 10);
        const score = len * Math.sqrt(energy / len);
        if (!best || score > best.score) best = { from: a, to: b + 1, score };
      }
    }
  }
  if (!best) return null;
  const seg = [];
  for (let k = best.from; k < best.to; k++) seg.push(hzToMidiFloat(track.f0[k]));
  return {
    from: best.from,
    to: best.to,
    start: (best.from * track.hop) / track.sampleRate,
    end: (best.to * track.hop + track.frame) / track.sampleRate,
    midi: median(seg),
  };
}

const CHORD_TEMPLATES = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  dom7: [0, 4, 7, 10],
  five: [0, 7],
};

// Average chroma over the clip from 8192-point FFT frames, 70 Hz to 2.2 kHz.
export function chromaProfile(samples, sampleRate, options = {}) {
  const n = options.size || 8192;
  const hop = n / 2;
  const chroma = new Float64Array(12);
  if (!samples?.length) return chroma;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const win = new Float64Array(n);
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  const frames = Math.max(1, Math.floor((samples.length - n) / hop) + 1);
  for (let f = 0; f < frames; f++) {
    re.fill(0); im.fill(0);
    const s = f * hop;
    for (let i = 0; i < n && s + i < samples.length; i++) re[i] = samples[s + i] * win[i];
    fftInPlace(re, im);
    for (let k = 1; k < n / 2; k++) {
      const hz = (k * sampleRate) / n;
      if (hz < 70 || hz > 2200) continue;
      const mag = Math.hypot(re[k], im[k]);
      const midi = hzToMidiFloat(hz);
      const pc = ((Math.round(midi) % 12) + 12) % 12;
      chroma[pc] += mag * mag;
    }
  }
  const max = Math.max(...chroma);
  if (max > 0) for (let i = 0; i < 12; i++) chroma[i] /= max;
  return chroma;
}

export function detectChord(samples, sampleRate) {
  const chroma = chromaProfile(samples, sampleRate);
  let best = { rootPc: null, quality: null, score: 0 };
  const norm = Math.hypot(...chroma) || 1;
  for (const [quality, tones] of Object.entries(CHORD_TEMPLATES)) {
    for (let root = 0; root < 12; root++) {
      let dot = 0;
      for (const t of tones) dot += chroma[(root + t) % 12];
      const score = dot / (Math.sqrt(tones.length) * norm);
      // prefer triads/sevenths over bare fifths when close
      const adj = quality === 'five' ? score * 0.92 : score;
      if (adj > best.score) best = { rootPc: root, quality, score: adj };
    }
  }
  const mean = chroma.reduce((a, b) => a + b, 0) / 12;
  return { ...best, chroma: Array.from(chroma), flatness: mean };
}

// Strongest narrow spectral peak (bell, whistle, whine) and its prominence
// above a smoothed spectrum, in dB.
export function tonalPeak(samples, sampleRate, options = {}) {
  const n = options.size || 8192;
  const hop = n / 2;
  const acc = new Float64Array(n / 2);
  if (!samples?.length || samples.length < 1024) return { hz: null, prominenceDb: 0 };
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const frames = Math.max(1, Math.floor((samples.length - n) / hop) + 1);
  for (let f = 0; f < frames; f++) {
    re.fill(0); im.fill(0);
    const s = f * hop;
    for (let i = 0; i < n && s + i < samples.length; i++) re[i] = samples[s + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
    fftInPlace(re, im);
    for (let k = 0; k < n / 2; k++) acc[k] += Math.hypot(re[k], im[k]);
  }
  const db = new Float64Array(n / 2);
  for (let k = 0; k < n / 2; k++) db[k] = 20 * Math.log10(acc[k] / frames + 1e-12);
  const radius = 30;
  let best = { hz: null, prominenceDb: 0 };
  const lo = Math.floor((options.minHz ?? 100) * n / sampleRate);
  const hi = Math.min(n / 2 - radius - 1, Math.ceil((options.maxHz ?? 5000) * n / sampleRate));
  for (let k = Math.max(radius, lo); k < hi; k++) {
    if (db[k] < db[k - 1] || db[k] < db[k + 1]) continue;
    let sum = 0;
    for (let j = k - radius; j <= k + radius; j++) sum += db[j];
    const prom = db[k] - sum / (2 * radius + 1);
    if (prom > best.prominenceDb) best = { hz: (k * sampleRate) / n, prominenceDb: prom };
  }
  return best;
}

// Client-side pitch reading for an upload: steady pitch from the tracker,
// the strongest partial for bells and other inharmonic strikes, the chord
// root for strummed chords, otherwise unpitched. Returns the same shape as
// analyzePitchYin plus how it was decided.
export function classifyPitch(samples, sampleRate, options = {}) {
  const track = trackPitch(samples, sampleRate);
  const summary = summarizeTrack(track);
  const seconds = samples.length / sampleRate;
  const notesPerSecond = summary.notes.length / Math.max(0.25, summary.voicedSeconds || seconds);
  const base = { frames: track.count, confident: Math.round(summary.voicedFrac * track.count), voicedFrac: summary.voicedFrac, notes: summary.notes.length };
  if (summary.pitched && notesPerSecond <= 3) {
    return { ...base, pitched: true, f0Hz: summary.f0Hz, source: 'track' };
  }
  if (options.speech) {
    // voices: keep the tracker's reading even when it moves a lot (melody)
    return summary.pitched
      ? { ...base, pitched: true, f0Hz: summary.f0Hz, source: 'track' }
      : { ...base, pitched: false, f0Hz: null, source: 'track' };
  }
  const chord = summary.voicedFrac >= 0.4 ? detectChord(samples, sampleRate) : null;
  if (chord && chord.score >= 0.8 && chord.rootPc != null) {
    const near = summary.midi ?? 48;
    let midi = 36 + chord.rootPc;
    while (midi + 12 <= near + 6) midi += 12;
    return { ...base, pitched: true, f0Hz: 440 * 2 ** ((midi - 69) / 12), source: 'chord', chordRootPc: chord.rootPc, chordQuality: chord.quality };
  }
  const peak = tonalPeak(samples, sampleRate);
  if (peak.hz && peak.prominenceDb >= 26) {
    return { ...base, pitched: true, f0Hz: peak.hz, source: 'peak', prominenceDb: peak.prominenceDb };
  }
  if (summary.pitched && summary.voicedFrac >= 0.4) return { ...base, pitched: true, f0Hz: summary.f0Hz, source: 'track' };
  return { ...base, pitched: false, f0Hz: null, source: 'track' };
}
