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
 * Classify one Tau Ceti pixel. The capture is a cool charcoal UI with a cyan editor.
 * @returns {'back'|'panel'|'well'|'knob'|'label'|'max'|'grid'|'line'|'lfo'|'env'|'mseg'|'mapper'|'math'|'filter'|'osc'|''}
 */
export function classifyPixel(r, g, b) {
  const [h, s, l] = rgbToHsl(r, g, b);
  if (h >= 165 && h <= 215 && s >= 0.45 && l >= 0.35 && l <= 0.7) return 'env';
  if (h >= 155 && h <= 215 && s >= 0.1 && l >= 0.26) return l >= 0.58 ? 'line' : 'grid';
  if (h >= 70 && h <= 150 && s >= 0.28) return s >= 0.45 && l < 0.62 ? 'lfo' : 'osc';
  if ((h >= 10 && h <= 50) && s >= 0.35) return l >= 0.55 ? 'math' : (h < 32 ? 'filter' : 'mseg');
  if (h >= 250 && h <= 330 && s >= 0.18) return 'mapper';
  if ((h >= 340 || h <= 15) && s >= 0.25 && l > 0.4) return 'math';
  if (s < 0.22) {
    if (l >= 0.72) return 'max';
    if (l >= 0.55) return 'label';
    if (l >= 0.28) return 'knob';
    if (l >= 0.145) return 'panel';
    if (l >= 0.11) return 'well';
    return 'back';
  }
  return '';
}

function shade(roleHex, sourceL) {
  const [r, g, b] = parseHex(roleHex);
  const [h, s, l] = rgbToHsl(r, g, b);
  const next = clamp(l + (sourceL - l) * 0.28, 0, 1);
  const rgb = hslToRgb(h, s, next);
  return rgb.map((channel) => clamp(Math.round(channel), 0, 255));
}

/** Recolor ImageData in place from a palette.preview map. */
export function recolorImageData(image, preview) {
  const data = image.data;
  const roles = preview;
  for (let i = 0; i < data.length; i += 4) {
    const role = classifyPixel(data[i], data[i + 1], data[i + 2]);
    const hex = role && roles[role];
    if (!hex) continue;
    const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    const next = shade(hex, l);
    const keep = s < 0.05 && l > 0.92 ? 0.35 : 1;
    data[i] = Math.round(data[i] * (1 - keep) + next[0] * keep);
    data[i + 1] = Math.round(data[i + 1] * (1 - keep) + next[1] * keep);
    data[i + 2] = Math.round(data[i + 2] * (1 - keep) + next[2] * keep);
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
