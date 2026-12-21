// Pure front-panel state helpers for the Hive 2 wavetable generator:
// undo/redo history, A/B compare, shareable URL query encoding, and saved browser presets.

import { CONTROLS, DEFAULTS, normalizeParams } from './engine.js';

export const UHM_HISTORY_LIMIT = 50;
export const UHM_PRESET_KEY = 'kb-uhm-presets-v1';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function createHistory(present = null, limit = UHM_HISTORY_LIMIT) {
  const past = [];
  const future = [];
  return {
    get present() { return present; },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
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

const PARAM_KEYS = ['mode', ...CONTROLS.map((c) => c.id), 'seed'];

export function encodeParamsToQuery(params) {
  const p = normalizeParams(params);
  const qs = new URLSearchParams();
  for (const key of PARAM_KEYS) qs.set(key, String(p[key]));
  return `?${qs.toString()}`;
}

export function decodeParamsFromSearch(search) {
  if (!search) return null;
  const qs = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  let found = false;
  const raw = { ...DEFAULTS };
  for (const key of PARAM_KEYS) {
    if (!qs.has(key)) continue;
    found = true;
    const val = qs.get(key);
    raw[key] = key === 'mode' ? val : Number(val);
  }
  return found ? normalizeParams(raw) : null;
}

export function scriptFileName(title, frameCount) {
  const slug = String(title || 'custom-wavetable')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42) || 'custom-wavetable';
  const frames = Math.max(1, Math.min(256, Math.round(Number(frameCount) || 32)));
  return `kb-${slug}-${frames}f.uhm`;
}

export function readUhmPresets(storage) {
  try {
    const list = JSON.parse(storage?.getItem(UHM_PRESET_KEY) || '[]');
    if (!Array.isArray(list)) return [];
    return list.filter((p) => p && typeof p.name === 'string' && p.state && typeof p.state === 'object');
  } catch {
    return [];
  }
}

export function saveUhmPreset(storage, { name, state, now = Date.now() }) {
  const clean = String(name || '').trim().slice(0, 80) || 'Untitled';
  const list = readUhmPresets(storage).filter((p) => p.name !== clean);
  list.push({ name: clean, state, saved: now });
  storage?.setItem(UHM_PRESET_KEY, JSON.stringify(list.slice(-100)));
  return clean;
}

export function deleteUhmPreset(storage, name) {
  const list = readUhmPresets(storage);
  const kept = list.filter((p) => p.name !== name);
  if (kept.length === list.length) return false;
  storage?.setItem(UHM_PRESET_KEY, JSON.stringify(kept));
  return true;
}
