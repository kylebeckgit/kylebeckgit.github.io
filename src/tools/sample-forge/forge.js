/**
 * Pure client-side DSP engine for the Tonverk Sample-Chain & Multisample Forger:
 * - Transient onset detection & smart hit trimming
 * - Evenly-spaced 48 kHz mono WAV Sample-Chain builder (Tonverk / Digitakt / Octatrack / M8)
 * - Pitch-detected sustained note segmentation & zero-crossing loop finder
 * - Authentic Elektron Tonverk `.elmulti` TOML + `.sfz` + 48 kHz WAV `.zip` packager
 *
 * Zero DOM dependencies so all DSP and binary outputs can be unit-tested in Node.
 */

import { detectPitchHz } from '../audio-source/resynth.js';
import { zipFiles } from '../zebra-theme/zip.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const SAFE_NOTE_NAMES = ['C', 'Cs', 'D', 'Ds', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'As', 'B'];

export function slugifyName(name, fallback = 'sample-forge') {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 44) || fallback;
}

export function cleanTomlString(text, fallback = 'Tonverk Instrument') {
  return String(text || '')
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/'/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || fallback;
}

export function midiToNoteName(midi) {
  const m = clamp(Math.round(Number(midi) || 60), 0, 127);
  const oct = Math.floor(m / 12) - 1;
  return `${NOTE_NAMES[m % 12]}${oct}`;
}

export function midiToSafeNote(midi) {
  const m = clamp(Math.round(Number(midi) || 60), 0, 127);
  const oct = Math.floor(m / 12) - 1;
  return `${SAFE_NOTE_NAMES[m % 12]}${oct}`;
}

export function hzToMidi(hz) {
  if (!(hz > 20 && hz < 8000)) return null;
  const exactMidi = 69 + 12 * Math.log2(hz / 440);
  const midi = clamp(Math.round(exactMidi), 12, 108);
  const cents = Math.round((exactMidi - midi) * 100);
  return {
    midi,
    exactMidi,
    cents,
    noteName: midiToNoteName(midi),
    safeNote: midiToSafeNote(midi),
  };
}

export function resampleMono(samples, fromRate, toRate = 48000) {
  if (!samples?.length || !(fromRate > 0) || !(toRate > 0)) {
    return new Float32Array(0);
  }
  const srcRate = Math.round(fromRate);
  const dstRate = Math.round(toRate);
  if (srcRate === dstRate) return new Float32Array(samples);
  const dstLen = Math.max(1, Math.round((samples.length * dstRate) / srcRate));
  const out = new Float32Array(dstLen);
  const ratio = (samples.length - 1) / Math.max(1, dstLen - 1);
  for (let i = 0; i < dstLen; i += 1) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(samples.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = samples[i0] * (1 - frac) + samples[i1] * frac;
  }
  return out;
}

export function encodeMonoWav16(samples, sampleRate = 48000) {
  if (!samples?.length) throw new Error('No audio samples to encode.');
  const sr = Math.round(sampleRate);
  const dataBytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let off = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const s = clamp(samples[i], -1, 1);
    view.setInt16(off, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
    off += 2;
  }
  return new Uint8Array(buf);
}

export function encodeMonoWav32Float(samples, sampleRate = 48000) {
  if (!samples?.length) throw new Error('No audio samples to encode.');
  const sr = Math.round(sampleRate);
  const dataBytes = samples.length * 4;
  const buf = new ArrayBuffer(56 + dataBytes);
  const view = new DataView(buf);
  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 48 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 3, true); // IEEE float
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 32, true);
  writeStr(36, 'fact');
  view.setUint32(40, 4, true);
  view.setUint32(44, samples.length, true);
  writeStr(48, 'data');
  view.setUint32(52, dataBytes, true);

  const out = new Float32Array(buf, 56, samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    out[i] = Number.isFinite(samples[i]) ? clamp(samples[i], -1, 1) : 0;
  }
  return new Uint8Array(buf);
}

function shapeHit(raw, sampleRate, { normalize = true, fadeOutMs = 12 } = {}) {
  const out = new Float32Array(raw.length);
  out.set(raw);
  // Remove DC offset
  let mean = 0;
  for (let i = 0; i < out.length; i += 1) mean += out[i];
  mean /= Math.max(1, out.length);
  let peak = 0;
  for (let i = 0; i < out.length; i += 1) {
    out[i] -= mean;
    const a = Math.abs(out[i]);
    if (a > peak) peak = a;
  }
  if (normalize && peak > 1e-5) {
    const g = 0.94 / peak;
    for (let i = 0; i < out.length; i += 1) out[i] *= g;
  }
  const att = Math.min(Math.floor(out.length * 0.1), Math.max(8, Math.floor((sampleRate * 1.5) / 1000)));
  for (let i = 0; i < att; i += 1) out[i] *= i / att;
  const rel = Math.min(Math.floor(out.length * 0.35), Math.max(16, Math.floor((sampleRate * fadeOutMs) / 1000)));
  for (let i = 0; i < rel; i += 1) {
    out[out.length - 1 - i] *= i / rel;
  }
  return out;
}

/**
 * Detect individual percussive/one-shot transients from a mono audio buffer
 * and slice them cleanly for hardware sample chains.
 */
export function detectTransientSlices(samples, sampleRate, {
  maxSlices = 16,
  sensitivity = 0.55,
  minGapMs = 140,
  maxHitMs = 950,
  normalizeEach = true,
  fadeOutMs = 12,
  allowFallbackGrid = true,
} = {}) {
  if (!samples?.length || !(sampleRate > 0)) {
    throw new Error('Audio buffer is empty.');
  }
  const hop = Math.max(32, Math.floor(sampleRate * 0.005)); // 5ms frame
  const numFrames = Math.floor(samples.length / hop);
  if (numFrames < 4) throw new Error('Audio clip is too short to slice.');

  const rms = new Float32Array(numFrames);
  let maxRms = 0;
  for (let f = 0; f < numFrames; f += 1) {
    const start = f * hop;
    const end = Math.min(samples.length, start + hop);
    let sum = 0;
    for (let i = start; i < end; i += 1) sum += samples[i] * samples[i];
    const r = Math.sqrt(sum / Math.max(1, end - start));
    rms[f] = r;
    if (r > maxRms) maxRms = r;
  }
  if (!(maxRms > 1e-5)) throw new Error('Audio clip is silent.');

  // Onset flux = positive energy jump relative to short trailing floor
  const flux = new Float32Array(numFrames);
  let maxFlux = 0;
  for (let f = 1; f < numFrames; f += 1) {
    const prev = Math.min(rms[f - 1], f >= 2 ? rms[f - 2] : rms[f - 1]);
    const diff = Math.max(0, rms[f] - prev * 1.15);
    flux[f] = diff;
    if (diff > maxFlux) maxFlux = diff;
  }

  const sens = clamp(Number(sensitivity) || 0.55, 0.05, 0.98);
  const fluxThresh = maxFlux * (0.48 - sens * 0.42);
  const rmsFloor = maxRms * (0.16 - sens * 0.12);
  const minGapFrames = Math.max(2, Math.round((minGapMs / 1000) * (sampleRate / hop)));

  const onsets = [];
  let lastOnset = -minGapFrames;
  for (let f = 1; f < numFrames - 1; f += 1) {
    if (f - lastOnset < minGapFrames) continue;
    if (flux[f] >= fluxThresh && rms[f] >= rmsFloor && flux[f] >= flux[f - 1] && flux[f] >= flux[f + 1]) {
      onsets.push({ frame: f, strength: flux[f] });
      lastOnset = f;
    }
  }

  // Sort by strength if too many, then restore chronological order
  let chosen = onsets;
  if (chosen.length > maxSlices) {
    chosen = [...chosen]
      .sort((a, b) => b.strength - a.strength)
      .slice(0, maxSlices)
      .sort((a, b) => a.frame - b.frame);
  }

  // Fallback to evenly spaced slices if audio is a continuous drone with no discrete transients
  if (chosen.length < 2 && allowFallbackGrid) {
    const count = Math.min(maxSlices, Math.max(4, Math.floor((samples.length / sampleRate) / 0.35)));
    chosen = [];
    for (let i = 0; i < count; i += 1) {
      chosen.push({ frame: Math.floor((i * numFrames) / count), strength: 1 });
    }
  }

  const maxHitSamples = Math.max(Math.floor(sampleRate * 0.12), Math.floor((maxHitMs / 1000) * sampleRate));
  const preRoll = Math.floor((sampleRate * 6) / 1000);
  const silenceStopRms = maxRms * 0.015;

  const slices = [];
  for (let i = 0; i < chosen.length; i += 1) {
    const rawStart = Math.max(0, chosen[i].frame * hop - preRoll);
    const nextStart = i + 1 < chosen.length
      ? Math.max(rawStart + Math.floor(sampleRate * 0.06), chosen[i + 1].frame * hop - preRoll)
      : samples.length;
    const hardEnd = Math.min(samples.length, nextStart, rawStart + maxHitSamples);

    // Trim trailing dead silence (keep at least 65ms)
    let trimEnd = hardEnd;
    const minEnd = Math.min(hardEnd, rawStart + Math.floor(sampleRate * 0.065));
    const endFrame = Math.min(numFrames - 1, Math.floor(hardEnd / hop));
    const startFrame = Math.floor(minEnd / hop);
    let quietRun = 0;
    for (let f = startFrame; f <= endFrame; f += 1) {
      if (rms[f] < silenceStopRms) {
        quietRun += 1;
        if (quietRun >= 8) { // 40ms sustained silence
          trimEnd = Math.min(hardEnd, (f - 5) * hop);
          break;
        }
      } else {
        quietRun = 0;
      }
    }
    trimEnd = Math.max(minEnd, trimEnd);
    const rawChunk = samples.subarray(rawStart, trimEnd);
    const shaped = shapeHit(rawChunk, sampleRate, { normalize: normalizeEach, fadeOutMs });
    slices.push({
      id: i,
      label: `Hit ${String(i + 1).padStart(2, '0')}`,
      startSec: rawStart / sampleRate,
      endSec: trimEnd / sampleRate,
      durationMs: Math.round(((trimEnd - rawStart) / sampleRate) * 1000),
      samples: shaped,
      sampleRate,
      enabled: true,
    });
  }
  return slices;
}

/**
 * Pack active slices into a uniform equal-grid 48 kHz mono WAV Sample Chain
 * compatible with Elektron Tonverk, Digitakt, Octatrack, and Dirtywave M8.
 */
export function buildSampleChainWav(slices, {
  sampleRate = 48000,
  slotCount = 16,
  bitDepth = 16,
  normalizeEach = true,
} = {}) {
  const active = (slices || []).filter((s) => s && s.enabled !== false && s.samples?.length);
  if (!active.length) throw new Error('No active slices to build a sample chain.');

  const slots = clamp(Math.round(Number(slotCount) || 16), 2, 64);
  const resampled = active.slice(0, slots).map((s) => {
    const r = resampleMono(s.samples, s.sampleRate || sampleRate, sampleRate);
    return normalizeEach ? shapeHit(r, sampleRate, { normalize: true, fadeOutMs: 10 }) : r;
  });

  let maxLen = Math.floor(sampleRate * 0.1);
  for (const r of resampled) {
    if (r.length > maxLen) maxLen = r.length;
  }
  // Align slot length to 64-sample grid boundary
  const slotSamples = Math.ceil(maxLen / 64) * 64;
  const chain = new Float32Array(slots * slotSamples);
  for (let i = 0; i < resampled.length; i += 1) {
    chain.set(resampled[i], i * slotSamples);
  }

  const wavBytes = bitDepth === 32
    ? encodeMonoWav32Float(chain, sampleRate)
    : encodeMonoWav16(chain, sampleRate);

  return {
    wavBytes,
    sampleRate,
    bitDepth: bitDepth === 32 ? 32 : 16,
    slotCount: slots,
    activeHits: resampled.length,
    slotSamples,
    slotMs: Math.round((slotSamples / sampleRate) * 1000),
    totalDurationSec: chain.length / sampleRate,
  };
}

/**
 * Find smooth upward zero-crossing loop points inside a sustained note.
 */
export function findZeroCrossingLoop(samples, sampleRate, {
  loopStartFrac = 0.35,
  loopEndFrac = 0.82,
} = {}) {
  const n = samples?.length || 0;
  if (n < Math.floor(sampleRate * 0.18)) {
    return { loopStart: 0, loopEnd: Math.max(0, n - 1), loopable: false };
  }
  const findUpCrossing = (targetIdx, radius) => {
    const lo = Math.max(1, targetIdx - radius);
    const hi = Math.min(n - 2, targetIdx + radius);
    let best = targetIdx;
    let bestDist = Infinity;
    for (let i = lo; i <= hi; i += 1) {
      if (samples[i - 1] <= 0 && samples[i] > 0) {
        const d = Math.abs(i - targetIdx);
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      }
    }
    return best;
  };
  const radius = Math.min(Math.floor(sampleRate * 0.04), Math.floor(n * 0.08));
  const loopStart = findUpCrossing(Math.floor(n * loopStartFrac), radius);
  const loopEnd = findUpCrossing(Math.floor(n * loopEndFrac), radius);
  if (loopEnd <= loopStart + Math.floor(sampleRate * 0.04)) {
    return { loopStart: 0, loopEnd: n - 1, loopable: false };
  }
  return { loopStart, loopEnd, loopable: true };
}

/**
 * Segment sustained pitched notes from a mono recording, detect fundamental
 * MIDI pitch for each zone, resample to 48 kHz, and find loop points for
 * Elektron Tonverk `.elmulti` multisample instruments.
 */
export function extractMultisampleZones(samples, sampleRate, {
  maxZones = 12,
  minNoteMs = 280,
  maxNoteMs = 3000,
  targetSampleRate = 48000,
  instrumentName = 'Forged Instrument',
} = {}) {
  if (!samples?.length || !(sampleRate > 0)) {
    throw new Error('Audio buffer is empty.');
  }
  const hop = Math.max(64, Math.floor(sampleRate * 0.01)); // 10ms
  const numFrames = Math.floor(samples.length / hop);
  const rms = new Float32Array(numFrames);
  let maxRms = 0;
  for (let f = 0; f < numFrames; f += 1) {
    const start = f * hop;
    const end = Math.min(samples.length, start + hop);
    let sum = 0;
    for (let i = start; i < end; i += 1) sum += samples[i] * samples[i];
    rms[f] = Math.sqrt(sum / Math.max(1, end - start));
    if (rms[f] > maxRms) maxRms = rms[f];
  }
  if (!(maxRms > 1e-5)) throw new Error('Audio clip is silent.');

  const activeThresh = maxRms * 0.075;
  const minFrames = Math.max(4, Math.round((minNoteMs / 1000) * (sampleRate / hop)));
  const maxFrames = Math.round((maxNoteMs / 1000) * (sampleRate / hop));

  // Extract contiguous energetic regions
  const regions = [];
  let inRegion = false;
  let rStart = 0;
  let quietCount = 0;
  for (let f = 0; f < numFrames; f += 1) {
    if (rms[f] >= activeThresh) {
      if (!inRegion) {
        inRegion = true;
        rStart = Math.max(0, f - 1);
      }
      quietCount = 0;
    } else if (inRegion) {
      quietCount += 1;
      if (quietCount >= 8) { // 80ms gap splits notes
        const rEnd = f - quietCount + 2;
        if (rEnd - rStart >= minFrames) {
          regions.push([rStart * hop, Math.min(samples.length, rEnd * hop)]);
        }
        inRegion = false;
      }
    }
  }
  if (inRegion && numFrames - rStart >= minFrames) {
    regions.push([rStart * hop, samples.length]);
  }

  // If the entire buffer is one continuous sound (no silent gaps), split into clean time windows
  if (regions.length <= 1) {
    regions.length = 0;
    const count = Math.min(maxZones, Math.max(3, Math.floor((samples.length / sampleRate) / 0.85)));
    const step = Math.floor(samples.length / count);
    for (let i = 0; i < count; i += 1) {
      const s = i * step;
      const e = Math.min(samples.length, s + Math.min(step, maxFrames * hop));
      if (e - s >= Math.floor((minNoteMs / 1000) * sampleRate)) regions.push([s, e]);
    }
  }

  const baseSlug = cleanTomlString(instrumentName, 'Tonverk_Instrument').replace(/\s+/g, '_');
  const byMidi = new Map();

  for (const [rawStart, rawEnd] of regions) {
    const end = Math.min(rawEnd, rawStart + maxFrames * hop);
    const seg = samples.subarray(rawStart, end);
    const skip = Math.min(Math.floor(seg.length * 0.2), Math.floor(sampleRate * 0.06));
    const win = Math.min(seg.length - skip, Math.floor(sampleRate * 0.14));
    if (win < 512) continue;

    // Median pitch across 3 steady-state probe windows
    const pitches = [];
    for (const frac of [0.15, 0.4, 0.65]) {
      const pStart = clamp(skip + Math.floor(frac * Math.max(0, seg.length - skip - win)), 0, Math.max(0, seg.length - win));
      const hz = detectPitchHz(seg.subarray(pStart, pStart + win), sampleRate);
      if (hz && hz >= 45 && hz <= 1100) pitches.push(hz);
    }
    if (!pitches.length) continue;
    pitches.sort((a, b) => a - b);
    const f0 = pitches[Math.floor(pitches.length / 2)];
    const info = hzToMidi(f0);
    if (!info) continue;

    const existing = byMidi.get(info.midi);
    // Keep the longer/cleaner sustain if two segments detect the same MIDI note
    if (existing && existing.rawLen >= seg.length) continue;

    const resampled = resampleMono(seg, sampleRate, targetSampleRate);
    const shaped = shapeHit(resampled, targetSampleRate, { normalize: true, fadeOutMs: 18 });
    const loop = findZeroCrossingLoop(shaped, targetSampleRate);
    const filename = `${baseSlug}_${info.safeNote}.wav`;

    byMidi.set(info.midi, {
      midi: info.midi,
      keyCenter: Number(info.exactMidi.toFixed(2)),
      cents: info.cents,
      hz: f0,
      noteName: info.noteName,
      safeNote: info.safeNote,
      filename,
      samples: shaped,
      sampleRate: targetSampleRate,
      trimStart: 0,
      trimEnd: shaped.length - 1,
      loopStart: loop.loopStart,
      loopEnd: loop.loopEnd,
      loopable: loop.loopable,
      startSec: rawStart / sampleRate,
      endSec: end / sampleRate,
      durationSec: shaped.length / targetSampleRate,
      rawLen: seg.length,
    });
  }

  let zones = [...byMidi.values()].sort((a, b) => a.midi - b.midi);
  if (zones.length > maxZones) {
    // Spread evenly across the detected pitch range
    const picked = [];
    for (let i = 0; i < maxZones; i += 1) {
      const idx = Math.round((i * (zones.length - 1)) / (maxZones - 1));
      if (!picked.includes(zones[idx])) picked.push(zones[idx]);
    }
    zones = picked;
  }

  if (!zones.length) {
    throw new Error('Could not detect clear pitched notes in that audio. Try a slower solo melodic source or pick Prepared piano harp from the pool.');
  }

  return zones.map(({ rawLen, ...z }) => z);
}

/**
 * Serialize Elektron Tonverk `.elmulti` TOML instrument definition.
 */
export function buildElmultiToml(instrumentName, zones) {
  if (!zones?.length) throw new Error('No multisample zones to serialize.');
  const name = cleanTomlString(instrumentName, 'Tonverk Instrument');
  const lines = [
    '# ELEKTRON MULTI-SAMPLE MAPPING FORMAT',
    'version = 0',
    `name = '${name}'`,
    '',
  ];

  for (const z of zones) {
    lines.push('[[key-zones]]');
    lines.push(`pitch = ${z.midi}`);
    lines.push(`key-center = ${Number(z.midi).toFixed(1)}`);
    lines.push('');
    lines.push('[[key-zones.velocity-layers]]');
    lines.push('velocity = 0.9960785');
    lines.push("strategy = 'Forward'");
    lines.push('');
    lines.push('[[key-zones.velocity-layers.sample-slots]]');
    lines.push(`sample = '${z.filename}'`);
    lines.push(`trim-start = ${z.trimStart || 0}`);
    lines.push(`trim-end = ${z.trimEnd}`);
    if (z.loopable && z.loopEnd > z.loopStart) {
      lines.push("loop-mode = 'Forward'");
      lines.push(`loop-start = ${z.loopStart}`);
      lines.push(`loop-end = ${z.loopEnd}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * Serialize standard SFZ mapping for Bitwig / Decent Sampler / DAW compatibility.
 */
export function buildSfzText(instrumentName, zones) {
  if (!zones?.length) throw new Error('No multisample zones to serialize.');
  const name = cleanTomlString(instrumentName, 'Forged Instrument');
  const lines = [
    `// ${name} — generated on kyle-beck.com Sample Forge`,
    '<global>',
    'ampeg_attack=0.005',
    'ampeg_release=0.45',
    '',
  ];
  for (let i = 0; i < zones.length; i += 1) {
    const z = zones[i];
    const lo = i === 0 ? 12 : Math.floor((zones[i - 1].midi + z.midi) / 2) + 1;
    const hi = i === zones.length - 1 ? 108 : Math.floor((z.midi + zones[i + 1].midi) / 2);
    lines.push('<region>');
    lines.push(`sample=${z.filename}`);
    lines.push(`pitch_keycenter=${z.midi}`);
    lines.push(`lokey=${lo}`);
    lines.push(`hikey=${hi}`);
    if (z.loopable && z.loopEnd > z.loopStart) {
      lines.push('loop_mode=loop_continuous');
      lines.push(`loop_start=${z.loopStart}`);
      lines.push(`loop_end=${z.loopEnd}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export async function buildMultisampleZip(instrumentName, zones, { sampleRate = 48000 } = {}) {
  const folder = slugifyName(instrumentName, 'tonverk-instrument');
  const toml = buildElmultiToml(instrumentName, zones);
  const sfz = buildSfzText(instrumentName, zones);
  const enc = new TextEncoder();
  const files = [
    { name: `${folder}/${folder}.elmulti`, data: enc.encode(toml) },
    { name: `${folder}/${folder}.sfz`, data: enc.encode(sfz) },
  ];
  for (const z of zones) {
    const wav = encodeMonoWav16(z.samples, z.sampleRate || sampleRate);
    files.push({ name: `${folder}/${z.filename}`, data: wav });
  }
  const zipBytes = await zipFiles(files);
  return { zipBytes, filename: `${folder}-tonverk-multisample.zip`, folder, toml, sfz, fileCount: files.length };
}

export async function buildIndividualHitsZip(kitName, slices, { sampleRate = 48000 } = {}) {
  const active = (slices || []).filter((s) => s && s.enabled !== false && s.samples?.length);
  if (!active.length) throw new Error('No active slices to export.');
  const folder = slugifyName(kitName, 'sample-kit');
  const files = active.map((s, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    const resampled = resampleMono(s.samples, s.sampleRate || sampleRate, sampleRate);
    return {
      name: `${folder}/${num}_${folder}.wav`,
      data: encodeMonoWav16(resampled, sampleRate),
    };
  });
  const zipBytes = await zipFiles(files);
  return { zipBytes, filename: `${folder}-hits.zip`, folder, fileCount: files.length };
}

/**
 * Trim, normalize, apply smooth tail fade, and generate decorrelated stereo
 * channels for a 48 kHz convolution Impulse Response (.wav) ready for Bitwig
 * Convolution, Ableton Hybrid Reverb, or hardware IR loaders.
 */
export function processImpulseResponse(samples, sampleRate, {
  maxDurationSec = 4.0,
  fadeOutMs = 180,
  preDelayMs = 0,
  stereoWidth = 0.65,
  normalize = true,
  targetSampleRate = 48000,
} = {}) {
  if (!samples?.length || !(sampleRate > 0)) {
    throw new Error('Audio buffer is empty.');
  }
  const resampled = resampleMono(samples, sampleRate, targetSampleRate);
  let peak = 0;
  for (let i = 0; i < resampled.length; i += 1) {
    const a = Math.abs(resampled[i]);
    if (a > peak) peak = a;
  }
  if (!(peak > 1e-5)) throw new Error('Audio clip is silent.');

  // Trim dead silence before the leading transient (-42 dB relative to peak)
  const onsetThresh = peak * 0.008;
  let startIdx = 0;
  for (let i = 0; i < resampled.length; i += 1) {
    if (Math.abs(resampled[i]) >= onsetThresh) {
      startIdx = Math.max(0, i - Math.floor(targetSampleRate * 0.002));
      break;
    }
  }

  const maxLen = Math.max(Math.floor(targetSampleRate * 0.25), Math.floor(Math.min(12, Math.max(0.25, maxDurationSec)) * targetSampleRate));
  const coreLen = Math.min(maxLen, resampled.length - startIdx);
  const preDelaySamples = Math.max(0, Math.min(Math.floor(targetSampleRate * 0.25), Math.round((preDelayMs / 1000) * targetSampleRate)));
  const totalLen = preDelaySamples + coreLen;

  const mono = new Float32Array(totalLen);
  for (let i = 0; i < coreLen; i += 1) {
    mono[preDelaySamples + i] = resampled[startIdx + i];
  }

  // Smooth cosine fade-out on the tail so convolution never clicks
  const fadeSamples = Math.min(coreLen, Math.max(16, Math.round((fadeOutMs / 1000) * targetSampleRate)));
  const fadeStart = totalLen - fadeSamples;
  for (let i = 0; i < fadeSamples; i += 1) {
    const t = i / Math.max(1, fadeSamples - 1);
    mono[fadeStart + i] *= 0.5 * (1 + Math.cos(Math.PI * t));
  }

  // Subtle stereo width via short Haas offset + first-order allpass decorrelation on R
  const width = Math.max(0, Math.min(1, Number(stereoWidth) || 0));
  const left = new Float32Array(totalLen);
  const right = new Float32Array(totalLen);
  left.set(mono);

  if (width <= 0.001) {
    right.set(mono);
  } else {
    const haasDelay = Math.max(1, Math.round(targetSampleRate * 0.00055 * width));
    const apDelay = Math.max(3, Math.round(targetSampleRate * 0.0037));
    const apBuf = new Float32Array(apDelay);
    let apIdx = 0;
    const g = 0.52 * width;
    for (let i = 0; i < totalLen; i += 1) {
      const delayed = i >= haasDelay ? mono[i - haasDelay] : 0;
      const bufOut = apBuf[apIdx];
      const apOut = -g * delayed + bufOut;
      apBuf[apIdx] = delayed + g * apOut;
      apIdx = (apIdx + 1) % apDelay;
      right[i] = mono[i] * (1 - width * 0.65) + apOut * (width * 0.65);
    }
  }

  if (normalize) {
    let stereoPeak = 0;
    for (let i = 0; i < totalLen; i += 1) {
      const a = Math.max(Math.abs(left[i]), Math.abs(right[i]));
      if (a > stereoPeak) stereoPeak = a;
    }
    if (stereoPeak > 1e-6) {
      const scale = 0.89 / stereoPeak;
      for (let i = 0; i < totalLen; i += 1) {
        left[i] *= scale;
        right[i] *= scale;
      }
    }
  }

  return {
    left,
    right,
    sampleRate: targetSampleRate,
    durationSec: totalLen / targetSampleRate,
    length: totalLen,
  };
}

export function buildStereoWavBytes(left, right, sampleRate = 48000, { bitDepth = 16 } = {}) {
  const n = Math.min(left?.length || 0, right?.length || 0);
  if (!n) throw new Error('Stereo IR buffer is empty.');
  const isFloat = bitDepth === 32;
  const bytesPerSample = isFloat ? 4 : 2;
  const channels = 2;
  const blockAlign = channels * bytesPerSample;
  const dataBytes = n * blockAlign;
  const headerBytes = isFloat ? 58 : 44;
  const buf = new ArrayBuffer(headerBytes + dataBytes);
  const view = new DataView(buf);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i += 1) view.setUint8(off + i, s.charCodeAt(i)); };

  writeStr(0, 'RIFF');
  view.setUint32(4, headerBytes - 8 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, isFloat ? 18 : 16, true);
  view.setUint16(20, isFloat ? 3 : 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, isFloat ? 32 : 16, true);
  let offset = 36;
  if (isFloat) {
    view.setUint16(36, 0, true);
    writeStr(38, 'fact');
    view.setUint32(42, 4, true);
    view.setUint32(46, n, true);
    offset = 50;
  }
  writeStr(offset, 'data');
  view.setUint32(offset + 4, dataBytes, true);
  let pos = offset + 8;

  if (isFloat) {
    for (let i = 0; i < n; i += 1) {
      view.setFloat32(pos, Math.max(-1, Math.min(1, left[i])), true);
      view.setFloat32(pos + 4, Math.max(-1, Math.min(1, right[i])), true);
      pos += 8;
    }
  } else {
    for (let i = 0; i < n; i += 1) {
      const l = Math.max(-1, Math.min(1, left[i]));
      const r = Math.max(-1, Math.min(1, right[i]));
      view.setInt16(pos, l < 0 ? Math.round(l * 0x8000) : Math.round(l * 0x7fff), true);
      view.setInt16(pos + 2, r < 0 ? Math.round(r * 0x8000) : Math.round(r * 0x7fff), true);
      pos += 4;
    }
  }
  return new Uint8Array(buf);
}
