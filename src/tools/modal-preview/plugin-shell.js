// Plugin habits for the modal tools: undo and redo, an A/B compare, preset
// stepping, saved presets and knob math. Pure functions with no DOM, so the
// tests can run them. A state is whatever a tool's snapshotState() returns;
// it is only stored and handed back, never read here.

export const HISTORY_LIMIT = 50;
export const PRESET_KEY = 'kb-modal-plugin-presets-v1';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Undo history around a present state. commit() records a change, undo() and
// redo() return the state to load, or null when there is nothing to do.
export function createHistory(present = null, limit = HISTORY_LIMIT) {
  const past = [];
  const future = [];
  return {
    get present() { return present; },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    // Replaces the present without a history entry, for loads the user did not
    // make by hand, such as restoring an undo step or the other A/B side.
    // If that state is already the top of the past or the redo stack, drop
    // the copy. Otherwise the next Undo or Redo loads the same sound and
    // spends a real step.
    settle(state) {
      present = state;
      while (past.length && same(past[past.length - 1], present)) past.pop();
      while (future.length && same(future[future.length - 1], present)) future.pop();
    },
    commit(state) {
      if (present != null && same(state, present)) return false;
      if (present != null) past.push(present);
      if (past.length > limit) past.shift();
      future.length = 0;
      present = state;
      return true;
    },
    undo() {
      if (!past.length) return null;
      future.push(present);
      present = past.pop();
      return present;
    },
    redo() {
      if (!future.length) return null;
      past.push(present);
      present = future.pop();
      return present;
    },
  };
}

// A/B compare. Each side holds one state. Switching saves the current state
// into the side being left and returns the state of the other side. The first
// switch copies the current sound into the empty side, so B starts as A.
export function createAB() {
  return { active: 'a', a: null, b: null };
}

export function switchAB(ab, current, target) {
  const to = target === 'a' || target === 'b' ? target : (ab.active === 'a' ? 'b' : 'a');
  if (to === ab.active) return { ab: { ...ab, [ab.active]: current }, load: null };
  const next = { ...ab, [ab.active]: current, active: to };
  if (next[to] == null) next[to] = current;
  return { ab: next, load: next[to] };
}

export function copyAB(ab, current) {
  const other = ab.active === 'a' ? 'b' : 'a';
  return { ...ab, [ab.active]: current, [other]: current };
}

const DENSITY_STEPS = [8, 16, 32, 64, 128, 256];
const INT_KNOBS = new Set(['tune', 'detune', 'modal-decay', 'decay-kf', 'absorb', 'disperse', 'normalize']);
const FLOAT_KNOBS = new Set(['position', 'velocity', 'hardness']);

function nearestDensity(value) {
  let best = DENSITY_STEPS[0];
  let bestDiff = Infinity;
  for (const step of DENSITY_STEPS) {
    const d = Math.abs(step - value);
    if (d < bestDiff) { best = step; bestDiff = d; }
  }
  return best;
}

// Smoothly interpolates two Designer snapshots (partials + knobs) at t in [0, 1].
// Ratios and decays interpolate geometrically so pitch and ring time glide musically.
export function morphSnapshots(snapA, snapB, amount) {
  if (!snapA?.profile?.partials?.length || !snapB?.profile?.partials?.length) return null;
  const t = Math.min(1, Math.max(0, Number.isFinite(amount) ? amount : 0));
  if (t <= 0) return snapA;
  if (t >= 1) return snapB;

  const listA = [...snapA.profile.partials].sort((x, y) => x.ratio - y.ratio);
  const listB = [...snapB.profile.partials].sort((x, y) => x.ratio - y.ratio);
  const count = Math.max(listA.length, listB.length);
  const partials = [];
  for (let i = 0; i < count; i += 1) {
    const a = listA[i];
    const b = listB[i];
    const rA = Math.max(0.05, a ? a.ratio : b.ratio);
    const rB = Math.max(0.05, b ? b.ratio : a.ratio);
    const gA = a ? a.gainDb : -90;
    const gB = b ? b.gainDb : -90;
    const dA = Math.max(0.005, a ? a.decay : b.decay);
    const dB = Math.max(0.005, b ? b.decay : a.decay);
    partials.push({
      ratio: Number((rA ** (1 - t) * rB ** t).toFixed(5)),
      gainDb: Number((gA + (gB - gA) * t).toFixed(2)),
      decay: Number((dA ** (1 - t) * dB ** t).toFixed(4)),
    });
  }

  const knobsA = snapA.knobs || {};
  const knobsB = snapB.knobs || {};
  const knobs = {};
  const keys = new Set([...Object.keys(knobsA), ...Object.keys(knobsB)]);
  for (const key of keys) {
    const va = knobsA[key];
    const vb = knobsB[key];
    if (va === undefined) { knobs[key] = vb; continue; }
    if (vb === undefined) { knobs[key] = va; continue; }
    const na = Number(va);
    const nb = Number(vb);
    if (key === 'density' && Number.isFinite(na) && Number.isFinite(nb)) {
      knobs[key] = String(nearestDensity(na + (nb - na) * t));
    } else if (INT_KNOBS.has(key) && Number.isFinite(na) && Number.isFinite(nb)) {
      knobs[key] = String(Math.round(na + (nb - na) * t));
    } else if (FLOAT_KNOBS.has(key) && Number.isFinite(na) && Number.isFinite(nb)) {
      knobs[key] = (na + (nb - na) * t).toFixed(2);
    } else {
      knobs[key] = t < 0.5 ? va : vb;
    }
  }

  const nameA = snapA.profile.name || 'A';
  const nameB = snapB.profile.name || 'B';
  const name = nameA === nameB ? nameA : `${nameA} × ${nameB}`;
  const baseProfile = t < 0.5 ? snapA.profile : snapB.profile;
  return {
    profile: {
      ...baseProfile,
      name,
      partials,
      objectId: '',
    },
    knobs,
  };
}

// Preset stepping wraps at both ends. -1 means no preset is loaded yet, so
// next goes to the first and previous goes to the last.
export function stepIndex(index, direction, length) {
  if (!(length > 0)) return -1;
  if (!Number.isInteger(index) || index < 0 || index >= length) return direction < 0 ? length - 1 : 0;
  return ((index + (direction < 0 ? -1 : 1)) % length + length) % length;
}

export function presetList(factoryNames, saved, tool) {
  const factory = factoryNames.map((name, index) => ({ kind: 'factory', name, index }));
  const mine = (saved || []).filter((preset) => preset.tool === tool).map((preset) => ({ kind: 'saved', name: preset.name, state: preset.state }));
  return [...factory, ...mine];
}

export function readPresets(storage) {
  try {
    const list = JSON.parse(storage?.getItem(PRESET_KEY) || '[]');
    return Array.isArray(list) ? list.filter((p) => p && typeof p.name === 'string' && (p.tool === 'generator' || p.tool === 'designer')) : [];
  } catch {
    return [];
  }
}

// Saves under the name, replacing a saved preset of the same name and tool.
export function savePreset(storage, { tool, name, state, now = Date.now() }) {
  const clean = String(name || '').trim().slice(0, 80) || 'Untitled';
  const list = readPresets(storage).filter((p) => !(p.tool === tool && p.name === clean));
  list.push({ tool, name: clean, state, saved: now });
  storage?.setItem(PRESET_KEY, JSON.stringify(list.slice(-100)));
  return clean;
}

// Knob math. A drag of one panel height (150 px) sweeps the whole range, and
// shift makes it ten times finer. The raw value is kept unrounded so a fine
// drag does not stall between steps.
export const DRAG_PIXELS = 150;
export const FINE = 10;

export function dragRaw(raw, dy, { min, max }, fine = false) {
  const span = Number(max) - Number(min);
  const next = raw + (dy * span) / (DRAG_PIXELS * (fine ? FINE : 1));
  return Math.min(Number(max), Math.max(Number(min), next));
}

export function snapToStep(raw, { min, max, step }) {
  const lo = Number(min);
  const s = Number(step);
  let value = s > 0 ? lo + Math.round((raw - lo) / s) * s : raw;
  value = Math.min(Number(max), Math.max(lo, value));
  const digits = s > 0 ? Math.max(0, (String(step).split('.')[1] || '').length) : 4;
  return Number(value.toFixed(digits));
}

// 0 at min, 1 at max, for drawing the knob's arc.
export function knobFraction(value, { min, max }) {
  const span = Number(max) - Number(min);
  if (!(span > 0)) return 0;
  return Math.min(1, Math.max(0, (Number(value) - Number(min)) / span));
}

// The part of the knob's 75-unit track that the red arc covers. A knob whose
// range crosses zero rests at its middle and fills outward from there. Any
// other knob rests at its minimum. At rest the arc has no length.
export function knobArc(value, { min, max }, sweep = 75) {
  const lo = Number(min);
  const hi = Number(max);
  const f = knobFraction(value, { min: lo, max: hi });
  const rest = lo < 0 && hi > 0 ? knobFraction(0, { min: lo, max: hi }) : 0;
  const from = Math.min(f, rest);
  const to = Math.max(f, rest);
  return { start: from * sweep, len: (to - from) * sweep };
}

const cleanName = (name) => String(name || '').trim().slice(0, 80);

// Renames a saved preset. Returns { ok, name, reason }. A name that another
// saved preset of the same tool already uses is refused, so nothing is lost.
export function renamePreset(storage, { tool, from, to }) {
  const next = cleanName(to);
  if (!next) return { ok: false, reason: 'empty' };
  const list = readPresets(storage);
  const at = list.findIndex((p) => p.tool === tool && p.name === from);
  if (at < 0) return { ok: false, reason: 'missing' };
  if (next === from) return { ok: true, name: next };
  if (list.some((p) => p.tool === tool && p.name === next)) return { ok: false, reason: 'taken' };
  list[at] = { ...list[at], name: next };
  storage?.setItem(PRESET_KEY, JSON.stringify(list));
  return { ok: true, name: next };
}

export function deletePreset(storage, { tool, name }) {
  const list = readPresets(storage);
  const kept = list.filter((p) => !(p.tool === tool && p.name === name));
  if (kept.length === list.length) return false;
  storage?.setItem(PRESET_KEY, JSON.stringify(kept));
  return true;
}

// Key strip. Velocity comes from where the key is struck: near the top is soft,
// near the bottom is full, as on a plugin keyboard. 0.8 is the strip's
// full-gain value, the same one the note router treats as gain 1.
export const VEL_SOFT = 0.25;
export const VEL_FULL = 0.8;
export function keyVelocity(fraction) {
  const f = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 1));
  return Number((VEL_SOFT + (VEL_FULL - VEL_SOFT) * f).toFixed(3));
}

// A touch that moves more than the slop before the hold delay is a pan, not
// a note. Mouse and pen never wait.
export const TOUCH_HOLD_MS = 140;
export const TOUCH_SLOP = 8;
export function touchIntent(dx, dy, slop = TOUCH_SLOP) {
  return Math.hypot(dx, dy) > slop ? 'pan' : 'press';
}
