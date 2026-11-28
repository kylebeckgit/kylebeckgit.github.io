// Offline bounce of the jam-room choir preview with the backing band
// (drums, bass, pads, keys), dry calls, choir responses and a growing
// choir, using real freely licensed test clips. Renders through the same
// modules the page uses (band.js, upload/choir-voices.js). Voice never goes
// through the resonator; real-world and instrument clips keep the upload /
// resonator path.
//
//   node scripts/jam-choir-bounce.mjs [out.wav] [out.mp3]
//
// Also writes <out>-stems/ (band, call, response, choir, uploads, voices/)
// and <out>-events.json for the listen-proxy analysis.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { cloneState, DEFAULT_STATE } from '../workers/jam-room/src/logic.js';
import { decodeWav16 } from '../src/tools/jam-room/upload/wav16.js';
import { processSamples } from '../src/tools/jam-room/upload/process.js';
import { resonateClip, samplesForApprovedClip } from '../src/tools/jam-room/upload/player.js';
import { chordAt, chordBeats, chordsPerPhrase, planBandPhrase, renderBandPhrase } from '../src/tools/jam-room/band.js';
import {
  CHOIR_BREATH_BEATS,
  CHOIR_PART_CAP,
  choirPartTarget,
  planResponse,
  prepareVoiceClip,
  renderCallTake,
  renderChoirPart,
  renderResponse,
  renderVoiceChop,
  scalePcsFor,
  perceptualOnset,
  voiceMode,
} from '../src/tools/jam-room/upload/choir-voices.js';
import { CALL_DUCK_GAIN, duckEnvelope } from '../src/tools/jam-room/upload/choir.js';
import { createImpulse } from '../src/tools/modal-preview/stream.js';
import { fftInPlace } from '../src/tools/jam-room/upload/track.js';

const SAMPLES_ROOT = process.env.JAM_TEST_SAMPLES || '/workspace/jam-test-samples';
const OUT_WAV = process.argv[2] || '/workspace/jam-choir-preview.wav';
const OUT_MP3 = process.argv[3] || OUT_WAV.replace(/\.wav$/, '.mp3');
const PREFIX = OUT_WAV.replace(/\.wav$/, '');
const STEMS = `${PREFIX}-stems`;
const TARGET_LUFS = Number(process.env.JAM_BOUNCE_LUFS || -14);

// Arrangement: which voice debuts where (phrase, beat in phrase), mirroring
// the page: up to two calls per phrase, on the downbeats of 4-bar cells.
const CALLS = [
  { phrase: 0, beat: 0, id: 'voice_sing_female_vibrato' },
  { phrase: 0, beat: 16, id: 'voice_talk_hello_grendelkhan' },
  { phrase: 1, beat: 0, id: 'voice_talk_good_morning' },
  { phrase: 1, beat: 16, id: 'voice_sing_male_giannini' },
  { phrase: 2, beat: 0, id: 'voice_laugh_crowd' },
  { phrase: 2, beat: 16, id: 'voice_hum_female' },
  { phrase: 3, beat: 0, id: 'voice_talk_hello_pushkar' },
  { phrase: 3, beat: 16, id: 'voice_whistle' },
];
const UPLOADS = [
  { phrase: 1, beat: 10, id: 'piano_g' },
  { phrase: 2, beat: 10, id: 'guitar_chord' },
  { phrase: 2, beat: 26, id: 'bike_bell' },
  { phrase: 3, beat: 10, id: 'kettle' },
];
const PHRASES = 4;
const OUTRO_BEATS = 8;

function loadManifest() {
  const path = join(SAMPLES_ROOT, 'manifest.json');
  if (!existsSync(path)) throw new Error(`Missing test samples at ${path}.`);
  return JSON.parse(readFileSync(path, 'utf8'));
}

function wavMono(samples, sr) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return b;
}

function wavStereo(left, right, sr) {
  const n = left.length;
  const b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 4, 28);
  b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i])) * 32767), 44 + i * 4);
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i])) * 32767), 46 + i * 4);
  }
  return b;
}

function stereo(n) {
  return { left: new Float32Array(n), right: new Float32Array(n) };
}

function addInto(bus, left, right, at, gain = 1) {
  const start = Math.round(at);
  for (let i = 0; i < left.length; i++) {
    const n = start + i;
    if (n < 0 || n >= bus.left.length) continue;
    bus.left[n] += left[i] * gain;
    bus.right[n] += (right ? right[i] : left[i]) * gain;
  }
}

function fftConvolve(x, ir) {
  const n = 1 << Math.ceil(Math.log2(x.length + ir.length));
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(x); br.set(ir);
  fftInPlace(ar, ai); fftInPlace(br, bi);
  for (let k = 0; k < n; k++) {
    const r = ar[k] * br[k] - ai[k] * bi[k];
    const i = ar[k] * bi[k] + ai[k] * br[k];
    ar[k] = r; ai[k] = -i;
  }
  fftInPlace(ar, ai);
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = ar[i] / n;
  return out;
}

function reverb(bus, sr, seconds, wet, seed) {
  let s = seed;
  const rng = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const irL = createImpulse(sr, seconds, rng);
  const irR = createImpulse(sr, seconds, rng);
  // pre-delay and darker tail
  const pre = Math.round(0.018 * sr);
  const shape = (ir) => {
    const out = new Float32Array(ir.length + pre);
    let lp = 0;
    for (let i = 0; i < ir.length; i++) { lp += (ir[i] - lp) * 0.35; out[i + pre] = lp; }
    let e = 0; for (const v of out) e += v * v;
    const g = 1 / Math.sqrt(e || 1);
    for (let i = 0; i < out.length; i++) out[i] *= g;
    return out;
  };
  const wl = fftConvolve(bus.left, shape(irL));
  const wr = fftConvolve(bus.right, shape(irR));
  for (let i = 0; i < bus.left.length; i++) {
    bus.left[i] = bus.left[i] * (1 - wet * 0.5) + wl[i] * wet;
    bus.right[i] = bus.right[i] * (1 - wet * 0.5) + wr[i] * wet;
  }
}

function applyGainCurve(bus, curve) {
  for (let i = 0; i < bus.left.length; i++) { bus.left[i] *= curve[i]; bus.right[i] *= curve[i]; }
}

function duckCurve(length, sr, windows) {
  const curve = new Float32Array(length).fill(1);
  for (const w of windows) {
    const env = duckEnvelope(w.start, w.dur, { floor: w.floor });
    const pts = env.points;
    const a = Math.max(0, Math.floor(pts[0].at * sr));
    const b = Math.min(length, Math.ceil(pts[pts.length - 1].at * sr));
    for (let i = a; i < b; i++) {
      const t = i / sr;
      let g = 1;
      for (let k = 0; k + 1 < pts.length; k++) {
        if (t >= pts[k].at && t <= pts[k + 1].at) {
          const span = pts[k + 1].at - pts[k].at;
          const f = span > 1e-9 ? (t - pts[k].at) / span : 1;
          g = pts[k].gain + (pts[k + 1].gain - pts[k].gain) * f;
          break;
        }
      }
      curve[i] = Math.min(curve[i], g);
    }
  }
  return curve;
}

// ITU-R BS.1770 style K-weighting and gated integrated loudness.
function kFilter(x, sr) {
  const shelf = (() => {
    const f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
    const K = Math.tan(Math.PI * f0 / sr), Vh = 10 ** (G / 20), Vb = Vh ** 0.4996667741545416;
    const a0 = 1 + K / Q + K * K;
    return { b0: (Vh + Vb * K / Q + K * K) / a0, b1: 2 * (K * K - Vh) / a0, b2: (Vh - Vb * K / Q + K * K) / a0, a1: 2 * (K * K - 1) / a0, a2: (1 - K / Q + K * K) / a0 };
  })();
  const hp = (() => {
    const f0 = 38.13547087602444, Q = 0.5003270373238773, K = Math.tan(Math.PI * f0 / sr);
    const a0 = 1 + K / Q + K * K;
    return { b0: 1, b1: -2, b2: 1, a1: 2 * (K * K - 1) / a0, a2: (1 - K / Q + K * K) / a0 };
  })();
  const run = (input, c) => {
    const out = new Float64Array(input.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < input.length; i++) {
      const y = c.b0 * input[i] + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
      x2 = x1; x1 = input[i]; y2 = y1; y1 = y; out[i] = y;
    }
    return out;
  };
  return run(run(x, shelf), hp);
}

function integratedLufs(left, right, sr) {
  const l = kFilter(left, sr), r = kFilter(right, sr);
  const block = Math.round(0.4 * sr), hop = Math.round(0.1 * sr);
  const blocks = [];
  for (let s = 0; s + block <= l.length; s += hop) {
    let e = 0;
    for (let i = s; i < s + block; i++) e += l[i] * l[i] + r[i] * r[i];
    blocks.push(e / block);
  }
  const lk = (z) => -0.691 + 10 * Math.log10(z + 1e-15);
  const abs = blocks.filter((z) => lk(z) > -70);
  if (!abs.length) return -70;
  const mean = abs.reduce((a, b) => a + b, 0) / abs.length;
  const rel = abs.filter((z) => lk(z) > lk(mean) - 10);
  return lk(rel.reduce((a, b) => a + b, 0) / Math.max(1, rel.length));
}

// Lookahead peak limiter (1.5 ms lookahead, 80 ms release).
function limit(bus, sr, ceiling) {
  const n = bus.left.length;
  const look = Math.round(0.0015 * sr);
  const rel = Math.exp(-1 / (0.08 * sr));
  const gainReq = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = Math.max(Math.abs(bus.left[i]), Math.abs(bus.right[i]));
    gainReq[i] = p > ceiling ? ceiling / p : 1;
  }
  let g = 1;
  const out = stereo(n);
  for (let i = 0; i < n; i++) {
    let want = 1;
    for (let k = 0; k <= look && i + k < n; k++) want = Math.min(want, gainReq[i + k]);
    g = want < g ? want : want + (g - want) * rel;
    out.left[i] = bus.left[i] * g;
    out.right[i] = bus.right[i] * g;
  }
  return out;
}

function loadClip(entry) {
  const decoded = decodeWav16(readFileSync(join(SAMPLES_ROOT, entry.file)));
  return decoded;
}

function main() {
  const manifest = loadManifest();
  const byId = Object.fromEntries((manifest.clips || []).map((c) => [c.id, c]));
  const sr = 44100;
  const base = cloneState({ ...DEFAULT_STATE, keyRoot: 'D', mood: 'calm', bpm: 84, density: 2, space: 1, seed: 20261126 });
  const beatSec = 60 / base.bpm;
  const phraseBeats = base.beatsPerBar * base.barsPerPhrase;
  const totalBeats = PHRASES * phraseBeats + OUTRO_BEATS;
  const length = Math.round((totalBeats * beatSec + 3) * sr);
  mkdirSync(join(STEMS, 'voices'), { recursive: true });

  const band = stereo(length);
  const callBus = stereo(length);
  const respBus = stereo(length);
  const choirBus = stereo(length);
  const uploadBus = stereo(length);
  const events = { beatSec, bpm: base.bpm, keyRoot: base.keyRoot, mood: base.mood, callWindows: [], choirWindows: [], voices: [], uploads: [] };
  const stateFor = (phrase) => cloneState({ ...base, phraseIndex: phrase, pending: { ...base.pending, drop: phrase === 0 } });
  const timeOf = (phrase, beat) => (phrase * phraseBeats + beat) * beatSec;

  // band, phrase by phrase, plus an outro phrase whose first 8 beats fade
  console.log(`rendering band: ${PHRASES} phrases + outro at ${base.bpm} BPM, ${base.keyRoot} ${base.mood}`);
  const bandCache = new Map();
  for (let p = 0; p <= PHRASES; p++) {
    const st = stateFor(p);
    if (p === PHRASES) st.density = 1;
    const r = renderBandPhrase(st, sr, { tail: 2.5, cache: bandCache });
    const at = Math.round(timeOf(p, 0) * sr);
    let len = r.left.length;
    if (p === PHRASES) {
      len = Math.round((OUTRO_BEATS * beatSec + 2.5) * sr);
      const fade = Math.round(OUTRO_BEATS * beatSec * sr);
      for (let i = 0; i < len; i++) {
        const g = i < fade ? 1 - 0.3 * (i / fade) : Math.max(0, 0.7 * (1 - (i - fade) / (2.5 * sr)));
        r.left[i] *= g; r.right[i] *= g;
      }
    }
    // the next phrase's own render covers its start; keep only this phrase's
    // tail beyond its end as a crossfade-free overlap (pads ring into it)
    addInto(band, r.left.subarray(0, len), r.right.subarray(0, len), at, 1);
  }

  // voices
  const prepared = new Map();
  const prep = (id) => {
    if (!prepared.has(id)) {
      const entry = byId[id];
      if (!entry) throw new Error(`clip missing from manifest: ${id}`);
      const d = loadClip(entry);
      const t0 = Date.now();
      const p = prepareVoiceClip(d.samples, d.sampleRate);
      p.ms = Date.now() - t0;
      prepared.set(id, p);
    }
    return prepared.get(id);
  };
  const duckWins = [];
  const debuted = [];
  for (const call of CALLS) {
    const p = prep(call.id);
    const st = stateFor(call.phrase);
    const mode = voiceMode(p);
    const grid = timeOf(call.phrase, call.beat);
    const take = renderCallTake(p, st);
    const at = (grid - take.onset) * sr;
    addInto(callBus, take.samples, null, at, 1);
    const dur = take.seconds - take.onset;
    duckWins.push({ start: grid, dur: Math.max(0.6, dur), floor: CALL_DUCK_GAIN });
    events.callWindows.push({ id: call.id, start: grid - take.onset, end: grid + dur, gridAt: grid, mode });
    const file = `${call.id}-call.wav`;
    writeFileSync(join(STEMS, 'voices', file), wavMono(take.samples, p.sampleRate));
    events.voices.push({ id: call.id, role: 'call', file, scalePcs: scalePcsFor(st) });
    let respNote = '';
    if (mode === 'sung') {
      const plan = planResponse(take.notes, p, beatSec, { cellBeats: 16, maxStart: 8 });
      const resp = renderResponse(p, plan, (b) => chordAt(st, b), beatSec, { clipId: call.id, cellStartBeat: call.beat });
      // pre-roll so the response's perceived onset lands on its beat
      const respOnset = perceptualOnset(resp.left, p.sampleRate);
      const rAt = timeOf(call.phrase, call.beat + plan.startBeat) - respOnset;
      addInto(respBus, resp.left, resp.right, rAt * sr, 1);
      for (const n of plan.notes) {
        const chord = chordAt(st, call.beat + n.beat);
        events.choirWindows.push({ kind: 'response', id: call.id, start: timeOf(call.phrase, call.beat + n.beat), end: timeOf(call.phrase, call.beat + n.beat + n.dur), gridAt: timeOf(call.phrase, call.beat + n.beat), chordPcs: chord.pcs });
      }
      respNote = `response at +${plan.startBeat} beats, ${plan.notes.length} notes x ${resp.voices.length / Math.max(1, plan.notes.length)} parts`;
      debuted.push({ id: call.id, phrase: call.phrase, slot: debuted.length });
    } else {
      // chop answer on the grid, two beats after the call ends
      const startBeat = Math.min(8, Math.max(2, Math.ceil(((take.seconds - take.onset) / beatSec + 0.25) / 2) * 2));
      const chop = renderVoiceChop(p.samples, p.sampleRate, beatSec, { pattern: [0, 0.75, 1.5, 2.5, 3, 3.5] });
      addInto(respBus, chop, null, timeOf(call.phrase, call.beat + startBeat) * sr, 0.55);
      respNote = `chop answer at +${startBeat} beats (${p.suitability.reason || 'unpitched'})`;
    }
    console.log(`call  p${call.phrase} b${String(call.beat).padStart(2)}  ${call.id.padEnd(28)} ${mode.padEnd(4)} onset ${(take.onset * 1000).toFixed(0)} ms, prep ${p.ms} ms, ${respNote}`);
  }

  // choir: debuted sung voices hold chord tones from the phrase after their debut
  for (let phrase = 1; phrase < PHRASES + 1; phrase++) {
    const st = stateFor(phrase);
    const singers = debuted.filter((d) => d.phrase < phrase).slice(-CHOIR_PART_CAP);
    if (!singers.length) continue;
    const per = chordBeats(st);
    const last = phrase === PHRASES ? 1 : chordsPerPhrase(st);
    for (let c = 0; c < last; c++) {
      const chord = chordAt(st, c * per);
      const holdBeats = phrase === PHRASES ? OUTRO_BEATS : per - CHOIR_BREATH_BEATS;
      for (const s of singers) {
        const p = prep(s.id);
        const target = choirPartTarget(s.slot, chord, p.naturalMidi, s.prev);
        s.prev = target;
        const pan = ((s.slot % 6) / 5 - 0.5) * 1.2;
        const part = renderChoirPart(p, target, holdBeats * beatSec, { clipId: s.id, slot: s.slot, pan, rms: 0.034 });
        if (!part) continue;
        const at = timeOf(phrase, c * per);
        const g = 1 / Math.sqrt(Math.max(1, singers.length / 2));
        addInto(choirBus, part.left, part.right, at * sr, g);
        if (c === 0 && phrase < PHRASES) {
          const file = `${s.id}-choir-p${phrase}.wav`;
          const mono = new Float32Array(part.left.length);
          for (let i = 0; i < mono.length; i++) mono[i] = (part.left[i] + part.right[i]) * 0.5;
          writeFileSync(join(STEMS, 'voices', file), wavMono(mono, sr));
          events.voices.push({ id: s.id, role: 'choir', file, targetMidi: target });
        }
      }
      events.choirWindows.push({ kind: 'choir', start: timeOf(phrase, c * per) + 0.2, end: timeOf(phrase, c * per + holdBeats) - 0.3, gridAt: timeOf(phrase, c * per), chordPcs: chord.pcs, voices: singers.length });
    }
    console.log(`choir p${phrase}: ${singers.length} voice${singers.length === 1 ? '' : 's'} (${singers.map((s) => s.id.replace('voice_', '')).join(', ')})`);
  }

  // instrument / world uploads through the existing resonator path
  for (const u of UPLOADS) {
    const entry = byId[u.id];
    const d = loadClip(entry);
    const st = stateFor(u.phrase);
    const processed = processSamples(d.samples, d.sampleRate, st, { speech: false });
    if (!processed.ok) { console.warn(`upload ${u.id} rejected: ${processed.reason}`); continue; }
    const clip = samplesForApprovedClip(processed.samples, processed.sampleRate, { id: u.id, speech: false, meta: processed.meta });
    const played = resonateClip(clip.samples, processed.sampleRate, clip.meta, st, { peak: 0.2, degree: 0, position: 0.4 });
    addInto(uploadBus, played.samples, null, timeOf(u.phrase, u.beat) * sr, 0.7);
    events.uploads.push({ id: u.id, at: timeOf(u.phrase, u.beat), kind: processed.meta.kind, note: played.note });
    console.log(`upload p${u.phrase} b${u.beat} ${u.id} (${processed.meta.kind}) -> ${played.note}`);
  }

  // mix: duck the band under calls, a little under responses
  applyGainCurve(band, duckCurve(length, sr, duckWins));
  reverb(callBus, sr, 1.1, 0.14, 11);
  reverb(respBus, sr, 2.2, 0.38, 23);
  reverb(choirBus, sr, 2.6, 0.42, 37);
  reverb(uploadBus, sr, 1.6, 0.25, 41);
  const mix = stereo(length);
  // Bus gains are applied to the stems themselves, so stem levels match
  // what is in the mix. Targets against the band: call about +1 dB,
  // answer about -3 dB, held choir about -7 dB.
  const gains = { band: 1, call: 1.53, resp: 1.62, choir: 1.32, upload: 0.9 };
  for (const [bus, g] of [[band, gains.band], [callBus, gains.call], [respBus, gains.resp], [choirBus, gains.choir], [uploadBus, gains.upload]]) {
    for (let i = 0; i < length; i++) { bus.left[i] *= g; bus.right[i] *= g; }
    addInto(mix, bus.left, bus.right, 0, 1);
  }
  const pre = integratedLufs(mix.left, mix.right, sr);
  const gain = 10 ** ((TARGET_LUFS - pre) / 20);
  for (const bus of [mix, band, callBus, respBus, choirBus, uploadBus]) {
    for (let i = 0; i < length; i++) { bus.left[i] *= gain; bus.right[i] *= gain; }
  }
  const out = limit(mix, sr, 10 ** (-1.2 / 20));
  const post = integratedLufs(out.left, out.right, sr);
  writeFileSync(OUT_WAV, wavStereo(out.left, out.right, sr));
  writeFileSync(join(STEMS, 'band.wav'), wavStereo(band.left, band.right, sr));
  writeFileSync(join(STEMS, 'call.wav'), wavStereo(callBus.left, callBus.right, sr));
  writeFileSync(join(STEMS, 'response.wav'), wavStereo(respBus.left, respBus.right, sr));
  writeFileSync(join(STEMS, 'choir.wav'), wavStereo(choirBus.left, choirBus.right, sr));
  writeFileSync(join(STEMS, 'uploads.wav'), wavStereo(uploadBus.left, uploadBus.right, sr));
  writeFileSync(`${PREFIX}-events.json`, JSON.stringify(events, null, 1));
  const mp3 = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', OUT_WAV, '-codec:a', 'libmp3lame', '-b:a', '192k', OUT_MP3], { encoding: 'utf8' });
  if (mp3.status !== 0) throw new Error(`ffmpeg failed: ${mp3.stderr || mp3.stdout}`);
  console.log(`wrote ${OUT_WAV}, ${OUT_MP3} (${(length / sr).toFixed(1)} s, ${pre.toFixed(1)} -> ${post.toFixed(1)} LUFS)`);
}

main();
