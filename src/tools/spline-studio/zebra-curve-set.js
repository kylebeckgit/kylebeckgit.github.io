// Zebra 3 curve-set parser and serializer for Wavetable Bridge.
//
// Handles plain-text u-he Bezier curve data:
//   - one or more native "// u-he Bezier Curve" blocks (Zebra 3 Copy / clipboard format)
//   - one or more Zebra 3 CopySVG <svg> documents (each <g id="Curve"> is one curve)
//   - "#Curve" delimited curve sets
//   - plain-text .h2p presets / module presets that embed those blocks in named sections
// Full .h2p presets store curves in u-he's compressed binary section ("$$$$..."), which is
// not plain-text Bezier data; those are reported with a friendly error.
//
// Each parsed curve keeps its exact original block text so it can be written back out
// without re-fitting or re-serializing the Bezier points and handles.

import {
  parseUheBezierToSegments,
  parseSvgToSegments,
  sampleSegments,
  serializeUheBezier,
  serializeZebraSvg,
} from './svg.js';

export const ZEBRA_CURVE_FILE_RE = /\.(h2p|svg|txt|z3[a-z0-9]*)$/i;

const UHE_HEADER_RE = /^[ \t]*\/\/\s*u-he\s+Bezier\s+Curve[^\n]*$/gim;
const CURVE_MARK_RE = /^[ \t]*#Curve\b[^\n]*$/gim;
const SVG_RE = /<svg[\s>][\s\S]*?<\/svg\s*>/gi;
const COMPRESSED_RE = /Section for ugly compressed binary Data|^\$\$\$\$/m;

export function looksLikeZebraPreset(text) {
  return /^\s*#AM\s*=/m.test(String(text || '')) || /\/\*@Meta/.test(String(text || ''));
}

export function hasCompressedPresetData(text) {
  return COMPRESSED_RE.test(String(text || ''));
}

function lineStarts(text, re) {
  const out = [];
  re.lastIndex = 0;
  for (const m of text.matchAll(re)) out.push(m.index);
  return out;
}

/** Find the section label (e.g. "#cm=O1Geo1") that precedes a position in a preset. */
function sectionBefore(text, pos) {
  const head = text.slice(0, pos);
  const re = /^[ \t]*#cm\s*=\s*([^\s\n]+)/gim;
  let last = null;
  for (const m of head.matchAll(re)) last = m[1];
  return last;
}

function sectionKind(label) {
  const l = String(label || '');
  if (/^O\d+Geo/i.test(l) || /^Osc\d*/i.test(l)) return 'osc';
  if (/^FMO/i.test(l)) return 'fmo';
  if (/M\d*Geo/i.test(l) || /^MSEG/i.test(l)) return 'mseg';
  if (l) return 'other';
  return 'curves';
}

function friendlyOscLabel(label) {
  const m = String(label || '').match(/^O(\d+)Geo/i) || String(label || '').match(/^Osc(\d+)/i);
  if (m) return `Osc ${m[1]} curve set`;
  const f = String(label || '').match(/^FMO(\d+)/i);
  if (f) return `FM osc ${f[1]} curve set`;
  const s = String(label || '').match(/M(\d+)Geo/i) || String(label || '').match(/MSEG\s*(\d+)/i);
  if (s) return `MSEG ${s[1]} curves`;
  return label ? String(label) : 'Curve set';
}

function countPx(block) {
  return (block.match(/^[ \t]*PX\b/gim) || []).length;
}

/**
 * Parse a Zebra 3 curve set / preset text.
 * Returns { ok, curves, groups, groupIndex, format, preset, error }.
 * curves: [{ text, format, segments, morphType, section }] in file order for the chosen group.
 */
export function parseZebraCurveSet(text, { filename = '', groupIndex = null } = {}) {
  const raw = String(text || '').replace(/^\uFEFF/, '');
  const preset = looksLikeZebraPreset(raw);
  const ext = (String(filename).match(/\.([a-z0-9]+)$/i) || [])[1] || '';
  const fail = (error) => ({ ok: false, curves: [], groups: [], groupIndex: -1, format: null, preset, error });

  if (!raw.trim()) return fail('That file is empty.');

  const blocks = [];
  const hasUheHeader = /^[ \t]*\/\/\s*u-he\s+Bezier\s+Curve/im.test(raw);
  const hasCurveId = /^[ \t]*Curve\s+ID\s*=/im.test(raw);
  const hasPx = /^[ \t]*PX\s+XY\s*=/im.test(raw);
  if (hasUheHeader || hasCurveId || hasPx) {
    // Split into curves at:
    //   - each "// u-he Bezier Curve" header (repeated-header files)
    //   - each "Curve ID = N" line once the current curve already has points
    //     (shared header followed by several Curve ID blocks, as written by
    //     serializeMultiUheBezier)
    //   - each "#Curve" marker
    const lines = raw.split(/(?<=\n)/);
    let offset = 0;
    let cur = null;
    let curHasPx = false;
    let pendingHeaderStart = null;
    const close = (end) => {
      if (cur != null) blocks.push({ start: cur, end, format: 'uhe' });
      cur = null;
      curHasPx = false;
    };
    for (const line of lines) {
      const start = offset;
      offset += line.length;
      const isHeader = /^[ \t]*\/\/\s*u-he\s+Bezier\s+Curve/i.test(line);
      const isCurveId = /^[ \t]*Curve\s+ID\s*=/i.test(line);
      const isMark = /^[ \t]*#Curve\b/i.test(line);
      const isStop = /^[ \t]*(#cm\s*=|\/\/ Section for ugly|\$\$\$\$|<svg[\s>])/i.test(line);
      if (isStop) {
        close(start);
        pendingHeaderStart = null;
        continue;
      }
      if (isHeader) {
        close(start);
        pendingHeaderStart = start;
        continue;
      }
      if (isMark) {
        close(start);
        cur = start;
        pendingHeaderStart = null;
        continue;
      }
      if (isCurveId && cur != null && curHasPx) {
        close(start);
      }
      if (cur == null && (isCurveId || /^[ \t]*PX\b/i.test(line) || pendingHeaderStart != null)) {
        cur = pendingHeaderStart != null ? pendingHeaderStart : start;
        pendingHeaderStart = null;
      }
      if (/^[ \t]*PX\b/i.test(line)) curHasPx = true;
    }
    close(raw.length);
  }

  if (!blocks.length) {
    SVG_RE.lastIndex = 0;
    for (const m of raw.matchAll(SVG_RE)) {
      blocks.push({ start: m.index, end: m.index + m[0].length, format: 'svg' });
    }
    if (!blocks.length && /<g[^>]*id=["']Curve["']/i.test(raw)) {
      blocks.push({ start: 0, end: raw.length, format: 'svg' });
    }
  }

  const curves = [];
  let skipped = 0;
  for (const b of blocks) {
    const blockText = raw.slice(b.start, b.end);
    if (b.format === 'uhe') {
      if (countPx(blockText) < 2) { skipped += 1; continue; }
      const parsed = parseUheBezierToSegments(blockText);
      if (parsed.segments.length < 1) { skipped += 1; continue; }
      curves.push({
        text: blockText.replace(/[\r\n]+$/, '') + '\n',
        format: 'uhe',
        segments: parsed.segments,
        morphType: parsed.morphType,
        section: sectionBefore(raw, b.start),
        kind: sectionKind(sectionBefore(raw, b.start)),
      });
    } else {
      const parsed = parseSvgToSegments(blockText);
      if (!parsed.segments.length) { skipped += 1; continue; }
      curves.push({
        text: blockText.replace(/[\r\n]+$/, '') + '\n',
        format: 'svg',
        segments: parsed.segments,
        morphType: 'Peaks And Valleys',
        section: sectionBefore(raw, b.start),
        kind: sectionKind(sectionBefore(raw, b.start)),
      });
    }
  }

  if (!curves.length) {
    const name = filename ? `"${filename}"` : 'That file';
    if (preset || /^h2p$/i.test(ext) || hasCompressedPresetData(raw)) {
      if (hasCompressedPresetData(raw)) {
        return fail(`${name} is a binary Zebra 3 .h2p preset. Its curves are stored in u-he's compressed preset data, which Wavetable Bridge cannot read. Binary .h2p presets are not supported. To bring curves in, open the preset in Zebra 3, right-click a curve and choose Copy, then paste it here. To bring a whole curve set, right-click the oscillator editor and choose Export Wavetable, then drop the exported .wav here.`);
      }
      return fail(`${name} is a Zebra 3 preset with no readable Bezier curve data. Drop a plain-text curve set, or paste curves copied from Zebra 3.`);
    }
    if (blocks.length || skipped) {
      return fail(`${name} has curve data that could not be read. Each curve needs at least two points.`);
    }
    return fail(`Could not find Zebra 3 Bezier curves in ${name}.`);
  }

  // Group by preset section when the file names sections.
  const groupMap = new Map();
  for (const c of curves) {
    const key = c.section || '';
    if (!groupMap.has(key)) groupMap.set(key, []);
    groupMap.get(key).push(c);
  }
  const groups = [...groupMap.entries()].map(([label, list]) => ({
    label,
    name: friendlyOscLabel(label),
    kind: sectionKind(label),
    curves: list,
  }));

  let pick = 0;
  if (groupIndex != null && groupIndex >= 0 && groupIndex < groups.length) {
    pick = groupIndex;
  } else {
    const oscIdx = groups.findIndex((g) => g.kind === 'osc');
    if (oscIdx >= 0) pick = oscIdx;
    else {
      let best = 0;
      groups.forEach((g, i) => { if (g.curves.length > groups[best].curves.length) best = i; });
      pick = best;
    }
  }

  return {
    ok: true,
    curves: groups[pick].curves,
    groups,
    groupIndex: pick,
    format: groups[pick].curves[0].format,
    preset,
    skipped,
    error: null,
  };
}

/** True when text contains Zebra 3 curve data that parseZebraCurveSet can read, or a preset wrapper. */
export function looksLikeZebraCurveFile(text, filename = '') {
  const raw = String(text || '');
  if (/\/\/\s*u-he\s+Bezier\s+Curve/i.test(raw) || /^\s*PX\s+XY\s*=/m.test(raw)) return true;
  if (/<svg[\s>]/i.test(raw) || /<g[^>]*id=["']Curve["']/i.test(raw)) return true;
  if (looksLikeZebraPreset(raw) || /\.h2p$/i.test(filename) || /\.z3[a-z0-9]*$/i.test(filename)) return true;
  return false;
}

/** Render parsed curves to wavetable frames (one frame per curve). */
/**
 * Render parsed curves to wavetable frames (one frame per curve).
 * Oscillator curves are bipolar waveforms (y=0 is +1, y=100 is -1).
 * MSEG curves are unipolar envelopes (y=0 is 1, y=100 is 0), so they are sampled
 * in mseg mode and mapped to [-1, +1] as 2*v - 1, which keeps the envelope shape
 * without the oscillator vertical mapping.
 */
export function curvesToFrames(curves, frameSize = 2048) {
  return (curves || []).map((c) => {
    if (c.kind === 'mseg') {
      const env = sampleSegments(c.segments, frameSize, { mode: 'mseg' });
      const out = new Float32Array(env.length);
      for (let i = 0; i < env.length; i += 1) out[i] = env[i] * 2 - 1;
      return out;
    }
    return sampleSegments(c.segments, frameSize, { mode: 'osc' });
  });
}

/**
 * Renumber "Curve ID = N" on a native curve block to `id`, leaving every other
 * character (points, handles, MorphType) unchanged. SVG curves are returned as-is.
 */
export function renumberCurveId(text, id) {
  const src = String(text || '');
  if (!/^[ \t]*Curve\s+ID\s*=\s*\d+/im.test(src)) return src;
  return src.replace(/^([ \t]*Curve\s+ID\s*=\s*)\d+/im, `$1${id}`);
}

/**
 * Serialize curves in order as standalone native blocks with sequential Curve IDs 1..N.
 * Native text is kept verbatim except for the Curve ID number. Curves that came from a
 * shared-header multi-curve block get the standard header lines so each block is complete.
 */
export function serializeNativeCurveSet(curves, { morphType = 'Peaks And Valleys', widthX = 400 } = {}) {
  return (curves || []).map((c, i) => {
    const id = i + 1;
    if (c.format === 'uhe' && c.text) {
      let text = renumberCurveId(c.text, id);
      if (!/^[ \t]*\/\/\s*u-he\s+Bezier\s+Curve/im.test(text)) {
        text = `// u-he Bezier Curve\n// Version 1.0\n${text.replace(/^\s+/, '')}`;
      }
      return text.endsWith('\n') ? text : `${text}\n`;
    }
    const body = serializeUheBezier(c.segments, { morphType: c.morphType || morphType, curveId: id, widthX });
    return body.endsWith('\n') ? body : `${body}\n`;
  }).join('');
}

/**
 * Serialize curves back out in the given order, keeping each curve's exact original text.
 * uhe curves are joined as consecutive native blocks; svg curves are joined as consecutive SVG documents.
 */
export function serializeZebraCurveSet(curves) {
  return (curves || []).map((c) => c.text).join('');
}

/** Build native-format curve records from fitted keyframes (used when the source had no native curves). */
export function fittedCurveRecord(fit, format = 'uhe') {
  return {
    text: format === 'svg' ? fit.svg : fit.uhe,
    format,
    segments: fit.segments,
    morphType: null,
    fitted: true,
  };
}

export { serializeUheBezier, serializeZebraSvg };

/**
 * Format one native curve for single-curve copy (Copy #N, Copy active frame).
 * Same rules as serializeNativeCurveSet: adds the "// u-he Bezier Curve" header when the
 * curve came from a shared-header file, and sets Curve ID to the 1-based position `id`.
 */
export function formatNativeCurveBlock(curve, id = 1, { morphType = 'Peaks And Valleys', widthX = 400 } = {}) {
  if (!curve) return '';
  const block = serializeNativeCurveSet([curve], { morphType, widthX });
  return renumberCurveId(block, id);
}


/**
 * Single-curve copy for Copy #N and Copy active frame.
 * Native paste format writes a standalone native block with the header and Curve ID = id.
 * Zebra 3 SVG paste format writes SVG, converting native curves the same way Copy Zebra 3 curves does.
 */
export function formatSingleCurveCopy(curve, id = 1, format = 'uhe', { morphType = 'Peaks And Valleys', widthX = 400 } = {}) {
  if (!curve) return '';
  if (format === 'svg') {
    if (curve.format === 'svg' && curve.text) return curve.text;
    return serializeZebraSvg(curve.segments);
  }
  return formatNativeCurveBlock(curve, id, { morphType, widthX });
}


function curveSetSlug(text, fallback = 'zebra3-curves') {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || fallback;
}

/**
 * Download name and MIME type for the Zebra 3 curve-set export.
 * SVG paste format always downloads .svg. Native format keeps a plain-text source
 * extension (.h2p, .z3*, .txt) and never uses .svg.
 */
export function zebraCurveSetFilename(sourceName, curveSourceExt, zebraFormat) {
  const svg = zebraFormat === 'svg';
  const sourceExt = String(curveSourceExt || '').toLowerCase();
  const ext = svg
    ? 'svg'
    : (/^(h2p|z3[a-z0-9]*|txt)$/.test(sourceExt) ? sourceExt : 'txt');
  return {
    filename: `${curveSetSlug(sourceName, 'zebra3-curves')}-curves.${ext}`,
    mime: svg ? 'image/svg+xml' : 'text/plain;charset=utf-8',
    ext,
  };
}

/** Status line after copying one curve or the curve set. */
export function zebraCopyStatus({ kind, format, index = 1, total = 1, nativeCurves = true } = {}) {
  const svg = format === 'svg';
  if (kind === 'set') {
    if (svg) {
      return nativeCurves
        ? 'Copied Zebra 3 SVG curves in the current order.'
        : 'Copied Zebra 3 SVG curves for the current keyframes, in the current frame order.';
    }
    return nativeCurves
      ? 'Copied Zebra 3 curves in the current order, with the original Bezier points and handles.'
      : 'Copied Zebra 3 curves for the current keyframes, in the current frame order.';
  }
  if (kind === 'active') {
    return svg
      ? `Copied Zebra 3 SVG curve for active frame ${index} of ${total}.`
      : `Copied native Zebra 3 curve ${index} of ${total}.`;
  }
  if (svg) return `Copied Zebra 3 SVG curve #${index} of ${total}. Right-click Zebra 3's OSC curve and choose Paste.`;
  return `Copied native Zebra 3 curve ${index} of ${total}. Right-click Zebra 3's OSC curve and choose Paste.`;
}

export const BINARY_H2P_EXPLANATION = 'binary Zebra 3 .h2p preset. Its curves are stored in u-he compressed preset data, which Wavetable Bridge cannot read. Binary .h2p presets are not supported. To bring curves in, open the preset in Zebra 3, right-click a curve and choose Copy, then paste it here. To bring a whole curve set, right-click the oscillator editor and choose Export Wavetable, then drop the exported .wav here.';

/**
 * Build the inline note for files that failed in a multi-file drop.
 * failures: [{ name, reason }]. Binary .h2p failures are grouped: names once, explanation once.
 */
export function formatLoadFailures(failures) {
  const list = (failures || []).filter(Boolean);
  if (!list.length) return '';
  const binary = list.filter((f) => /binary Zebra 3 \.h2p preset/i.test(f.reason || ''));
  const other = list.filter((f) => !binary.includes(f));
  const parts = [];
  if (binary.length === 1) {
    parts.push(`Could not load 1 file: "${binary[0].name}": ${binary[0].reason}`);
  } else if (binary.length > 1) {
    const names = binary.map((f) => `"${f.name}"`).join(', ');
    parts.push(`Could not load ${binary.length} binary .h2p presets: ${names}. Their curves are stored in u-he's compressed preset data, which Wavetable Bridge cannot read. Binary .h2p presets are not supported. To bring curves in, open the preset in Zebra 3, right-click a curve and choose Copy, then paste it here. To bring a whole curve set, right-click the oscillator editor and choose Export Wavetable, then drop the exported .wav here.`);
  }
  if (other.length) {
    parts.push(`Could not load ${other.length} ${other.length === 1 ? 'file' : 'files'}: ${other.map((f) => `"${f.name}": ${f.reason}`).join('; ')}`);
  }
  return parts.join(' ');
}
