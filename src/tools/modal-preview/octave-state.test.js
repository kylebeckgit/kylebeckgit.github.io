import test from 'node:test';
import assert from 'node:assert/strict';
import { canShiftDown, canShiftUp, clampOctave, createOctaveState, designerNotes, keyboardOctave, midiAt, rangeLabel, STRIP_HIGH, STRIP_LOW } from './octave-state.js';
import { installKeys, midiName, noteForKey, parseMidi } from './play-input.js';

test('the octave is clamped to -3..+3', () => {
  assert.equal(clampOctave(-7), -3);
  assert.equal(clampOctave(9), 3);
  assert.equal(clampOctave(1), 1);
  assert.equal(clampOctave('x'), 0);
  const s = createOctaveState();
  for (let i = 0; i < 5; i++) s.shift(-1);
  assert.equal(s.octave, -3);
  for (let i = 0; i < 9; i++) s.shift(1);
  assert.equal(s.octave, 3);
  assert.equal(canShiftDown(-3), false);
  assert.equal(canShiftUp(3), false);
  assert.equal(canShiftDown(0) && canShiftUp(0), true);
});

test('listeners hear only real changes', () => {
  const s = createOctaveState();
  const seen = [];
  s.subscribe((o) => seen.push(o));
  s.shift(1);
  s.set(1);
  s.shift(-1);
  assert.deepEqual(seen, [1, 0]);
});

test('range labels and designer keys follow the octave', () => {
  assert.equal(rangeLabel(STRIP_LOW, STRIP_HIGH, 0), 'C3 to C5');
  assert.equal(rangeLabel(STRIP_LOW, STRIP_HIGH, -1), 'C2 to C4');
  assert.equal(rangeLabel(STRIP_LOW, STRIP_HIGH, -3), 'C0 to C2');
  assert.equal(rangeLabel(STRIP_LOW, STRIP_HIGH, 3), 'C6 to C8');
  assert.deepEqual(designerNotes(0), ['C4', 'C#4', 'D4', 'D#4', 'E4', 'F4', 'F#4', 'G4', 'G#4', 'A4', 'A#4', 'B4', 'C5']);
  assert.equal(designerNotes(-1)[0], 'C3');
  assert.equal(designerNotes(-1).at(-1), 'C4');
  assert.equal(designerNotes(-3)[0], 'C1');
  assert.equal(midiAt(48, 2), 72);
});

function fakeTarget() {
  const h = {};
  return { addEventListener: (t, f) => { h[t] = f; }, fire: (t, e) => h[t]({ preventDefault() {}, target: { tagName: 'BODY' }, ...e }) };
}

test('Z and X move the shared octave that the arrows use', () => {
  const s = createOctaveState();
  const t = fakeTarget();
  const down = [];
  const keys = installKeys(t, { octaveState: s, onDown: (m) => down.push(m) });
  t.fire('keydown', { code: 'KeyZ' });
  assert.equal(s.octave, -1);
  t.fire('keydown', { code: 'KeyA' });
  t.fire('keyup', { code: 'KeyA' });
  assert.deepEqual(down, [36]);
  // An arrow moves the same state, and the next computer key follows it.
  s.shift(1);
  s.shift(1);
  assert.equal(keys.octave, 1);
  t.fire('keydown', { code: 'KeyA' });
  assert.deepEqual(down, [36, 60]);
  for (let i = 0; i < 5; i++) t.fire('keydown', { code: 'KeyX' });
  assert.equal(s.octave, 3);
});

test('the page instance starts at octave 0', () => {
  assert.equal(keyboardOctave.octave, 0);
});

test('key A plays the lowest C of the strip at every octave, and ; plays E', () => {
  for (let octave = -3; octave <= 3; octave++) {
    assert.equal(noteForKey('KeyA', octave), midiAt(STRIP_LOW, octave), `octave ${octave}`);
    assert.equal(noteForKey('Semicolon', octave), midiAt(STRIP_LOW, octave) + 16, `octave ${octave}`);
  }
  assert.equal(midiName(noteForKey('KeyA')), 'C3');
  assert.equal(midiName(noteForKey('Semicolon')), 'E4');
  assert.equal(midiName(noteForKey('KeyA', -3)), 'C0');
  assert.equal(midiName(noteForKey('Semicolon', 3)), 'E7');
});

test('MIDI controller notes are not moved by the computer key base', () => {
  assert.deepEqual(parseMidi([0x90, 60, 100]), { type: 'down', midi: 60, velocity: 100 / 127 });
});
