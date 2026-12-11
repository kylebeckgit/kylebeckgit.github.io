// A soft MIDI note keeps its level when a knob move rebuilds the ringing voice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { objectById } from './objects.js';
import { loadObject } from './objects-randomize.js';
import { strike, sendModesFrom, playMessage } from './ui.js';

function pageState(noteGain) {
  const posted = [];
  const partials = loadObject(objectById('church-bell')).partials.map((p) => ({ ratio: p.ratio, gainDb: p.gainDb, decay: p.decay }));
  return {
    posted,
    state: {
      partials, note: 'A4', hearFundamental: 440, velocity: 0.8, position: 0.18, exciter: 'click', hardness: 0.5,
      workletReady: true, workletFailed: false, holdingNote: false, userHolding: false, fallback: [],
      noteGain,
      audio: { state: 'running', resume: () => new Promise(() => {}) },
      node: { port: { postMessage: (m) => posted.push(m) } },
    },
  };
}

for (const gain of [0.5, 0.05]) {
  test('soft note at gain ' + gain + ': configure carries the same drive as down', () => {
    const { state, posted } = pageState(gain);
    strike(state, true);
    sendModesFrom(state);
    const down = posted.find((m) => m.type === 'down');
    const configure = posted.find((m) => m.type === 'configure');
    assert.ok(down && configure);
    assert.equal(configure.drive, down.drive);
    const full = pageState(1);
    assert.ok(Math.abs(down.drive / playMessage(full.state, 'down').drive - gain) < 1e-12);
  });
}

test('full gain and no gain leave drive untouched, for down and configure', () => {
  const none = playMessage(pageState(undefined).state, 'configure').drive;
  assert.equal(playMessage(pageState(1).state, 'configure').drive, none);
  assert.equal(playMessage(pageState(1).state, 'down').drive, none);
});

import { stopPreviousHear, RETRIGGER_FADE_S } from './generator.js';

test('a retrigger fades the old ring over about 4 ms, then stops it', () => {
  const calls = [];
  const gain = {
    value: 0.7,
    cancelScheduledValues: (t) => calls.push(['cancel', t]),
    setValueAtTime: (v, t) => calls.push(['set', v, t]),
    linearRampToValueAtTime: (v, t) => calls.push(['ramp', v, t]),
  };
  let stopAt = null;
  const state = { ctx: { currentTime: 2 }, level: { gain }, source: { stop: (t) => { stopAt = t; } } };
  assert.equal(stopPreviousHear(state, new Float32Array(4)), true);
  assert.deepEqual(calls, [['cancel', 2], ['set', 0.7, 2], ['ramp', 0, 2 + RETRIGGER_FADE_S]]);
  assert.ok(RETRIGGER_FADE_S >= 0.003 && RETRIGGER_FADE_S <= 0.006);
  assert.ok(stopAt > 2 + RETRIGGER_FADE_S);
  // A quiet Hear clears the ring and its level node.
  assert.equal(stopPreviousHear(state, null), false);
  assert.equal(state.source, null);
  assert.equal(state.level, null);
});

import { trimKeyRows, KEY_TOP_HZ } from './generator.js';

test('key rows above 16 kHz at the played pitch are dropped, the lowest row stays', () => {
  const rows = [{ ratio: 1 }, { ratio: 2.7 }, { ratio: 8 }, { ratio: 50 }];
  assert.deepEqual(trimKeyRows(rows, 440).map((r) => r.ratio), [1, 2.7, 8]);
  assert.equal(KEY_TOP_HZ, 16000);
  assert.equal(trimKeyRows(rows, 100), rows);
  assert.deepEqual(trimKeyRows(rows, 20000).map((r) => r.ratio), [1]);
  assert.equal(trimKeyRows(rows, 0), rows);
  assert.deepEqual(trimKeyRows([], 440), []);
});
