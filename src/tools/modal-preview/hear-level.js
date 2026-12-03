// How long Hear rings, and how loud it plays. Audio only: the export, its
// Decay math and the CSV do not use anything here.

// Hear rings until the whole sound has fallen 60 dB below its loudest
// partial, the same T60 the profile stores. 32 s is the longest Decay 100
// reaches in Zebra 3, so a longer tail is cut there.
export const RING_FLOOR_DB = -60;
export const RING_CAP_SECONDS = 32;
export const RING_MIN_SECONDS = 0.35;
export const FADE_SECONDS = 0.3;

// Preview loudness: about -24 dBFS RMS over the first few seconds (a
// short-term window, like -24 LUFS short-term on a sine), with peaks held
// under -1 dBFS.
export const TARGET_RMS_DB = -24;
export const PEAK_CEILING = 10 ** (-1 / 20);
export const WINDOW_MAX_SECONDS = 3;
export const WINDOW_MIN_SECONDS = 0.4;
// The limiter may take at most this much off the loudest peaks.
export const MAX_LIMIT_DB = 12;
// The keyboard runs live through tanh. Short rings are peak bound, so this
// sets their top: tanh(0.9) is about -2.9 dBFS. At 1.6 they reached -0.7.
export const LIVE_PEAK_DRIVE = 0.9;

export function dbToGain(db) {
  return 10 ** (db / 20);
}

export function gainToDb(gain) {
  return gain > 0 ? 20 * Math.log10(gain) : -Infinity;
}

// Seconds until every partial is 60 dB under the loudest one.
// Each row falls 60 dB per T60 from its own GainDB.
export function ringSeconds(partials, { fundamental = 440, sampleRate = 48000, floorDb = RING_FLOOR_DB, cap = RING_CAP_SECONDS, min = RING_MIN_SECONDS } = {}) {
  const nyquist = sampleRate * 0.45;
  const rows = (partials || []).filter((partial) => {
    const freq = fundamental * partial.ratio;
    return freq >= 20 && freq <= nyquist && partial.decay > 0 && Number.isFinite(partial.gainDb) && partial.gainDb > -90;
  });
  if (!rows.length) return min;
  const top = Math.max(...rows.map((partial) => partial.gainDb));
  const floor = top + floorDb;
  let end = 0;
  for (const partial of rows) {
    const above = partial.gainDb - floor;
    if (above <= 0) continue;
    end = Math.max(end, partial.decay * (above / -floorDb));
  }
  return Math.min(cap, Math.max(min, end));
}

// A raised-cosine fade over the last `seconds`, so a cut never clicks.
export function fadeOut(samples, sampleRate, seconds = FADE_SECONDS) {
  const length = Math.min(samples.length, Math.max(2, Math.round(sampleRate * seconds)));
  const start = samples.length - length;
  for (let i = 0; i < length; i++) {
    samples[start + i] *= 0.5 + 0.5 * Math.cos((Math.PI * (i + 1)) / length);
  }
  return samples;
}

export function measure(samples, sampleRate, { seconds } = {}) {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i];
    if (!Number.isFinite(value)) throw new Error('Playback produced an invalid sample.');
    const abs = Math.abs(value);
    if (abs > peak) peak = abs;
  }
  const sounding = seconds > 0 ? seconds : samples.length / sampleRate;
  const windowSeconds = Math.min(WINDOW_MAX_SECONDS, Math.max(WINDOW_MIN_SECONDS, sounding));
  const length = Math.min(samples.length, Math.max(1, Math.round(sampleRate * windowSeconds)));
  let sum = 0;
  for (let i = 0; i < length; i++) sum += samples[i] * samples[i];
  // A sound shorter than the window is measured over the window, as a meter would.
  const rms = Math.sqrt(sum / Math.max(1, Math.round(sampleRate * windowSeconds)));
  return { peak, rms };
}

// Gain that brings a sound to the target RMS. The limiter in limitPeaks may
// take up to MAX_LIMIT_DB off the peaks; past that the sound stays quieter.
export function loudnessGain(stats, { targetDb = TARGET_RMS_DB, ceiling = PEAK_CEILING, headroomDb = MAX_LIMIT_DB } = {}) {
  if (!(stats.peak > 1e-7) || !(stats.rms > 1e-9)) return 1;
  const want = dbToGain(targetDb) / stats.rms;
  const most = (ceiling * dbToGain(headroomDb)) / stats.peak;
  return Math.min(want, most);
}

// Block limiter: each 256-sample block is held under the ceiling, with
// gain ramps between blocks and a slow release. The ramp into a block never
// rises above that block's own gain, so no sample passes the ceiling.
export function limitPeaks(samples, sampleRate, ceiling = PEAK_CEILING) {
  const block = 256;
  const blocks = Math.ceil(samples.length / block);
  if (!blocks) return samples;
  const need = new Float32Array(blocks);
  for (let b = 0; b < blocks; b++) {
    let peak = 0;
    const end = Math.min(samples.length, (b + 1) * block);
    for (let i = b * block; i < end; i++) peak = Math.max(peak, Math.abs(samples[i]));
    need[b] = peak > ceiling ? ceiling / peak : 1;
  }
  // Release: gain may rise about 1 dB per 10 ms.
  const rise = dbToGain((block / sampleRate) * 100);
  const gain = new Float32Array(blocks);
  let last = 1;
  for (let b = 0; b < blocks; b++) {
    last = Math.min(need[b], last * rise);
    gain[b] = last;
  }
  for (let b = blocks - 2; b >= 0; b--) gain[b] = Math.min(gain[b], gain[b + 1] * rise);
  for (let b = 0; b < blocks; b++) {
    const from = Math.min(gain[b], b > 0 ? gain[b - 1] : gain[b]);
    const to = Math.min(gain[b], b + 1 < blocks ? gain[b + 1] : gain[b]);
    const start = b * block;
    const end = Math.min(samples.length, start + block);
    const span = Math.max(1, end - start - 1);
    for (let i = start; i < end; i++) {
      const g = from + (to - from) * ((i - start) / span);
      const value = samples[i] * g;
      samples[i] = value > ceiling ? ceiling : value < -ceiling ? -ceiling : value;
    }
  }
  return samples;
}

// A rendered Hear buffer at preview loudness, with its tail faded.
export function levelForHear(samples, sampleRate, { seconds, fade = FADE_SECONDS } = {}) {
  const stats = measure(samples, sampleRate, { seconds });
  if (!(stats.peak > 1e-5)) throw new Error('Playback produced silence.');
  const gain = loudnessGain(stats);
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] * gain;
  limitPeaks(out, sampleRate);
  if (fade > 0) fadeOut(out, sampleRate, fade);
  return out;
}

// Drive for the live keyboard: the worklet multiplies its sum by this
// before tanh, which rounds off the peaks.
export function liveDrive(stats, { targetDb = TARGET_RMS_DB } = {}) {
  if (!(stats.peak > 1e-7) || !(stats.rms > 1e-9)) return 1;
  const want = dbToGain(targetDb) / stats.rms;
  return Math.max(0.05, Math.min(want, LIVE_PEAK_DRIVE / stats.peak, 40));
}

// Master volume, shared by both tabs. 0 to 100, as a squared fader.
const VOLUME_KEY = 'modal-volume';
const listeners = new Set();
let volume = null;

export function volumeGain(value) {
  const v = Math.min(100, Math.max(0, Number(value)));
  return Number.isFinite(v) ? (v / 100) ** 2 : 1;
}

export function getVolume(storage = globalThis.localStorage) {
  if (volume == null) {
    let saved = null;
    try { saved = storage?.getItem(VOLUME_KEY); } catch { /* private mode */ }
    const n = Number(saved);
    volume = saved != null && saved !== '' && Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 100;
  }
  return volume;
}

export function setVolume(value, storage = globalThis.localStorage) {
  const n = Math.min(100, Math.max(0, Math.round(Number(value))));
  if (!Number.isFinite(n)) return getVolume(storage);
  volume = n;
  try { storage?.setItem(VOLUME_KEY, String(n)); } catch { /* private mode */ }
  for (const listen of listeners) listen(n);
  return n;
}

export function onVolume(listen) {
  listeners.add(listen);
  return () => listeners.delete(listen);
}

// One GainNode per AudioContext, between every voice and the speakers.
export function masterOut(ctx) {
  if (!ctx) return null;
  if (ctx.__modalMaster) return ctx.__modalMaster;
  const node = ctx.createGain();
  node.gain.value = volumeGain(getVolume());
  node.connect(ctx.destination);
  onVolume((value) => {
    try { node.gain.setTargetAtTime(volumeGain(value), ctx.currentTime, 0.015); } catch { node.gain.value = volumeGain(value); }
  });
  ctx.__modalMaster = node;
  return node;
}

// Wire a Volume slider (and its readout) to the shared value.
export function bindVolume(input, out) {
  if (!input) return;
  const show = (value) => {
    input.value = String(value);
    if (out) out.textContent = `${value}%`;
  };
  show(getVolume());
  input.addEventListener('input', () => setVolume(input.value));
  onVolume(show);
}
