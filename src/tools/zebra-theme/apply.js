import { hexFromRgb, hslToRgb, retintHex, rgbToHsl, rgba } from './color.js';
import { isNeutralHex } from './contrast.js';

/** Apply a palette to a Zebra 3 script. Port of zt_apply.py: color values only. */

const FAMILIES = {
  LFO: ['ModColour_LFO'],
  Env: ['ModColour_Envelope', 'ModColour_Env75', 'ModColour_Env50', 'ModColour_Env25'],
  MSEG: ['ModColour_MSEG', 'ModColour_MS75', 'ModColour_MS50', 'ModColour_MS25', 'ModColour_MS10', 'Knob-MSEG-CM'],
  Mapper: ['ModColour_Mapper', 'ModColour_Map75', 'ModColour_Map50', 'ModColour_Map25'],
  ModMath: ['ModColour_ModMath', 'ModColour_Ma75', 'ModColour_Ma50', 'ModColour_Ma25'],
};

const LINE_RE = /^(COLOUR name='([^']*)' rgba=')([^']*)(')/gm;
const ELEMENT_RE = /^(COL_ELEMENT name='([^']*)' parent='([^']*)' rgba=')([^']*)(')/gm;
const HEX_RE = /^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;

export function readColours(text) {
  const current = {};
  for (const match of text.matchAll(LINE_RE)) current[match[2]] = match[3].toLowerCase().padStart(8, '0');
  return current;
}

function stripColours(text) {
  return text
    .replace(LINE_RE, (_m, a, _name, _value, q) => a + q)
    .replace(ELEMENT_RE, (_m, a, _name, _parent, _value, q) => a + q);
}

/**
 * @param {string} text Zebra3.txt
 * @param {{ colors?: Record<string, string>, mod_families?: Record<string, string> }} palette
 * @returns {{ text: string, changes: { name: string, from: string, to: string }[] }}
 */
export function applyPalette(text, palette) {
  const current = readColours(text);
  const wanted = {};
  for (const [family, hex] of Object.entries(palette.mod_families || {})) {
    if (family.startsWith('_')) continue;
    if (!FAMILIES[family]) throw new Error(`Unknown modulator family '${family}'.`);
    for (const name of FAMILIES[family]) if (name in current) wanted[name] = hex.slice(0, 6);
  }
  for (const [name, hex] of Object.entries(palette.colors || palette.colours || {})) {
    if (!name.startsWith('_')) wanted[name] = hex;
  }

  const missing = Object.keys(wanted).filter((name) => !(name in current));
  if (missing.length) throw new Error(`Unknown color names: ${missing.join(', ')}`);
  for (const [name, value] of Object.entries(wanted)) {
    if (!HEX_RE.test(value)) throw new Error(`Bad color for ${name}: ${value}`);
  }

  const requested = new Set(Object.keys(wanted));
  const final = {};
  for (const [name, value] of Object.entries(wanted)) {
    const v = value.toLowerCase();
    const next = v.length === 8 ? v : v + current[name].slice(6);
    if (next !== current[name]) final[name] = next;
  }

  let out = text.replace(LINE_RE, (match, a, name, _value, q) => (name in final ? a + final[name] + q : match));
  const written = { ...current, ...final };
  out = out.replace(ELEMENT_RE, (match, a, name, parent, value, q) => {
    if (!(parent in final)) return match;
    const next = parent === 'Grid Console Bg'
      ? written[parent]
      : retintHex(current[parent], written[parent], value);
    if (next === value.toLowerCase()) return match;
    final[`element:${name}`] = next;
    return a + next + q;
  });
  const accent = (palette.colors && (palette.colors['Knob-Mid'] || palette.colors['Editor Grid'])) || 'c08040ff';
  const shiftStock = (hex) => {
    const el = rgba(hex);
    const [, , l] = rgbToHsl(el[0], el[1], el[2]);
    const [h, s] = rgbToHsl(...rgba(accent).slice(0, 3));
    return hexFromRgb(hslToRgb(h, Math.min(0.55, Math.max(0.16, s * 0.45)), l), el[3]);
  };
  out = out.replace(LINE_RE, (match, a, name, value, q) => {
    if (name in final || requested.has(name) || !/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(value) || isNeutralHex(value)) return match;
    const next = shiftStock(value);
    final[name] = next;
    return a + next + q;
  });
  out = out.replace(ELEMENT_RE, (match, a, name, _parent, value, q) => {
    if (final[`element:${name}`] || requested.has(_parent) || !/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(value) || isNeutralHex(value)) return match;
    const next = shiftStock(value);
    final[`element:${name}`] = next;
    return a + next + q;
  });
  if (stripColours(out) !== stripColours(text) || out.split('\n').length !== text.split('\n').length) {
    throw new Error('Safety check failed: something other than a color value would change.');
  }
  const changes = Object.entries(final).map(([name, to]) => ({ name, from: current[name] || '', to }));
  return { text: out, changes };
}
