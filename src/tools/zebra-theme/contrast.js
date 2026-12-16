/** Contrast and color-vision checks. Port of ai-guide/scripts/zt_check.py. */

import { de2000, over, rgba, simulate, wcag } from './color.js';

const MODS = [
  ['LFO', 'ModColour_LFO'],
  ['Env', 'ModColour_Envelope'],
  ['MSEG', 'ModColour_MSEG'],
  ['Mapper', 'ModColour_Mapper'],
  ['ModMath', 'ModColour_ModMath'],
];

function pick(colors, ...names) {
  for (const name of names) if (name in colors) return name;
  throw new Error(`missing color ${names.join(' or ')}`);
}

export function contrastChecks(colors) {
  const black = [0, 0, 0];
  const panel = over(colors[pick(colors, 'Module Panel')], black);
  const bottom = over(colors[pick(colors, 'Bottom Panel')], black);
  const display = over(colors[pick(colors, 'Module Display BG')], panel);
  const wellName = pick(colors, 'Editor Well', 'Bottom Dark Panel');
  const well = over(colors[wellName], black);
  const lineName = pick(colors, 'Editor Line', 'Grp-Osc-100');
  const gridName = pick(colors, 'Editor Grid', 'Spline-MinGrid');
  const grid = over(colors[gridName], well);
  const rows = [];

  const add = (check, kind, fgName, fg, bgName, bg, need) => {
    const ratio = wcag(fg, bg);
    rows.push({
      check, kind, fg: fgName, bg: bgName, ratio: Math.round(ratio * 100) / 100, need, ok: ratio >= need,
    });
  };

  add('value text on module panel', 'text', 'Module-Max White', over(colors['Module-Max White'], panel), 'Module Panel', panel, 4.5);
  add('label text on module panel', 'text', 'Module-Label White', over(colors['Module-Label White'], panel), 'Module Panel', panel, 4.5);
  add('label text on bottom panel', 'text', 'Module-Label White', over(colors['Module-Label White'], bottom), 'Bottom Panel', bottom, 4.5);
  add('value text on display', 'text', 'Module-Max White', over(colors['Module-Max White'], display), 'Module Display BG', display, 4.5);
  for (const name of ['Grp-Osc-100', 'Grp-Filters-100', 'Grp-Mixer']) {
    add(`header ${name}`, 'large text', name, over(colors[name], panel), 'Module Panel', panel, 3);
  }
  add('knob track', 'ui', 'Knob-Mid', over(colors['Knob-Mid'], panel), 'Module Panel', panel, 3);
  for (const name of ['ModColour_LFO', 'ModColour_Envelope', 'ModColour_MSEG', 'ModColour_Mapper', 'ModColour_ModMath']) {
    add(`mod chip ${name}`, 'ui', name, over(colors[name], bottom), 'Bottom Panel', bottom, 3);
  }
  const line = over(colors[lineName], well);
  add('editor curve on well', 'ui', lineName, line, wellName, well, 3);
  add('editor curve on grid', 'ui', lineName, line, gridName, grid, 3);
  add('grid on well', 'ui', gridName, grid, wellName, well, 3);
  add('osc trace on well', 'ui', 'Grp-Osc-25', over(colors['Grp-Osc-25'], well), wellName, well, 3);
  add('MSEG trace on well', 'ui', 'ModColour_MS25', over(colors['ModColour_MS25'], well), wellName, well, 3);
  return rows;
}

export function cvdPairs(colors) {
  const cols = Object.fromEntries(MODS.map(([key, name]) => [key, rgba(colors[name]).slice(0, 3)]));
  const keys = Object.keys(cols);
  const out = [];
  for (const mode of ['normal', 'protan', 'deutan', 'tritan']) {
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const pairName = `${keys[i]}/${keys[j]}`;
        if (pairName === 'LFO/Mapper') continue;
        let a = cols[keys[i]];
        let b = cols[keys[j]];
        if (mode !== 'normal') {
          a = simulate(a, mode);
          b = simulate(b, mode);
        }
        out.push({ mode, pair: `${keys[i]}/${keys[j]}`, de: Math.round(de2000(a, b) * 10) / 10 });
      }
    }
  }
  return out;
}

const STOCK_ORANGE = new Set(['e08830', 'e59a4f', 'de680e', 'f37638', 'e48034', 'ffd400', 'c07028', 'd95d00']);

function hueOf(hex) {
  const n = parseInt(hex.slice(0, 6), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return [0, 0];
  const d = max - min;
  const s = d / max;
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s];
}

function hueDist(a, b) {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
}

/**
 * Lime, teal, blue, and magenta that read as the factory modulator colors
 * when the theme accent is somewhere else.
 */
export function isStockSourceHex(hex, accentHue = 30) {
  if (isStockAccentHex(hex, accentHue)) return true;
  const six = String(hex).toLowerCase().slice(0, 6);
  const channels = [0, 2, 4].map((i) => parseInt(six.slice(i, i + 2), 16));
  if (Math.max(...channels) - Math.min(...channels) < 36) return false;
  const [h] = hueOf(six);
  const bands = [
    [52, 168, 110],
    [150, 212, 184],
    [205, 260, 230],
    [300, 350, 325],
  ];
  for (const [start, end, mid] of bands) {
    if (h >= start && h <= end && hueDist(accentHue, mid) > 32) return true;
  }
  return false;
}

/** Tau Ceti teal, lime, green, and the stock oranges. Grey-blue surfaces are not accents. */
export function isStockAccentHex(hex, accentHue = 30) {
  const six = String(hex).toLowerCase().slice(0, 6);
  if (!/^[0-9a-f]{6}$/.test(six)) return false;
  if (STOCK_ORANGE.has(six)) return true;
  const [h, s] = hueOf(six);
  if (s < 0.4) return false;
  const lime = h >= 78 && h <= 157 && hueDist(accentHue, 112) > 36;
  const teal = h >= 149 && h <= 205 && hueDist(accentHue, 184) > 36;
  return lime || teal;
}

/**
 * Colors still in the generated script that are Tau Ceti accents.
 * A new orange is fine. An unchanged teal, or a new teal when the accent is not teal, is not.
 */
/** Near-black, near-white, and grey. A visible hue is not neutral. */
export function isNeutralHex(hex) {
  const raw = String(hex).replace('#', '').toLowerCase();
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(raw)) return true;
  const full = raw.length === 6 ? raw : raw;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < 22) return true;
  if (min > 232 && max - min < 18) return true;
  return max - min < 16;
}

function namedRgba(text) {
  const out = {};
  for (const match of text.matchAll(/(?:COLOUR|COL_ELEMENT) name='([^']*)'(?: parent='[^']*')? rgba='([^']+)'/g)) {
    out[match[1]] = match[2].toLowerCase();
  }
  return out;
}

/** Every non-neutral Tau Ceti color, including gradient stops, that the theme left untouched. */
export function unchangedNonNeutrals(beforeText, afterText) {
  const before = namedRgba(beforeText);
  const after = namedRgba(afterText);
  const left = [];
  for (const [name, rgba] of Object.entries(before)) {
    const next = after[name] || rgba;
    if (next === rgba && !isNeutralHex(rgba)) left.push(`${name} ${rgba}`);
  }
  return left;
}

export function survivingStockAccents(beforeText, afterText, accentHue = 30) {
  const before = new Set();
  for (const hex of beforeText.matchAll(/rgba='([0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)'/g)) {
    const six = hex[1].toLowerCase().slice(0, 6);
    if (isStockAccentHex(six, 300)) before.add(six);
  }
  const left = new Set();
  for (const hex of afterText.matchAll(/rgba='([0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)'/g)) {
    const six = hex[1].toLowerCase().slice(0, 6);
    if (before.has(six) || isStockAccentHex(six, accentHue)) left.add(six);
  }
  return [...left];
}

export function checkTheme(colors) {
  const rows = contrastChecks(colors);
  const pairs = cvdPairs(colors);
  const low = pairs.filter((pair) => pair.de < 10);
  const ok = rows.every((row) => row.ok) && low.length === 0;
  return { ok, rows, pairs, low };
}
