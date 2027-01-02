// Fast radix-2 FFT/IFFT and spectral helpers for the Hive 2 .uhm engine & renderer.
// Pure JS, zero dependencies, cached twiddle tables per power-of-2 size.

const planCache = new Map();

function getPlan(n) {
  let plan = planCache.get(n);
  if (plan) return plan;
  if (n < 2 || (n & (n - 1)) !== 0) throw new Error(`FFT size must be a power of 2, got ${n}`);
  const bits = Math.log2(n) | 0;
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let x = i;
    let y = 0;
    for (let b = 0; b < bits; b++) {
      y = (y << 1) | (x & 1);
      x >>>= 1;
    }
    rev[i] = y;
  }
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    const angle = (-2 * Math.PI * i) / n;
    cos[i] = Math.cos(angle);
    sin[i] = Math.sin(angle);
  }
  plan = { n, rev, cos, sin };
  planCache.set(n, plan);
  return plan;
}

// In-place Cooley-Tukey radix-2 FFT. Set inverse=true for IFFT (scaled by 1/N).
export function fft(re, im, inverse = false) {
  const n = re.length;
  const { rev, cos, sin } = getPlan(n);
  for (let i = 0; i < n; i++) {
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
      for (let j = 0; j < half; j++) {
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
    const inv = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= inv;
      im[i] *= inv;
    }
  }
}

export function ifft(re, im) {
  fft(re, im, true);
}

// Real-signal harmonic cosine/sine coefficients for PeriodicWave and spectral metrics.
// Matches: real[k] = (2/N) * sum(x[i] * cos(2*pi*k*i/N)), imag[k] = (2/N) * sum(x[i] * sin(2*pi*k*i/N)).
export function harmonicsFromFrame(frame, count = 64) {
  const n = frame.length;
  const maxK = Math.min(count, Math.floor(n / 2));
  const real = new Float32Array(count + 1);
  const imag = new Float32Array(count + 1);
  if (n >= 2 && (n & (n - 1)) === 0) {
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    re.set(frame);
    fft(re, im, false);
    const scale = 2 / n;
    for (let k = 1; k <= maxK; k++) {
      if (k === n / 2) {
        real[k] = re[k] / n;
        imag[k] = 0;
      } else {
        real[k] = re[k] * scale;
        imag[k] = -im[k] * scale;
      }
    }
    return { real, imag };
  }
  // Fallback for non-power-of-2 lengths.
  for (let k = 1; k <= maxK; k++) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * k * i) / n;
      re += frame[i] * Math.cos(a);
      im += frame[i] * Math.sin(a);
    }
    real[k] = (2 / n) * re;
    imag[k] = (2 / n) * im;
  }
  return { real, imag };
}

// Polar spectrum for Hive 2 Spectrum & Phase commands: bins 0..N/2 (0..1024 for N=2048).
// mag[0] is signed DC; mag[1..N/2-1] are peak harmonic magnitudes; phase is in radians.
export function frameSpectrum(frame) {
  const n = frame.length;
  const half = n >>> 1;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re.set(frame);
  fft(re, im, false);
  const mag = new Float64Array(half + 1);
  const phase = new Float64Array(half + 1);
  mag[0] = re[0] / n;
  phase[0] = 0;
  const invHalf = 2 / n;
  for (let k = 1; k < half; k++) {
    mag[k] = Math.hypot(re[k], im[k]) * invHalf;
    phase[k] = mag[k] > 1e-15 ? Math.atan2(im[k], re[k]) : 0;
  }
  mag[half] = re[half] / n;
  phase[half] = 0;
  return { mag, phase };
}

export function fromSpectrum(mag, phase, n = (mag.length - 1) * 2) {
  const half = n >>> 1;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re[0] = mag[0] * n;
  im[0] = 0;
  for (let k = 1; k < half; k++) {
    const a = mag[k] * half;
    const r = a * Math.cos(phase[k]);
    const j = a * Math.sin(phase[k]);
    re[k] = r;
    im[k] = j;
    re[n - k] = r;
    im[n - k] = -j;
  }
  re[half] = (mag[half] || 0) * n;
  im[half] = 0;
  ifft(re, im);
  return re;
}

// Bandlimited resampling of a single wavetable cycle to a target sample length (e.g. 2048 -> 256).
export function resampleFrameLength(frame, targetLen = 2048) {
  const n = frame?.length || 0;
  if (!n || n === targetLen) return Float64Array.from(frame || []);
  const isPow2 = (x) => x >= 2 && (x & (x - 1)) === 0;
  if (isPow2(n) && isPow2(targetLen)) {
    const { mag, phase } = frameSpectrum(frame);
    const dstHalf = targetLen >>> 1;
    const outMag = new Float64Array(dstHalf + 1);
    const outPhase = new Float64Array(dstHalf + 1);
    const copyMax = Math.min(mag.length - 1, dstHalf - 1);
    outMag[0] = mag[0];
    for (let k = 1; k <= copyMax; k++) {
      outMag[k] = mag[k];
      outPhase[k] = phase[k];
    }
    return fromSpectrum(outMag, outPhase, targetLen);
  }
  const out = new Float64Array(targetLen);
  for (let i = 0; i < targetLen; i++) {
    const pos = (i / targetLen) * n;
    const i0 = Math.floor(pos) % n;
    const i1 = (i0 + 1) % n;
    const t = pos - Math.floor(pos);
    out[i] = frame[i0] * (1 - t) + frame[i1] * t;
  }
  return out;
}

export const SURGE_SRGE_VERSION = 1;

function riffChunkBytes(payloadLen) {
  return 8 + payloadLen + (payloadLen & 1);
}

// Encode an array of frames as mono WAV.
// Defaults to 32-bit IEEE float 48 kHz (Tonverk/Bitwig/Zebra); pass options for Serum/Vital `clm ` chunk, Surge XT `srge` chunk, or 16-bit PCM Eurorack.
export function encodeWavetableWav(frames, sampleRate = 48000, options = {}) {
  const { pcm16 = false, clmFrameSize = 0, srgeFrameSize = 0, extraChunk = null } = options || {};
  const list = Array.isArray(frames) ? frames : [];
  const totalSamples = list.reduce((sum, f) => sum + (f?.length || 0), 0);
  const bytesPerSample = pcm16 ? 2 : 4;
  const dataBytes = totalSamples * bytesPerSample;
  const hasClm = Number.isInteger(clmFrameSize) && clmFrameSize > 0;
  const clmPayload = hasClm
    ? `<!>${String(clmFrameSize).padStart(4, '0')} 00000000 wavetable (kyle-beck.com)`.padEnd(48, ' ').slice(0, 48)
    : '';
  const clmChunkBytes = hasClm ? riffChunkBytes(clmPayload.length) : 0;
  const hasSrge = Number.isInteger(srgeFrameSize) && srgeFrameSize > 0;
  const srgeChunkBytes = hasSrge ? riffChunkBytes(8) : 0; // version int32 + frame size int32
  const extraPayload = extraChunk?.bytes instanceof Uint8Array
    ? extraChunk.bytes
    : (Array.isArray(extraChunk?.bytes) ? Uint8Array.from(extraChunk.bytes) : null);
  const extraId = extraChunk?.id && extraPayload ? String(extraChunk.id).slice(0, 4).padEnd(4, ' ') : '';
  const extraChunkBytes = extraPayload ? riffChunkBytes(extraPayload.length) : 0;
  const dataChunkBytes = riffChunkBytes(dataBytes);
  const bodyBytes = 4 + 24 + clmChunkBytes + srgeChunkBytes + extraChunkBytes + dataChunkBytes;
  const buffer = new ArrayBuffer(8 + bodyBytes);
  const view = new DataView(buffer);
  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, bodyBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, pcm16 ? 1 : 3, true); // 1 = PCM16, 3 = IEEE float32
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, bytesPerSample * 8, true);
  let offset = 36;
  if (hasClm) {
    writeStr(offset, 'clm ');
    view.setUint32(offset + 4, clmPayload.length, true);
    writeStr(offset + 8, clmPayload);
    offset += clmChunkBytes;
  }
  if (hasSrge) {
    writeStr(offset, 'srge');
    view.setUint32(offset + 4, 8, true);
    view.setInt32(offset + 8, SURGE_SRGE_VERSION, true);
    view.setInt32(offset + 12, srgeFrameSize, true);
    offset += srgeChunkBytes;
  }
  if (extraPayload) {
    writeStr(offset, extraId);
    view.setUint32(offset + 4, extraPayload.length, true);
    for (let i = 0; i < extraPayload.length; i += 1) view.setUint8(offset + 8 + i, extraPayload[i]);
    offset += extraChunkBytes;
  }
  writeStr(offset, 'data');
  view.setUint32(offset + 4, dataBytes, true);
  offset += 8;
  for (const frame of list) {
    for (let i = 0; i < frame.length; i++) {
      if (pcm16) {
        const clamped = Math.max(-1, Math.min(1, frame[i] || 0));
        view.setInt16(offset, Math.round(clamped * 32767), true);
        offset += 2;
      } else {
        view.setFloat32(offset, frame[i] || 0, true);
        offset += 4;
      }
    }
  }
  return new Uint8Array(buffer);
}
