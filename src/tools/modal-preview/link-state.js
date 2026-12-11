// The generator's state in the page address, so a copied link opens the same
// sound. The sound is stored as the steps that made it (an example, a starter,
// an object, a roll with its seed, a refine with its seed, a card), not as
// partials, so the rebuilt sound and its export are identical. Nothing is sent.

export const DEFAULT_WILD = 0.3;
export const DEFAULT_STEPS = [['d', 'church bell']];
export const MAX_STEPS = 32;
export const MAX_TEXT = 200;
export const MAX_SOUND_PARAM = 1800;
const KEYS = ['tool', 'view', 'wild', 'sound'];

function bytesToBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '');
}

function base64UrlToText(token) {
  const padded = token.replaceAll('-', '+').replaceAll('_', '/') + '==='.slice((token.length + 3) % 4);
  const binary = atob(padded);
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

const text = (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= MAX_TEXT;
const uint = (v, max = 0xffffffff) => Number.isInteger(v) && v >= 0 && v <= max;
const unit = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

// One step, checked against its kind. ctx.starterCount and ctx.hasObject come
// from the page, so a removed starter or object makes the link invalid.
export function validStep(step, ctx = {}) {
  if (!Array.isArray(step) || typeof step[0] !== 'string') return false;
  const hasObject = ctx.hasObject || (() => true);
  const starters = Number.isInteger(ctx.starterCount) ? ctx.starterCount : 64;
  switch (step[0]) {
    case 'd': return step.length === 2 && text(step[1]);
    case 'a': return step.length === 3 && text(step[1]) && uint(step[2], 999);
    case 's': return step.length === 2 && uint(step[1], starters - 1);
    case 'o': return step.length === 2 && typeof step[1] === 'string' && /^[a-z0-9-]{1,48}$/.test(step[1]) && hasObject(step[1]);
    case 'r': return step.length === 4 && uint(step[1]) && unit(step[2]) && typeof step[3] === 'string'
      && (step[3] === '' || (/^[a-z0-9-]{1,48}$/.test(step[3]) && hasObject(step[3])));
    case 'f': return step.length === 4 && text(step[1]) && uint(step[2]) && unit(step[3]);
    case 'm': return step.length === 1;
    case 'mw': return step.length === 2 && uint(step[1]);
    case 'c': return step.length === 2 && uint(step[1], 63);
    default: return false;
  }
}

function sameSteps(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function encodeSteps(steps) {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(steps)));
}

export function decodeSteps(token, ctx = {}) {
  if (typeof token !== 'string' || !token || token.length > MAX_SOUND_PARAM || !/^[\w-]+$/.test(token)) return null;
  try {
    const steps = JSON.parse(base64UrlToText(token));
    if (!Array.isArray(steps) || !steps.length || steps.length > MAX_STEPS) return null;
    if (!steps.every((step) => validStep(step, ctx))) return null;
    // A link must start from a fresh sound, not from a refine, card or roll on nothing.
    if (!['d', 'a', 's', 'o', 'r'].includes(steps[0][0])) return null;
    return steps;
  } catch {
    return null;
  }
}

// Reads tool, view, wild and sound from a query string. Anything missing,
// unknown or malformed falls back to the default for that field.
export function readLinkState(search, ctx = {}) {
  const params = new URLSearchParams(typeof search === 'string' ? search : '');
  const tool = params.get('tool') === 'designer' ? 'designer' : 'generator';
  const view = params.get('view') === 'object' ? 'object' : 'partials';
  const rawWild = params.get('wild');
  const wildNumber = rawWild == null || rawWild === '' ? NaN : Number(rawWild);
  const wild = unit(wildNumber) ? Math.round(wildNumber * 100) / 100 : DEFAULT_WILD;
  const rawSound = params.get('sound');
  const steps = rawSound ? decodeSteps(rawSound, ctx) : null;
  return { tool, view, wild, steps, invalidSound: Boolean(rawSound) && !steps };
}

// Writes the state back into a query string. Defaults are left out, other
// parameters are kept, and steps that cannot be rebuilt drop the sound key.
export function writeLinkState(search, { tool = 'generator', view = 'partials', wild = DEFAULT_WILD, steps = null } = {}) {
  const params = new URLSearchParams(typeof search === 'string' ? search : '');
  for (const key of KEYS) params.delete(key);
  if (tool === 'designer') params.set('tool', 'designer');
  if (view === 'object') params.set('view', 'object');
  const w = Math.round(Number(wild) * 100) / 100;
  if (unit(w) && w !== DEFAULT_WILD) params.set('wild', w.toFixed(2));
  let soundOk = true;
  if (steps && !sameSteps(steps, DEFAULT_STEPS)) {
    const token = encodeSteps(steps);
    if (token.length <= MAX_SOUND_PARAM) params.set('sound', token);
    else soundOk = false;
  } else if (!steps) soundOk = false;
  const query = params.toString();
  return { query: query ? `?${query}` : '', soundOk };
}
