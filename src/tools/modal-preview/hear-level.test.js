import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FADE_SECONDS, PEAK_CEILING, RING_CAP_SECONDS, TARGET_RMS_DB, fadeOut, gainToDb, levelForHear, limitPeaks, liveDrive, measure, ringSeconds, volumeGain } from './hear-level.js';
import { liveVoiceStats } from './hear-live.js';
import { renderKeys, renderRing } from './hear-render.js';
import { renderPreview } from './resonator.js';
import { describePrompt } from './recipes.js';
import { bufferForHear, partialsForHear, snapshotVariation, stopPreviousHear } from './generator.js';
import { A4_HZ, ZEBRA_PARTIAL_LIMIT_HZ, audiblePartials, previewPartials } from './engine.js';
import { cutoffNote, decayBadgeText, exportFromSound } from './export-file.js';
import { NO_MATCH } from './studio.js';
import { objectById } from './objects.js';
import { loadObjectVariation } from './objects-chips.js';

const SR = 48000;

test('Hear rings until every partial is 60 dB under the loudest', () => {
  // One row: exactly its T60.
  assert.equal(ringSeconds([{ ratio: 1, gainDb: 0, decay: 11 }], { fundamental: 440, sampleRate: SR }), 11);
  // A row 20 dB down needs 40 dB more: 2/3 of its T60.
  const two = ringSeconds([{ ratio: 1, gainDb: 0, decay: 2 }, { ratio: 2.7, gainDb: -20, decay: 9 }], { fundamental: 440, sampleRate: SR });
  assert.ok(Math.abs(two - 6) < 1e-9, String(two));
  // Rows at or under the floor do not stretch it.
  assert.equal(ringSeconds([{ ratio: 1, gainDb: 0, decay: 1 }, { ratio: 3, gainDb: -70, decay: 30 }], { fundamental: 440, sampleRate: SR }), 1);
  // 32 s is the cap, the longest Decay 100 reaches.
  assert.equal(ringSeconds([{ ratio: 1, gainDb: 0, decay: 60 }], { fundamental: 440, sampleRate: SR }), RING_CAP_SECONDS);
});

test('the cymbal Hear reaches -60 dB and ends on silence', () => {
  const snap = snapshotVariation(describePrompt('cymbal', null)[0]);
  const seconds = ringSeconds(snap.partials, { fundamental: snap.fundamental, sampleRate: SR });
  assert.ok(seconds > 8, `cymbal rings ${seconds} s`);
  const raw = renderRing(snap.partials, { fundamental: snap.fundamental, sampleRate: SR, seconds });
  const heard = levelForHear(raw, SR, { seconds });
  const w = Math.round(0.05 * SR);
  const rmsAt = (start) => { let s = 0; for (let i = start; i < start + w; i++) s += heard[i] * heard[i]; return Math.sqrt(s / w); };
  let loudest = 0;
  for (let i = 0; i + w <= heard.length; i += w) loudest = Math.max(loudest, rmsAt(i));
  // Just before the fade, the tail is already near -60 dB.
  const beforeFade = gainToDb(rmsAt(heard.length - Math.round(FADE_SECONDS * SR) - w)) - gainToDb(loudest);
  assert.ok(beforeFade < -50, `tail before the fade is ${beforeFade.toFixed(1)} dB`);
  assert.equal(heard[heard.length - 1], 0);
});

test('the fade ends at zero and leaves the start alone', () => {
  const s = new Float32Array(SR).fill(0.5);
  fadeOut(s, SR, 0.3);
  assert.equal(s[0], 0.5);
  assert.equal(s[s.length - 1], 0);
  assert.ok(s[s.length - Math.round(0.15 * SR)] < 0.5 && s[s.length - Math.round(0.15 * SR)] > 0);
});

test('preview loudness lands near the target with peaks under the ceiling', () => {
  for (const prompt of ['church bell', 'singing bowl', 'wine glass', 'gong', 'wooden marimba bar', 'cymbal', 'saw blade', 'log drum']) {
    const snap = snapshotVariation(describePrompt(prompt, null)[0]);
    const seconds = ringSeconds(snap.partials, { fundamental: snap.fundamental, sampleRate: SR });
    const heard = levelForHear(renderRing(snap.partials, { fundamental: snap.fundamental, sampleRate: SR, seconds }), SR, { seconds });
    const stats = measure(heard, SR, { seconds });
    assert.ok(stats.peak <= PEAK_CEILING + 1e-6, `${prompt} peak ${stats.peak}`);
    assert.ok(Math.abs(gainToDb(stats.rms) - TARGET_RMS_DB) < 3, `${prompt} at ${gainToDb(stats.rms).toFixed(1)} dB`);
    for (const v of heard) assert.ok(Number.isFinite(v));
  }
});

test('the limiter never passes the ceiling', () => {
  const s = new Float32Array(SR);
  for (let i = 0; i < s.length; i++) s[i] = Math.sin(i * 0.05) * (i % 5000 < 40 ? 4 : 0.3);
  limitPeaks(s, SR);
  for (const v of s) assert.ok(Math.abs(v) <= PEAK_CEILING + 1e-6);
});

test('the keys are driven toward the target, softly limited by tanh', () => {
  const levels = [];
  for (const prompt of ['church bell', 'cymbal', 'log drum', 'wine glass']) {
    const snap = snapshotVariation(describePrompt(prompt, null)[0]);
    const options = { fundamental: snap.fundamental, velocity: 0.8, position: snap.position, exciter: 'mallet', hardness: snap.hardness };
    const drive = liveDrive(liveVoiceStats(snap.partials, options));
    const out = renderKeys(snap.partials, { ...options, sampleRate: 22050, seconds: 1 }, drive);
    let peak = 0; let sum = 0;
    for (const v of out) { peak = Math.max(peak, Math.abs(v)); sum += v * v; }
    assert.ok(peak < 0.99, `${prompt} peak ${peak}`);
    levels.push(gainToDb(Math.sqrt(sum / out.length)));
  }
  assert.ok(Math.max(...levels) - Math.min(...levels) < 16, levels.map((v) => v.toFixed(1)).join(' '));
});

test('the worklet applies the same drive as the offline voice', () => {
  const worklet = readFileSync(new URL('../../../public/modal-preview-resonator.worklet.js', import.meta.url), 'utf8');
  assert.match(worklet, /drive: msg\.drive/);
  assert.match(worklet, /Number\(options\.drive\) > 0 \? Number\(options\.drive\) : 1/);
});

test('the fast Hear render matches the exact damped sum', () => {
  const partials = [{ ratio: 1, gainDb: 0, decay: 4 }, { ratio: 2.76, gainDb: -9, decay: 1.5 }];
  const fast = renderRing(partials, { fundamental: 220, sampleRate: SR, seconds: 2 });
  const exact = renderPreview(partials, { fundamental: 220, sampleRate: SR, seconds: 2, matchGains: true });
  let worst = 0;
  for (let i = 0; i < fast.length; i++) worst = Math.max(worst, Math.abs(fast[i] - exact[i]));
  assert.ok(worst < 1e-6, String(worst));
});

test('volume is a squared fader from 0 to 100', () => {
  assert.equal(volumeGain(100), 1);
  assert.equal(volumeGain(50), 0.25);
  assert.equal(volumeGain(0), 0);
  assert.equal(volumeGain(140), 1);
});

test('the Decay badge reads the knob the file asks for', () => {
  const snap = snapshotVariation(describePrompt('church bell', null)[0]);
  const exported = exportFromSound(snap);
  assert.equal(decayBadgeText(exported), `Decay will be ${exported.knob}`);
  assert.match(exported.filename, new RegExp(`-decay${exported.knob}-`));
});

test('the 6 kHz note counts the partials the file leaves out', () => {
  assert.equal(cutoffNote([{ ratio: 1, gainDb: 0, decay: 1 }, { ratio: 10, gainDb: -6, decay: 1 }]), '');
  assert.equal(cutoffNote([{ ratio: 1, gainDb: 0, decay: 1 }, { ratio: 14, gainDb: -6, decay: 1 }]),
    '1 partial above 6 kHz that is louder than -90 dB is left out, so this will sound darker than the real object.');
  // Audible rows above 6 kHz count, past Nyquist too. A silent row (-100 dB) does not.
  assert.equal(cutoffNote([{ ratio: 1, gainDb: 0, decay: 1 }, { ratio: 14, gainDb: -6, decay: 1 }, { ratio: 20, gainDb: -6, decay: 1 }, { ratio: 30, gainDb: -100, decay: 1 }, { ratio: 80, gainDb: -6, decay: 1 }]),
    '3 partials above 6 kHz that are louder than -90 dB are left out, so this will sound darker than the real object.');
  // A lower reference pitch keeps more rows.
  assert.equal(cutoffNote([{ ratio: 1, gainDb: 0, decay: 1 }, { ratio: 14, gainDb: -6, decay: 1 }], { referenceHz: 220 }), '');
  for (const prompt of ['cymbal', 'gong']) {
    const variation = describePrompt(prompt, null)[0];
    const snap = snapshotVariation(variation);
    const note = cutoffNote(previewPartials(snap.controls), { fundamental: snap.fundamental, referenceHz: snap.referenceHz });
    assert.match(note, /^\d+ partials above 6 kHz that are louder than -90 dB are left out, so this will sound darker than the real object\.$/, prompt);
  }
});

test('Hear keeps snapshot decays and only drops rows by frequency', () => {
  const partials = [
    { ratio: 1, gainDb: 0, decay: 40 },
    { ratio: 2.5, gainDb: -12, decay: 0.001 },
    { ratio: 14, gainDb: -6, decay: 2 },
  ];
  const snap = snapshotVariation({
    name: 'Long and short',
    partials,
    fundamental: 440,
    controls: { preset: 'plate' },
  });
  const heard = partialsForHear(snap, SR);
  assert.equal(heard.find((partial) => partial.ratio === 1).decay, 40);
  assert.equal(heard.find((partial) => partial.ratio === 2.5).decay, 0.001);
  assert.equal(heard.some((partial) => partial.ratio === 14), false);
  assert.equal(snap.partials.find((partial) => partial.ratio === 1).decay, 40);
  const exported = exportFromSound(snap);
  assert.equal(exported.partials.some((partial) => partial.ratio >= 14), false);
  assert.equal(exported.partials.some((partial) => partial.ratio === 2.5), false);
  assert.ok(exported.partials.every((partial) => partial.decay <= 32));
  assert.match(exported.hint, /shortened to 32 s/);
  assert.equal(exportFromSound(snap).csv, exported.csv);
  // Nothing under the cutoff: Hear plays nothing, and does not invent a row.
  const onlyHigh = partialsForHear({
    partials: [{ ratio: 20, gainDb: 0, decay: 4 }],
    fundamental: 440,
  }, SR);
  assert.deepEqual(onlyHigh, []);
  const exportedHigh = exportFromSound({
    partials: [{ ratio: 20, gainDb: 0, decay: 4 }],
    fundamental: 440,
    name: 'Only high',
  });
  assert.equal(exportedHigh.partials.length, 1);
  assert.ok(exportedHigh.partials[0].ratio * A4_HZ <= ZEBRA_PARTIAL_LIMIT_HZ);
  // Under 6 kHz at the reference, but above Nyquist at the played note.
  const nyquist = partialsForHear({
    partials: [{ ratio: 8, gainDb: 0, decay: 1 }],
    fundamental: 4000,
    referenceHz: 100,
  }, SR);
  assert.deepEqual(nyquist, []);
});

test('Hear stays quiet when every row is above 6 kHz', () => {
  const snap = snapshotVariation({
    name: 'Only high',
    partials: [{ ratio: 20, gainDb: 0, decay: 4 }, { ratio: 30, gainDb: -6, decay: 1 }],
    fundamental: 440,
    controls: { preset: 'plate' },
  });
  assert.equal(partialsForHear(snap, SR).length, 0);
  const silent = renderRing([], { fundamental: 440, sampleRate: SR, seconds: 0.35 });
  assert.throws(() => levelForHear(silent, SR, { seconds: 0.35 }), /Playback produced silence/);
  assert.equal(bufferForHear(snap, SR), null);
  assert.equal(snap.partials.length, 2);
  assert.equal(exportFromSound(snap).partials.length, 1);
  const kept = bufferForHear(snapshotVariation({
    name: 'Low row',
    partials: [{ ratio: 1, gainDb: 0, decay: 1.5 }],
    fundamental: 440,
    controls: { preset: 'plate' },
  }), SR);
  assert.ok(kept.length > 0);
  for (const sample of kept) assert.ok(Number.isFinite(sample));
});

test('a quiet Hear stops the ring that was already playing', () => {
  const snap = snapshotVariation({
    name: 'Only high',
    partials: [{ ratio: 20, gainDb: 0, decay: 40 }],
    fundamental: 440,
    controls: { preset: 'plate' },
  });
  assert.equal(snap.partials[0].decay, 40);
  const samples = bufferForHear(snap, SR);
  assert.equal(samples, null);
  let stopped = 0;
  const audioState = { source: { stop() { stopped += 1; } } };
  assert.equal(stopPreviousHear(audioState, samples), false);
  assert.equal(stopped, 1);
  assert.equal(audioState.source, null);
  const already = { source: { stop() { throw new Error('already stopped'); } } };
  assert.doesNotThrow(() => stopPreviousHear(already, null));
  assert.equal(already.source, null);
  const kept = bufferForHear(snapshotVariation({
    name: 'Low row',
    partials: [{ ratio: 1, gainDb: 0, decay: 40 }],
    fundamental: 440,
    controls: { preset: 'plate' },
  }), SR);
  assert.ok(kept?.length > 0);
  let replaced = 0;
  const previous = { stop() { replaced += 1; } };
  const playing = { source: previous };
  assert.equal(stopPreviousHear(playing, kept), true);
  assert.equal(replaced, 1);
  assert.equal(playing.source, previous);
});

test('Hear drops rows above 6 kHz the same way the file does', () => {
  const partials = [
    { ratio: 1, gainDb: 0, decay: 1.5 },
    { ratio: 3, gainDb: -8, decay: 1 },
    { ratio: 14, gainDb: -6, decay: 2 },
  ];
  const snap = snapshotVariation({
    name: 'High row',
    partials,
    fundamental: 440,
    controls: { preset: 'plate' },
  });
  // The snapshot stays whole. Only Hear and the file cut the row.
  assert.equal(snap.partials.length, 3);
  const heard = partialsForHear(snap, SR);
  const exported = exportFromSound(snap);
  assert.deepEqual(heard.map((partial) => partial.ratio), [1, 3]);
  assert.deepEqual(exported.partials.map((partial) => partial.ratio), heard.map((partial) => partial.ratio));
  // 14 × 440 Hz is under Nyquist, so the old Hear path would have played it.
  const high = renderRing([partials[2]], { fundamental: 440, sampleRate: SR, seconds: 0.05 });
  let energy = 0;
  for (const sample of high) energy += sample * sample;
  assert.ok(energy > 0);
  // A lower reference pitch keeps that row in both Hear and the file.
  const low = { ...snap, referenceHz: 220 };
  const heardLow = partialsForHear(low, SR);
  assert.deepEqual(heardLow.map((partial) => partial.ratio), [1, 3, 14]);
  assert.deepEqual(exportFromSound(low).partials.map((partial) => partial.ratio), [1, 3, 14]);
});

test('a body that already has partials is cut in Hear at the same rows as its file', () => {
  // A plain body (no object identity) keeps the 6 kHz cut; the singing bowl
  // object itself is cut at 14 kHz since round 7 and keeps all its rows.
  const bowl = { ...snapshotVariation(loadObjectVariation(objectById('singing-bowl'))), objectId: '', objectName: 'Body', name: 'Body' };
  const capAt = bowl.referenceHz > 0 ? bowl.referenceHz : A4_HZ;
  const above = bowl.partials.filter((partial) => partial.ratio * capAt > ZEBRA_PARTIAL_LIMIT_HZ && partial.gainDb > -90);
  assert.ok(above.length > 0);
  const heard = partialsForHear(bowl, SR);
  assert.equal(heard.some((partial) => partial.ratio * capAt > ZEBRA_PARTIAL_LIMIT_HZ), false);
  assert.deepEqual(heard.map((partial) => partial.ratio), exportFromSound(bowl).partials.map((partial) => partial.ratio));
  const raisedBowl = snapshotVariation(loadObjectVariation(objectById('singing-bowl')));
  assert.equal(partialsForHear(raisedBowl, SR).length > heard.length, true);
  assert.deepEqual(partialsForHear(raisedBowl, SR).map((partial) => partial.ratio), exportFromSound(raisedBowl).partials.map((partial) => partial.ratio));
  const glass = snapshotVariation(loadObjectVariation(objectById('wine-glass')));
  const heardGlass = partialsForHear(glass, SR);
  const atA4 = audiblePartials(glass.partials, { fundamental: glass.fundamental, sampleRate: SR });
  assert.ok(heardGlass.length > atA4.length);
  assert.deepEqual(heardGlass.map((partial) => partial.ratio), exportFromSound(glass).partials.map((partial) => partial.ratio));
});

test('gibberish is flagged as no match, real objects are not', () => {
  assert.equal(describePrompt('asdf qwerty', null)[0].fallback, true);
  assert.notEqual(describePrompt('glass bowl struck softly', null)[0].fallback, true);
  assert.notEqual(describePrompt('cymbal', null)[0].fallback, true);
  assert.match(NO_MATCH, /^I couldn't match that/);
});

test('exporting before the 32 s cut writes the same file and says it was shortened', async () => {
  const { audiblePartials, zebraExport } = await import('./engine.js');
  const raw = [{ ratio: 1, gainDb: 0, decay: 40 }, { ratio: 2.7, gainDb: -6, decay: 3 }, { ratio: 20, gainDb: -6, decay: 3 }];
  const options = { fundamental: 440, sampleRate: 48000 };
  const cut = zebraExport(audiblePartials(raw, options), options);
  const full = zebraExport(raw, options);
  assert.equal(full.csv, cut.csv);
  assert.equal(full.filename, cut.filename);
  assert.equal(cut.capped, false);
  assert.equal(full.capped, true);
  assert.match(full.hint, /Partials longer than 32 s were shortened to 32 s, the longest Decay 100 reaches\./);
});
