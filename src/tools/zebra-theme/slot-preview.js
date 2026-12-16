/**
 * Rebuild a Zebra window from the slot masks.
 * Each slot is a linear coverage solved from its flat test colour, so
 * overlapping layers add: pixel += alpha * (newColour - baselineColour).
 */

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

/** RGB bytes in, RGB bytes out. Baseline is the Charcoal window the masks were measured on. */
export function renderSlotPreview(baseline, width, height, slots, colors) {
  const out = new Float32Array(baseline.length);
  for (let i = 0; i < baseline.length; i += 1) out[i] = baseline[i];
  for (const slot of slots) {
    const hex = colors[slot.key];
    if (!hex || hex.length < 6) continue;
    const dr = channel(hex, 0) - slot.source[0];
    const dg = channel(hex, 2) - slot.source[1];
    const db = channel(hex, 4) - slot.source[2];
    if (!dr && !dg && !db) continue;
    const { xs, ys, alpha } = slot;
    for (let k = 0; k < alpha.length; k += 1) {
      const coverage = alpha[k] / 255;
      const i = (ys[k] * width + xs[k]) * 3;
      out[i] += dr * coverage;
      out[i + 1] += dg * coverage;
      out[i + 2] += db * coverage;
    }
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
