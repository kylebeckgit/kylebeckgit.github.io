/**
 * Turn a short description into a Zebra 3 palette.
 * Colors, materials, lettering, knobs and panels only. Layout never changes.
 * Every result has to pass the same contrast and color-vision checks as zt_check.py.
 */

import baseColours from './base-colours.json' with { type: 'json' };
import { checkTheme, isStockAccentHex, isStockSourceHex } from './contrast.js';
import {
  de2000, hexFromRgb, hexHue, hslToRgb, moveHue, over, retintHex, rgba, rgbToHsl, simulate, wcag,
} from './color.js';

/** Words the no-key parser already understands. hue, sat, lightness bias, light-theme flag. */
const DESIGN = {
  red: [4, 0.34, 0], copper: [22, 0.34, 0], terracotta: [16, 0.34, 0], orange: [28, 0.34, 0],
  amber: [36, 0.34, 0], brass: [42, 0.34, 0], gold: [46, 0.34, 0], yellow: [52, 0.34, 0],
  lime: [90, 0.34, 0], green: [130, 0.34, 0], moss: [115, 0.34, 0], forest: [130, 0.34, 0],
  teal: [174, 0.34, 0], cyan: [190, 0.34, 0], blue: [210, 0.34, 0], indigo: [232, 0.34, 0],
  purple: [275, 0.34, 0], violet: [270, 0.34, 0], plum: [300, 0.34, 0], magenta: [320, 0.34, 0],
  burgundy: [350, 0.4, -2], pink: [345, 0.34, 0], brown: [24, 0.34, 0],
  charcoal: [210, 0.08, 0], graphite: [220, 0.08, 0], gray: [210, 0.08, 0], grey: [210, 0.08, 0],
  black: [210, 0.08, 0], white: [40, 0.08, 0, true], ivory: [42, 0.08, 0, true], cream: [40, 0.08, 0, true],
  paper: [40, 0.08, 0, true],
  navy: [222, 0.44, -1], coral: [12, 0.62, 0], olive: [78, 0.34, -2], mustard: [48, 0.55, 0],
  sage: [110, 0.22, 0], rust: [14, 0.5, -2], slate: [215, 0.16, -2], mint: [162, 0.32, 0],
  sand: [34, 0.22, 3], stone: [25, 0.09, -1], lilac: [292, 0.32, 1], ember: [14, 0.58, 0],
  rose: [348, 0.4, 0], blush: [352, 0.3, 1], mauve: [318, 0.24, 0], wine: [346, 0.42, -2],
  oxblood: [356, 0.46, -3], peach: [18, 0.4, 1], bronze: [30, 0.36, -1],
  sky: [200, 0.4, 0], royal: [225, 0.48, -2],
  steel: [207, 0.36, -2], hotpink: [330, 0.5, 0], seagreen: [146, 0.4, -2],
};

/** CSS named colours the design list does not already define. */
const CSS_COLORS = `
aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc
bisque ffe4c4 blanchedalmond ffebcd blueviolet 8a2be2 burlywood deb887 cadetblue 5f9ea0
chartreuse 7fff00 chocolate d2691e cornflowerblue 6495ed cornsilk fff8dc crimson dc143c
darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400
darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00
darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b
darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3
deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff
firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc
ghostwhite f8f8ff goldenrod daa520 greenyellow adff2f honeydew f0fff0 indianred cd5c5c
khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd
lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2
lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a
lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899
lightsteelblue b0c4de lightyellow ffffe0 limegreen 32cd32 linen faf0e6 maroon 800000
mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db
mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc
mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5
navajowhite ffdead oldlace fdf5e6 olivedrab 6b8e23 orangered ff4500 orchid da70d6
palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093
papayawhip ffefd5 peachpuff ffdab9 peru cd853f powderblue b0e0e6 rebeccapurple 663399
rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460
seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090
slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c thistle d8bfd8
tomato ff6347 turquoise 40e0d0 wheat f5deb3 whitesmoke f5f5f5 yellowgreen 9acd32
`;

function specFromHex(hex) {
  const n = parseInt(hex, 16);
  const [hue, sat, light] = rgbToHsl((n >> 16) & 255, (n >> 8) & 255, n & 255);
  if (sat < 0.08) {
    return { hue: 210, sat: 0.08, bias: light < 0.4 ? -2 : 0, light: light >= 0.92, neutral: true };
  }
  const pale = light >= 0.9 && sat <= 0.25;
  return {
    hue,
    sat: pale ? 0.08 : clamp(sat, 0.16, 0.5),
    bias: light < 0.35 ? -3 : 0,
    light: pale,
    neutral: pale,
  };
}

function specFromDesign(hue, sat, bias, light) {
  return { hue, sat, bias: bias || 0, light: Boolean(light), neutral: sat < 0.12 };
}

const COLORS = {};
{
  const pairs = CSS_COLORS.trim().split(/\s+/);
  for (let i = 0; i < pairs.length; i += 2) COLORS[pairs[i]] = specFromHex(pairs[i + 1]);
  for (const [name, parts] of Object.entries(DESIGN)) COLORS[name] = specFromDesign(...parts);
  COLORS.coral.accentSat = 0.68;
}
const HUES = Object.fromEntries(Object.entries(COLORS).map(([name, spec]) => [name, spec.hue]));
const LIGHT_WORDS = new Set(Object.entries(COLORS).filter(([, spec]) => spec.light).map(([name]) => name));

/** Design words the model may use. Light words stay out. CSS names stay out so names stay plain color words. */
export function classifyColor(word) {
  if (!Object.prototype.hasOwnProperty.call(DESIGN, word)) return '';
  return COLORS[word]?.light ? 'light' : 'color';
}

export function colorVocabulary() {
  return Object.keys(DESIGN).filter((name) => classifyColor(name) === 'color');
}

const PHRASES = new Map([
  ['navy blue', 'navy'],
  ['forest green', 'forest'],
  ['sky blue', 'sky'],
  ['royal blue', 'royal'],
  ['hot pink', 'hotpink'],
  ['olive green', 'olive'],
  ['mint green', 'mint'],
  ['slate gray', 'slate'],
  ['slate grey', 'slate'],
  ['steel blue', 'steel'],
  ['sea green', 'seagreen'],
]);

const MODIFIERS = new Set(['deep', 'dark', 'light', 'pale', 'bright', 'warm', 'cool', 'icy', 'midnight', 'dusty', 'rich', 'soft', 'muted', 'gloss', 'glossy', 'shiny', 'matte', 'chalk', 'flat', 'metal']);
const ROLE_WORDS = new Set(['grid', 'editor', 'knob', 'knobs', 'panel', 'panels', 'lettering', 'labels', 'text', 'letters']);
const STOP = new Set(`a an the with and in on of for to my it its this from picture photo image images
colors colour colours color theme themes look like make zebra instead more less warmer cooler colder
darker lighter brighter dimmer very some bit little please just want wanted into over under using use
plus but or so as at by be is are was not no yes than then that these those your you i me highlights
highlight accent accents colored coloured dont cant wont im thats`.split(/\s+/));

export const LIGHT_THEME_MESSAGE = "Light themes aren't available yet. Try a darker take, like warm stone or sand.";
export const UNKNOWN_MESSAGE = "I can't read that one yet. Try colors and materials, like dark blue-grey with cyan knobs.";
export const MEMBER_UNKNOWN_MESSAGE = `${UNKNOWN_MESSAGE} Members can describe it in their own words.`;

const FINISH = {
  gloss: 'gloss', glossy: 'gloss', shiny: 'gloss', metal: 'gloss',
  matte: 'matte', chalk: 'matte', flat: 'matte',
};

function colorLabel(name) {
  if (name === 'gray') return 'grey';
  const phrases = [...PHRASES.entries()].filter(([, word]) => word === name).map(([phrase]) => phrase);
  const grey = phrases.find((phrase) => phrase.includes('grey') && !phrase.includes('gray'));
  if (grey) return grey;
  const plain = phrases.find((phrase) => !phrase.includes('gray'));
  return plain || name;
}

/** The words the page may list. Every one is recognized by this parser. */
export const PARSER_GUIDE = {
  parts: [
    ['Panels', ['panel', 'panels']],
    ['Knobs', ['knob', 'knobs']],
    ['Lettering', ['lettering', 'labels', 'text', 'letters']],
    ['Grid', ['grid', 'editor']],
  ],
  colors: [...new Set(Object.keys(DESIGN).filter((name) => !DESIGN[name][3]).map(colorLabel))].sort(),
  lightColors: ['white', 'ivory', 'cream', 'paper'],
  modifiers: ['deep', 'dark', 'pale', 'bright', 'warm', 'cool', 'icy', 'midnight', 'dusty', 'rich', 'soft', 'muted'],
  finishes: Object.keys(FINISH),
  shownFinishes: ['gloss', 'metal', 'matte', 'chalk', 'flat'],
  finishOf: FINISH,
  nudges: ['warmer', 'cooler', 'colder', 'darker', 'lighter', 'brighter', 'dimmer'],
  shownParts: ['panels', 'knobs', 'lettering', 'grid'],
  colorSample: ['charcoal', 'grey', 'navy', 'blue', 'teal', 'green', 'red', 'copper', 'brass', 'purple', 'sand', 'gold'],
  examples: [
    'cool charcoal with a copper grid in the editor',
    'warm terracotta',
    'dark purple',
    'navy with cyan knobs',
    'matte charcoal',
  ],
};

const FAMILY_TIERS = {
  LFO: [['ModColour_LFO', null]],
  Env: [['ModColour_Envelope', null], ['ModColour_Env75', null], ['ModColour_Env50', null], ['ModColour_Env25', null]],
  MSEG: [['ModColour_MSEG', null], ['ModColour_MS75', null], ['ModColour_MS50', null], ['ModColour_MS10', null], ['Knob-MSEG-CM', null]],
  Mapper: [['ModColour_Mapper', null], ['ModColour_Map75', null], ['ModColour_Map50', null], ['ModColour_Map25', null]],
  ModMath: [['ModColour_ModMath', null], ['ModColour_Ma75', null], ['ModColour_Ma50', null], ['ModColour_Ma25', null]],
};

const SURFACE_L = {
  'UI-back': 8,
  'Hull 0': 7,
  'Hull 1': 8,
  'Hull 2': 8.4,
  'Hull 3': 8.8,
  'Hull 4': 9.2,
  'Hull 5': 9.8,
  'Hull 6': 10.6,
  'Rack Pattern': 9,
  'Rack Fill': 12,
  'Module Panel BG': 14,
  'Module-UI-bg': 11,
  'Topbar': 11.5,
  'Grid Console Bg': 12,
  'HeadCellMenu': 8,
  'PalHeaderBack': 16,
  'Bottom Dark Panel': 13,
  'Editor Well': 9,
  'Overlay BG': 13,
  'Grid Inactive': 13,
  'Module Panel': 19,
  'Module Panel Mono': 19,
  'Bottom Panel': 19,
  'IconCellsBG': 19,
  'tabs bg': 19,
  'PB-Search-BG': 18,
  'ModMatrix-bg': 16,
  'Editor-Scroll': 16,
  'Module Panel Inv': 22,
  'Spline Frame': 23,
  'Grid Cell Bg': 20,
  'Knob-Dark': 11,
  'Knob-Volume': 17,
  'Knob-Mid-2': 21,
  'ModMatrix-normal': 14,
  'Knob-Companion': 30,
};

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

function titleCase(value) {
  return value.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function wordsOf(text) {
  return String(text || '').toLowerCase().replace(/['’]/g, '').match(/[a-z0-9]+/g)?.filter((word) => word.length > 1) || [];
}

function isNeutral(word) {
  return Boolean(COLORS[word]?.neutral);
}

function describeWords(raw) {
  const words = wordsOf(raw);
  const named = [];
  const unknown = [];
  for (let i = 0; i < words.length; i += 1) {
    const phrase = `${words[i]} ${words[i + 1] || ''}`;
    const phraseName = PHRASES.get(phrase);
    if (phraseName && COLORS[phraseName]) {
      named.push(phraseName);
      i += 1;
      continue;
    }
    if (words[i] in COLORS) {
      named.push(words[i]);
      continue;
    }
    if (STOP.has(words[i]) || MODIFIERS.has(words[i]) || ROLE_WORDS.has(words[i])) continue;
    if (words[i].length < 3) continue;
    unknown.push(words[i]);
  }
  return { named, unknown };
}

function namedColors(text) {
  return describeWords(text).named;
}

function unknownMessage() {
  return UNKNOWN_MESSAGE;
}

function useSurface(base, word) {
  const spec = COLORS[word];
  base.surfaceWord = word;
  base.surfaceHue = spec.hue;
  base.surfaceSat = spec.sat;
  base.lightBias = spec.bias || 0;
  base.light = Boolean(spec.light);
}

function useAccent(base, word) {
  const spec = COLORS[word];
  base.gridExplicit = true;
  base.gridWord = word;
  base.accentWord = word;
  base.gridHue = spec.hue;
  base.gridSat = spec.neutral ? 0.12 : (spec.accentSat || 0.5);
}

function roleOf(word) {
  if (word === 'grid' || word === 'editor') return 'grid';
  if (word === 'knob' || word === 'knobs') return 'knob';
  if (word === 'panel' || word === 'panels') return 'panel';
  if (word === 'lettering' || word === 'labels' || word === 'text' || word === 'letters') return 'letter';
  return '';
}

function rolesFrom(raw) {
  const words = wordsOf(raw);
  const roles = {};
  for (let i = 1; i < words.length; i += 1) {
    const role = roleOf(words[i]);
    if (!role) continue;
    const phraseName = PHRASES.get(`${words[i - 2] || ''} ${words[i - 1]}`);
    const color = phraseName && COLORS[phraseName] ? phraseName : (words[i - 1] in COLORS ? words[i - 1] : '');
    if (color) roles[role] = color;
  }
  return roles;
}

export function readIntent(text, previous) {
  const raw = String(text || '').trim().toLowerCase();
  const relative = /\b(warmer|cooler|colder|darker|lighter|brighter|dimmer|more|less|instead)\b/.test(raw);
  const roles = rolesFrom(raw);
  const described = describeWords(raw);
  const named = described.named;
  const usedByRole = new Set(Object.values(roles));
  const surfaceWord = roles.panel || named.find((word) => !usedByRole.has(word)) || '';
  const accentWord = named.find((word) => word !== surfaceWord && !usedByRole.has(word));
  const gridOnly = Boolean(previous) && !surfaceWord && named.length > 0
    && named.every((word) => usedByRole.has(word));
  const roleOnly = gridOnly && !relative;
  const base = previous && (relative || gridOnly) ? { ...previous } : freshIntent();
  base.unknown = described.unknown;

  if (relative && previous) {
    if (/\binstead\b/.test(raw) && surfaceWord) {
      useSurface(base, surfaceWord);
      base.warm = /\bwarm/.test(raw);
      base.knobHue = null;
      base.knobWord = '';
      base.accentWord = '';
      base.fromImage = false;
      base.imageSurface = '';
      base.imageAccent = '';
      base.letterHue = null;
      base.letterWord = '';
      base.gridExplicit = false;
      base.gridWord = '';
      if (accentWord && !roles.grid) useAccent(base, accentWord);
      else if (!roles.grid) {
        base.gridHue = base.surfaceHue;
        base.gridSat = clamp(base.surfaceSat + 0.08, 0.12, 0.55);
      }
    }
    if (/\bwarmer\b/.test(raw)) {
      if (gridIsLocked(base)) {
        base.surfaceHue = limitedHue(base.surfaceHue, 26, 10);
        base.surfaceSat = clamp(base.surfaceSat + 0.04, 0.06, 0.55);
        base.knobHue = limitedHue(base.knobHue, 34, 10);
      } else {
        base.surfaceHue = moveHue(base.surfaceHue, 26, 0.8);
        base.surfaceSat = clamp(base.surfaceSat + 0.18, 0.16, 0.4);
        base.gridHue = moveHue(base.gridHue, 34, 0.75);
        base.gridSat = clamp((base.gridSat || 0.4) + 0.1, 0.4, 0.7);
        if (base.knobHue != null) base.knobHue = moveHue(base.knobHue, 34, 0.75);
      }
    }
    if (/\b(cooler|colder)\b/.test(raw)) {
      const next = nudgeChannels(base.surfaceHue, base.surfaceSat, -16, 0, 18);
      const grid = nudgeChannels(base.gridHue, base.gridSat || 0.2, -10, 0, 12);
      if (gridIsLocked(base)) {
        base.surfaceHue = limitedHue(base.surfaceHue, next.hue, 10);
        base.surfaceSat = clamp(base.surfaceSat + Math.max(-0.04, Math.min(0.04, next.sat - base.surfaceSat)), 0.04, 0.55);
        base.knobHue = limitedHue(base.knobHue, nudgeChannels(base.knobHue, 0.4, -10, 0, 12).hue, 10);
      } else {
        base.surfaceHue = next.hue;
        base.surfaceSat = clamp(next.sat, 0.04, 0.55);
        base.gridHue = grid.hue;
        base.gridSat = grid.sat;
        if (base.knobHue != null) {
          base.knobHue = nudgeChannels(base.knobHue, base.gridSat || 0.2, -10, 0, 12).hue;
        }
      }
    }
    if (/\bdarker\b/.test(raw) || /\bdimmer\b/.test(raw)) base.lightBias -= 4;
    if (/\blighter\b/.test(raw) || /\bbrighter\b/.test(raw)) base.lightBias += 6;
    for (const word of [...raw.matchAll(/\bmore ([a-z]+)/g)].map((m) => m[1])) {
      if (!(word in HUES)) continue;
      shiftHue(base, HUES[word], 0.55, isNeutral(word) ? 0 : 0.08);
    }
    for (const word of [...raw.matchAll(/\bless ([a-z]+)/g)].map((m) => m[1])) {
      if (!(word in HUES)) continue;
      const away = (HUES[word] + 180) % 360;
      shiftHue(base, away, 0.4, isNeutral(word) ? -0.04 : 0);
    }
  } else if (surfaceWord) {
    useSurface(base, surfaceWord);
    base.gridExplicit = Boolean(roles.grid);
    base.gridHue = roles.grid ? HUES[roles.grid] : base.surfaceHue;
    base.gridSat = roles.grid ? (isNeutral(roles.grid) ? 0.12 : 0.5) : 0.22;
    if (!roles.grid && accentWord) useAccent(base, accentWord);
  } else if (!roleOnly) {
    base.surfaceWord = 'charcoal';
    base.surfaceHue = 210;
    base.surfaceSat = 0.08;
    base.gridExplicit = Boolean(roles.grid);
    base.gridHue = roles.grid ? HUES[roles.grid] : base.surfaceHue;
    base.gridSat = roles.grid ? 0.5 : 0.22;
  }

  if (gridOnly && roles.grid) {
    const carried = base.accentWord && base.accentWord !== roles.grid && base.accentWord !== base.surfaceWord
      ? base.accentWord
      : (base.gridWord && base.gridWord !== roles.grid ? base.gridWord : '');
    const pictureAccent = base.fromImage && base.imageAccent && base.imageAccent !== roles.grid ? base.imageAccent : '';
    const knobAccent = base.knobWord && base.knobWord !== roles.grid ? base.knobWord : '';
    const accent = carried || pictureAccent || knobAccent;
    if (accent) {
      base.accentWord = accent;
      if (base.knobHue == null) base.knobHue = base.gridHue;
    } else if (base.fromImage && base.knobHue == null) {
      base.knobHue = base.gridHue;
      if (!base.accentWord && base.imageSurface && base.imageSurface !== roles.grid) base.accentWord = base.imageSurface;
    }
  } else if (roles.grid && !roles.knob) {
    if (accentWord && accentWord !== roles.grid) {
      base.accentWord = accentWord;
      base.knobHue = HUES[accentWord];
    } else {
      base.knobHue = null;
      base.accentWord = '';
    }
  }
  if (roles.grid) {
    base.gridExplicit = true;
    base.gridWord = roles.grid;
    base.gridHue = HUES[roles.grid];
    base.gridSat = isNeutral(roles.grid) ? 0.12 : 0.5;
  } else if (!base.gridExplicit) {
    base.gridHue = base.surfaceHue;
    base.gridSat = clamp(base.surfaceSat + 0.08, 0.12, 0.55);
  }
  if (roles.letter) {
    base.letterHue = HUES[roles.letter];
    base.letterWord = roles.letter;
  }
  if (roles.knob) {
    base.knobHue = HUES[roles.knob];
    base.knobWord = roles.knob;
    base.accentWord = roles.knob;
  }
  if (/\bcool\b/.test(raw) && !relative) {
    base.surfaceHue = moveHue(base.surfaceHue, 208, isNeutral(base.surfaceWord) ? 0.8 : 0.35);
    base.surfaceSat = clamp(base.surfaceSat - 0.02, 0.05, 0.45);
  }
  if (/\bwarm\b/.test(raw) && !/\bwarmer\b/.test(raw)) {
    base.surfaceHue = moveHue(base.surfaceHue, 24, isNeutral(base.surfaceWord) ? 0.25 : 0.35);
    base.surfaceSat = clamp(Math.max(base.surfaceSat, 0.22) + 0.04, 0.08, 0.5);
    base.warm = true;
  }
  if (/\bmetal|gloss|shiny\b/.test(raw)) base.material = 'gloss';
  else if (/\bmatte|chalk|flat\b/.test(raw)) base.material = 'matte';
  else if (!base.material) base.material = 'plain';
  if (/\blight\b/.test(raw) && /\b(theme|panels|zebra)\b/.test(raw)) base.light = true;
  if (/\blight theme\b/.test(raw)) base.light = true;
  if (/\b(paper|white|cream)\s+(panels?|background|theme)\b/.test(raw)) base.light = true;
  if (/\b(panels?|background|theme)\s+(?:is\s+|are\s+)?(paper|white|cream)\b/.test(raw)) base.light = true;
  if (/\bdark\b/.test(raw)) base.light = false;
  if (/\b(deep|midnight)\b/.test(raw)) base.lightBias = (base.lightBias || 0) - 2;
  if (/\b(pale|dusty|muted)\b/.test(raw)) base.surfaceSat = clamp(base.surfaceSat - 0.08, 0.06, 0.55);
  if (/\bicy\b/.test(raw) && !relative) base.surfaceHue = moveHue(base.surfaceHue, 198, 0.45);
  base.lightBias = clamp(base.lightBias || 0, -10, 18);
  if (!base.letterHue) base.letterHue = base.light ? base.surfaceHue : (base.surfaceSat > 0.2 ? base.surfaceHue : 206);
  return base;
}

/** A named grid stays put. Warmth only nudges the panels and the knobs. */
function gridIsLocked(base) {
  return base.knobHue != null && Boolean(base.gridWord) && Boolean(base.accentWord) && base.accentWord !== base.gridWord;
}

/** Move toward a hue, but never by more than maxDeg. */
function limitedHue(from, to, maxDeg) {
  const delta = ((to - from + 540) % 360) - 180;
  const shift = Math.sign(delta) * Math.min(Math.abs(delta), maxDeg);
  return (from + shift + 360) % 360;
}

/** Move the surface and the grid toward a hue. A small saturation change keeps it the same theme. */
function shiftHue(base, target, amount, satStep) {
  if (gridIsLocked(base)) {
    base.surfaceHue = limitedHue(base.surfaceHue, target, 10);
    base.knobHue = limitedHue(base.knobHue, target, 10);
    base.surfaceSat = clamp(base.surfaceSat + satStep * 0.2, 0.05, 0.45);
    return;
  }
  base.surfaceHue = moveHue(base.surfaceHue, target, amount);
  base.gridHue = moveHue(base.gridHue, target, amount * 0.65);
  if (base.knobHue != null) base.knobHue = moveHue(base.knobHue, target, amount * 0.65);
  base.surfaceSat = clamp(base.surfaceSat + satStep, 0.05, 0.45);
  base.gridSat = clamp((base.gridSat || 0.3) + satStep, 0.12, 0.72);
}

/** A small RGB push. Saturation stays close, so the theme is nudged rather than replaced. */
function nudgeChannels(hue, sat, dr, dg, db) {
  const rgb = hslToRgb(hue, Math.max(sat, 0.03), 0.34);
  const next = [
    clamp(rgb[0] + dr, 0, 255),
    clamp(rgb[1] + dg, 0, 255),
    clamp(rgb[2] + db, 0, 255),
  ];
  const [h, s] = rgbToHsl(next[0], next[1], next[2]);
  return { hue: h, sat: clamp(sat + Math.max(0, s - sat) * 0.4, 0.03, Math.min(0.62, sat + 0.1)) };
}

function freshIntent() {
  return {
    surfaceWord: 'charcoal',
    surfaceHue: 210,
    surfaceSat: 0.08,
    gridExplicit: false,
    gridWord: '',
    gridHue: 200,
    gridSat: 0.28,
    letterHue: null,
    letterWord: '',
    knobHue: null,
    light: false,
    lightBias: 0,
    warm: false,
    material: 'plain',
  };
}

function hueDistance(a, b) {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
}

function nearestWord(hue, sat) {
  if (sat < 0.12) return 'charcoal';
  let best = 'brown';
  let bestDistance = 999;
  for (const [name, spec] of Object.entries(COLORS)) {
    if (!(name in DESIGN) || spec.light || spec.neutral) continue;
    const distance = hueDistance(spec.hue, hue);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = name;
    }
  }
  return best;
}

export function themeNameFrom(intent, text) {
  const raw = String(text || '').toLowerCase();
  const word = intent.surfaceWord || wordsOf(raw).slice(0, 2).join(' ') || 'Custom';
  if (intent.fromImage && intent.imageSurface) {
    const parts = [titleCase(intent.imageSurface)];
    if (intent.imageAccent && intent.imageAccent !== intent.imageSurface) parts.push(titleCase(intent.imageAccent));
    if (intent.knobWord && intent.knobWord !== intent.imageAccent && intent.knobWord !== intent.imageSurface) {
      parts.push(titleCase(intent.knobWord));
    }
    if (intent.gridWord && intent.gridWord !== intent.imageSurface && intent.gridWord !== intent.imageAccent && intent.gridWord !== intent.knobWord) {
      parts.push(`${titleCase(intent.gridWord)} Grid`);
    }
    return parts.join(' ');
  }
  if (intent.knobWord && intent.gridWord && intent.surfaceWord && intent.knobWord !== intent.gridWord) {
    return titleCase(`${intent.surfaceWord} ${intent.knobWord} ${intent.gridWord} Grid`);
  }
  if (intent.knobWord && intent.surfaceWord && intent.knobWord !== intent.surfaceWord) {
    return titleCase(`${intent.surfaceWord} ${intent.knobWord}`);
  }
  if (intent.accentWord && intent.gridWord && intent.surfaceWord
    && intent.accentWord !== intent.gridWord && intent.accentWord !== intent.surfaceWord) {
    return titleCase(`${intent.surfaceWord} ${intent.accentWord} ${intent.gridWord} Grid`);
  }
  if (intent.gridExplicit && intent.gridWord && intent.surfaceWord && intent.gridWord !== intent.surfaceWord) {
    const name = `${intent.warm ? 'Warm ' : ''}${intent.surfaceWord} ${intent.gridWord}`;
    return titleCase(name);
  }
  if (/\bdark\b/.test(raw) && word !== 'charcoal' && word !== 'black' && word !== 'graphite') return titleCase(`Dark ${word}`);
  if (intent.gridExplicit && intent.gridWord && !intent.surfaceWord) return titleCase(`${intent.gridWord} Grid`);
  const prefix = intent.warm && !word.startsWith('warm') ? 'Warm ' : '';
  return titleCase(`${prefix}${word}`.trim());
}

function alphaOf(name, fallback = 255) {
  const stored = baseColours[name];
  if (!stored) return fallback;
  return parseInt(stored.slice(6), 16);
}

function paint(colors, name, rgb, alpha) {
  if (!(name in baseColours)) return;
  colors[name] = hexFromRgb(rgb, alpha ?? alphaOf(name));
}

function surfaceStops(intent) {
  if (intent.light) {
    return {
      'UI-back': 90, 'Hull 0': 88, 'Hull 1': 89, 'Hull 2': 90, 'Hull 3': 91, 'Hull 4': 92, 'Hull 5': 93, 'Hull 6': 94,
      'Rack Pattern': 91, 'Rack Fill': 94, 'Module Panel BG': 93, 'Module-UI-bg': 92, 'Topbar': 88,
      'Grid Console Bg': 92, 'HeadCellMenu': 86, 'PalHeaderBack': 89, 'Bottom Dark Panel': 86,
      'Editor Well': 84, 'Overlay BG': 88, 'Grid Inactive': 87, 'Module Panel': 96, 'Module Panel Mono': 96,
      'Bottom Panel': 93, 'IconCellsBG': 95, 'tabs bg': 94, 'PB-Search-BG': 97, 'ModMatrix-bg': 92,
      'Editor-Scroll': 90, 'Module Panel Inv': 89, 'Spline Frame': 80, 'Grid Cell Bg': 90,
      'Knob-Dark': 78, 'Knob-Volume': 90, 'Knob-Mid-2': 88, 'ModMatrix-normal': 86, 'Knob-Companion': 70,
    };
  }
  const bias = intent.lightBias;
  const out = {};
  for (const [name, level] of Object.entries(SURFACE_L)) out[name] = clamp(level + bias, 5, 42);
  return out;
}

function fitAgainst(hue, sat, bg, need, preferLight) {
  const levels = preferLight
    ? Array.from({ length: 36 }, (_v, i) => 96 - i)
    : Array.from({ length: 40 }, (_v, i) => 28 + i);
  let best = null;
  for (const level of levels) {
    const rgb = hslToRgb(hue, sat, level / 100);
    const ratio = wcag(rgb, bg);
    if (ratio >= need) return rgb;
    if (!best || ratio > best.ratio) best = { rgb, ratio };
  }
  return best.rgb;
}

function fitGrid(wellRgb, lineHue, lineSat, gridHue, gridSat) {
  const wellIsLight = wcag([255, 255, 255], wellRgb) < wcag([0, 0, 0], wellRgb);
  const lineLevels = wellIsLight ? range(8, 46, 2) : range(58, 94, 2);
  const gridLevels = wellIsLight ? range(18, 60, 2) : range(30, 70, 2);
  const alphas = [255, 230, 200, 170];
  let best = null;
  for (const lineL of lineLevels) {
    const line = hslToRgb(lineHue, lineSat, lineL / 100);
    for (const gridL of gridLevels) {
      for (const alpha of alphas) {
        const gridRgb = hslToRgb(gridHue, gridSat, gridL / 100);
        const gridHex = hexFromRgb(gridRgb, alpha);
        const composited = composite(gridHex, wellRgb);
        const onWell = wcag(line, wellRgb);
        const onGrid = wcag(line, composited);
        const gridOnWell = wcag(composited, wellRgb);
        if (onWell >= 3.05 && onGrid >= 3.05 && gridOnWell >= 3.05) {
          const score = Math.min(onWell, onGrid, gridOnWell) + alpha / 40;
          if (!best || score > best.score) best = { line, gridRgb, alpha, score };
        }
      }
    }
  }
  if (best) return best;
  const line = hslToRgb(lineHue, Math.min(lineSat, 0.25), wellIsLight ? 0.16 : 0.86);
  const gridRgb = hslToRgb(gridHue, gridSat, wellIsLight ? 0.42 : 0.52);
  return { line, gridRgb, alpha: 255, score: 0 };
}

function composite(hex, bg) {
  const [r, g, b, a] = rgba(hex);
  const alpha = a / 255;
  return [r * alpha + bg[0] * (1 - alpha), g * alpha + bg[1] * (1 - alpha), b * alpha + bg[2] * (1 - alpha)];
}

function range(from, to, step) {
  const out = [];
  for (let n = from; n <= to; n += step) out.push(n);
  return out;
}

function fitTrace(hue, sat, wellRgb, startAlpha) {
  for (const alpha of [startAlpha, 200, 220, 240, 255]) {
    for (let level = 48; level <= 78; level += 2) {
      const rgb = hslToRgb(hue, sat, level / 100);
      const shown = composite(hexFromRgb(rgb, alpha), wellRgb);
      if (wcag(shown, wellRgb) >= 3.05) return { rgb, alpha };
    }
  }
  return { rgb: hslToRgb(hue, sat, 0.72), alpha: 255 };
}

function hueDist(a, b) {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
}

function hueOutsideStock(hue, accentHue) {
  let next = hue;
  for (let step = 0; step < 12; step++) {
    if (!isStockAccentHex(hexFromRgb(hslToRgb(next, 0.5, 0.55)), accentHue)) return next;
    next = (next + 16) % 360;
  }
  return accentHue;
}

function rgbOutsideStock(accentHue, offset, sat, light) {
  let hue = (accentHue + offset + 360) % 360;
  let rgb = hslToRgb(hue, sat, light);
  for (let step = 0; step < 10 && isStockAccentHex(hexFromRgb(rgb), accentHue); step++) {
    hue = (hue + 16) % 360;
    rgb = hslToRgb(hue, sat, light);
  }
  return rgb;
}

const modCache = new Map();

function themeMods(accentHue, bottomRgb, accentRgb) {
  const key = `${Math.round(accentHue)}:${bottomRgb.map((n) => Math.round(n)).join(',')}:${accentRgb.map((n) => Math.round(n)).join(',')}`;
  if (modCache.has(key)) return modCache.get(key);
  // Same hue as the accent. Lightness and saturation are the only differences.
  const steps = [
    ['LFO', 0.78, 0.66],
    ['Env', 0.62, 0.52],
    ['Mapper', 0.32, 0.66],
    ['MSEG', 0.48, 0.5],
    ['ModMath', 0.32, 0.82],
  ];
  const minDe = (set) => {
    const names = Object.keys(set);
    let low = 99;
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        for (const mode of ['normal', 'protan', 'deutan', 'tritan']) {
          const a = mode === 'normal' ? set[names[i]] : simulate(set[names[i]], mode);
          const b = mode === 'normal' ? set[names[j]] : simulate(set[names[j]], mode);
          low = Math.min(low, de2000(a, b));
        }
      }
    }
    return low;
  };
  const placed = {};
  for (const [name, sat, light] of steps) {
    let chosen = null;
    for (let lift = 0; lift <= 0.24 && !chosen; lift += 0.02) {
      for (const sign of [1, -1]) {
        const l = clamp(light + sign * lift, 0.48, 0.84);
        const rgb = hslToRgb(accentHue, sat, l);
        if (wcag(rgb, bottomRgb) < 3.05) continue;
        const set = { ...placed, [name]: rgb };
        if (Object.keys(set).length > 1 && minDe(set) < 8) continue;
        chosen = rgb;
        break;
      }
    }
    placed[name] = chosen || hslToRgb(accentHue, sat, Math.max(light, 0.62));
  }
  modCache.set(key, placed);
  return placed;
}

function wireColors(accentHue) {
  const names = ['WireC1', 'WireC2', 'WireC3', 'WireC4', 'WireC5', 'WireC6'];
  const offsets = [-12, -8, -4, 4, 8, 12];
  return names.map((name, index) => {
    let hue = (accentHue + offsets[index]) % 360;
    let rgb = hslToRgb(hue, 0.42, 0.58);
    for (let step = 0; step < 16 && (isStockAccentHex(hexFromRgb(rgb), accentHue) || isStockSourceHex(hexFromRgb(rgb), accentHue)); step++) {
      hue = (hue + 14) % 360;
      rgb = hslToRgb(hue, 0.42, 0.58);
    }
    return [name, rgb];
  });
}

export function buildPalette(description, options = {}) {
  const text = String(description || '').trim().slice(0, 500);
  if (!text) throw new Error('Describe the theme first.');
  let intent = readIntent(text, options.previous || null);
  if (intent.unknown?.length && !options.imageFirst) {
    const error = new Error(unknownMessage());
    error.code = 'unknown';
    throw error;
  }
  const pulled = pullImage(options.imageColors);
  const relative = options.previous && /\b(warmer|cooler|colder|darker|lighter|brighter|dimmer|more|less|instead)\b/i.test(text);
  if (pulled && !relative && (options.imageFirst || !namedColors(text).length)) {
    intent = {
      ...intent,
      light: false,
      surfaceHue: pulled.surfaceHue,
      surfaceSat: pulled.surfaceSat,
      gridHue: intent.gridExplicit && !options.imageFirst ? intent.gridHue : pulled.accentHue,
      gridSat: intent.gridExplicit && !options.imageFirst ? intent.gridSat : pulled.accentSat,
      gridExplicit: true,
      gridWord: options.imageFirst ? '' : intent.gridWord,
      fromImage: Boolean(options.imageFirst),
      imageSurface: options.imageFirst ? pulled.imageSurface : '',
      imageAccent: options.imageFirst ? pulled.imageAccent : '',
    };
  }
  if (intent.light) {
    const error = new Error(LIGHT_THEME_MESSAGE);
    error.code = 'light';
    error.detail = 'Light themes stay off. The contrast check is fitted for dark panels, and the slot masks were captured on a dark Charcoal window.';
    throw error;
  }
  const stops = surfaceStops(intent);
  const sat = intent.light ? clamp(intent.surfaceSat * 0.45, 0.04, 0.22) : intent.surfaceSat;
  const colors = {};
  for (const [name, level] of Object.entries(stops)) {
    paint(colors, name, hslToRgb(intent.surfaceHue, sat * (name.startsWith('Hull') ? 0.7 : 1), level / 100));
  }
  // FX headers, FX bodies, the button bar, and slot dividers all read Bottom Dark Panel.
  paint(colors, 'Bottom Dark Panel', rgba(colors['Module Panel']).slice(0, 3), 255);
  // Zebra draws Grid Console Bg about 2 channels darker than the stored value.
  // The on-screen grid sits 7 above the theme background, so store background + 9.
  const background = rgba(colors['UI-back']).slice(0, 3).map((channel) => Math.round(channel));
  paint(colors, 'Grid Console Bg', background.map((channel) => Math.min(255, channel + 9)), 255);

  const panel = rgba(colors['Module Panel']).slice(0, 3);
  const bottom = rgba(colors['Bottom Panel']).slice(0, 3);
  const well = rgba(colors['Editor Well']).slice(0, 3);
  const displayBg = baseColours['Module Display BG'];
  const display = composite(displayBg, panel);

  const neutralKnobs = intent.knobWord === 'white' || intent.knobWord === 'paper';
  const neutralLetter = intent.letterWord === 'white' || intent.letterWord === 'paper';
  const nearWhite = () => hslToRgb(210, 0.03, 0.9);
  const gridSeparate = !neutralKnobs && intent.accentWord && intent.gridWord && intent.accentWord !== intent.gridWord && intent.knobHue != null;
  const accentHue = gridSeparate ? intent.knobHue : intent.gridHue;
  const accentSat = clamp(Math.max(intent.gridSat, 0.48), 0.42, 0.72);
  const letterHue = intent.letterWord ? intent.letterHue : accentHue;
  const letterSat = intent.letterWord ? 0.2 : (intent.light ? 0.06 : 0.14);
  const letterPreferLight = !intent.light;
  let label = neutralLetter ? nearWhite() : fitAgainst(letterHue, letterSat, panel, 4.6, letterPreferLight);
  if (!neutralLetter && wcag(label, bottom) < 4.6) label = fitAgainst(letterHue, letterSat, wcag(label, bottom) < wcag(label, panel) ? bottom : panel, 4.6, letterPreferLight);
  if (!neutralLetter) {
    for (let i = 0; i < 12 && (wcag(label, panel) < 4.55 || wcag(label, bottom) < 4.55); i++) {
      label = label.map((channel) => (letterPreferLight ? channel + (255 - channel) * 0.15 : channel * 0.85));
    }
  }
  const labelAlpha = Math.max(alphaOf('Module-Label White'), wcag(label, panel) < 4.6 ? 255 : 230);
  paint(colors, 'Module-Label White', label, labelAlpha);
  paint(colors, 'Preset Label', label, alphaOf('Preset Label'));
  paint(colors, 'Preset Text', label, 255);
  paint(colors, 'FX Grid Txt On', label, 255);

  let max = fitAgainst(letterHue, letterSat * 0.45, panel, 4.6, letterPreferLight);
  if (wcag(max, display) < 4.6) max = fitAgainst(letterHue, letterSat * 0.45, display, 4.6, letterPreferLight);
  paint(colors, 'Module-Max White', max, 255);
  paint(colors, 'Tooltip', max, 255);
  paint(colors, 'Zebra-Logo', max, alphaOf('Zebra-Logo'));

  const knobHue = neutralKnobs ? accentHue : (intent.knobHue ?? accentHue);
  const knob = fitAccent(knobHue, accentSat, panel, 3.15);
  const knobBody = neutralKnobs ? nearWhite() : knob;
  paint(colors, 'Knob-Mid', knobBody, 255);
  paint(colors, 'Knob-Volume', hslToRgb(accentHue, accentSat * 0.45, intent.light ? 0.62 : 0.3), 255);

  const lineHue = accentHue;
  const lineSat = clamp(accentSat * 0.55, 0.2, 0.55);
  const grid = fitGrid(well, lineHue, lineSat, intent.gridHue, intent.gridSat);
  paint(colors, 'Editor Line', grid.line, 255);
  paint(colors, 'Editor Grid', grid.gridRgb, grid.alpha);
  paint(colors, 'Spline-MinGrid', grid.gridRgb, grid.alpha);
  paint(colors, 'Spline-MaxGrid', grid.gridRgb, Math.min(255, grid.alpha));
  paint(colors, 'Editor-GridThick', grid.gridRgb, Math.min(255, Math.max(grid.alpha, 180)));
  paint(colors, 'Grid Lines', grid.gridRgb, Math.min(255, Math.max(grid.alpha, 160)));
  paint(colors, 'Grid-Display', grid.line, 255);
  paint(colors, 'Grid-Label', grid.line, 255);

  const osc = knob;
  const filter = knob;
  for (const name of [
    'Grp-Osc-100', 'Grp-Filters-100', 'Filter Curve', 'Filter Red', 'Filter Accent',
    'Grp-Mixer', 'Grp-Physical', 'Grp-Manglers', 'Grp-TimeFX',
  ]) paint(colors, name, knob, 255);
  paint(colors, 'Grp-Osc-75', knob, alphaOf('Grp-Osc-75'));
  paint(colors, 'Grp-Filters-50', knob, alphaOf('Grp-Filters-50'));
  paint(colors, 'Grp-Filters-25', knob, alphaOf('Grp-Filters-25'));
  paint(colors, 'Filter Red Trans', knob, alphaOf('Filter Red Trans'));

  const oscTrace = fitTrace(accentHue, accentSat, well, Math.max(alphaOf('Grp-Osc-25'), 180));
  paint(colors, 'Grp-Osc-25', oscTrace.rgb, oscTrace.alpha);

  const mods = themeMods(accentHue, bottom, knob);
  paint(colors, 'LFO Text', mods.LFO, 255);
  paint(colors, 'LFO Accent', mods.LFO, 255);
  for (const [family, tiers] of Object.entries(FAMILY_TIERS)) {
    for (const [name] of tiers) paint(colors, name, mods[family], alphaOf(name));
  }
  const msegTrace = fitTrace(accentHue, 0.55, well, Math.max(alphaOf('ModColour_MS25'), 190));
  paint(colors, 'ModColour_MS25', msegTrace.rgb, msegTrace.alpha);

  const highlightAlpha = intent.material === 'gloss' ? 0xe0 : intent.material === 'matte' ? 0x90 : 0xc8;
  paint(colors, 'Knob-Highlight', knobBody, highlightAlpha);
  const edgeAlpha = intent.material === 'gloss' ? 0xc0 : intent.material === 'matte' ? 0x80 : 0xa8;
  paint(colors, 'Module Edge Light', knob, edgeAlpha);

  paint(colors, 'ModColour_Default', label, 255);
  for (const name of ['ModColour_Def75', 'ModColour_Def50', 'ModColour_Def25', 'ModColour_Def15']) {
    paint(colors, name, label, alphaOf(name));
  }
  for (const [name, rgb] of wireColors(accentHue)) paint(colors, name, rgb, 255);
  coverStockAccents(colors, knob, osc, filter, rgba(colors.ModColour_Envelope).slice(0, 3));

  const merged = { ...baseColours, ...colors };
  let report = checkTheme(merged);
  if (!report.ok && report.rows.some((row) => !row.ok)) {
    nudgeFailures(colors, merged, report);
    report = checkTheme({ ...baseColours, ...colors });
  }
  if (!report.ok) {
    const failed = report.rows.filter((row) => !row.ok).map((row) => row.check);
    const pairs = report.low.map((pair) => `${pair.mode} ${pair.pair} ${pair.de}`);
    throw new Error(`Theme would be hard to read (${[...failed, ...pairs].join('; ') || 'check failed'}).`);
  }

  const theme_name = themeNameFrom(intent, text).slice(0, 48);
  const preview = previewOf(colors);
  return {
    theme_name,
    mood: text,
    description: text,
    intent,
    mod_families: {
      LFO: colors.ModColour_LFO.slice(0, 6),
      Env: colors.ModColour_Envelope.slice(0, 6),
      MSEG: colors.ModColour_MSEG.slice(0, 6),
      Mapper: colors.ModColour_Mapper.slice(0, 6),
      ModMath: colors.ModColour_ModMath.slice(0, 6),
    },
    colors,
    report: { ok: true, rows: report.rows, low: report.low },
    swatches: [preview.back, preview.panel, preview.well, preview.knob, preview.grid, preview.line].map((hex) => `#${hex.slice(0, 6)}`),
    preview,
  };
}

function paintAtStockLight(colors, name, sourceRgb) {
  if (!(name in baseColours) || colors[name]) return;
  const [, , l] = hexHue(baseColours[name]);
  const [h, s] = rgbToHsl(sourceRgb[0], sourceRgb[1], sourceRgb[2]);
  paint(colors, name, hslToRgb(h, clamp(Math.max(s, 0.22), 0.2, 0.72), l), alphaOf(name));
}

/** Slots the first pass does not touch, so Tau Ceti teal, lime, and orange would otherwise remain. */
function coverStockAccents(colors, accentRgb, oscRgb, filterRgb, envRgb) {
  const groups = [
    [accentRgb, [
      'CC unset', 'CC set', 'CC select', 'Effects HL', 'Spline Legende', 'Spline Normal',
      'Filter Rack HL', 'Modulators Assign', 'Filter Type Sel', 'MSLineSelect Color', 'MSEG Select',
      'EQ-fill', 'EQ-select', 'EQ-deselect', 'Morph Ghost', 'Morph Alt', 'ModMatrix-active',
      'ModMatrixBeamOut', 'Editor-GridThick', 'Grid-Display', 'Grid-Label', 'Spline Warp Area',
    ]],
    [oscRgb, ['Knob-Osc-CM', 'Modulators HL', 'Modulators Txt', 'Grid InOut', 'SplineSetSel ', 'Pref-Midi1', 'Pref-Midi2', 'Pref-Midi3', 'Utility-Meter-0']],
    [filterRgb, ['Spline Select', 'Spline Warp', 'Curve Select', 'Matrix-Text', 'LFO Accent', 'MSCurveCtrl', 'GuideC3', 'Utility-Meter-1', 'Utility-Meter-Fill']],
    [envRgb, ['GuideC1', 'GuideC2', 'Quant-Key-Act', 'EQ-Lbl', 'Noise Acc 2', 'LFO Text', 'Noise Disp Txt', 'ModColour_MS-DispBG', 'ModColour_MS10', 'Utility-Meter-2']],
  ];
  for (const [rgb, names] of groups) {
    for (const name of names) paintAtStockLight(colors, name, rgb);
  }
}

function nudgeFailures(colors, merged, report) {
  for (const row of report.rows) {
    if (row.ok) continue;
    if (row.fg.startsWith('ModColour_')) continue;
    const current = merged[row.fg];
    if (!current) continue;
    const [h, s, l] = hexHue(current);
    const lighter = l < 0.55;
    const next = hslToRgb(h, s, clamp(l + (lighter ? 0.08 : -0.08), 0.05, 0.96));
    paint(colors, row.fg, next, 255);
    merged[row.fg] = colors[row.fg];
  }
}

function shownMaterial(colors, parent, elementHex) {
  const next = colors[parent];
  const element = retintHex(baseColours[parent], next, elementHex);
  return over(element, rgba(next).slice(0, 3)).map((n) => Math.round(n).toString(16).padStart(2, '0')).join('');
}

/** Module plates in Zebra are the panel darkened by the graphic's shadow stack. */
function shadedPlate(parentHex, compositedSix) {
  const parent = rgba(parentHex).slice(0, 3);
  const comp = [0, 2, 4].map((i) => parseInt(compositedSix.slice(i, i + 2), 16));
  return parent.map((channel, i) => Math.round(channel * 0.84 * 0.6 + comp[i] * 0.84 * 0.4))
    .map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0'))
    .join('');
}

function previewOf(colors) {
  const six = (name) => colors[name].slice(0, 6);
  const panel = shadedPlate(colors['Module Panel'], shownMaterial(colors, 'Module Panel', '41474990'));
  return {
    back: [0, 2, 4].map((i) => {
      const channel = parseInt(colors['Grid Console Bg'].slice(i, i + 2), 16) - 2;
      return Math.max(0, channel).toString(16).padStart(2, '0');
    }).join(''),
    fx: six('Bottom Dark Panel'),
    panel,
    chip: panel,
    well: six('Editor Well'),
    rack: shownMaterial(colors, 'Rack Pattern', '191c1fff'),
    label: six('Module-Label White'),
    max: six('Module-Max White'),
    grid: six('Editor Grid'),
    line: six('Editor Line'),
    osc: six('Knob-Osc-CM'),
    filter: six('Grp-Filters-100'),
    knob: six('Knob-Mid'),
    ring: six('Knob-Mid'),
    lfo: six('ModColour_LFO'),
    env: six('ModColour_Envelope'),
    mseg: six('ModColour_MSEG'),
    mapper: six('ModColour_Mapper'),
    math: six('ModColour_ModMath'),
    time: six('Grp-TimeFX'),
    knobFace: six('Knob-Volume'),
    top: six('Topbar'),
    morph: morphTone(colors['Module Panel'], 0.015, 0.536),
    morphTitle: morphTone(colors['Module Panel'], 0.02, 0.747),
  };
}

/** Curve Morph dots sit near #898888. The title sits near #c0bdbe. */
function morphTone(panelHex, sat, light) {
  const [h, s] = rgbToHsl(...rgba(panelHex).slice(0, 3));
  return hslToRgb(h, Math.min(sat, s), light)
    .map((channel) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, '0'))
    .join('');
}

function fitAccent(hue, sat, bg, need) {
  let best = null;
  for (let level = 40; level <= 74; level += 2) {
    const rgb = hslToRgb(hue, sat, level / 100);
    const ratio = wcag(rgb, bg);
    if (ratio < need) continue;
    const score = ratio - Math.abs(level - 58) / 30;
    if (!best || score > best.score) best = { rgb, score };
  }
  return best ? best.rgb : fitAgainst(hue, sat, bg, need, true);
}

function pullImage(list) {
  const parsed = [];
  for (const value of list || []) {
    const hex = String(value || '').replace('#', '');
    if (!/^[0-9a-f]{6}$/i.test(hex)) continue;
    const [h, s, l] = hexHue(hex);
    parsed.push({ h, s, l });
  }
  if (!parsed.length) return null;
  const accent = [...parsed].filter((color) => color.s >= 0.15 && color.l > 0.1 && color.l < 0.92)
    .sort((a, b) => b.s - a.s)[0] || parsed[0];
  const surface = parsed.find((color) => color !== accent) || accent;
  const labels = imageLabels(parsed);
  return {
    surfaceHue: surface.s < 0.18 ? accent.h : surface.h,
    surfaceSat: surface.s < 0.18 ? 0.05 : clamp(surface.s, 0.12, 0.42),
    accentHue: accent.h,
    accentSat: clamp(Math.max(accent.s, 0.45), 0.4, 0.7),
    imageSurface: labels.surface,
    imageAccent: labels.accent,
  };
}

/** Name a picture from its dominant colours. A neutral shadow is not the name. */
function imageLabels(parsed) {
  const tan = new Set(['sand', 'brass', 'mustard', 'amber', 'gold', 'bronze']);
  const inRange = parsed.filter((color) => color.s >= 0.15 && color.l > 0.1 && color.l < 0.92);
  const chromatic = inRange.length ? inRange : parsed.filter((color) => color.s >= 0.15);
  if (!chromatic.length) return { surface: 'charcoal', accent: '' };
  const lead = chromatic[0];
  let surface = nearestWord(lead.h, lead.s);
  let accent = '';
  for (const color of chromatic) {
    if (color === lead || hueDistance(color.h, lead.h) <= 18) continue;
    const word = nearestWord(color.h, color.s);
    if (word !== surface) {
      accent = word;
      break;
    }
  }
  if (tan.has(surface) && (!accent || tan.has(accent))) {
    surface = 'sand';
    accent = '';
  }
  return { surface, accent };
}

export function folderName(themeName) {
  const clean = String(themeName || 'Custom').replace(/[^\w .'-]+/g, '').replace(/\s+/g, ' ').trim();
  return clean.slice(0, 48) || 'Custom';
}

/** Product names that must never appear in a theme or folder name. */
export const THEME_BRAND = /\b(serum|vital|juno|roland|xfer|arturia|pigments|massive|diva|hive|zebra|phase\s*plant|phaseplant|kilohearts)\b/i;

export function themeNameAllowed(name) {
  return !THEME_BRAND.test(String(name || ''));
}

/** Keep a folder name only when it is free of product names. Otherwise use the fallback. */
export function safeThemeFolderName(themeName, fallback = 'Custom') {
  const requested = folderName(themeName);
  if (themeNameAllowed(themeName) && themeNameAllowed(requested)) return requested;
  const safe = folderName(fallback);
  if (themeNameAllowed(fallback) && themeNameAllowed(safe)) return safe;
  return 'Custom';
}

