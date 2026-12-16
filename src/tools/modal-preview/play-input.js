// Computer keys and MIDI controllers play notes. Pure helpers are exported for
// tests; installKeys and connectMidi do the browser wiring.

// A piano row: A is C, W is C sharp, and so on up to ; for E an octave and a third up.
// At octave 0 that is C3 to E4.
export const KEY_SEMITONES = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7,
  KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16,
};
// C3: key A plays the lowest C of the on-screen key strip (C3 to C5 at octave 0).
export const BASE_MIDI = 48;
export const MIN_OCTAVE = -3;
export const MAX_OCTAVE = 3;
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToHz(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

export function midiName(midi) {
  return `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

export function noteForKey(code, octave = 0) {
  if (!Object.hasOwn(KEY_SEMITONES, code)) return null;
  const midi = BASE_MIDI + octave * 12 + KEY_SEMITONES[code];
  return midi >= 0 && midi <= 127 ? midi : null;
}

// True while the user is typing, so keys go to the field, not the instrument.
export function isTypingTarget(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = String(target.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = String(target.type || 'text').toLowerCase();
    return !['button', 'checkbox', 'radio', 'range', 'reset', 'submit', 'color', 'file', 'image'].includes(type);
  }
  return Boolean(target.isContentEditable);
}

// One MIDI message to a note event, or null. Note on with velocity 0 is a note off.
export function parseMidi(data) {
  if (!data || data.length < 3) return null;
  const kind = data[0] & 0xf0;
  const note = data[1] & 0x7f;
  const velocity = data[2] & 0x7f;
  if (kind === 0x90 && velocity > 0) return { type: 'down', midi: note, velocity: velocity / 127 };
  if (kind === 0x80 || (kind === 0x90 && velocity === 0)) return { type: 'up', midi: note };
  return null;
}

// octaveState, when given, is the shared keyboard octave (octave-state.js), so
// Z and X move the same value as the on-screen octave arrows.
export function installKeys(target, { onDown, onUp, onOctave, octaveState } = {}) {
  let local = 0;
  const current = () => (octaveState ? octaveState.octave : local);
  const shift = (delta) => {
    if (octaveState) return octaveState.shift(delta);
    local = Math.max(MIN_OCTAVE, Math.min(MAX_OCTAVE, local + delta));
    return local;
  };
  const held = new Map();
  const releaseAll = () => {
    for (const midi of held.values()) onUp?.(midi);
    held.clear();
  };
  target.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
    if (event.code === 'KeyZ' || event.code === 'KeyX') {
      if (event.repeat) return;
      const next = shift(event.code === 'KeyX' ? 1 : -1);
      onOctave?.(next);
      return;
    }
    const midi = noteForKey(event.code, current());
    if (midi == null) return;
    event.preventDefault();
    if (event.repeat || held.has(event.code)) return;
    held.set(event.code, midi);
    onDown?.(midi, 0.8);
  });
  target.addEventListener('keyup', (event) => {
    const midi = held.get(event.code);
    if (midi == null) return;
    held.delete(event.code);
    onUp?.(midi);
  });
  target.addEventListener('blur', releaseAll);
  return { releaseAll, get octave() { return current(); } };
}

export function midiSupported(nav = globalThis.navigator) {
  return typeof nav?.requestMIDIAccess === 'function';
}

// Asks for MIDI access (call this from a click), then listens on every input,
// including ones plugged in later. Resolves to the number of inputs.
export async function connectMidi({ onDown, onUp, onInputs } = {}, nav = globalThis.navigator) {
  if (!midiSupported(nav)) throw new Error('unsupported');
  const access = await nav.requestMIDIAccess({ sysex: false });
  const attach = () => {
    let count = 0;
    for (const input of access.inputs.values()) {
      count += 1;
      input.onmidimessage = (event) => {
        const note = parseMidi(event.data);
        if (note?.type === 'down') onDown?.(note.midi, note.velocity);
        else if (note?.type === 'up') onUp?.(note.midi);
      };
    }
    onInputs?.(count);
    return count;
  };
  access.onstatechange = () => attach();
  return attach();
}
