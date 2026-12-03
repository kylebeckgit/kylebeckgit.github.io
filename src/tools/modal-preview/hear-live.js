// Loudness of the live keyboard voice, measured offline with the same
// voice the worklet runs, so a key can be driven to preview loudness.
import { renderPreview } from './resonator.js';
import { measure, ringSeconds } from './hear-level.js';

const MEASURE_RATE = 22050;
const BURST_PEAK_RATE = 48000;
// The burst is over well inside this, so its peak is too.
const BURST_PEAK_SECONDS = 0.5;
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
  let stats = measure(samples, sampleRate, { seconds: ring });
  // A noise burst peaks higher at the page rate than at the measuring rate,
  // so its peak alone is read again at 48 kHz. Loudness stays as measured,
  // so levels do not move; only bursts near the ceiling get less drive.
  if (options.exciter === 'burst' && !options.measureRate) {
    const full = renderPreview(partials, {
      fundamental: options.fundamental,
      velocity: options.velocity,
      position: options.position,
      exciter: options.exciter,
      hardness: options.hardness,
      sampleRate: BURST_PEAK_RATE,
      seconds: Math.min(seconds, BURST_PEAK_SECONDS),
      impulse: false,
    });
    let peak = 0;
    for (const value of full) peak = Math.max(peak, Math.abs(value));
    if (peak > stats.peak) stats = { ...stats, peak };
  }
  if (cache.size > 48) cache.clear();
  cache.set(key, stats);
  return stats;
}
