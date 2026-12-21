// Zebra 3 SVG serializer, SVG path parser, x-parameterized cubic Bézier sampler,
// and piecewise cubic Bézier fitter.
//
// Format verified directly against u-he Zebra 3 CopySVG output:
//   viewBox="0 0 100 100" overflow="visible"
//   <g id="Curve"><path fill="none" stroke="#00FF00" stroke-width="0.50" stroke-miterlimit="1" d="M...C..."/></g>
//   <g id="Segments"><path fill="none" stroke="#FF8800" stroke-width="0.50" stroke-miterlimit="1" d=""/></g>
//
// Coordinate conventions in Zebra 3:
//   MSEG:       x in [0, beats * 100], y in [0, 100] where y=100 is floor (0.0) and y=0 is peak (1.0)
//   Oscillator: x in [0, 100],         y in [0, 100] where y=0 is +1.0, y=50 is 0.0, y=100 is -1.0

export const ZEBRA_SVG_HEADER = `<?xml version="1.0" encoding="utf-8"?>
 <!-- Generator: u-he SVG support in Zebra3 -->
<svg version="1.2" baseProfile="tiny" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px" viewBox="0 0 100 100" overflow="visible" xml:space="preserve">`;

function fmt5(n) {
  const v = Number.isFinite(n) ? n : 0;
  return (Math.abs(v) < 5e-6 ? 0 : v).toFixed(5);
}

/**
 * Serialize cubic Bézier segments into exact u-he Zebra 3 SVG markup.
 * Each segment is { x0, y0, cx1, cy1, cx2, cy2, x1, y1 } in Zebra SVG space.
 */
export function serializeZebraSvg(segments, linearSegments = []) {
  const buildPath = (segs) => {
    if (!segs?.length) return '';
    const parts = [`M${fmt5(segs[0].x0)},${fmt5(segs[0].y0)}`];
    for (let i = 0; i < segs.length; i += 1) {
      const s = segs[i];
      if (i > 0) {
        const prev = segs[i - 1];
        if (Math.hypot(s.x0 - prev.x1, s.y0 - prev.y1) > 1e-3) {
          parts.push(`M${fmt5(s.x0)},${fmt5(s.y0)}`);
        }
      }
      parts.push(`C${fmt5(s.cx1)},${fmt5(s.cy1)} ${fmt5(s.cx2)},${fmt5(s.cy2)} ${fmt5(s.x1)},${fmt5(s.y1)}`);
    }
    return parts.join('');
  };

  const curveD = buildPath(segments);
  const segD = buildPath(linearSegments);
  return `${ZEBRA_SVG_HEADER}
<g id="Curve">
\t<path fill="none" stroke="#00FF00" stroke-width="0.50" stroke-miterlimit="1" d="${curveD}"/>
</g>
<g id="Segments">
\t<path fill="none" stroke="#FF8800" stroke-width="0.50" stroke-miterlimit="1" d="${segD}"/>
</g>
</svg>
`;
}

/**
 * Convert normalized MSEG points [{ x (0..beats), y (0..1), tension (-1..1) }]
 * into Zebra 3 cubic Bézier segments.
 */
export function msegPointsToSegments(points, beats = 4) {
  if (!points || points.length < 2) return [];
  const scaleX = 100;
  const toY = (v) => (1 - Math.max(0, Math.min(1, v))) * 100;
  const sorted = [...points].sort((a, b) => a.x - b.x);
  const segments = [];
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    const x0 = Math.max(0, Math.min(beats, a.x)) * scaleX;
    const x1 = Math.max(0, Math.min(beats, b.x)) * scaleX;
    const y0 = toY(a.y);
    const y1 = toY(b.y);
    const dx = x1 - x0;
    const dy = y1 - y0;
    const t = Math.max(-0.98, Math.min(0.98, a.tension ?? 0));

    // tension = 0 -> straight line (handles at 1/3 and 2/3)
    // tension > 0 -> fast bend toward target (exponential decay / fast attack)
    // tension < 0 -> slow start then steep finish (logarithmic / swoop)
    let cx1;
    let cy1;
    let cx2;
    let cy2;
    if (a.handles) {
      cx1 = x0 + dx * a.handles.c1x;
      cy1 = y0 + dy * a.handles.c1y;
      cx2 = x0 + dx * a.handles.c2x;
      cy2 = y0 + dy * a.handles.c2y;
    } else if (Math.abs(t) < 1e-4) {
      cx1 = x0 + dx / 3;
      cy1 = y0 + dy / 3;
      cx2 = x0 + (dx * 2) / 3;
      cy2 = y0 + (dy * 2) / 3;
    } else if (t > 0) {
      // Pull control points horizontally left & vertically toward y1
      cx1 = x0 + dx * (0.33 * (1 - t * 0.72));
      cy1 = y0 + dy * (0.33 + 0.62 * t);
      cx2 = x0 + dx * (0.67 * (1 - t * 0.45));
      cy2 = y0 + dy * (0.67 + 0.31 * t);
    } else {
      const k = -t;
      cx1 = x0 + dx * (0.33 + 0.45 * k);
      cy1 = y0 + dy * (0.33 * (1 - 0.85 * k));
      cx2 = x0 + dx * (0.67 + 0.28 * k);
      cy2 = y0 + dy * (0.67 * (1 - 0.72 * k));
    }
    segments.push({ x0, y0, cx1, cy1, cx2, cy2, x1, y1 });
  }
  return segments;
}

/**
 * Parse SVG XML (Zebra 3 CopySVG or generic SVG path) into cubic Bézier segments.
 * Supports M, m, L, l, H, h, V, v, C, c, S, s, Q, q, Z, z.
 */
export function parseSvgToSegments(svgText) {
  const raw = String(svgText || '');
  const dList = [];
  // Prefer #Curve path if present, otherwise collect all non-empty path d attributes.
  const curveGroup = raw.match(/<g[^>]*id=["']Curve["'][^>]*>([\s\S]*?)<\/g>/i);
  const scope = curveGroup ? curveGroup[1] : raw;
  for (const m of scope.matchAll(/\bd\s*=\s*["']([^"']+)["']/gi)) {
    if (m[1].trim()) dList.push(m[1].trim());
  }
  if (!dList.length && curveGroup) {
    for (const m of raw.matchAll(/\bd\s*=\s*["']([^"']+)["']/gi)) {
      if (m[1].trim()) dList.push(m[1].trim());
    }
  }
  if (!dList.length && /^[Mm]\s*[-+0-9.]/.test(raw.trim())) {
    dList.push(raw.trim());
  }
  const segments = [];
  for (const d of dList) {
    segments.push(...parsePathD(d));
  }
  if (!segments.length) return { segments: [], xMin: 0, xMax: 100, yMin: 0, yMax: 100 };

  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const s of segments) {
    xMin = Math.min(xMin, s.x0, s.x1);
    xMax = Math.max(xMax, s.x0, s.x1);
    yMin = Math.min(yMin, s.y0, s.y1, s.cy1, s.cy2);
    yMax = Math.max(yMax, s.y0, s.y1, s.cy1, s.cy2);
  }
  return { segments, xMin, xMax, yMin, yMax };
}

function parsePathD(d) {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
  const segs = [];
  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastC2x = 0;
  let lastC2y = 0;
  let lastCmd = '';

  const num = () => Number(tokens[i++]);
  const hasNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
    } else if (!cmd) {
      i += 1;
      continue;
    }

    if (cmd === 'M' || cmd === 'm') {
      const rel = cmd === 'm';
      const nx = num() + (rel ? cx : 0);
      const ny = num() + (rel ? cy : 0);
      cx = nx; cy = ny; sx = nx; sy = ny;
      lastCmd = cmd;
      cmd = rel ? 'l' : 'L';
      continue;
    }
    if (cmd === 'Z' || cmd === 'z') {
      if (Math.hypot(sx - cx, sy - cy) > 1e-6) {
        segs.push(lineSeg(cx, cy, sx, sy));
      }
      cx = sx; cy = sy; lastCmd = cmd;
      cmd = '';
      continue;
    }
    if (!hasNum()) { cmd = ''; continue; }

    if (cmd === 'L' || cmd === 'l') {
      const rel = cmd === 'l';
      const nx = num() + (rel ? cx : 0);
      const ny = num() + (rel ? cy : 0);
      segs.push(lineSeg(cx, cy, nx, ny));
      cx = nx; cy = ny; lastCmd = cmd;
    } else if (cmd === 'H' || cmd === 'h') {
      const nx = num() + (cmd === 'h' ? cx : 0);
      segs.push(lineSeg(cx, cy, nx, cy));
      cx = nx; lastCmd = cmd;
    } else if (cmd === 'V' || cmd === 'v') {
      const ny = num() + (cmd === 'v' ? cy : 0);
      segs.push(lineSeg(cx, cy, cx, ny));
      cy = ny; lastCmd = cmd;
    } else if (cmd === 'C' || cmd === 'c') {
      const rel = cmd === 'c';
      const x1 = num() + (rel ? cx : 0);
      const y1 = num() + (rel ? cy : 0);
      const x2 = num() + (rel ? cx : 0);
      const y2 = num() + (rel ? cy : 0);
      const x = num() + (rel ? cx : 0);
      const y = num() + (rel ? cy : 0);
      segs.push({ x0: cx, y0: cy, cx1: x1, cy1: y1, cx2: x2, cy2: y2, x1: x, y1: y });
      lastC2x = x2; lastC2y = y2;
      cx = x; cy = y; lastCmd = cmd;
    } else if (cmd === 'S' || cmd === 's') {
      const rel = cmd === 's';
      const prevCubic = lastCmd === 'C' || lastCmd === 'c' || lastCmd === 'S' || lastCmd === 's';
      const x1 = prevCubic ? 2 * cx - lastC2x : cx;
      const y1 = prevCubic ? 2 * cy - lastC2y : cy;
      const x2 = num() + (rel ? cx : 0);
      const y2 = num() + (rel ? cy : 0);
      const x = num() + (rel ? cx : 0);
      const y = num() + (rel ? cy : 0);
      segs.push({ x0: cx, y0: cy, cx1: x1, cy1: y1, cx2: x2, cy2: y2, x1: x, y1: y });
      lastC2x = x2; lastC2y = y2;
      cx = x; cy = y; lastCmd = cmd;
    } else if (cmd === 'Q' || cmd === 'q') {
      const rel = cmd === 'q';
      const qx = num() + (rel ? cx : 0);
      const qy = num() + (rel ? cy : 0);
      const x = num() + (rel ? cx : 0);
      const y = num() + (rel ? cy : 0);
      segs.push({
        x0: cx, y0: cy,
        cx1: cx + (2 / 3) * (qx - cx),
        cy1: cy + (2 / 3) * (qy - cy),
        cx2: x + (2 / 3) * (qx - x),
        cy2: y + (2 / 3) * (qy - y),
        x1: x, y1: y,
      });
      cx = x; cy = y; lastCmd = cmd;
    } else {
      i += 1;
    }
  }
  return segs;
}

function lineSeg(x0, y0, x1, y1) {
  return {
    x0, y0,
    cx1: x0 + (x1 - x0) / 3,
    cy1: y0 + (y1 - y0) / 3,
    cx2: x0 + ((x1 - x0) * 2) / 3,
    cy2: y0 + ((y1 - y0) * 2) / 3,
    x1, y1,
  };
}

function evalCubic(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

function evalCubicDeriv(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return 3 * u * u * (p1 - p0) + 6 * u * t * (p2 - p1) + 3 * t * t * (p3 - p2);
}

/** Solve x(t) = targetX for t in [0, 1] on a monotonic-in-x cubic segment. */
function solveTForX(seg, targetX) {
  const loX = Math.min(seg.x0, seg.x1);
  const hiX = Math.max(seg.x0, seg.x1);
  if (Math.abs(hiX - loX) < 1e-9) return 0.5;
  const ascending = seg.x1 >= seg.x0;
  let lo = 0;
  let hi = 1;
  let t = Math.max(0, Math.min(1, (targetX - seg.x0) / (seg.x1 - seg.x0)));
  for (let iter = 0; iter < 6; iter += 1) {
    const x = evalCubic(seg.x0, seg.cx1, seg.cx2, seg.x1, t);
    const err = x - targetX;
    if (Math.abs(err) < 1e-6) return t;
    const dx = evalCubicDeriv(seg.x0, seg.cx1, seg.cx2, seg.x1, t);
    if (Math.abs(dx) > 1e-7) {
      const next = t - err / dx;
      if (next >= 0 && next <= 1) { t = next; continue; }
    }
    break;
  }
  // Safe bisection fallback guarantees convergence even near vertical tangents
  for (let iter = 0; iter < 24; iter += 1) {
    const mid = 0.5 * (lo + hi);
    const x = evalCubic(seg.x0, seg.cx1, seg.cx2, seg.x1, mid);
    if ((ascending && x < targetX) || (!ascending && x > targetX)) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/**
 * Sample cubic Bézier segments evenly along x into N samples.
 * mode = 'osc' returns bipolar [-1, +1] (y=0 -> +1, y=50 -> 0, y=100 -> -1).
 * mode = 'mseg' returns unipolar [0, 1] (y=100 -> 0, y=0 -> 1).
 */
export function sampleSegments(segments, count = 2048, { mode = 'osc', xStart, xEnd } = {}) {
  const out = new Float32Array(count);
  if (!segments?.length) return out;
  const forward = segments.filter((s) => s.x1 >= s.x0 - 1e-6);
  const list = forward.length ? forward : segments;
  const minX = xStart ?? Math.min(...list.map((s) => Math.min(s.x0, s.x1)));
  const maxX = xEnd ?? Math.max(...list.map((s) => Math.max(s.x0, s.x1)));
  const span = maxX - minX;
  if (!(span > 1e-9)) return out;

  let segIdx = 0;
  for (let i = 0; i < count; i += 1) {
    const frac = mode === 'osc' ? i / count : (count > 1 ? i / (count - 1) : 0);
    const x = minX + frac * span;
    while (segIdx < list.length - 1 && x > Math.max(list[segIdx].x0, list[segIdx].x1) + 1e-6) {
      segIdx += 1;
    }
    const seg = list[segIdx];
    const t = solveTForX(seg, x);
    const y = evalCubic(seg.y0, seg.cy1, seg.cy2, seg.y1, t);
    if (mode === 'osc') {
      out[i] = Math.max(-1, Math.min(1, (50 - y) / 50));
    } else {
      out[i] = Math.max(0, Math.min(1, (100 - y) / 100));
    }
  }
  return out;
}

/**
 * Fit a 1D waveform (Float32Array) to a piecewise cubic Bézier spline in Zebra 3 SVG space.
 * Uses adaptive curvature-weighted knot selection + least-squares cubic Bézier handle fitting
 * with C0 continuity and clamped horizontal handle positions so Zebra 3 renders cleanly.
 *
 * mode = 'osc':  samples in [-1, 1] mapped to x in [0, 400], y = 50 - 50 * val
 * mode = 'mseg': samples in [0, 1]  mapped to x in [0, beats * 100], y = 100 - 100 * val
 */
export function fitWaveformToBezier(samples, { maxAnchors = 16, mode = 'osc', beats = 4, smooth = 0 } = {}) {
  const n = samples?.length || 0;
  if (n < 2) return [];
  const data = smooth > 0 ? smoothSignal(samples, smooth) : samples;
  const widthX = mode === 'osc' ? 400 : beats * 100;
  const toY = mode === 'osc'
    ? (v) => 50 - 50 * Math.max(-1, Math.min(1, v))
    : (v) => 100 - 100 * Math.max(0, Math.min(1, v));

  // Build dense (x, y) polyline
  const pts = new Array(n);
  const denom = mode === 'osc' ? n : n - 1;
  for (let i = 0; i < n; i += 1) {
    pts[i] = { x: (i / denom) * widthX, y: toY(data[i]) };
  }
  if (mode === 'osc') {
    // Close exact cycle endpoint to wrap smoothly to sample 0
    pts.push({ x: widthX, y: toY(data[0]) });
  }

  const targetKnots = Math.max(3, Math.min(64, Math.round(maxAnchors)));
  const knotIndices = selectKnots(pts, targetKnots);

  const segments = [];
  for (let k = 0; k < knotIndices.length - 1; k += 1) {
    const i0 = knotIndices[k];
    const i1 = knotIndices[k + 1];
    segments.push(fitSingleCubic(pts, i0, i1));
  }
  return segments;
}

function smoothSignal(samples, amount) {
  const n = samples.length;
  const radius = Math.max(1, Math.min(48, Math.round(amount * 24)));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    let sum = 0;
    let count = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const idx = Math.max(0, Math.min(n - 1, i + k));
      sum += samples[idx];
      count += 1;
    }
    out[i] = sum / count;
  }
  return out;
}

/** Greedy Douglas-Peucker-style knot selection that always picks the point of maximum curve error. */
function selectKnots(pts, maxKnots) {
  const knots = [0, pts.length - 1];
  // Seed local extrema with prominent vertical swings first? No: iterative max-error split
  // naturally grabs peaks, troughs, sharp corners, and inflection points!
  while (knots.length < maxKnots) {
    let bestSpan = -1;
    let bestIdx = -1;
    let bestErr = 0;
    for (let s = 0; s < knots.length - 1; s += 1) {
      const a = knots[s];
      const b = knots[s + 1];
      if (b - a < 4) continue;
      const seg = fitSingleCubic(pts, a, b);
      for (let i = a + 2; i <= b - 2; i += 1) {
        const t = (pts[i].x - seg.x0) / Math.max(1e-6, seg.x1 - seg.x0);
        const yHat = evalCubic(seg.y0, seg.cy1, seg.cy2, seg.y1, t);
        const err = Math.abs(pts[i].y - yHat);
        if (err > bestErr) {
          bestErr = err;
          bestSpan = s;
          bestIdx = i;
        }
      }
    }
    if (bestIdx < 0 || bestErr < 0.12) break;
    knots.splice(bestSpan + 1, 0, bestIdx);
  }
  return knots;
}

/**
 * Least-squares fit of cubic Bézier control points (cy1, cy2) with fixed 1/3, 2/3 x handles
 * (guaranteed monotonic in x, which Zebra 3 spline editors require for single-valued waveforms).
 */
function fitSingleCubic(pts, i0, i1) {
  const p0 = pts[i0];
  const p3 = pts[i1];
  const dx = p3.x - p0.x;
  const cx1 = p0.x + dx / 3;
  const cx2 = p0.x + (dx * 2) / 3;

  if (i1 - i0 <= 2 || dx < 1e-6) {
    return lineSeg(p0.x, p0.y, p3.x, p3.y);
  }

  // Solve 2x2 normal equations for cy1, cy2 minimizing sum (B(t) - y)^2
  // B(t) = u^3*y0 + 3*u^2*t*cy1 + 3*u*t^2*cy2 + t^3*y3
  let a11 = 0;
  let a12 = 0;
  let a22 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = i0 + 1; i < i1; i += 1) {
    const t = (pts[i].x - p0.x) / dx;
    const u = 1 - t;
    const c1 = 3 * u * u * t;
    const c2 = 3 * u * t * t;
    const rhs = pts[i].y - (u * u * u * p0.y + t * t * t * p3.y);
    a11 += c1 * c1;
    a12 += c1 * c2;
    a22 += c2 * c2;
    b1 += c1 * rhs;
    b2 += c2 * rhs;
  }

  const det = a11 * a22 - a12 * a12;
  let cy1;
  let cy2;
  if (Math.abs(det) < 1e-9) {
    cy1 = p0.y + (p3.y - p0.y) / 3;
    cy2 = p0.y + ((p3.y - p0.y) * 2) / 3;
  } else {
    cy1 = (a22 * b1 - a12 * b2) / det;
    cy2 = (a11 * b2 - a12 * b1) / det;
  }
  // Clamp control point overshoot so handles stay tidy inside Zebra 3's editor
  cy1 = Math.max(-25, Math.min(125, cy1));
  cy2 = Math.max(-25, Math.min(125, cy2));
  return { x0: p0.x, y0: p0.y, cx1, cy1, cx2, cy2, x1: p3.x, y1: p3.y };
}

/** Measure normalized RMS fidelity (0..100%) between two equal-length Float32Arrays. */
export function waveformMatchPercent(a, b) {
  const n = Math.min(a?.length || 0, b?.length || 0);
  if (!n) return 0;
  let errSq = 0;
  let sigSq = 0;
  for (let i = 0; i < n; i += 1) {
    const d = a[i] - b[i];
    errSq += d * d;
    sigSq += a[i] * a[i];
  }
  const rmsErr = Math.sqrt(errSq / n);
  const rmsSig = Math.max(0.05, Math.sqrt(sigSq / n));
  return Math.max(0, Math.min(100, Math.round((1 - rmsErr / (rmsSig * 1.5)) * 1000) / 10));
}
