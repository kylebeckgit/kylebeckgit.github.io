// The Hear render for the modal tool. Each row is amp * r^n * sin, the same
// exponential Zebra rings (see renderModalSum in resonator.js), computed by
// its two-term recurrence so a 32 s ring stays quick. A row stops once it is
// 140 dB down.
import { createVoice, processSample } from './resonator.js';

export function renderRing(partials, { fundamental, sampleRate = 48000, seconds = 3, glide } = {}) {
  const length = Math.max(8, Math.floor(sampleRate * seconds));
  const out = new Float32Array(length);
  for (const partial of partials || []) {
    const freq = fundamental * partial.ratio;
    if (!(freq >= 20) || freq > sampleRate * 0.45 || !(partial.decay > 0)) continue;
    const amp = 10 ** (partial.gainDb / 20);
    if (!(amp > 0)) continue;
    const tau = partial.decay / Math.log(1000);
    const radius = Math.exp(-1 / (tau * sampleRate));
    const omega = (2 * Math.PI * freq) / sampleRate;
    const quiet = amp * 1e-7;
    const bends = glide && partial.ratio < (glide.maxRatio ?? 6) && glide.seconds > 0;
    if (!bends) {
      const c = 2 * radius * Math.cos(omega);
      const r2 = radius * radius;
      let prev = 0;
      let cur = amp * radius * Math.sin(omega);
      for (let i = 1; i < length; i++) {
        out[i] += cur;
        const next = c * cur - r2 * prev;
        prev = cur;
        cur = next;
        if ((i & 1023) === 0 && amp * radius ** i < quiet) break;
      }
      continue;
    }
    // Same bend as resonator.js: up to `cents` over `seconds`, then hold.
    const rise = (Math.LN2 * glide.cents) / (1200 * glide.seconds);
    const held = omega * 2 ** (glide.cents / 1200);
    let phase = 0;
    let env = 1;
    for (let i = 1; i < length; i++) {
      const t = i / sampleRate;
      phase += t < glide.seconds ? omega * Math.exp(rise * t) : held;
      env *= radius;
      out[i] += amp * env * Math.sin(phase);
      if ((i & 1023) === 0 && amp * env < quiet) break;
    }
  }
  return out;
}

// The keyboard voice as the worklet runs it, with its drive applied before
// tanh. For tests and measurements; the page plays the worklet itself.
export function renderKeys(partials, options, drive = 1) {
  const sampleRate = options.sampleRate || 48000;
  const length = Math.floor(sampleRate * (options.seconds || 3));
  const state = createVoice(partials, options, sampleRate);
  state.norm *= drive > 0 ? drive : 1;
  const releaseAt = Math.floor(sampleRate * (options.releaseAt ?? options.seconds ?? 3));
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    if (i === releaseAt) state.holding = false;
    out[i] = processSample(state);
  }
  return out;
}
