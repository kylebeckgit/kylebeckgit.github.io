/**
 * Pure client-side DSP helpers for "Generate Source -> Resynthesize":
 * - Waveform peak extraction for the interactive scrubber
 * - Audio window slicing
 * - Pitch estimation & harmonic snapshot extraction
 * - Audio -> Hive 2 .uhm script resynthesis (Wave keyframes + Interpolate morph)
 * - 32-bit float 48 kHz mono WAV wavetable encoder (Tonverk / Serum / Vital)
 */

import { fft } from '../uhm-generator/dsp.js';
import { FRAME_SIZE } from '../uhm-generator/engine.js';
import { validateAndRender } from '../uhm-generator/validate.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function r3(v) {
  const x = Math.round(v * 1000) / 1000;
  return Object.is(x, -0) ? 0 : x;
}

function r2(v) {
  const x = Math.round(v * 100) / 100;
  return Object.is(x, -0) ? 0 : x;
}

function wrapPi(rad) {
  let a = rad;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

export function cleanAscii(text, fallback = 'Audio source') {
  const cleaned = String(text || '')
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/"/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned || fallback;
}

export function computeWaveformPeaks(samples, buckets = 320) {
  if (!samples?.length) return [];
  const count = Math.max(16, Math.min(1024, Math.floor(buckets)));
  const out = new Array(count);
  const n = samples.length;
  let globalPeak = 1e-6;
  for (let b = 0; b < count; b++) {
    const start = Math.floor((b * n) / count);
    const end = Math.max(start + 1, Math.floor(((b + 1) * n) / count));
    let lo = 0;
    let hi = 0;
    let sumSq = 0;
    const step = Math.max(1, Math.floor((end - start) / 256));
    let taken = 0;
    for (let i = start; i < end; i += step) {
      const v = samples[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
      sumSq += v * v;
      taken++;
    }
    const peak = Math.max(Math.abs(lo), Math.abs(hi));
    if (peak > globalPeak) globalPeak = peak;
    out[b] = { min: lo, max: hi, rms: taken ? Math.sqrt(sumSq / taken) : 0 };
  }
  const inv = 1 / globalPeak;
  for (let b = 0; b < count; b++) {
    out[b].min *= inv;
    out[b].max *= inv;
    out[b].rms *= inv;
  }
  return out;
}

export function sliceAudioWindow(samples, sampleRate, startSec, endSec) {
  if (!samples?.length || !(sampleRate > 0)) {
    throw new Error('Audio source is empty.');
  }
  const totalSec = samples.length / sampleRate;
  const s = clamp(Number(startSec) || 0, 0, Math.max(0, totalSec - 0.05));
  const e = clamp(Number(endSec) || totalSec, Math.min(totalSec, s + 0.05), totalSec);
  const startIdx = Math.max(0, Math.floor(s * sampleRate));
  const endIdx = Math.min(samples.length, Math.max(startIdx + 64, Math.ceil(e * sampleRate)));
  return {
    samples: samples.subarray(startIdx, endIdx),
    sampleRate,
    startSec: startIdx / sampleRate,
    endSec: endIdx / sampleRate,
    duration: (endIdx - startIdx) / sampleRate,
  };
}

/**
 * Lightweight YIN fundamental detector (45 Hz - 1100 Hz) for a single analysis window.
 */
export function detectPitchHz(samples, sampleRate) {
  if (!samples?.length || !(sampleRate > 0)) return null;
  const tauMin = Math.max(2, Math.floor(sampleRate / 1100));
  const tauMax = Math.min(Math.floor(samples.length / 2) - 2, Math.floor(sampleRate / 45));
  const width = Math.min(samples.length - tauMax - 1, Math.floor(sampleRate * 0.045));
  if (width < 128 || tauMax <= tauMin) return null;

  const diff = new Float64Array(tauMax + 2);
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0;
    for (let i = 0; i < width; i++) {
      const d = samples[i] - samples[i + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  const cmnd = new Float64Array(tauMax + 2);
  let running = 0;
  let bestTau = tauMin;
  let bestVal = Infinity;
  for (let tau = 1; tau <= tauMax; tau++) {
    running += diff[tau];
    const val = running > 0 ? (diff[tau] * tau) / running : 1;
    cmnd[tau] = val;
    if (tau >= tauMin && val < bestVal) {
      bestVal = val;
      bestTau = tau;
    }
  }
  let hitTau = -1;
  for (let tau = tauMin; tau <= tauMax; tau++) {
    if (cmnd[tau] < 0.14) {
      hitTau = tau;
      while (hitTau + 1 <= tauMax && cmnd[hitTau + 1] < cmnd[hitTau]) hitTau++;
      break;
    }
  }
  const chosen = hitTau > 0 ? hitTau : (bestVal < 0.42 ? bestTau : -1);
  if (chosen < tauMin) return null;
  const l = cmnd[chosen - 1] ?? cmnd[chosen];
  const m = cmnd[chosen];
  const r = cmnd[chosen + 1] ?? cmnd[chosen];
  const denom = l - 2 * m + r;
  const delta = Math.abs(denom) > 1e-12 ? clamp((0.5 * (l - r)) / denom, -0.5, 0.5) : 0;
  return sampleRate / (chosen + delta);
}

function analyzeSnapshotHarmonics(chunk, sampleRate, f0Hint, maxHarmonics = 24, zeroPhase = false) {
  const fftSize = 4096;
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const len = Math.min(chunk.length, fftSize);
  for (let i = 0; i < len; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, len - 1));
    re[i] = chunk[i] * w;
  }
  fft(re, im, false);

  const half = fftSize >>> 1;
  const mag = new Float64Array(half);
  const ph = new Float64Array(half);
  for (let k = 1; k < half; k++) {
    mag[k] = Math.hypot(re[k], im[k]);
    ph[k] = Math.atan2(im[k], re[k]);
  }

  let f0 = f0Hint;
  if (!(f0 > 35 && f0 < 2000)) {
    // Fallback: strongest peak between 60 Hz and 900 Hz
    const loBin = Math.max(2, Math.floor((60 * fftSize) / sampleRate));
    const hiBin = Math.min(half - 2, Math.ceil((900 * fftSize) / sampleRate));
    let bestBin = loBin;
    let bestAmp = 0;
    for (let k = loBin; k <= hiBin; k++) {
      if (mag[k] > bestAmp) {
        bestAmp = mag[k];
        bestBin = k;
      }
    }
    f0 = bestAmp > 0 ? (bestBin * sampleRate) / fftSize : 130.8128;
  }

  const nyquist = sampleRate * 0.45;
  const raw = [];
  let maxAmp = 0;
  for (let h = 1; h <= maxHarmonics; h++) {
    const targetHz = f0 * h;
    if (targetHz >= nyquist) break;
    const center = (targetHz * fftSize) / sampleRate;
    const span = Math.max(1, Math.min(6, Math.round((f0 * 0.24 * fftSize) / sampleRate)));
    const lo = Math.max(1, Math.floor(center) - span);
    const hi = Math.min(half - 1, Math.ceil(center) + span);
    let bestK = Math.round(center);
    let bestM = 0;
    for (let k = lo; k <= hi; k++) {
      if (mag[k] > bestM) {
        bestM = mag[k];
        bestK = k;
      }
    }
    if (bestM > 0) {
      if (bestM > maxAmp) maxAmp = bestM;
      raw.push({ h, amp: bestM, phase: ph[bestK] });
    }
  }

  if (!(maxAmp > 0)) {
    return { f0, partials: [{ h: 1, amp: 1, phase: 0 }] };
  }

  const refPhase = raw.find((p) => p.h === 1)?.phase ?? raw[0].phase;
  const partials = raw
    .map((p) => ({
      h: p.h,
      amp: p.amp / maxAmp,
      phase: zeroPhase ? 0 : wrapPi(p.phase - p.h * refPhase + Math.PI * 0.5),
    }))
    .filter((p) => p.amp >= 0.015)
    .sort((a, b) => b.amp - a.amp)
    .slice(0, maxHarmonics)
    .sort((a, b) => a.h - b.h);

  if (!partials.length) partials.push({ h: 1, amp: 1, phase: 0 });
  return { f0, partials };
}

function formatHarmonicTerm(p) {
  const amp = r3(p.amp);
  if (amp <= 0) return '';
  const k = p.h === 1 ? '' : `${p.h}*`;
  const ph = r2(p.phase);
  const phStr = Math.abs(ph) >= 0.02 ? (ph > 0 ? `+${ph}` : `${ph}`) : '';
  return `${amp}*sin(${k}2*pi*phase${phStr})`;
}

// Emits one or more Wave lines for a single keyframe, staying well under Hive 2's 800-char limit.
function emitKeyframeLines(frameIndex, partials, maxLineLen = 680) {
  const terms = partials.map(formatHarmonicTerm).filter(Boolean);
  if (!terms.length) return [`Wave start=${frameIndex} end=${frameIndex} "sin(2*pi*phase)"`];
  const lines = [];
  let cur = [];
  let len = 0;
  const flush = () => {
    if (!cur.length) return;
    const blend = lines.length === 0 ? '' : ' blend=add';
    lines.push(`Wave start=${frameIndex} end=${frameIndex}${blend} "${cur.join('+')}"`);
    cur = [];
    len = 0;
  };
  const overhead = `Wave start=${frameIndex} end=${frameIndex} blend=add ""`.length + 4;
  for (const term of terms) {
    const extra = (cur.length ? 1 : 0) + term.length;
    if (cur.length && overhead + len + extra > maxLineLen) flush();
    cur.push(term);
    len += extra;
  }
  flush();
  return lines;
}

/**
 * Resynthesize a mono audio buffer into a valid Hive 2 .uhm script using
 * keyframe harmonic Wave snapshots + Interpolate spectral morphing.
 */
export function extractWavetableFromAudio(samples, sampleRate, options = {}) {
  if (!samples?.length || !(sampleRate > 0)) {
    throw new Error('That audio source is empty.');
  }
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
  }
  if (!(peak > 1e-5)) throw new Error('That audio slice is silent. Scrub to a louder section.');

  const numFrames = clamp(Math.round(Number(options.frames) || 64), 4, 256);
  const keyframeCount = clamp(Math.round(Number(options.keyframes) || 8), 2, Math.min(16, numFrames));
  const maxHarmonics = clamp(Math.round(Number(options.harmonics) || 20), 4, 32);
  const zeroPhase = Boolean(options.zeroPhase);
  const fixedRoot = Number(options.rootHz) > 30 && Number(options.rootHz) < 2000 ? Number(options.rootHz) : null;
  const title = cleanAscii(options.title, 'Audio source');
  const startSec = Number.isFinite(Number(options.startSec)) ? Number(options.startSec) : 0;
  const endSec = Number.isFinite(Number(options.endSec)) ? Number(options.endSec) : samples.length / sampleRate;

  // Estimate a stable global pitch across the slice first so harmonic indices align cleanly.
  const probePitches = [];
  const winLen = Math.min(samples.length, 4096);
  if (!fixedRoot) {
    const probes = Math.min(7, keyframeCount);
    for (let p = 0; p < probes; p++) {
      const frac = probes === 1 ? 0.5 : p / (probes - 1);
      const start = clamp(Math.floor(frac * Math.max(0, samples.length - winLen)), 0, Math.max(0, samples.length - 1));
      const hz = detectPitchHz(samples.subarray(start, Math.min(samples.length, start + winLen)), sampleRate);
      if (hz) probePitches.push(hz);
    }
  }
  probePitches.sort((a, b) => a - b);
  const globalHz = fixedRoot || (probePitches.length ? probePitches[Math.floor(probePitches.length / 2)] : null);

  // Map K keyframes onto unique sorted frame indices spanning [0 .. numFrames - 1].
  const kfIndices = [];
  for (let k = 0; k < keyframeCount; k++) {
    const idx = Math.round((k * (numFrames - 1)) / (keyframeCount - 1));
    if (!kfIndices.length || kfIndices[kfIndices.length - 1] !== idx) kfIndices.push(idx);
  }
  if (kfIndices[kfIndices.length - 1] !== numFrames - 1) kfIndices.push(numFrames - 1);

  const lines = [
    `Info "Resynthesized from ${title} (${startSec.toFixed(1)}s-${endSec.toFixed(1)}s)"`,
    `NumFrames = ${numFrames}`,
  ];

  const detectedList = [];
  for (let k = 0; k < kfIndices.length; k++) {
    const frameIndex = kfIndices[k];
    const frac = kfIndices.length === 1 ? 0.5 : k / (kfIndices.length - 1);
    const start = clamp(Math.floor(frac * Math.max(0, samples.length - winLen)), 0, Math.max(0, samples.length - 1));
    const chunk = samples.subarray(start, Math.min(samples.length, start + winLen));
    const localPitch = fixedRoot || detectPitchHz(chunk, sampleRate) || globalHz;
    const { f0, partials } = analyzeSnapshotHarmonics(chunk, sampleRate, localPitch, maxHarmonics, zeroPhase);
    detectedList.push(f0);
    lines.push(...emitKeyframeLines(frameIndex, partials));
  }

  const interpType = zeroPhase ? 'zerophase' : 'morph';
  for (let k = 0; k < kfIndices.length - 1; k++) {
    const a = kfIndices[k];
    const b = kfIndices[k + 1];
    if (b - a > 1) {
      lines.push(`Interpolate start=${a} end=${b} type=${interpType}`);
    }
  }

  lines.push('Spectrum lowest=0 highest=0 "0"');
  lines.push('Normalize metric=peak db=0 base=each');

  const script = `${lines.join('\n')}\n`;
  const rendered = validateAndRender(script, { maxLineLength: 800, disallowIO: true, requireSource: true });
  if (!rendered.ok) {
    throw new Error(`Could not validate resynthesized wavetable: ${rendered.errors[0]}`);
  }

  detectedList.sort((a, b) => a - b);
  const detectedHz = detectedList.length ? detectedList[Math.floor(detectedList.length / 2)] : (globalHz || 130.8128);

  return {
    script,
    frames: rendered.frames,
    frameCount: rendered.frames.length,
    keyframes: kfIndices.length,
    detectedHz,
    title: `${title} (resynth)`,
    summary: `Resynthesized ${kfIndices.length} harmonic keyframes from ${startSec.toFixed(1)}s to ${endSec.toFixed(1)}s (${Math.round(detectedHz)} Hz root).`,
    techniques: ['Audio Resynth', 'Wave', `Interpolate:${interpType}`, 'Normalize'],
    startSec,
    endSec,
  };
}

/**
 * Encode rendered wavetable frames (N x 2048) as a 32-bit IEEE float mono WAV
 * at 48 kHz — directly compatible with Elektron Tonverk, Serum, Vital, and Bitwig.
 */
export function encodeWavetableWav(frames, sampleRate = 48000) {
  if (!frames?.length) throw new Error('No wavetable frames to encode.');
  const frameLen = frames[0]?.length || FRAME_SIZE;
  const totalSamples = frames.length * frameLen;
  const dataBytes = totalSamples * 4;
  // RIFF (12) + fmt (24) + fact (12) + data (8 + dataBytes)
  const buf = new ArrayBuffer(56 + dataBytes);
  const view = new DataView(buf);
  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 48 + dataBytes, true);
  writeStr(8, 'WAVE');

  // fmt chunk (16 bytes payload, format 3 = IEEE float)
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 3, true); // IEEE float
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true); // byte rate
  view.setUint16(32, 4, true); // block align
  view.setUint16(34, 32, true); // bits per sample

  // fact chunk (required for non-PCM WAV)
  writeStr(36, 'fact');
  view.setUint32(40, 4, true);
  view.setUint32(44, totalSamples, true);

  // data chunk
  writeStr(48, 'data');
  view.setUint32(52, dataBytes, true);

  const out = new Float32Array(buf, 56, totalSamples);
  let offset = 0;
  for (const frame of frames) {
    for (let i = 0; i < frameLen; i++) {
      const v = frame[i];
      out[offset++] = Number.isFinite(v) ? clamp(v, -1, 1) : 0;
    }
  }
  return buf;
}

export function base64ToArrayBuffer(base64) {
  const clean = String(base64 || '').replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

export function mixAudioBufferToMono(audioBuffer) {
  const length = audioBuffer.length;
  const channels = audioBuffer.numberOfChannels;
  const mono = new Float32Array(length);
  for (let c = 0; c < channels; c++) {
    const data = audioBuffer.getChannelData(c);
    for (let i = 0; i < length; i++) mono[i] += data[i] / channels;
  }
  return { sampleRate: audioBuffer.sampleRate, samples: mono };
}
