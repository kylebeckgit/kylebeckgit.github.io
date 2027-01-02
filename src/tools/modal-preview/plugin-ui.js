// The plugin panel around the two modal tools: the preset bar, undo and
// redo, A/B, Randomize, the key strip and drag knobs. It drives each tool
// through its own controls and its snapshotState/restoreState, so the sound
// engine, the exports and the links are untouched.
import { STARTERS } from './recipes.js';
import { keyboardOctave, midiAt, mountOctaveControls, rangeLabel, STRIP_HIGH, STRIP_LOW } from './octave-state.js';
import { createAB, copyAB, createHistory, deletePreset, dragRaw, keyVelocity, touchIntent, TOUCH_HOLD_MS, knobFraction, knobArc, morphSnapshots, presetList, readPresets, renamePreset, savePreset, snapToStep, stepIndex, switchAB } from './plugin-shell.js';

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
  const nameEdit = q('[data-plug-name-edit]');
  const status = q('[data-plug-status]');
  const undoButton = q('[data-plug-undo]');
  const redoButton = q('[data-plug-redo]');
  const renameButton = q('[data-plug-rename]');
  const deleteButton = q('[data-plug-delete]');
  const abButtons = [...app.querySelectorAll('[data-plug-ab]')];
  const abMorphWrap = q('[data-plug-ab-morph-wrap]');
  const abMorphInput = q('[data-plug-ab-morph]');
  const abMorphOut = q('[data-plug-ab-morph-out]');
  const factory = STARTERS.map((recipe) => recipe.name);
  const ctx = {};
  for (const [tool, entry] of Object.entries(tools)) {
    if (!entry?.api?.snapshotState) continue;
    ctx[tool] = { ...entry, history: createHistory(safeSnap(entry.api)), ab: createAB(), preset: -1, savedName: '', dirty: false, timer: 0, quiet: false };
    entry.root.addEventListener('input', () => schedule(tool));
    entry.root.addEventListener('change', () => schedule(tool));
    entry.root.addEventListener('click', (event) => { if (event.target.closest('button, [role="tab"], label')) schedule(tool); });
  }

  function safeSnap(api) {
    try { return api.snapshotState(); } catch { return null; }
  }
  function say(text) { if (status) status.textContent = text || ''; }
  function current() { return ctx[activeTool()]; }
  // A/B sides hold the sound and which saved preset it came from.
  const side = (c) => ({ snap: safeSnap(c.api), saved: c.savedName, dirty: c.dirty });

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
    if (snap && c.history.commit(snap) && c.savedName) c.dirty = true;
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
    const base = c.savedName || c.api.currentName?.() || 'Untitled';
    if (nameOut) nameOut.textContent = c.savedName && c.dirty ? base + ', edited' : base;
    if (undoButton) undoButton.disabled = !c.history.canUndo();
    if (redoButton) redoButton.disabled = !c.history.canRedo();
    for (const button of abButtons) button.setAttribute('aria-pressed', String(button.dataset.plugAb === c.ab.active));
    if (abMorphWrap) {
      const canMorph = activeTool() === 'designer' && Boolean(c.ab.a?.snap?.profile?.partials?.length && c.ab.b?.snap?.profile?.partials?.length);
      abMorphWrap.hidden = !canMorph;
    }
    if (renameButton) renameButton.hidden = !c.savedName;
    if (deleteButton) { deleteButton.hidden = !c.savedName; if (!c.savedName) resetDelete(); }
  }

  function undo() {
    const c = current();
    if (!c) return;
    if (c.timer) commit(activeTool());
    const snap = c.history.undo();
    if (!snap) { refresh(); return; }
    if (load(c, snap)) {
      if (c.savedName) c.dirty = true;
      say('Undone.');
    } else {
      c.history.redo();
      const back = c.history.present;
      if (back) load(c, back);
      say('That step could not be restored.');
    }
    refresh();
  }
  function redo() {
    const c = current();
    if (!c) return;
    const snap = c.history.redo();
    if (!snap) { refresh(); return; }
    if (load(c, snap)) {
      if (c.savedName) c.dirty = true;
      say('Redone.');
    } else {
      c.history.undo();
      const back = c.history.present;
      if (back) load(c, back);
      say('That step could not be restored.');
    }
    refresh();
  }
  undoButton?.addEventListener('click', undo);
  redoButton?.addEventListener('click', redo);
  // One Undo for the panel. The designer's own list is hidden here, so
  // Ctrl or Command Z goes to the bar, not to a second history.
  window.addEventListener('keydown', (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return;
    const t = event.target;
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.shiftKey) redo();
    else undo();
  }, true);

  for (const button of abButtons) {
    button.addEventListener('click', () => {
      const c = current();
      if (!c) return;
      if (c.timer) commit(activeTool());
      const result = switchAB(c.ab, side(c), button.dataset.plugAb);
      if (!result.load) {
        c.ab = result.ab;
        refresh();
        return;
      }
      if (!load(c, result.load.snap)) {
        say('That side could not be loaded.');
        refresh();
        return;
      }
      c.ab = result.ab;
      c.savedName = result.load.saved;
      c.dirty = result.load.dirty;
      if (abMorphInput) abMorphInput.value = button.dataset.plugAb === 'b' ? '100' : '0';
      if (abMorphOut) abMorphOut.textContent = button.dataset.plugAb === 'b' ? 'B' : 'A';
      settle(c);
      say(button.dataset.plugAb === 'a' ? 'Comparing: A.' : 'Comparing: B.');
      refresh();
    });
  }
  q('[data-plug-ab-copy]')?.addEventListener('click', () => {
    const c = current();
    if (!c) return;
    c.ab = copyAB(c.ab, side(c));
    say('A and B now hold the same sound.');
    refresh();
  });
  const applyMorph = (commitStep) => {
    const c = current();
    if (!c || activeTool() !== 'designer' || !abMorphInput) return;
    const snapA = c.ab.a?.snap;
    const snapB = c.ab.b?.snap;
    if (!snapA || !snapB) return;
    const pct = Number(abMorphInput.value);
    const t = Math.min(1, Math.max(0, pct / 100));
    const morphed = morphSnapshots(snapA, snapB, t);
    if (!morphed) return;
    if (abMorphOut) abMorphOut.textContent = pct <= 0 ? 'A' : pct >= 100 ? 'B' : `${pct}%`;
    load(c, morphed);
    if (commitStep) {
      commit(activeTool());
      say(pct <= 0 ? 'Morph at A.' : pct >= 100 ? 'Morph at B.' : `Morphed ${pct}% A to B.`);
    }
  };
  abMorphInput?.addEventListener('input', () => applyMorph(false));
  abMorphInput?.addEventListener('change', () => applyMorph(true));

  function stepPreset(direction) {
    const tool = activeTool();
    const c = ctx[tool];
    const list = presetList(factory, readPresets(storage), tool);
    const index = stepIndex(c.preset, direction, list.length);
    if (index < 0) return;
    const preset = list[index];
    if (c.timer) commit(tool);
    const before = safeSnap(c.api);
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
    if (!ok) {
      if (before) load(c, before);
      say('That preset could not be loaded.');
      refresh();
      return;
    }
    c.preset = index;
    const snap = safeSnap(c.api);
    if (snap) c.history.commit(snap);
    c.savedName = preset.kind === 'saved' ? preset.name : '';
    c.dirty = false;
    say((index + 1) + ' of ' + list.length + (preset.kind === 'saved' ? ', saved' : ', starter'));
    refresh();
  }
  q('[data-plug-prev]')?.addEventListener('click', () => stepPreset(-1));
  q('[data-plug-next]')?.addEventListener('click', () => stepPreset(1));

  q('[data-plug-save]')?.addEventListener('click', () => {
    const tool = activeTool();
    const c = ctx[tool];
    if (!storage) { say('This browser does not allow saving.'); return; }
    const name = savePreset(storage, { tool, name: c.savedName || c.api.currentName?.(), state: safeSnap(c.api) });
    c.savedName = name;
    c.dirty = false;
    const list = presetList(factory, readPresets(storage), tool);
    c.preset = list.findIndex((p) => p.kind === 'saved' && p.name === name);
    say('Saved ' + name + ' in this browser.');
    refresh();
  });

  // Rename in place: the name turns into a text field. Enter keeps it, Escape
  // or leaving the field cancels. Delete asks once more on the same button.
  function stopRename(restoreFocus) {
    if (!nameEdit || nameEdit.hidden) return;
    nameEdit.hidden = true;
    if (nameOut) nameOut.hidden = false;
    if (restoreFocus) renameButton?.focus();
  }
  renameButton?.addEventListener('click', () => {
    const c = current();
    if (!c.savedName || !nameEdit) return;
    resetDelete();
    nameEdit.value = c.savedName;
    nameEdit.hidden = false;
    if (nameOut) nameOut.hidden = true;
    nameEdit.focus();
    nameEdit.select();
  });
  nameEdit?.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); stopRename(true); return; }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const tool = activeTool();
    const c = ctx[tool];
    const result = renamePreset(storage, { tool, from: c.savedName, to: nameEdit.value });
    if (!result.ok) {
      say(result.reason === 'taken' ? 'Another saved sound already has that name.' : result.reason === 'empty' ? 'A name cannot be empty.' : 'That saved sound is gone.');
      return;
    }
    c.savedName = result.name;
    stopRename(true);
    say('Renamed to ' + result.name + '.');
    refresh();
  });
  nameEdit?.addEventListener('blur', () => stopRename(false));
  let deleteTimer = 0;
  function resetDelete() {
    clearTimeout(deleteTimer);
    deleteTimer = 0;
    if (deleteButton && deleteButton.dataset.armed) {
      delete deleteButton.dataset.armed;
      deleteButton.textContent = 'Delete';
    }
  }
  deleteButton?.addEventListener('click', () => {
    const tool = activeTool();
    const c = ctx[tool];
    if (!c.savedName) return;
    if (!deleteButton.dataset.armed) {
      deleteButton.dataset.armed = '1';
      deleteButton.textContent = 'Confirm delete';
      say('Press again to delete ' + c.savedName + '. This only removes it from this browser.');
      deleteTimer = setTimeout(resetDelete, 4000);
      return;
    }
    const name = c.savedName;
    resetDelete();
    deletePreset(storage, { tool, name });
    c.savedName = '';
    c.dirty = false;
    c.preset = -1;
    say('Deleted ' + name + '. The sound on screen is unchanged.');
    refresh();
    q('[data-plug-save]')?.focus();
  });

  const helpButton = q('[data-plug-help]');
  helpButton?.addEventListener('click', () => {
    const on = app.classList.toggle('show-help');
    helpButton.setAttribute('aria-pressed', String(on));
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
  app.addEventListener('toolchange', () => { say(''); stopRename(false); resetDelete(); refresh(); });

  // Long notes under the badge (partials left out, darker label) are clamped
  // to two lines so they do not push the column into a scroll. The words are
  // the same; a More button shows all of it.
  for (const note of app.querySelectorAll('[data-gen-cutoff-note], [data-gen-darker], [data-gen-export-hint]')) {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'link-btn note-toggle';
    toggle.textContent = 'More';
    toggle.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    note.after(toggle);
    const fit = () => {
      if (note.hidden || !note.textContent) { toggle.hidden = true; return; }
      const open = note.classList.contains('is-open');
      if (open) { toggle.hidden = false; return; }
      toggle.hidden = !(note.scrollHeight > note.clientHeight + 1);
    };
    toggle.addEventListener('click', () => {
      const open = note.classList.toggle('is-open');
      toggle.textContent = open ? 'Less' : 'More';
      toggle.setAttribute('aria-expanded', String(open));
      fit();
    });
    new MutationObserver(() => { note.classList.remove('is-open'); toggle.textContent = 'More'; toggle.setAttribute('aria-expanded', 'false'); requestAnimationFrame(fit); })
      .observe(note, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    if (typeof ResizeObserver === 'function') new ResizeObserver(fit).observe(note);
  }

  // Key strip: two octaves from C3, played through the same note router as
  // the computer keys and MIDI.
  const strip = q('[data-plug-keys]');
  const keyFor = new Map();
  let paintStrip = () => {};
  if (strip) {
    const parts = [];
    for (let base = KEY_LOW; base <= KEY_HIGH; base++) {
      const pc = base % 12;
      parts.push('<button type="button" class="pkey ' + (BLACK.has(pc) ? 'is-black' : 'is-white') + '" data-base-midi="' + base + '"></button>');
    }
    strip.innerHTML = parts.join('');
    const stripKeys = [...strip.querySelectorAll('[data-base-midi]')];
    // The strip follows the shared keyboard octave: each key keeps its place
    // and its color, and its note, label and marker move by whole octaves.
    paintStrip = (octave) => {
      // The highlight belongs to the sounding MIDI. After the labels move,
      // release clears the key that still plays that note.
      const heldMidis = new Set();
      for (const el of stripKeys) {
        if (!el.classList.contains('is-down')) continue;
        const midi = Number(el.dataset.midiKey);
        if (Number.isFinite(midi)) heldMidis.add(midi);
      }
      keyFor.clear();
      for (const el of stripKeys) {
        const midi = midiAt(Number(el.dataset.baseMidi), octave);
        const label = NAMES[midi % 12] + ' ' + (Math.floor(midi / 12) - 1);
        el.dataset.midiKey = String(midi);
        el.setAttribute('aria-label', label);
        el.classList.toggle('is-down', heldMidis.has(midi));
        keyFor.set(midi, el);
      }
      const phone = window.matchMedia('(max-width: 720px)').matches;
      const high = phone ? STRIP_LOW + 12 : STRIP_HIGH;
      for (const el of stripKeys) {
        el.hidden = phone && Number(el.dataset.baseMidi) > high;
      }
      strip.setAttribute('aria-label', 'Keyboard, ' + rangeLabel(STRIP_LOW, high, octave));
      const range = app.querySelector('[data-plug-foot] [data-keys-range]');
      if (range && phone) range.textContent = rangeLabel(STRIP_LOW, high, octave);
    };
    paintStrip(keyboardOctave.octave);
    window.matchMedia('(max-width: 720px)').addEventListener('change', () => paintStrip(keyboardOctave.octave));
    const octaveBox = app.querySelector('[data-plug-foot] [data-keys-octave]');
    if (octaveBox) mountOctaveControls(octaveBox, STRIP_LOW, STRIP_HIGH);
    paintStrip(keyboardOctave.octave);
    let held = null;
    let heldKey = null;
    let tapOff = 0;
    const release = () => {
      clearTimeout(tapOff);
      tapOff = 0;
      if (held == null) return;
      noteUp?.(held);
      mark(held, false);
      // The octave may have moved while the key was held.
      heldKey?.classList.remove('is-down');
      held = null;
      heldKey = null;
    };
    // Where on the key the pointer landed sets the velocity: soft at the top.
    const velocityAt = (key, clientY) => {
      const r = key.getBoundingClientRect();
      return keyVelocity(r.height > 0 ? (clientY - r.top) / r.height : 1);
    };
    const press = (key, velocity) => {
      release();
      held = Number(key.dataset.midiKey);
      heldKey = key;
      noteDown?.(held, velocity);
      mark(held, true);
    };
    // A touch waits briefly: if the finger travels it is a swipe to scroll the
    // strip and no note sounds. A quick tap sounds on lift, a hold sounds
    // after the delay.
    let pending = null;
    const clearPending = () => { if (pending) { clearTimeout(pending.timer); pending = null; } };
    strip.addEventListener('pointerdown', (event) => {
      const key = event.target.closest('[data-midi-key]');
      if (!key || event.button > 0) return;
      // Capture so a finger that slides off the strip still delivers pointerup.
      // Without that, the note stays held and a pending tap can start later
      // and never stop. Touch is not preventDefault'd, so the strip can still
      // scroll sideways. The window listeners cover a capture that does not stick.
      if (event.pointerType !== 'touch') event.preventDefault();
      try { strip.setPointerCapture(event.pointerId); } catch { /* watched on window */ }
      const velocity = velocityAt(key, event.clientY);
      if (event.pointerType === 'touch') {
        clearPending();
        pending = { id: event.pointerId, key, velocity, x: event.clientX, y: event.clientY, timer: setTimeout(() => { const p = pending; pending = null; if (p) press(p.key, p.velocity); }, TOUCH_HOLD_MS) };
      } else {
        press(key, velocity);
      }
      const id = event.pointerId;
      const move = (ev) => {
        if (ev.pointerId !== id) return;
        if (pending && pending.id === id && touchIntent(ev.clientX - pending.x, ev.clientY - pending.y) === 'pan') clearPending();
      };
      const finish = (ev) => {
        if (ev.pointerId !== id) return;
        window.removeEventListener('pointermove', move, true);
        window.removeEventListener('pointerup', finish, true);
        window.removeEventListener('pointercancel', finish, true);
        if (ev.type === 'pointercancel') { clearPending(); release(); return; }
        if (pending && pending.id === id) {
          const p = pending;
          clearPending();
          press(p.key, p.velocity);
          // A later key must cancel this tail, or it releases whatever is held.
          tapOff = setTimeout(release, 180);
          return;
        }
        release();
      };
      window.addEventListener('pointermove', move, true);
      window.addEventListener('pointerup', finish, true);
      window.addEventListener('pointercancel', finish, true);
    });
    strip.addEventListener('contextmenu', (event) => event.preventDefault());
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
  // The designer keeps a selected pitch. Its own note buttons are hidden on
  // this panel, so the strip shows that pitch with a small marker.
  const pitchKeys = app.querySelector('[data-tool="designer"] [data-keys]');
  if (pitchKeys && strip) {
    const noteMidi = (name) => {
      const m = /^([A-G])(#?)(-?\d)$/.exec(name || '');
      if (!m) return null;
      return ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 })[m[1]] + (m[2] ? 1 : 0) + (Number(m[3]) + 1) * 12;
    };
    const sync = () => {
      const on = pitchKeys.querySelector('[data-note][aria-pressed="true"]')?.dataset.note;
      const midi = noteMidi(on);
      for (const el of keyFor.values()) el.classList.toggle('is-pitch', Number(el.dataset.midiKey) === midi);
    };
    new MutationObserver(sync).observe(pitchKeys, { attributes: true, subtree: true, attributeFilter: ['aria-pressed', 'data-note'] });
    keyboardOctave.subscribe((octave) => { paintStrip(octave); sync(); });
    sync();
  }
  function mark(midi, on) {
    keyFor.get(midi)?.classList.toggle('is-down', on);
  }

  for (const input of app.querySelectorAll('[data-dial]')) dialFor(input);
  for (const lock of app.querySelectorAll('.knob > .lock')) lock.parentElement.classList.add('has-dial');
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
    // 270 degree sweep starting at the lower left. The red arc runs from the
    // knob's rest point to its value: the left end of a one-way knob, the
    // center of a two-way knob. At rest nothing is drawn.
    const span = knobArc(input.value, range);
    arc.style.strokeDasharray = span.len.toFixed(2) + ' 100';
    arc.style.strokeDashoffset = (-span.start).toFixed(2);
    arc.style.visibility = span.len > 0.05 ? 'visible' : 'hidden';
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
