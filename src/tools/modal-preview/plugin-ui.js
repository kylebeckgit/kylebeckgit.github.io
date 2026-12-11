// The plugin panel around the two modal tools: the preset bar, undo and
// redo, A/B, Randomize, the key strip and drag knobs. It drives each tool
// through its own controls and its snapshotState/restoreState, so the sound
// engine, the exports and the links are untouched.
import { STARTERS } from './recipes.js';
import { createAB, copyAB, createHistory, dragRaw, knobFraction, presetList, readPresets, savePreset, snapToStep, stepIndex, switchAB } from './plugin-shell.js';

const KEY_LOW = 48; // C3
const KEY_HIGH = 72; // C5
const NAMES = ['C', 'C sharp', 'D', 'D sharp', 'E', 'F', 'F sharp', 'G', 'G sharp', 'A', 'A sharp', 'B'];
const BLACK = new Set([1, 3, 6, 8, 10]);
const COMMIT_MS = 350;

function storageOrNull() {
  try { return window.localStorage; } catch { return null; }
}

export function mountPluginShell(app, { tools, activeTool, noteDown, noteUp }) {
  if (!app || typeof document === 'undefined') return null;
  const storage = storageOrNull();
  const q = (sel) => app.querySelector(sel);
  const nameOut = q('[data-plug-name]');
  const status = q('[data-plug-status]');
  const undoButton = q('[data-plug-undo]');
  const redoButton = q('[data-plug-redo]');
  const abButtons = [...app.querySelectorAll('[data-plug-ab]')];
  const factory = STARTERS.map((recipe) => recipe.name);
  const ctx = {};
  for (const [tool, entry] of Object.entries(tools)) {
    if (!entry?.api?.snapshotState) continue;
    ctx[tool] = { ...entry, history: createHistory(safeSnap(entry.api)), ab: createAB(), preset: -1, presetName: '', timer: 0, quiet: false };
    entry.root.addEventListener('input', () => schedule(tool));
    entry.root.addEventListener('change', () => schedule(tool));
    entry.root.addEventListener('click', (event) => { if (event.target.closest('button, [role="tab"], label')) schedule(tool); });
  }

  function safeSnap(api) {
    try { return api.snapshotState(); } catch { return null; }
  }
  function say(text) { if (status) status.textContent = text || ''; }
  function current() { return ctx[activeTool()]; }

  function schedule(tool) {
    const c = ctx[tool];
    if (!c || c.quiet) return;
    clearTimeout(c.timer);
    c.timer = setTimeout(() => commit(tool), COMMIT_MS);
  }
  function commit(tool) {
    const c = ctx[tool];
    if (!c) return;
    c.timer = 0;
    const snap = safeSnap(c.api);
    if (snap && c.history.commit(snap)) c.presetName = '';
    refresh();
  }
  function load(c, snap) {
    if (!snap) return false;
    clearTimeout(c.timer);
    c.quiet = true;
    let ok = false;
    try { ok = c.api.restoreState(snap) !== false; } catch { ok = false; }
    c.quiet = false;
    clearTimeout(c.timer);
    c.timer = 0;
    return ok;
  }
  // After a load, the present is what the tool now reports, so a rounding
  // difference cannot look like a new edit and clear redo.
  function settle(c) {
    const snap = safeSnap(c.api);
    if (snap) c.history.settle(snap);
  }

  function refresh() {
    const c = current();
    if (!c) return;
    const name = c.presetName || c.api.currentName?.() || 'Untitled';
    if (nameOut) nameOut.textContent = name;
    if (undoButton) undoButton.disabled = !c.history.canUndo();
    if (redoButton) redoButton.disabled = !c.history.canRedo();
    for (const button of abButtons) button.setAttribute('aria-pressed', String(button.dataset.plugAb === c.ab.active));
  }

  q('[data-plug-undo]')?.addEventListener('click', () => {
    const c = current();
    if (c.timer) commit(activeTool());
    const snap = c.history.undo();
    if (snap) { load(c, snap); say('Undone.'); }
    refresh();
  });
  q('[data-plug-redo]')?.addEventListener('click', () => {
    const c = current();
    const snap = c.history.redo();
    if (snap) { load(c, snap); say('Redone.'); }
    refresh();
  });
  for (const button of abButtons) {
    button.addEventListener('click', () => {
      const c = current();
      if (c.timer) commit(activeTool());
      const result = switchAB(c.ab, safeSnap(c.api), button.dataset.plugAb);
      c.ab = result.ab;
      if (result.load) {
        load(c, result.load);
        settle(c);
        say(button.dataset.plugAb === 'a' ? 'Comparing: A.' : 'Comparing: B.');
      }
      refresh();
    });
  }
  q('[data-plug-ab-copy]')?.addEventListener('click', () => {
    const c = current();
    c.ab = copyAB(c.ab, safeSnap(c.api));
    say('A and B now hold the same sound.');
  });

  function stepPreset(direction) {
    const tool = activeTool();
    const c = ctx[tool];
    const list = presetList(factory, readPresets(storage), tool);
    const index = stepIndex(c.preset, direction, list.length);
    if (index < 0) return;
    const preset = list[index];
    if (c.timer) commit(tool);
    c.quiet = true;
    let ok = false;
    try {
      if (preset.kind === 'factory') {
        if (tool === 'generator') {
          const button = c.root.querySelector('[data-starter="' + preset.index + '"]');
          if (button) { button.click(); ok = true; }
        } else ok = c.api.loadStarter?.(preset.index) !== false;
      } else {
        ok = c.api.restoreState(preset.state) !== false;
      }
    } catch { ok = false; }
    c.quiet = false;
    clearTimeout(c.timer);
    c.timer = 0;
    if (!ok) { say('That preset could not be loaded.'); return; }
    c.preset = index;
    const snap = safeSnap(c.api);
    if (snap) c.history.commit(snap);
    c.presetName = preset.kind === 'saved' ? preset.name : '';
    say((index + 1) + ' of ' + list.length + (preset.kind === 'saved' ? ', saved' : ', starter'));
    refresh();
  }
  q('[data-plug-prev]')?.addEventListener('click', () => stepPreset(-1));
  q('[data-plug-next]')?.addEventListener('click', () => stepPreset(1));

  q('[data-plug-save]')?.addEventListener('click', () => {
    const tool = activeTool();
    const c = ctx[tool];
    if (!storage) { say('This browser does not allow saving.'); return; }
    const name = savePreset(storage, { tool, name: nameOut?.textContent || c.api.currentName?.(), state: safeSnap(c.api) });
    c.presetName = name;
    const list = presetList(factory, readPresets(storage), tool);
    c.preset = list.findIndex((p) => p.kind === 'saved' && p.name === name);
    say('Saved ' + name + ' in this browser.');
    refresh();
  });
  q('[data-plug-copy]')?.addEventListener('click', () => {
    const c = current();
    c.root.querySelector(activeTool() === 'generator' ? '[data-gen-share]' : '[data-share]')?.click();
    say('');
  });
  q('[data-plug-random]')?.addEventListener('click', () => {
    const c = current();
    c.root.querySelector(activeTool() === 'generator' ? '[data-gen-roll]' : '[data-roll]')?.click();
  });
  app.addEventListener('toolchange', () => { say(''); refresh(); });

  // Key strip: two octaves from C3, played through the same note router as
  // the computer keys and MIDI.
  const strip = q('[data-plug-keys]');
  const keyFor = new Map();
  if (strip) {
    const parts = [];
    for (let midi = KEY_LOW; midi <= KEY_HIGH; midi++) {
      const pc = midi % 12;
      const label = NAMES[pc] + ' ' + (Math.floor(midi / 12) - 1);
      parts.push('<button type="button" class="pkey ' + (BLACK.has(pc) ? 'is-black' : 'is-white') + '" data-midi-key="' + midi + '" aria-label="' + label + '"></button>');
    }
    strip.innerHTML = parts.join('');
    for (const el of strip.querySelectorAll('[data-midi-key]')) keyFor.set(Number(el.dataset.midiKey), el);
    let held = null;
    const release = () => {
      if (held == null) return;
      noteUp?.(held);
      mark(held, false);
      held = null;
    };
    strip.addEventListener('pointerdown', (event) => {
      const key = event.target.closest('[data-midi-key]');
      if (!key) return;
      event.preventDefault();
      release();
      held = Number(key.dataset.midiKey);
      try { strip.setPointerCapture?.(event.pointerId); } catch { /* no pointer */ }
      noteDown?.(held, 0.8);
      mark(held, true);
    });
    strip.addEventListener('pointerup', release);
    strip.addEventListener('pointercancel', release);
    strip.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const key = event.target.closest('[data-midi-key]');
      if (!key || event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      const midi = Number(key.dataset.midiKey);
      noteDown?.(midi, 0.8);
      mark(midi, true);
      key.addEventListener('keyup', () => { noteUp?.(midi); mark(midi, false); }, { once: true });
    });
    // On phones, start the strip near middle C.
    requestAnimationFrame(() => { const c4 = keyFor.get(60); if (c4 && strip.scrollWidth > strip.clientWidth) strip.scrollLeft = c4.offsetLeft - 8; });
  }
  function mark(midi, on) {
    keyFor.get(midi)?.classList.toggle('is-down', on);
  }

  for (const input of app.querySelectorAll('[data-dial]')) dialFor(input);
  refresh();
  return { refresh, mark };
}

// A rotary knob drawn over a range input. The input stays the real control:
// it keeps its label, takes focus and moves with the arrow keys. Dragging the
// knob up or down moves it, shift-drag is finer, double-click resets it.
export function dialFor(input) {
  if (!input || input.type !== 'range' || input.dataset.dialReady) return null;
  input.dataset.dialReady = '1';
  const range = { min: Number(input.min || 0), max: Number(input.max || 100), step: input.step || '1' };
  const dial = document.createElement('span');
  dial.className = 'dial';
  dial.setAttribute('aria-hidden', 'true');
  dial.innerHTML = '<svg viewBox="0 0 48 48"><circle class="dial-track" cx="24" cy="24" r="18" pathLength="100"></circle><circle class="dial-arc" cx="24" cy="24" r="18" pathLength="100"></circle><line class="dial-tick" x1="24" y1="24" x2="24" y2="9"></line></svg>';
  input.classList.add('dial-input');
  input.before(dial);
  input.closest('.knob')?.classList.add('has-dial');
  input.title = 'Drag up or down. Shift for fine steps. Double-click to reset.';
  const arc = dial.querySelector('.dial-arc');
  const tick = dial.querySelector('.dial-tick');
  let shown = null;
  const paint = () => {
    if (input.value === shown) return;
    shown = input.value;
    const f = knobFraction(input.value, range);
    // 270 degree sweep starting at the lower left.
    arc.style.strokeDasharray = (f * 75).toFixed(2) + ' 100';
    tick.style.transform = 'rotate(' + (-135 + f * 270).toFixed(1) + 'deg)';
  };
  const set = (value, type = 'input') => {
    const text = String(value);
    if (text === input.value && type === 'input') return;
    input.value = text;
    input.dispatchEvent(new Event(type, { bubbles: true }));
    paint();
  };
  let raw = 0;
  let lastY = 0;
  let pointer = null;
  let lastDown = 0;
  const reset = () => {
    set(input.defaultValue);
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  dial.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    // Two taps close together reset, on touch screens too, where dblclick
    // does not always fire.
    const now = performance.now();
    if (now - lastDown < 350) {
      lastDown = 0;
      reset();
      return;
    }
    lastDown = now;
    pointer = event.pointerId;
    raw = Number(input.value);
    lastY = event.clientY;
    input.focus({ preventScroll: true });
    try { dial.setPointerCapture(event.pointerId); } catch { /* no pointer */ }
    // ui.js eases knob moves unless the slider reports a pointer down.
    try { input.dispatchEvent(new PointerEvent('pointerdown')); } catch { /* old browser */ }
    dial.classList.add('is-dragging');
  });
  dial.addEventListener('pointermove', (event) => {
    if (event.pointerId !== pointer) return;
    const dy = lastY - event.clientY;
    lastY = event.clientY;
    raw = dragRaw(raw, dy, range, event.shiftKey);
    set(snapToStep(raw, range));
  });
  const end = (event) => {
    if (event.pointerId !== pointer) return;
    pointer = null;
    dial.classList.remove('is-dragging');
    try { input.dispatchEvent(new PointerEvent('pointerup')); } catch { /* old browser */ }
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  dial.addEventListener('pointerup', end);
  dial.addEventListener('pointercancel', end);
  dial.addEventListener('dblclick', (event) => {
    event.preventDefault();
    if (input.value !== input.defaultValue) reset();
  });
  input.addEventListener('input', paint);
  // Some loads set the value without an event, so the knob checks each frame.
  const loop = () => { paint(); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  return dial;
}
