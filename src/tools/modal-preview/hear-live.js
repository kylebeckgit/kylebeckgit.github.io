// Loudness of the live keyboard voice, measured offline with the same
// voice the worklet runs, so a key can be driven to preview loudness.
import { renderPreview } from './resonator.js';
import { measure, ringSeconds } from './hear-level.js';

const MEASURE_RATE = 22050;
const cache = new Map();

export function liveVoiceStats(partials, options = {}) {
  const sampleRate = options.measureRate || MEASURE_RATE;
  const ring = ringSeconds(partials, { fundamental: options.fundamental, sampleRate });
  const seconds = Math.min(3, Math.max(0.4, ring));
  const key = JSON.stringify([
    (partials || []).map((p) => [p.ratio, p.gainDb, p.decay]),
    options.fundamental, options.velocity, options.position, options.exciter, options.hardness, sampleRate,
  ]);
  const hit = cache.get(key);
  if (hit) return hit;
  // Keys are held for the bow, so measure it held.
  const samples = renderPreview(partials, {
    fundamental: options.fundamental,
    velocity: options.velocity,
    position: options.position,
    exciter: options.exciter,
    hardness: options.hardness,
    file: options.file,
    sampleRate,
    seconds,
    impulse: false,
  });
  const stats = measure(samples, sampleRate, { seconds: ring });
  if (cache.size > 48) cache.clear();
  cache.set(key, stats);
  return stats;
}
