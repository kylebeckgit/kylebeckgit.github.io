import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CALLS_PER_PHRASE,
  CALL_CELL_BEATS,
  CHOIR_MAX_VOICES,
  CHOIR_RANGE,
  applySoftAttack,
  callSchedulePlan,
  callSlotBeat,
  choirDetuneCents,
  choirMixGain,
  choirPanForSlot,
  choirTargetMidi,
  chordToneIntervals,
  createDebutSet,
  duckEnvelope,
  formantSafeShift,
  isClipDebut,
  mixChoirStack,
  pitchMarks,
  recordClipDebut,
  renderChoirVoice,
  renderDryCall,
  renderVoiceClip,
  voicePlayRole,
} from './choir.js';
import { bedPartials } from '../../../../workers/jam-room/src/logic.js';
import { shiftSamples } from './dsp.js';
import { resonateClip } from './player.js';

function sine(hz, seconds, sampleRate = 22050, amp = 0.4) {
  const n = Math.floor(sampleRate * seconds);
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) samples[i] = Math.sin(2 * Math.PI * hz * i / sampleRate) * amp;
  return samples;
}

function buzz(f0, seconds, sampleRate = 22050) {
  const n = Math.floor(sampleRate * seconds);
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let h = 1; h <= 12; h++) {
      const hz = f0 * h;
      const formant = Math.exp(-((hz - 800) ** 2) / (2 * 280 ** 2));
      const amp = (h % 2 === 1 ? 1 : 0.35) / h * (0.35 + 0.65 * formant);
      s += Math.sin(2 * Math.PI * hz * i / sampleRate) * amp;
    }
    samples[i] = s * 0.25;
  }
  return samples;
}

function estimateHz(samples, sampleRate) {
  const minP = Math.floor(sampleRate / 800);
  const maxP = Math.min(Math.floor(sampleRate / 80), Math.floor(samples.length / 2));
  let best = minP;
  let bestCorr = -Infinity;
  for (let p = minP; p <= maxP; p++) {
    let sum = 0;
    for (let i = 0; i + p < samples.length; i++) sum += samples[i] * samples[i + p];
    if (sum > bestCorr) {
      bestCorr = sum;
      best = p;
    }
  }
  return sampleRate / best;
}

function spectralCentroid(samples, sampleRate) {
  const n = Math.min(samples.length, 4096);
  const bins = n / 2;
  let num = 0;
  let den = 0;
  const step = 4;
  for (let k = 1; k < bins; k += step) {
    let r = 0;
    let ims = 0;
    const w = 2 * Math.PI * k / n;
    for (let i = 0; i < n; i++) {
      r += samples[i] * Math.cos(w * i);
      ims -= samples[i] * Math.sin(w * i);
    }
    const mag = Math.hypot(r, ims);
    const hz = k * sampleRate / n;
    num += hz * mag;
    den += mag;
  }
  return den > 0 ? num / den : 0;
}

function corr(a, b) {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    sum += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  if (!(aa > 0) || !(bb > 0)) return 0;
  return sum / Math.sqrt(aa * bb);
}

describe('choir voicing', () => {
  it('builds chord tones from the room bed plus a scale third', () => {
    const calm = chordToneIntervals({ mood: 'calm', keyRoot: 'D' });
    assert.ok(calm.includes(0));
    assert.ok(calm.includes(7));
    assert.ok(calm.includes(4), `calm tones ${calm} should include the major third`);
    const dark = chordToneIntervals({ mood: 'dark', keyRoot: 'D' });
    assert.ok(dark.includes(3), `dark tones ${dark} should include the minor third`);
    const tenseBed = bedPartials('tense');
    const tense = chordToneIntervals({ mood: 'tense', keyRoot: 'D' });
    assert.ok(tense.includes(((tenseBed[0] % 12) + 12) % 12));
  });

  it('spreads choir voices across chord tones and octaves in range', () => {
    const room = { keyRoot: 'D', mood: 'calm' };
    const midis = [];
    for (let slot = 0; slot < 9; slot++) midis.push(choirTargetMidi(slot, room, 57));
    const pcs = new Set(midis.map((m) => ((m % 12) + 12) % 12));
    assert.ok(pcs.has(2));
    assert.ok(pcs.has(6));
    assert.ok(pcs.has(9));
    const unique = new Set(midis);
    assert.ok(unique.size >= 5, `expected octave spread, got ${midis}`);
    for (const midi of midis) {
      assert.ok(midi >= CHOIR_RANGE.min && midi <= CHOIR_RANGE.max, midi);
    }
  });

  it('keeps a recorded pitch close by choosing the nearest comfortable octave', () => {
    const room = { keyRoot: 'D', mood: 'calm' };
    const low = choirTargetMidi(0, room, 45);
    const high = choirTargetMidi(0, room, 69);
    assert.ok(Math.abs(low - 45) <= 7, `low ${low}`);
    assert.ok(Math.abs(high - 69) <= 7, `high ${high}`);
    assert.ok(high >= low);
  });

  it('gives each slot a detune and a spread pan, and grows mix with more voices', () => {
    assert.notEqual(choirDetuneCents('a', 0), choirDetuneCents('b', 0));
    assert.ok(Math.abs(choirDetuneCents('clip', 0)) <= 7);
    assert.equal(choirPanForSlot(0, 1), 0);
    assert.ok(choirPanForSlot(0, 4) < 0);
    assert.ok(choirPanForSlot(3, 4) > 0);
    const one = choirMixGain(1);
    const many = choirMixGain(8);
    assert.ok(many < one);
    assert.ok(many * 8 > one, 'stack should still get louder as voices are added');
    assert.ok(CHOIR_MAX_VOICES >= 8);
  });
});

describe('first-play call and response', () => {
  it('treats an unplayed speech clip as a call, then as choir once debuted', () => {
    const debuted = createDebutSet();
    const voice = { id: 'v1', speech: true, meta: { speech: true, kind: 'pitched' } };
    const inst = { id: 'i1', speech: false, meta: { kind: 'pitched' } };
    assert.equal(voicePlayRole(voice, debuted), 'call');
    assert.equal(voicePlayRole(inst, debuted), 'instrument');
    assert.equal(isClipDebut(debuted, 'v1'), true);
    recordClipDebut(debuted, 'v1');
    assert.equal(isClipDebut(debuted, 'v1'), false);
    assert.equal(voicePlayRole(voice, debuted), 'choir');
    assert.equal(voicePlayRole(inst, debuted), 'instrument');
  });

  it('places the first call on the downbeat of a four-bar cell', () => {
    const state = { phraseIndex: 3, beatsPerBar: 4, barsPerPhrase: 8 };
    assert.equal(callSlotBeat(0, state), 0);
    assert.equal(callSlotBeat(1, state), CALL_CELL_BEATS);
    assert.equal(CALLS_PER_PHRASE, 2);
    assert.equal(CALL_CELL_BEATS, 16);
    const plan = callSchedulePlan('v1', state, 4, 0);
    assert.equal(plan.role, 'call');
    assert.equal(plan.beatInPhrase, 0);
    assert.equal(plan.targetPhrase, 4);
    assert.equal(plan.clipId, 'v1');
    assert.ok(plan.beat >= 32);
  });

  it('builds a duck envelope that leaves a gap, then returns for the answer', () => {
    const env = duckEnvelope(2, 3.5);
    assert.equal(env.points[0].gain, 1);
    assert.ok(env.points[1].gain < 0.35);
    assert.ok(env.points[2].gain < 0.35);
    assert.equal(env.points[3].gain, 1);
    assert.ok(env.points[1].at <= 2);
    assert.ok(env.points[2].at >= 2 + 3.5 - 1e-9);
    assert.ok(env.end > env.points[2].at);
  });
});

describe('choir and dry rendering', () => {
  it('renders a dry call with pitch correction and no resonator mix', () => {
    const sampleRate = 22050;
    const samples = sine(220, 0.35, sampleRate);
    const meta = { kind: 'pitched', recordedMidi: 57, targetMidi: 62, f0Hz: 220, speech: true };
    const room = { keyRoot: 'D', mood: 'calm' };
    const result = renderDryCall(samples, sampleRate, meta, room);
    assert.equal(result.role, 'call');
    assert.equal(result.mix, 0);
    assert.ok(result.rate > 1.2);
    const got = estimateHz(result.samples, sampleRate);
    const want = 220 * result.rate;
    assert.ok(Math.abs(got - want) < 12, `expected ~${want} Hz, got ${got}`);
  });

  it('pitches a choir voice to the assigned chord tone', () => {
    const sampleRate = 22050;
    const samples = sine(220, 0.4, sampleRate);
    const meta = { kind: 'pitched', recordedMidi: 57, f0Hz: 220, speech: true };
    const room = { keyRoot: 'D', mood: 'calm' };
    const result = renderChoirVoice(samples, sampleRate, meta, room, { slot: 0, clipId: 'v1', detuneCents: 0 });
    assert.equal(result.role, 'choir');
    assert.equal(result.mix, 0);
    const targetHz = 440 * 2 ** ((result.midi - 69) / 12);
    const got = estimateHz(result.samples, sampleRate);
    assert.ok(Math.abs(got - targetHz) < 10, `expected ~${targetHz} Hz, got ${got}`);
    const pc = ((result.midi % 12) + 12) % 12;
    assert.ok([2, 6, 9].includes(pc), `D chord tone, got pc ${pc} midi ${result.midi}`);
  });

  it('softens the attack of a choir voice', () => {
    const sampleRate = 22050;
    const samples = new Float32Array(sampleRate);
    samples.fill(0.5);
    const faded = applySoftAttack(samples, sampleRate, 40);
    assert.ok(Math.abs(faded[0]) < 0.02);
    assert.ok(Math.abs(faded[Math.floor(sampleRate * 0.04) - 1]) > 0.4);
  });

  it('keeps formants closer than a raw resample when shifting a buzz', () => {
    const sampleRate = 22050;
    const f0 = 150;
    const samples = buzz(f0, 0.5, sampleRate);
    const rate = 2 ** (5 / 12);
    const safe = formantSafeShift(samples, sampleRate, rate, f0);
    const naive = shiftSamples(samples, rate);
    const srcC = spectralCentroid(samples, sampleRate);
    const safeC = spectralCentroid(safe, sampleRate);
    const naiveC = spectralCentroid(naive, sampleRate);
    const safeErr = Math.abs(safeC - srcC);
    const naiveErr = Math.abs(naiveC - srcC);
    assert.ok(safeErr < naiveErr * 0.85 + 40, `formant shift too large: safe ${safeC} naive ${naiveC} src ${srcC}`);
    const got = estimateHz(safe, sampleRate);
    assert.ok(Math.abs(got - f0 * rate) < 12, `psola pitch ${got}, want ${f0 * rate}`);
    assert.ok(pitchMarks(samples, sampleRate, f0).length >= 3);
  });

  it('never routes preview voice rendering through the resonator', () => {
    const sampleRate = 22050;
    const samples = sine(220, 0.25, sampleRate);
    const meta = { kind: 'pitched', recordedMidi: 57, targetMidi: 62, f0Hz: 220, speech: true, resonanceMix: 1 };
    const room = { keyRoot: 'D', mood: 'calm', materials: { melody: 'glass' } };
    const call = renderVoiceClip(samples, sampleRate, meta, room, { role: 'call' });
    const choir = renderVoiceClip(samples, sampleRate, meta, room, { role: 'choir', slot: 1, clipId: 'v2', detuneCents: 0 });
    assert.equal(call.mix, 0);
    assert.equal(choir.mix, 0);
    const wet = resonateClip(samples, sampleRate, { ...meta, speech: false, resonanceMix: 1 }, room);
    const callCorr = corr(call.samples, samples);
    const wetCorr = corr(wet.samples, samples);
    assert.ok(callCorr > wetCorr, `dry call should track the source more than a resonator: ${callCorr} vs ${wetCorr}`);
  });

  it('stacks choir voices into a louder stereo mix with shared reverb', () => {
    const sampleRate = 22050;
    const room = { keyRoot: 'D', mood: 'calm' };
    const meta = { kind: 'pitched', recordedMidi: 57, f0Hz: 220, speech: true };
    const voices = [];
    for (let slot = 0; slot < 4; slot++) {
      voices.push(renderChoirVoice(sine(220, 0.3, sampleRate), sampleRate, meta, room, {
        slot,
        clipId: `v${slot}`,
        count: 4,
        detuneCents: slot === 0 ? 0 : slot * 3 - 4,
      }));
    }
    const one = mixChoirStack(voices.slice(0, 1), sampleRate, { wet: 0.2 });
    const four = mixChoirStack(voices, sampleRate, { wet: 0.2 });
    const peak = (mix) => {
      let p = 0;
      for (let i = 0; i < mix.left.length; i++) p = Math.max(p, Math.abs(mix.left[i]), Math.abs(mix.right[i]));
      return p;
    };
    assert.equal(four.voiceCount, 4);
    assert.ok(peak(four) > peak(one) * 1.15, 'more voices should make a bigger choir');
    assert.ok(four.left.length > 0 && four.right.length > 0);
  });
});
