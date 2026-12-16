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

export function checkTheme(colors) {
  const rows = contrastChecks(colors);
  const pairs = cvdPairs(colors);
  const low = pairs.filter((pair) => pair.de < 15);
  const ok = rows.every((row) => row.ok) && low.length === 0;
  return { ok, rows, pairs, low };
}
