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
  if (l >= 0.78) return 'max';
  if (l >= 0.52) return 'label';
  if (l >= 0.3) return 'knob';
  if (l >= 0.16) return 'panel';
  if (l >= 0.09) return 'well';
  return 'back';
}

function paintRole(role, sourceL, preview) {
  const hex = preview[role] || preview.panel;
  const [h, s, l] = rgbToHsl(...parseHex(hex));
  const neutral = role === 'back' || role === 'well' || role === 'panel' || role === 'rack' || role === 'top';
  const outL = clamp(l * (neutral ? 0.5 : 0.62) + sourceL * (neutral ? 0.5 : 0.38), 0, 1);
  const outS = neutral ? s : Math.max(s, 0.4);
  return hslToRgb(h, outS, outL).map((channel) => clamp(Math.round(channel), 0, 255));
}

/** One pixel, using the palette.preview map from the zip colors. */
export function recolorRgb(r, g, b, preview) {
  const role = classifyPixel(r, g, b);
  const [, , sourceL] = rgbToHsl(r, g, b);
  const [nr, ng, nb] = paintRole(role, sourceL, preview);
  return [nr, ng, nb];
}

/** Recolor ImageData in place from a palette.preview map. */
export function recolorImageData(image, preview) {
  const data = image.data;
  const roles = preview;
  for (let i = 0; i < data.length; i += 4) {
    const [nr, ng, nb] = recolorRgb(data[i], data[i + 1], data[i + 2], roles);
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
