import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import {
  AUDIO_PATHS,
  BPM_MAX,
  BPM_MIN,
  DEFAULT_BPM,
  LANES,
  PRESETS,
  SOUND_MAP_DOTS,
  STEP_COUNT,
  anySolo,
  catchMoment,
  clearPattern,
  createState,
  hitsAtStep,
  laneAudible,
  loadPreset,
  mapDotToVoice,
  neighborDots,
  randomizePattern,
  resyncTransport,
  selectDot,
  setBpm,
  stepIntervalMs,
  toggleMute,
  toggleSolo,
  toggleStep,
  useDotInGroove,
} from './engine.js';

const FORBIDDEN = [/buffer/i, /pre-roll/i, /preroll/i, /Sampled/, /Troubleshooting/, /Seller: Kyle Beck/];

test('default groove is a 16-step 4-lane pattern at 108 BPM', () => {
  const state = createState();
  assert.equal(state.bpm, DEFAULT_BPM);
  assert.equal(STEP_COUNT, 16);
  assert.deepEqual(LANES, ['kick', 'snare', 'hat', 'tonal']);
  for (const lane of LANES) {
    assert.equal(state.pattern[lane].length, 16);
    assert.ok(state.pattern[lane].some(Boolean), `${lane} should have hits`);
  }
});

test('toggling a step flips it and clears the active preset', () => {
  const state = createState();
  const before = state.pattern.kick[0];
  toggleStep(state, 'kick', 0);
  assert.equal(state.pattern.kick[0], !before);
  assert.equal(state.presetId, null);
  toggleStep(state, 'kick', 0);
  assert.equal(state.pattern.kick[0], before);
});

test('mute and solo decide which lanes are audible', () => {
  const state = createState();
  assert.equal(laneAudible(state, 'kick'), true);
  toggleMute(state, 'hat');
  assert.equal(laneAudible(state, 'hat'), false);
  toggleSolo(state, 'snare');
  assert.equal(anySolo(state), true);
  assert.equal(laneAudible(state, 'snare'), true);
  assert.equal(laneAudible(state, 'kick'), false);
  toggleMute(state, 'snare');
  assert.equal(laneAudible(state, 'snare'), false);
  const hits = hitsAtStep(state, 4);
  assert.ok(!hits.includes('kick'));
});

test('preset loading, clear, randomize, and BPM clamp work', () => {
  const state = createState();
  loadPreset(state, 'pocketSwing');
  assert.equal(state.presetId, 'pocketSwing');
  assert.equal(state.bpm, PRESETS.pocketSwing.bpm);
  assert.deepEqual(state.pattern.hat, PRESETS.pocketSwing.pattern.hat);
  loadPreset(state, 'bellPulse');
  assert.equal(state.bpm, 120);
  clearPattern(state);
  assert.ok(LANES.every((lane) => state.pattern[lane].every((step) => step === false)));
  let i = 0;
  randomizePattern(state, () => {
    i += 1;
    return (i % 3) / 3;
  });
  assert.ok(LANES.some((lane) => state.pattern[lane].some(Boolean)));
  setBpm(state, 40);
  assert.equal(state.bpm, BPM_MIN);
  setBpm(state, 200);
  assert.equal(state.bpm, BPM_MAX);
});

test('Sound Map dots map to lanes, neighbors, and groove voices', () => {
  assert.ok(SOUND_MAP_DOTS.length >= 16);
  const lanes = new Set(SOUND_MAP_DOTS.map((dot) => dot.lane));
  assert.deepEqual([...lanes].sort(), [...LANES].sort());
  const rates = new Set(SOUND_MAP_DOTS.map((dot) => `${dot.lane}:${dot.playbackRate}:${dot.filterHz}`));
  assert.equal(rates.size, SOUND_MAP_DOTS.length);

  const state = createState();
  const voice = selectDot(state, 'hat-desk-2');
  assert.equal(state.selectedDotId, 'hat-desk-2');
  assert.equal(voice.lane, 'hat');
  assert.equal(voice.pill, 'Hat · Desk & Keys');
  assert.ok(voice.playbackRate !== 1);

  const neighbors = neighborDots('snare-pocket-1', 4);
  assert.equal(neighbors.length, 4);
  assert.ok(neighbors.every((dot) => dot.id !== 'snare-pocket-1'));

  useDotInGroove(state, 'kick-pocket-1');
  assert.equal(state.voices.kick.kit, 'Pocket & Steps');
  assert.equal(state.voices.kick.playbackRate, mapDotToVoice(SOUND_MAP_DOTS.find((d) => d.id === 'kick-pocket-1')).playbackRate);

  catchMoment(state);
  assert.equal(state.caught, true);
  assert.deepEqual(AUDIO_PATHS, [
    '/moments/audio/kick.mp3',
    '/moments/audio/snare.mp3',
    '/moments/audio/hat.mp3',
    '/moments/audio/tonal.mp3',
  ]);
});

test('backgrounded transport skips missed steps instead of dumping them at once', () => {
  const interval = stepIntervalMs(108) / 1000;
  const synced = resyncTransport(2, 10, 10 + interval * 5.2, interval);
  assert.equal(synced.skipped, 5);
  assert.equal(synced.step, 7);
  assert.ok(Math.abs(synced.nextStepAt - (10 + interval * 5)) < 1e-9);
  const onTime = resyncTransport(2, 10, 10.01, interval);
  assert.equal(onTime.skipped, 0);
  assert.equal(onTime.step, 2);
});

test('walkthrough audio unlock resumes interrupted contexts and retries failed loads', async () => {
  const audioSrc = await readFile(new URL('./audio.js', import.meta.url), 'utf8');
  assert.match(audioSrc, /session\.type = 'playback'/);
  assert.match(audioSrc, /audio\.state !== 'running'/);
  assert.match(audioSrc, /loading = null/);
  assert.doesNotMatch(audioSrc, /if \(failed\) return false/);
});

test('Moments launch source and built page avoid forbidden words and keep support links', async () => {
  const files = [
    new URL('../../pages/moments/index.astro', import.meta.url),
    new URL('./engine.js', import.meta.url),
    new URL('./ui.js', import.meta.url),
    new URL('./audio.js', import.meta.url),
  ];
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    for (const pattern of FORBIDDEN) {
      assert.doesNotMatch(text, pattern, `${file.pathname} matched ${pattern}`);
    }
    assert.doesNotMatch(text, /\bsample(s|d)?\b/i, `${file.pathname} uses sample as a capture word`);
  }

  const builtCandidates = [
    new URL('../../../dist/moments/index.html', import.meta.url),
  ];
  for (const file of builtCandidates) {
    if (!existsSync(file)) continue;
    const html = await readFile(file, 'utf8');
    for (const pattern of FORBIDDEN) {
      assert.doesNotMatch(html, pattern, `${file.pathname} matched ${pattern}`);
    }
    assert.match(html, /kyle@kyle-beck\.com/);
    assert.match(html, /\/moments\/privacy\//);
    assert.match(html, /moments-icon\.png/);
    for (const shot of [
      'iphone-moment.webp',
      'iphone-sound-map.webp',
      'iphone-listen.webp',
      'iphone-library.webp',
      'watch-listen.webp',
    ]) {
      assert.match(html, new RegExp(shot.replace('.', '\\.')));
    }
    for (const clip of ['kick.mp3', 'snare.mp3', 'hat.mp3', 'tonal.mp3']) {
      assert.match(html, new RegExp(clip.replace('.', '\\.')));
    }
  }
});
