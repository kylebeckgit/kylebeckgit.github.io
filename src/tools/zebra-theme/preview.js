/** Recolor a Tau Ceti capture in the browser. Layout stays. Colors change. */

import { hslToRgb, rgbToHsl } from './color.js';

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

function parseHex(hex) {
  const h = String(hex || '').replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/**
 * Tau Ceti hues in the capture. Every one of these is repainted from the same
 * palette slots that are written into the theme zip.
 */
export function classifyPixel(r, g, b) {
  if (Math.max(r, g, b) < 18) return 'back';
  const [h, s, l] = rgbToHsl(r, g, b);
  const chromatic = s >= 0.32 || (s >= 0.18 && l >= 0.34 && l <= 0.72 && (h < 55 || (h >= 70 && h <= 230) || h >= 250));
  if (chromatic) {
    if (h >= 70 && h < 115) return 'lfo';
    if (h >= 115 && h < 158) return 'osc';
    if (h >= 158 && h <= 230) {
      if (s >= 0.5 && l >= 0.32 && l <= 0.72) return 'env';
      return l >= 0.6 ? 'line' : 'grid';
    }
    if (h >= 250 && h <= 345) return 'mapper';
    if (h >= 8 && h < 55) return s >= 0.75 && l < 0.42 ? 'mseg' : 'filter';
    if (h < 8 || h > 345) return 'math';
  }
  if (l < 0.16 && s < 0.26 && h >= 165 && h <= 235) return 'rack';
  if (l >= 0.78) return 'max';
  if (l >= 0.52 || (l >= 0.42 && s < 0.12)) return 'label';
  // Neutral chrome is not a knob face. That misread turned cables and header text into accent.
  if (l >= 0.3 && s >= 0.12) return 'knob';
  if (l >= 0.16) return 'panel';
  if (l >= 0.09) return 'well';
  return 'back';
}

function paintExact(role, preview) {
  return parseHex(preview[role] || preview.panel);
}

function paintRole(role, sourceL, preview) {
  const hex = preview[role] || preview.panel;
  const [h, s, l] = rgbToHsl(...parseHex(hex));
  const neutral = role === 'back' || role === 'well' || role === 'panel' || role === 'rack' || role === 'top' || role === 'chip';
  const outL = clamp(l * (neutral ? 0.86 : 0.78) + sourceL * (neutral ? 0.14 : 0.22), 0, 1);
  const outS = s;
  return hslToRgb(h, outS, outL).map((channel) => clamp(Math.round(channel), 0, 255));
}

function mix(a, b, t) {
  const k = clamp(t, 0, 1);
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ];
}

/** The curve editor in the Tau Ceti capture. Soft gray grid lines live here. */
const PLOT = { x0: 158, y0: 856, x1: 668, y1: 1036 };

function inPlot(x, y) {
  return x >= PLOT.x0 && x < PLOT.x1 && y >= PLOT.y0 && y < PLOT.y1;
}

/**
 * Flat well, clean grid lines, and the curve. The capture's grid is a faint
 * texture; painting those pixels as saturated accents turns it into speckle.
 */
function paintPlot(r, g, b, preview) {
  const [, s, l] = rgbToHsl(r, g, b);
  const well = parseHex(preview.well);
  const grid = parseHex(preview.grid);
  const line = parseHex(preview.line);
  const curve = (s >= 0.4 && l >= 0.28) || (l >= 0.55 && s >= 0.2);
  if (curve) return mix(well, line, clamp(Math.max((s - 0.15) / 0.5, (l - 0.22) / 0.55), 0, 1));
  if (l <= 0.15) return well;
  return mix(well, grid, clamp((l - 0.15) / 0.26, 0, 1));
}

/** Factory graphics with no colour binding. Zebra keeps these pixels. */
const CHIPS = { x0: 590, y0: 100, x1: 800, y1: 400 };
const MORPH = { x0: 28, y0: 968, x1: 155, y1: 1072 };
const LANES = { x0: 1180, y0: 1040, x1: 1520, y1: 1115 };
const ENV_STACK = { x0: 1080, y0: 40, x1: 1560, y1: 700 };
const FILTER_GRAPH = { x0: 30, y0: 470, x1: 220, y1: 640 };
const MAPPER = { x0: 1180, y0: 760, x1: 1560, y1: 980 };
const CONSOLE = { x0: 590, y0: 60, x1: 1020, y1: 820 };

function inside(box, x, y) {
  return x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1;
}

const CHROMATIC = new Set(['env', 'lfo', 'osc', 'filter', 'mseg', 'mapper', 'math', 'line', 'grid']);

/** Chip names Zebra draws in a dull accent, one colour so the strokes stay solid. */
function warmInk(ringHex) {
  const [hue] = rgbToHsl(...parseHex(ringHex));
  const tone = (sat, light) => hslToRgb(hue, sat, light).map((channel) => clamp(Math.round(channel), 0, 255));
  return { osc: tone(0.12, 0.46), comb: tone(0.22, 0.60) };
}

/**
 * One pixel. Surfaces use the shaded plate Zebra draws. Chips, rings, edges,
 * mapper icons and LFO labels use the same accent the zip writes. Dashed
 * editor chrome outside the curve plot stays with the panel.
 */
export function recolorRgb(r, g, b, preview, x, y) {
  if (inPlot(x, y)) return paintPlot(r, g, b, preview);
  const role = classifyPixel(r, g, b);
  const [, sourceS, sourceL] = rgbToHsl(r, g, b);
  const placed = typeof x === 'number';
  if (placed && inside(MORPH, x, y) && g > r && g + 2 >= b && Math.max(r, g, b) < 40 && sourceL < 0.2) {
    return parseHex(preview.morph);
  }
  if (placed && inside(MORPH, x, y) && role === 'label') {
    return parseHex(preview.morphTitle);
  }
  if (placed && x >= 1020 && x < 1120 && sourceS >= 0.38 && sourceL >= 0.32 && sourceL < 0.9) {
    if (y >= 40 && y < 560) return paintExact('env', preview);
    if (y >= 580 && y < 720) return paintExact('lfo', preview);
  }
  if (placed && inside(CHIPS, x, y)) {
    const ink = warmInk(preview.ring);
    const noiseLabel = y >= 108 && y < 122 && sourceL >= 0.4;
    const oscLabel = y >= 140 && y < 156 && sourceL >= 0.36;
    const filterLabel = y >= 204 && y < 218 && sourceL >= 0.32;
    const combLabel = y >= 236 && y < 252 && sourceL >= 0.34;
    const filter2Label = y >= 300 && y < 316 && sourceL >= 0.34;
    if (noiseLabel) return paintExact('ring', preview);
    if (oscLabel) return ink.osc;
    if (filterLabel) return [0xba, 0xb8, 0xb8];
    if (combLabel || filter2Label) return ink.comb;
    if (sourceS < 0.18 && sourceL >= 0.45) return [0xba, 0xb8, 0xb8];
    if (sourceL >= 0.16) return parseHex(preview.back);
  }
  if (placed && inside(CONSOLE, x, y) && !inside(CHIPS, x, y) && sourceL >= 0.06 && sourceL < 0.16 && sourceS < 0.28) {
    return paintExact('back', preview);
  }
  if (placed && y >= 820 && sourceS < 0.32 && sourceL >= 0.14 && sourceL <= 0.22) {
    const dark = Math.max(Math.abs(r - 0x25), Math.abs(g - 0x31), Math.abs(b - 0x3a));
    const plate = Math.max(Math.abs(r - 0x27), Math.abs(g - 0x33), Math.abs(b - 0x3c));
    if (dark <= 2 && dark < plate) return paintExact('fx', preview);
  }
  if (!placed || !CHROMATIC.has(role)) return paintRole(role, sourceL, preview);
  if (inside(ENV_STACK, x, y) && (role === 'env' || role === 'lfo')) return paintRole(role, sourceL, preview);
  if (inside(FILTER_GRAPH, x, y) && role === 'filter') return paintRole('filter', sourceL, preview);
  if (inside(MAPPER, x, y) && role === 'mapper') return paintRole('mapper', sourceL, preview);
  if (role === 'line' || (role === 'grid' && sourceL >= 0.5)) return paintRole(role, sourceL, preview);
  if (role === 'grid') return paintRole('panel', sourceL, preview);
  if (role === 'env' && sourceL >= 0.34) return paintRole('ring', sourceL, preview);
  return paintRole(role, sourceL, preview);
}

/** Recolor ImageData in place from a palette.preview map. */
export function recolorImageData(image, preview) {
  const data = image.data;
  const width = image.width;
  for (let i = 0; i < data.length; i += 4) {
    const pixel = i / 4;
    const x = width ? pixel % width : undefined;
    const y = width ? Math.floor(pixel / width) : undefined;
    const [nr, ng, nb] = recolorRgb(data[i], data[i + 1], data[i + 2], preview, x, y);
    data[i] = nr;
    data[i + 1] = ng;
    data[i + 2] = nb;
  }
  return image;
}

export async function loadCapture(src) {
  const image = new Image();
  image.decoding = 'async';
  const ready = new Promise((resolve, reject) => {
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Preview image failed to load.'));
  });
  image.src = src;
  return ready;
}

export function drawRecolored(canvas, image, preview) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  canvas.width = image.naturalWidth || image.width;
  canvas.height = image.naturalHeight || image.height;
  ctx.drawImage(image, 0, 0);
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
  recolorImageData(frame, preview);
  ctx.putImageData(frame, 0, 0);
}

/** A few dominant colors from an uploaded image, for the palette. */
export function dominantColors(image, count = 4) {
  const canvas = document.createElement('canvas');
  const w = 48;
  const h = Math.max(1, Math.round(48 * (image.height / image.width)));
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const buckets = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const [hue, sat, light] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    if (light < 0.08 || light > 0.94) continue;
    const key = sat < 0.12 ? 'n' : String(Math.round(hue / 30) * 30);
    const bucket = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    bucket.n += 1;
    bucket.r += data[i];
    bucket.g += data[i + 1];
    bucket.b += data[i + 2];
    buckets.set(key, bucket);
  }
  return [...buckets.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, count)
    .map((bucket) => {
      const byte = (n) => Math.round(n / bucket.n).toString(16).padStart(2, '0');
      return `#${byte(bucket.r)}${byte(bucket.g)}${byte(bucket.b)}`;
    });
}
