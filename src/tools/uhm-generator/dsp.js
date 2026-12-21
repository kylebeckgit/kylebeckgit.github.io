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

// Encode an array of 2048-sample frames as a 32-bit IEEE float mono 48 kHz WAV
// (compatible with Elektron Tonverk Wavefinder <=64 frames, Serum, Vital, and Bitwig).
export function encodeWavetableWav(frames, sampleRate = 48000) {
  const list = Array.isArray(frames) ? frames : [];
  const totalSamples = list.reduce((sum, f) => sum + (f?.length || 0), 0);
  const dataBytes = totalSamples * 4;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 3, true); // IEEE float
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 32, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (const frame of list) {
    for (let i = 0; i < frame.length; i++) {
      view.setFloat32(offset, frame[i], true);
      offset += 4;
    }
  }
  return new Uint8Array(buffer);
}
