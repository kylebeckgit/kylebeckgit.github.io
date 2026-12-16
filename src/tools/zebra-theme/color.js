/** Color math shared by the palette, the contrast check, and the preview. */

export function storedHex(value) {
  const v = String(value ?? '').replace('#', '').trim().toLowerCase();
  if (!/^[0-9a-f]{1,8}$/.test(v)) throw new Error(`bad stored color ${value}`);
  return v.padStart(8, '0');
}

export function paletteHex(value) {
  const v = String(value ?? '').replace('#', '').trim().toLowerCase();
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(v)) return null;
  return v;
}

export function rgba(hex) {
  const h = storedHex(hex);
  return [0, 2, 4, 6].map((i) => parseInt(h.slice(i, i + 2), 16));
}

export function hexFromRgb(rgb, alpha = 255) {
  const byte = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `${byte(rgb[0])}${byte(rgb[1])}${byte(rgb[2])}${byte(alpha)}`;
}

export function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

export function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360;
  s = clamp01(s);
  l = clamp01(l);
  if (s === 0) {
    const v = l * 255;
    return [v, v, v];
  }
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = h / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0; let g = 0; let b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = l - c / 2;
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

/** h in degrees, s 0-1, l 0-100, alpha 0-255. */
export function hslHex(h, s, lPercent, alpha = 255) {
  return hexFromRgb(hslToRgb(h, s, lPercent / 100), alpha);
}

export function hexHue(hex) {
  const v = String(hex ?? '').replace('#', '').trim().toLowerCase();
  const full = v.length <= 6 ? v.padStart(6, '0') + 'ff' : v.padStart(8, '0');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  return rgbToHsl(r, g, b);
}

export function clamp01(n) {
  return Math.max(0, Math.min(1, n));
}

export function moveHue(from, to, t) {
  const d = ((to - from + 540) % 360) - 180;
  return (from + d * t + 360) % 360;
}

/** Move a gradient stop with its parent. Neutral stops pick up the new hue. */
export function retintHex(oldParentHex, newParentHex, elementHex) {
  const oldP = rgba(oldParentHex);
  const newP = rgba(newParentHex);
  const el = rgba(elementHex);
  const [oh, os, ol] = rgbToHsl(oldP[0], oldP[1], oldP[2]);
  const [nh, ns, nl] = rgbToHsl(newP[0], newP[1], newP[2]);
  const [eh, es, elL] = rgbToHsl(el[0], el[1], el[2]);
  const hueShift = ((eh - oh + 540) % 360) - 180;
  const highlight = es < 0.16 && elL > ol + 0.05;
  const newH = (nh + (es < 0.16 ? 0 : hueShift) + 360) % 360;
  const scaled = os > 0.06 ? es * (ns / os) : es;
  const newS = highlight
    ? Math.min(0.08, ns * 0.15)
    : Math.max(0, Math.min(0.8, es < 0.18 ? Math.max(scaled, ns * 0.55) : scaled));
  const newL = highlight ? elL : Math.max(0, Math.min(1, nl + (elL - ol)));
  return hexFromRgb(hslToRgb(newH, newS, newL), el[3]);
}

export function over(fgHex, bgRgb) {
  const [r, g, b, a] = rgba(fgHex);
  const alpha = a / 255;
  return [r * alpha + bgRgb[0] * (1 - alpha), g * alpha + bgRgb[1] * (1 - alpha), b * alpha + bgRgb[2] * (1 - alpha)];
}

function lin(c) {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function lum(rgb) {
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
}

export function wcag(a, b) {
  const hi = Math.max(lum(a), lum(b));
  const lo = Math.min(lum(a), lum(b));
  return (hi + 0.05) / (lo + 0.05);
}

const CVD = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
};

function unlin(v) {
  v = Math.min(1, Math.max(0, v));
  return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
}

export function simulate(rgb, mode) {
  const l = rgb.map(lin);
  const m = CVD[mode];
  return [0, 1, 2].map((i) => unlin(m[i][0] * l[0] + m[i][1] * l[1] + m[i][2] * l[2]));
}

function lab(rgb) {
  const r = lin(rgb[0]);
  const g = lin(rgb[1]);
  const b = lin(rgb[2]);
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t) => (t > 0.008856 ? t ** (1 / 3) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/** CIEDE2000. Port of zt_check.py. */
export function de2000(c1, c2) {
  const [L1, a1, b1] = lab(c1);
  const [L2, a2, b2] = lab(c2);
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cb = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const h1 = (Math.atan2(b1, a1p) * 180 / Math.PI + 360) % 360;
  const h2 = (Math.atan2(b2, a2p) * 180 / Math.PI + 360) % 360;
  const dL = L2 - L1;
  const dC = C2p - C1p;
  let dh;
  if (C1p * C2p === 0) dh = 0;
  else if (Math.abs(h2 - h1) <= 180) dh = h2 - h1;
  else dh = h2 > h1 ? h2 - h1 - 360 : h2 - h1 + 360;
  const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin((dh / 2) * Math.PI / 180);
  const Lb = (L1 + L2) / 2;
  const Cbp = (C1p + C2p) / 2;
  let hb;
  if (C1p * C2p === 0) hb = h1 + h2;
  else if (Math.abs(h1 - h2) <= 180) hb = (h1 + h2) / 2;
  else hb = h1 + h2 < 360 ? (h1 + h2 + 360) / 2 : (h1 + h2 - 360) / 2;
  const rad = Math.PI / 180;
  const T = 1 - 0.17 * Math.cos((hb - 30) * rad) + 0.24 * Math.cos((2 * hb) * rad)
    + 0.32 * Math.cos((3 * hb + 6) * rad) - 0.2 * Math.cos((4 * hb - 63) * rad);
  const SL = 1 + 0.015 * (Lb - 50) ** 2 / Math.sqrt(20 + (Lb - 50) ** 2);
  const SC = 1 + 0.045 * Cbp;
  const SH = 1 + 0.015 * Cbp * T;
  const RT = -2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7)) * Math.sin(60 * rad * Math.exp(-(((hb - 275) / 25) ** 2)));
  return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH));
}
