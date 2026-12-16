// One keyboard octave for the whole Modal page. The on-screen keys (the plugin
// key strip and the designer's note buttons), the octave arrows beside them,
// and Z and X on the computer keyboard all read and move this one value, so
// they always agree.

import { MAX_OCTAVE, MIN_OCTAVE, midiName } from './play-input.js';

export { MAX_OCTAVE, MIN_OCTAVE };

// The plugin key strip runs from C3 to C5 at octave 0.
export const STRIP_LOW = 48;
export const STRIP_HIGH = 72;
// The designer note buttons run from C4 to C5 at octave 0.
export const DESIGNER_LOW = 60; // C4
export const DESIGNER_HIGH = 72; // C5

export function clampOctave(value) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return 0;
  return Math.max(MIN_OCTAVE, Math.min(MAX_OCTAVE, n));
}

export function createOctaveState(initial = 0) {
  let octave = clampOctave(initial);
  const listeners = new Set();
  const api = {
    get octave() { return octave; },
    // Returns the octave after the change. Listeners hear only real changes.
    set(value) {
      const next = clampOctave(value);
      if (next === octave) return octave;
      octave = next;
      for (const fn of [...listeners]) fn(octave);
      return octave;
    },
    shift(delta) { return api.set(octave + delta); },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return api;
}

// The page-wide instance.
export const keyboardOctave = createOctaveState();

export function midiAt(baseMidi, octave = 0) {
  return baseMidi + clampOctave(octave) * 12;
}

// Sentence-case range label, for example "C3 to C5".
export function rangeLabel(lowMidi, highMidi, octave = 0) {
  return `${midiName(midiAt(lowMidi, octave))} to ${midiName(midiAt(highMidi, octave))}`;
}

// Designer note names, C4 through C5 shifted by the octave.
export function designerNotes(octave = 0) {
  const out = [];
  for (let midi = DESIGNER_LOW; midi <= DESIGNER_HIGH; midi++) out.push(midiName(midiAt(midi, octave)));
  return out;
}

export function canShiftDown(octave) { return clampOctave(octave) > MIN_OCTAVE; }
export function canShiftUp(octave) { return clampOctave(octave) < MAX_OCTAVE; }

const ARROW_DOWN = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ARROW_UP = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path d="M4 10l4-4 4 4" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function octaveControlsMarkup() {
  return '<div class="keys-octave" data-keys-octave role="group" aria-label="Keyboard octave">'
    + `<button type="button" class="keys-octave-btn" data-keys-octave-down aria-label="Move keyboard down one octave">${ARROW_DOWN}</button>`
    + '<output class="keys-range" data-keys-range aria-live="polite"></output>'
    + `<button type="button" class="keys-octave-btn" data-keys-octave-up aria-label="Move keyboard up one octave">${ARROW_UP}</button>`
    + '</div>';
}

// Wires one set of arrow buttons and its range label to the shared state.
// lowMidi and highMidi are the range at octave 0.
export function mountOctaveControls(container, lowMidi, highMidi, state = keyboardOctave) {
  if (!container) return null;
  const down = container.querySelector('[data-keys-octave-down]');
  const up = container.querySelector('[data-keys-octave-up]');
  const label = container.querySelector('[data-keys-range]');
  const paint = (octave) => {
    if (label) label.textContent = rangeLabel(lowMidi, highMidi, octave);
    if (down) down.disabled = !canShiftDown(octave);
    if (up) up.disabled = !canShiftUp(octave);
  };
  // If the pressed arrow becomes disabled at a limit, keep focus on its pair.
  const press = (delta, button, other) => {
    state.shift(delta);
    if (button?.disabled && other && !other.disabled) other.focus();
  };
  down?.addEventListener('click', () => press(-1, down, up));
  up?.addEventListener('click', () => press(1, up, down));
  state.subscribe(paint);
  paint(state.octave);
  return { paint };
}
