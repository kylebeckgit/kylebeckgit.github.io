/**
 * Rebuild a Zebra window from the slot masks.
 * Each slot is a linear coverage solved from its flat test colour, so
 * overlapping layers add: pixel += alpha * (newColour - baselineColour).
 * Module Panel and Module Panel Inv are gradients. The slot test painted
 * both stops the same green, so the stored coverage attributes the whole
 * gradient to the parent. The baseline still shows where the grey child
 * stop sits, and the preview blends to that stop.
 */

import { retintHex } from './color.js';

const WIDTH = 1300;
const HEIGHT = 910;

export function decodeSlots(buffer) {
  const view = new DataView(buffer);
  let offset = 0;
  const count = view.getUint16(offset, true); offset += 2;
  const width = view.getUint16(offset, true); offset += 2;
  const height = view.getUint16(offset, true); offset += 2;
  const text = new TextDecoder();
  const slots = [];
  for (let i = 0; i < count; i += 1) {
    const keyLen = view.getUint8(offset); offset += 1;
    const key = text.decode(new Uint8Array(buffer, offset, keyLen)); offset += keyLen;
    const source = [view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2)];
    offset += 3;
    const n = view.getUint32(offset, true); offset += 4;
    const xs = new Uint16Array(n);
    const ys = new Uint16Array(n);
    const alpha = new Uint8Array(n);
    for (let k = 0; k < n; k += 1) {
      xs[k] = view.getUint16(offset, true); offset += 2;
      ys[k] = view.getUint16(offset, true); offset += 2;
    }
    for (let k = 0; k < n; k += 1) {
      alpha[k] = view.getUint8(offset); offset += 1;
    }
    slots.push({ key, source, xs, ys, alpha });
  }
  return { width, height, slots };
}

function channel(hex, index) {
  return parseInt(String(hex).slice(index, index + 2), 16);
}

/** Child stop of the gradient, measured on the Charcoal capture. */
const GRADIENT_CHILD = {
  'Module Panel': [0x43, 0x44, 0x45],
  'Module Panel Inv': [0x44, 0x45, 0x46],
};

function sourceHex(source) {
  return source.map((channel) => channel.toString(16).padStart(2, '0')).join('') + 'ff';
}

/**
 * The browser may receive slots.bin.gz still compressed, or already inflated
 * because the server set Content-Encoding: gzip. GitHub Pages does either,
 * depending on the asset. The gzip magic bytes decide.
 */
export async function openSlotPack(bytes) {
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const compressed = input.length >= 2 && input[0] === 0x1f && input[1] === 0x8b;
  const packed = compressed
    ? new Uint8Array(await new Response(new Blob([input]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
    : input;
  return decodeSlots(packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength));
}

function addFlat(out, width, slot, next) {
  const dr = next[0] - slot.source[0];
  const dg = next[1] - slot.source[1];
  const db = next[2] - slot.source[2];
  const { xs, ys, alpha } = slot;
  for (let k = 0; k < alpha.length; k += 1) {
    const coverage = alpha[k] / 255;
    const i = (ys[k] * width + xs[k]) * 3;
    out[i] += dr * coverage;
    out[i + 1] += dg * coverage;
    out[i + 2] += db * coverage;
  }
}

/** Blend the parent colour toward its grey child stop, matching the baseline pixel. */
function addGradient(out, baseline, width, slot, next, childNext, skip) {
  const Sp = slot.source;
  const Sc = GRADIENT_CHILD[slot.key];
  const { xs, ys, alpha } = slot;
  for (let k = 0; k < alpha.length; k += 1) {
    const pixel = ys[k] * width + xs[k];
    if (skip && skip[pixel]) continue;
    const i = pixel * 3;
    const br = baseline[i];
    const bg = baseline[i + 1];
    const bb = baseline[i + 2];
    const Dx = Sc[0] - Sp[0];
    const Dy = Sc[1] - Sp[1];
    const Dz = Sc[2] - Sp[2];
    const d2 = Dx * Dx + Dy * Dy + Dz * Dz;
    const dotBD = br * Dx + bg * Dy + bb * Dz;
    const dotBS = br * Sp[0] + bg * Sp[1] + bb * Sp[2];
    const dotSD = Sp[0] * Dx + Sp[1] * Dy + Sp[2] * Dz;
    const s2 = Sp[0] * Sp[0] + Sp[1] * Sp[1] + Sp[2] * Sp[2];
    const denomT = dotBS * d2 - dotBD * dotSD;
    let bestT = d2 < 1 || Math.abs(denomT) < 1e-4 ? 0 : (dotBD * s2 - dotBS * dotSD) / denomT;
    if (bestT < 0) bestT = 0;
    else if (bestT > 1) bestT = 1;
    const mr = Sp[0] + Dx * bestT;
    const mg = Sp[1] + Dy * bestT;
    const mb = Sp[2] + Dz * bestT;
    const denom = mr * mr + mg * mg + mb * mb + 1e-6;
    let bestS = (br * mr + bg * mg + bb * mb) / denom;
    if (bestS < 0) bestS = 0;
    else if (bestS > 1.4) bestS = 1.4;
    const bestErr = (Math.abs(br - bestS * mr) + Math.abs(bg - bestS * mg) + Math.abs(bb - bestS * mb)) / 3;
    let dr;
    let dg;
    let db;
    if (bestErr < 5) {
      const mixSr = Sp[0] + (Sc[0] - Sp[0]) * bestT;
      const mixSg = Sp[1] + (Sc[1] - Sp[1]) * bestT;
      const mixSb = Sp[2] + (Sc[2] - Sp[2]) * bestT;
      const mixNr = next[0] + (childNext[0] - next[0]) * bestT;
      const mixNg = next[1] + (childNext[1] - next[1]) * bestT;
      const mixNb = next[2] + (childNext[2] - next[2]) * bestT;
      dr = bestS * (mixNr - mixSr);
      dg = bestS * (mixNg - mixSg);
      db = bestS * (mixNb - mixSb);
    } else {
      const coverage = alpha[k] / 255;
      dr = (next[0] - Sp[0]) * coverage;
      dg = (next[1] - Sp[1]) * coverage;
      db = (next[2] - Sp[2]) * coverage;
    }
    out[i] += dr;
    out[i + 1] += dg;
    out[i + 2] += db;
  }
}

/** RGB bytes in, RGB bytes out. Baseline is the Charcoal window the masks were measured on. */
export function renderSlotPreview(baseline, width, height, slots, colors) {
  const out = new Float32Array(baseline.length);
  for (let i = 0; i < baseline.length; i += 1) out[i] = baseline[i];
  const panel = slots.find((slot) => slot.key === 'Module Panel');
  let panelCoverage = null;
  if (panel) {
    panelCoverage = new Uint8Array(width * height);
    for (let k = 0; k < panel.alpha.length; k += 1) {
      if (panel.alpha[k] > 12) panelCoverage[panel.ys[k] * width + panel.xs[k]] = 1;
    }
  }
  for (const slot of slots) {
    const hex = colors[slot.key];
    if (!hex || hex.length < 6) continue;
    const next = [channel(hex, 0), channel(hex, 2), channel(hex, 4)];
    if (next[0] === slot.source[0] && next[1] === slot.source[1] && next[2] === slot.source[2]) continue;
    const childSource = GRADIENT_CHILD[slot.key];
    if (!childSource) {
      addFlat(out, width, slot, next);
      continue;
    }
    const childHex = retintHex(sourceHex(slot.source), hex, childSource.map((part) => part.toString(16).padStart(2, '0')).join('') + 'ff');
    const childNext = [channel(childHex, 0), channel(childHex, 2), channel(childHex, 4)];
    // Inv's isolated test also lights pixels the panel gradient already owns.
    // Adding both paints the envelope grounds too far toward the theme hue.
    const skip = slot.key === 'Module Panel Inv' ? panelCoverage : null;
    addGradient(out, baseline, width, slot, next, childNext, skip);
  }
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i += 1) {
    const value = out[i];
    bytes[i] = value < 0 ? 0 : value > 255 ? 255 : Math.round(value);
  }
  return { bytes, width: width || WIDTH, height: height || HEIGHT };
}

/** Paint an RGBA canvas buffer from an RGB baseline. */
export function paintSlotImageData(rgba, width, height, baselineRgb, slots, colors) {
  const rendered = renderSlotPreview(baselineRgb, width, height, slots, colors).bytes;
  for (let p = 0, i = 0; p < rgba.length; p += 4, i += 3) {
    rgba[p] = rendered[i];
    rgba[p + 1] = rendered[i + 1];
    rgba[p + 2] = rendered[i + 2];
    rgba[p + 3] = 255;
  }
}
