import test from 'node:test';
import assert from 'node:assert/strict';
import { noteForKey, isTypingTarget, parseMidi, midiName, midiToHz, installKeys, connectMidi, midiSupported } from './play-input.js';

test('the piano row maps from C3, the low C of the key strip', () => {
  assert.equal(noteForKey('KeyA'), 48);
  assert.equal(noteForKey('KeyW'), 49);
  assert.equal(noteForKey('KeyH'), 57);
  assert.equal(noteForKey('Semicolon'), 64);
  assert.equal(noteForKey('KeyA', -1), 36);
  assert.equal(noteForKey('KeyQ'), null);
  assert.equal(midiName(69), 'A4');
  assert.equal(midiName(61), 'C#4');
  assert.equal(Math.round(midiToHz(69)), 440);
});

test('typing in fields is not playing', () => {
  assert.equal(isTypingTarget({ tagName: 'INPUT', type: 'text' }), true);
  assert.equal(isTypingTarget({ tagName: 'INPUT', type: 'number' }), true);
  assert.equal(isTypingTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTypingTarget({ tagName: 'INPUT', type: 'range' }), false);
  assert.equal(isTypingTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isTypingTarget({ tagName: 'BUTTON' }), false);
});

test('MIDI note on, note off, and note on at velocity 0', () => {
  assert.deepEqual(parseMidi([0x90, 60, 127]), { type: 'down', midi: 60, velocity: 1 });
  assert.deepEqual(parseMidi([0x93, 64, 0]), { type: 'up', midi: 64 });
  assert.deepEqual(parseMidi([0x80, 64, 40]), { type: 'up', midi: 64 });
  assert.equal(parseMidi([0xb0, 1, 64]), null);
  assert.equal(parseMidi([0x90]), null);
});

function fakeTarget() {
  const h = {};
  return { addEventListener: (t, f) => { h[t] = f; }, fire: (t, e) => h[t]({ preventDefault() {}, target: { tagName: 'BODY' }, ...e }) };
}

test('keys strike once per press, ignore repeats, modifiers and fields, and shift octave', () => {
  const t = fakeTarget();
  const log = [];
  installKeys(t, { onDown: (m) => log.push('d' + m), onUp: (m) => log.push('u' + m) });
  t.fire('keydown', { code: 'KeyA' });
  t.fire('keydown', { code: 'KeyA', repeat: true });
  t.fire('keyup', { code: 'KeyA' });
  t.fire('keydown', { code: 'KeyA', metaKey: true });
  t.fire('keydown', { code: 'KeyA', target: { tagName: 'TEXTAREA' } });
  t.fire('keydown', { code: 'KeyX' });
  t.fire('keydown', { code: 'KeyH' });
  t.fire('blur', {});
  assert.deepEqual(log, ['d48', 'u48', 'd69', 'u69']);
});

test('MIDI is feature-detected and listens on every input', async () => {
  assert.equal(midiSupported({}), false);
  await assert.rejects(connectMidi({}, {}));
  const input = {};
  const access = { inputs: new Map([['1', input]]) };
  const log = [];
  const n = await connectMidi({ onDown: (m, v) => log.push(['d', m, v]), onUp: (m) => log.push(['u', m]) }, { requestMIDIAccess: async () => access });
  assert.equal(n, 1);
  input.onmidimessage({ data: [0x90, 69, 127] });
  input.onmidimessage({ data: [0x80, 69, 0] });
  assert.deepEqual(log, [['d', 69, 1], ['u', 69]]);
});
