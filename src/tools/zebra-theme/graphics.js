/** Recolor baked-in SVG fills, and supply the chip plates the factory theme leaves uncolored. */

const FILL_SLOTS = [
  ['33ffd8', 'ModColour_LFO'],
  ['91cc39', 'ModColour_LFO'],
  ['9bd538', 'ModColour_LFO'],
  ['33c1ff', 'ModColour_Envelope'],
  ['2eb0e8', 'ModColour_Envelope'],
  ['2ab0e9', 'ModColour_Envelope'],
  ['5eb8d0', 'ModColour_Envelope'],
  ['de680e', 'ModColour_MSEG'],
  ['e59a4f', 'Grp-Filters-100'],
  ['d08a70', 'ModColour_ModMath'],
  ['c060a0', 'ModColour_ModMath'],
  ['81c494', 'Knob-Osc-CM'],
  ['2d3638', 'Module Panel BG'],
  ['b5b5b5', 'Module-Label White'],
  ['7d7c7c', 'Module-Label White'],
  ['0f1419', 'Hull 0'],
  ['11161c', 'Hull 1'],
  ['11161b', 'Hull 2'],
  ['10161b', 'Hull 3'],
  ['11171c', 'Hull 4'],
  ['13191e', 'Hull 5'],
  ['151b21', 'Hull 6'],
  ['3a3f33', 'Module Panel'],
  ['333f3e', 'Module Panel'],
  ['3c3a4c', 'Module Panel'],
  ['383c30', 'Module Panel'],
];

/**
 * Plates with no colour slot. Selected chips, and any on/off/empty chip that
 * already names a colour, keep that binding so the states stay distinct.
 */
export const CHIP_FILES = [
  'grd-modu-g1-on.svg',
  'grd-modu-g2-on.svg',
  'grd-modu-g3-on.svg',
  'grd-modu-g4-on.svg',
  'grd-modu-g5-on.svg',
  'grdfx-modu-g3-on.svg',
  'grdfx-modu-g4-on.svg',
  'grdfx-modu-g5-on.svg',
  'grdfx-modu-g6-on.svg',
  'grdfx-modu-on.svg',
  'grd-modu-off.svg',
  'grdfx-modu-off.svg',
  'grdfx-modu-empty.svg',
];

const CHIP_LINE = /^GRAPHIC name='((?:grd|grdfx)-modu(?:-g\d)?-(?:on|off|empty)\.svg)' path='\d+' type='scalable vector graphic'/;

/** On plates use the panel. Off is darker. Empty matches the bound empty chip. */
export function chipColourName(file) {
  if (file.endsWith('-off.svg')) return 'Module Panel BG';
  if (file.endsWith('-empty.svg')) return 'Black-25';
  return 'Module Panel';
}

/**
 * Point unbound chip graphics at the Modulators folder and bind each state
 * to its own colour. A graphic that already has colour id 1 is left alone.
 */
export function bindChipGraphics(text) {
  const lines = text.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(CHIP_LINE);
    if (!match) {
      out.push(lines[i]);
      continue;
    }
    const name = match[1];
    const props = [];
    while (i + 1 < lines.length && lines[i + 1].startsWith(`GR_PROPERTY graphic='${name}'`)) {
      i += 1;
      props.push(lines[i]);
    }
    if (props.some((line) => /name='colour' id='1' /.test(line))) {
      out.push(lines[i - props.length]);
      out.push(...props);
      continue;
    }
    out.push(`GRAPHIC name='${name}' path='10' type='scalable vector graphic'`);
    out.push(`GR_PROPERTY graphic='${name}' name='colour' id='1' value='${chipColourName(name)}'`);
    if (chipColourName(name) === 'Module Panel') {
      out.push(`GR_PROPERTY graphic='${name}' name='colour' id='3' value='Knob-Mid'`);
    }
    out.push(...props);
  }
  return out.join('\n');
}

/** A chip plate. Eight-digit colors keep their alpha, so an empty slot stays translucent. */
export function chipPlate(color) {
  const raw = String(color).replace('#', '').toLowerCase();
  const fill = raw.slice(0, 6);
  const alpha = raw.length >= 8 ? raw.slice(6, 8) : 'ff';
  const opacity = (parseInt(alpha, 16) / 255).toFixed(4);
  return `<?xml version="1.0" encoding="UTF-8"?><svg id="a" xmlns="http://www.w3.org/2000/svg" width="68" height="26" viewBox="0 0 68 26"><rect id="b" x="0.5" y="0.5" width="67" height="25" rx="3" style="fill:#${fill};fill-opacity:${opacity}"/></svg>`;
}

/** The FX grid and the main-grid background are what the empty slots show through. */
export function bindLiveSurfaces(text) {
  return text
    .replaceAll("graphic='TFXout-bg.svg' name='colour' id='3' value='Bottom Dark Panel'", "graphic='TFXout-bg.svg' name='colour' id='3' value='Module Panel'")
    .replaceAll("graphic='TFXout-bg.svg' name='colour' id='27' value='Bottom Dark Panel'", "graphic='TFXout-bg.svg' name='colour' id='27' value='Module Panel'")
    .replaceAll("graphic='grd-console-bg.svg' name='colour' id='3' value='Grid Console Bg'", "graphic='grd-console-bg.svg' name='colour' id='3' value='Module Panel'");
}

export function recolorSvg(_path, text, colors) {
  const map = new Map();
  for (const [from, name] of FILL_SLOTS) {
    const value = colors[name];
    if (!value) continue;
    map.set(from, value.slice(0, 6).toLowerCase());
  }
  if (!map.size) return text;
  return text.replace(/#([0-9a-fA-F]{6})(?![0-9a-fA-F])/g, (match, hex) => {
    const next = map.get(hex.toLowerCase());
    return next ? `#${next}` : match;
  });
}
