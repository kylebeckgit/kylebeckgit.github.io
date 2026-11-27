// Offline bounce of the jam-room choir preview: a dry call and response,
// then a growing choir. Uses the same renderers as the page. Voice never
// goes through the resonator.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { cloneState, DEFAULT_STATE, msPerBeat, planPhraseEvents } from '../workers/jam-room/src/logic.js';
import { renderBedBuffer, renderStrike, LEVEL } from '../src/tools/jam-room/engine.js';
import { decodeWav16 } from '../src/tools/jam-room/upload/wav16.js';
import { analyzePitchYin, resample, TARGET_RATE } from '../src/tools/jam-room/upload/dsp.js';
import { nearestScaleMidi } from '../src/tools/jam-room/upload/musical.js';
import {
  duckEnvelope,
  mixChoirStack,
  renderChoirVoice,
  renderDryCall,
} from '../src/tools/jam-room/upload/choir.js';
import { createImpulse } from '../src/tools/modal-preview/stream.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const DEFAULT_CLIPS = '/tmp/jam-choir-clips';
const OUT_WAV = process.argv[2] || '/workspace/jam-choir-preview.wav';
const OUT_MP3 = process.argv[3] || '/workspace/jam-choir-preview.mp3';

const CLIP_LINES = [
  { file: 'v1.wav', voice: 'en+m3', pitch: 25, speed: 85, text: 'oooh, I am here' },
  { file: 'v2.wav', voice: 'en+m2', pitch: 40, speed: 90, text: 'ah, in this room' },
  { file: 'v3.wav', voice: 'en+f3', pitch: 55, speed: 88, text: 'hold this note' },
  { file: 'v4.wav', voice: 'en+f2', pitch: 62, speed: 92, text: 'mm, we stay' },
  { file: 'v5.wav', voice: 'en+m1', pitch: 35, speed: 86, text: 'one more voice' },
  { file: 'v6.wav', voice: 'en+f4', pitch: 70, speed: 90, text: 'now join in' },
];

function generateClips(dir) {
  mkdirSync(dir, { recursive: true });
  for (const clip of CLIP_LINES) {
    const dest = join(dir, clip.file);
    const result = spawnSync('espeak-ng', [
      '-v', clip.voice, '-s', String(clip.speed), '-p', String(clip.pitch), '-a', '140',
      '-w', dest, clip.text,
    ], { encoding: 'utf8' });
    if (result.status !== 0 || !existsSync(dest)) {
      throw new Error(`espeak-ng failed for ${clip.file}: ${result.stderr || result.stdout || result.status}`);
    }
  }
}

function loadClip(path) {
  const decoded = decodeWav16(readFileSync(path));
  const samples = resample(decoded.samples, decoded.sampleRate, TARGET_RATE);
  const pitch = analyzePitchYin(samples, TARGET_RATE);
  const mapped = pitch.pitched && pitch.f0Hz
    ? nearestScaleMidi(pitch.f0Hz, 'D', 'calm')
    : { midi: 50, recordedMidi: 50, cents: 0 };
  return {
    id: path.split('/').pop(),
    samples,
    sampleRate: TARGET_RATE,
    meta: {
      kind: pitch.pitched ? 'pitched' : 'unpitched',
      speech: true,
      f0Hz: pitch.f0Hz,
      recordedMidi: mapped.recordedMidi,
      targetMidi: mapped.midi,
      centsOffset: mapped.cents,
    },
  };
}

function addMono(left, right, samples, start, gainL, gainR) {
  const at = Math.round(start);
  for (let i = 0; i < samples.length; i++) {
    const n = at + i;
    if (n < 0 || n >= left.length) continue;
    left[n] += samples[i] * gainL;
    right[n] += samples[i] * gainR;
  }
}

function addStereo(left, right, srcL, srcR, start, gain = 1) {
  const at = Math.round(start);
  for (let i = 0; i < srcL.length; i++) {
    const n = at + i;
    if (n < 0 || n >= left.length) continue;
    left[n] += srcL[i] * gain;
    right[n] += (srcR[i] ?? srcL[i]) * gain;
  }
}

function applyDuck(samples, sampleRate, startSec, duration) {
  const env = duckEnvelope(startSec, duration);
  const out = new Float32Array(samples);
  let point = 0;
  const points = env.points;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    while (point + 1 < points.length && t >= points[point + 1].at) point += 1;
    const a = points[Math.max(0, point)];
    const b = points[Math.min(points.length - 1, point + 1)];
    const span = b.at - a.at;
    const frac = span > 1e-6 ? Math.min(1, Math.max(0, (t - a.at) / span)) : 0;
    const gain = a.gain + (b.gain - a.gain) * frac;
    out[i] *= t < points[0].at || t > points[points.length - 1].at ? 1 : gain;
  }
  return out;
}

function fadeEdges(left, right, sampleRate, fadeIn = 0.04, fadeOut = 2) {
  const a = Math.min(left.length, Math.floor(sampleRate * fadeIn));
  const b = Math.min(left.length, Math.floor(sampleRate * fadeOut));
  for (let i = 0; i < a; i++) {
    const w = 0.5 - 0.5 * Math.cos(Math.PI * i / a);
    left[i] *= w;
    right[i] *= w;
  }
  for (let i = 0; i < b; i++) {
    const w = 0.5 - 0.5 * Math.cos(Math.PI * (b - i) / b);
    const n = left.length - b + i;
    left[n] *= w;
    right[n] *= w;
  }
}

function limitStereo(left, right, peak = 0.95) {
  let max = 0;
  for (let i = 0; i < left.length; i++) max = Math.max(max, Math.abs(left[i]), Math.abs(right[i]));
  if (max > 0) {
    const g = peak / max;
    for (let i = 0; i < left.length; i++) {
      left[i] *= g;
      right[i] *= g;
    }
  }
  return max;
}

function encodeWav16Stereo(left, right, sampleRate) {
  const n = left.length;
  const bytes = new ArrayBuffer(44 + n * 4);
  const view = new DataView(bytes);
  const write = (at, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i));
  };
  write(0, 'RIFF');
  view.setUint32(4, 36 + n * 4, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, n * 4, true);
  let offset = 44;
  for (let i = 0; i < n; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 4;
  }
  return new Uint8Array(bytes);
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = a + 0x6d2b79f5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function renderBand(room, sampleRate, totalSamples, beatSec) {
  const band = new Float32Array(totalSamples);
  const bedSeconds = 8;
  const bed = renderBedBuffer(room, sampleRate, bedSeconds);
  for (let i = 0; i < totalSamples; i++) band[i] += bed[i % bed.length] * 0.9;
  for (let phrase = 0; phrase < 3; phrase++) {
    const state = cloneState({ ...room, phraseIndex: phrase });
    const plan = planPhraseEvents(state);
    const phraseStart = phrase * (state.beatsPerBar * state.barsPerPhrase) * beatSec * sampleRate;
    for (const event of [...plan.melody, ...plan.pulse]) {
      const body = renderStrike({
        ...event,
        peak: event.layer === 'pulse' ? LEVEL.pulse : LEVEL.melody,
      }, sampleRate, { maxModes: 6 });
      if (!body) continue;
      const at = Math.round(phraseStart + event.beat * beatSec * sampleRate);
      const gain = event.layer === 'pulse' ? 0.85 : 1;
      for (let i = 0; i < body.samples.length; i++) {
        const n = at + i;
        if (n >= 0 && n < band.length) band[n] += body.samples[i] * gain;
      }
    }
  }
  return band;
}

function main() {
  const clipDir = process.env.JAM_CHOIR_CLIPS || DEFAULT_CLIPS;
  if (!existsSync(join(clipDir, 'v1.wav'))) generateClips(clipDir);
  const clips = CLIP_LINES.map((c) => loadClip(join(clipDir, c.file)));
  const sampleRate = TARGET_RATE;
  const room = cloneState({
    ...DEFAULT_STATE,
    keyRoot: 'D',
    mood: 'calm',
    bpm: 84,
    density: 2,
    space: 1,
    seed: 20261126,
  });
  const beatSec = msPerBeat(room.bpm) / 1000;
  const bars = 20;
  const beats = bars * (room.beatsPerBar || 4);
  const tail = 1.2;
  const seconds = beats * beatSec + tail;
  const total = Math.floor(sampleRate * seconds);
  const left = new Float32Array(total);
  const right = new Float32Array(total);

  console.log(`rendering band (${bars} bars, ${seconds.toFixed(1)} s)...`);
  const band = renderBand(room, sampleRate, total, beatSec);

  const callClip = clips[0];
  const call = renderDryCall(callClip.samples, callClip.sampleRate, callClip.meta, room, { peak: 0.5 });
  const callBeat = 8;
  const callAt = callBeat * beatSec;
  const ducked = applyDuck(band, sampleRate, callAt, Math.max(2.8, call.samples.length / sampleRate));
  addMono(left, right, ducked, 0, 0.7, 0.7);
  addMono(left, right, call.samples, callAt * sampleRate, 1, 1);

  const impulse = createImpulse(sampleRate, 1.8, mulberry(7));
  const entries = [24, 32, 40, 48, 56, 64, 72];
  for (const beat of entries) {
    const count = beat >= 64 ? 6 : Math.min(6, 1 + Math.floor((beat - 24) / 8));
    const voices = [];
    for (let slot = 0; slot < count; slot++) {
      const clip = clips[slot];
      voices.push(renderChoirVoice(clip.samples, clip.sampleRate, clip.meta, room, {
        slot,
        clipId: clip.id,
        count,
      }));
    }
    const stack = mixChoirStack(voices, sampleRate, { wet: 0.32, impulse, peak: 0.42 });
    const start = beat * beatSec * sampleRate;
    const gain = beat >= 64 ? 1.15 : 1.05;
    addStereo(left, right, stack.left, stack.right, start, gain);
    if (count >= 2) {
      addStereo(left, right, stack.left, stack.right, start + 4 * beatSec * sampleRate, gain * 0.86);
    }
    console.log(`choir at beat ${beat}: ${count} voice${count === 1 ? '' : 's'}`);
  }

  fadeEdges(left, right, sampleRate, 0.05, 2.2);
  const peak = limitStereo(left, right, 0.94);
  writeFileSync(OUT_WAV, encodeWav16Stereo(left, right, sampleRate));
  const mp3 = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', OUT_WAV, '-codec:a', 'libmp3lame', '-b:a', '192k', OUT_MP3], { encoding: 'utf8' });
  if (mp3.status !== 0) throw new Error(`ffmpeg failed: ${mp3.stderr || mp3.stdout}`);
  console.log(`wrote ${OUT_WAV} and ${OUT_MP3} (pre-limit peak ${peak.toFixed(3)}, duration ${seconds.toFixed(2)}s)`);
}

main();
