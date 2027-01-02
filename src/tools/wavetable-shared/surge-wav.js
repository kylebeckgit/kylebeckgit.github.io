// Shared Surge XT wavetable WAV encoder for Wavetable Generator and Wavetable Bridge.
// Writes a mono 32-bit float WAV with a Surge `srge` RIFF chunk so Surge loads the
// file as a wavetable at the tool's actual frame size and frame count.

import { encodeWavetableWav, resampleFrameLength, SURGE_SRGE_VERSION } from '../uhm-generator/dsp.js';
import { resampleFrameCount } from '../spline-studio/uhm-bridge.js';

export { SURGE_SRGE_VERSION };
export const SURGE_MIN_FRAME_SIZE = 2;
export const SURGE_MAX_FRAME_SIZE = 4096;
export const SURGE_MAX_FRAMES = 512;
export const SURGE_DEFAULT_FRAME_SIZE = 2048;
export const SURGE_SAMPLE_RATE = 48000;

export function isSurgeFrameSize(size) {
  return Number.isInteger(size)
    && size >= SURGE_MIN_FRAME_SIZE
    && size <= SURGE_MAX_FRAME_SIZE
    && (size & (size - 1)) === 0;
}

function nearestSurgeFrameSize(size) {
  if (isSurgeFrameSize(size)) return size;
  const n = Math.max(SURGE_MIN_FRAME_SIZE, Math.min(SURGE_MAX_FRAME_SIZE, Math.round(size) || SURGE_DEFAULT_FRAME_SIZE));
  let best = SURGE_DEFAULT_FRAME_SIZE;
  let bestDist = Infinity;
  for (let p = SURGE_MIN_FRAME_SIZE; p <= SURGE_MAX_FRAME_SIZE; p <<= 1) {
    const dist = Math.abs(p - n);
    if (dist < bestDist) {
      best = p;
      bestDist = dist;
    }
  }
  return best;
}

/** Prepare frames for Surge: keep the tool frame count up to 512, resample if longer, and keep or snap frame length to a power of two Surge accepts. */
export function prepareSurgeFrames(frames) {
  const list = Array.isArray(frames) ? frames.filter((f) => f && f.length) : [];
  if (!list.length) throw new Error('No wavetable frames to encode.');
  const src = list.length > SURGE_MAX_FRAMES ? resampleFrameCount(list, SURGE_MAX_FRAMES) : list;
  const srcLen = src[0].length;
  const frameSize = isSurgeFrameSize(srcLen) ? srcLen : nearestSurgeFrameSize(srcLen);
  const out = src.map((frame) => {
    if (frame.length === frameSize) return frame;
    return resampleFrameLength(frame, frameSize);
  });
  return { frames: out, frameSize, frameCount: out.length };
}

/** Encode frames as a Surge XT wavetable WAV with an `srge` chunk. Uses 32-bit float, matching the tool's default WAV encoder. */
export function encodeSurgeWavetableWav(frames, sampleRate = SURGE_SAMPLE_RATE) {
  const prepared = prepareSurgeFrames(frames);
  const bytes = encodeWavetableWav(prepared.frames, sampleRate, {
    pcm16: false,
    srgeFrameSize: prepared.frameSize,
  });
  return { bytes, ...prepared, sampleRate };
}
