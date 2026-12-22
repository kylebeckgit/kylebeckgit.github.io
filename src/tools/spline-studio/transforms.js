// Pure curve transform & interactive node-editing operations for Zebra 3 MSEG
// cubic Bézier segments (x in [0, beats * 100], y=100 floor, y=0 peak).

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function cloneSeg(s) {
  return {
    x0: s.x0, y0: s.y0,
    cx1: s.cx1, cy1: s.cy1,
    cx2: s.cx2, cy2: s.cy2,
    x1: s.x1, y1: s.y1,
  };
}

export function cloneSegments(segments) {
  return (segments || []).map(cloneSeg);
}

function mulberry32(seed) {
  let a = (Number(seed) | 0) >>> 0 || 1;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Flip curve vertically (peaks become valleys: y -> 100 - y). */
export function invertSegments(segments) {
  return cloneSegments(segments).map((s) => ({
    x0: s.x0,
    y0: clamp(100 - s.y0, 0, 100),
    cx1: s.cx1,
    cy1: clamp(100 - s.cy1, -25, 125),
    cx2: s.cx2,
    cy2: clamp(100 - s.cy2, -25, 125),
    x1: s.x1,
    y1: clamp(100 - s.y1, 0, 100),
  }));
}

/** Mirror curve horizontally in time (x -> maxX - x). */
export function reverseSegments(segments, beats = 4) {
  if (!segments?.length) return [];
  const maxX = Math.max(100, beats * 100);
  const out = [];
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const s = segments[i];
    out.push({
      x0: clamp(maxX - s.x1, 0, maxX),
      y0: s.y1,
      cx1: clamp(maxX - s.cx2, 0, maxX),
      cy1: s.cy2,
      cx2: clamp(maxX - s.cx1, 0, maxX),
      cy2: s.cy1,
      x1: clamp(maxX - s.x0, 0, maxX),
      y1: s.y0,
    });
  }
  return out;
}

/** Compress curve to half duration and tile it twice (2× repeat) within beats. */
export function doubleTimeSegments(segments, beats = 4) {
  if (!segments?.length) return [];
  const halfX = (beats * 100) / 2;
  const first = segments.map((s) => ({
    x0: s.x0 * 0.5,
    y0: s.y0,
    cx1: s.cx1 * 0.5,
    cy1: s.cy1,
    cx2: s.cx2 * 0.5,
    cy2: s.cy2,
    x1: s.x1 * 0.5,
    y1: s.y1,
  }));
  const second = first.map((s) => ({
    x0: s.x0 + halfX,
    y0: s.y0,
    cx1: s.cx1 + halfX,
    cy1: s.cy1,
    cx2: s.cx2 + halfX,
    cy2: s.cy2,
    x1: s.x1 + halfX,
    y1: s.y1,
  }));
  return [...first, ...second];
}

/** Take the first half of the curve and stretch it 2× to fill the full beat span. */
export function halfTimeSegments(segments, beats = 4) {
  if (!segments?.length) return [];
  const maxX = beats * 100;
  const halfX = maxX / 2;
  // Split cleanly at halfX if a segment straddles the midpoint
  let working = cloneSegments(segments);
  const straddleIdx = working.findIndex((s) => s.x0 < halfX - 1e-3 && s.x1 > halfX + 1e-3);
  if (straddleIdx >= 0) {
    working = insertAnchorAt(working, halfX, beats);
  }
  const kept = working.filter((s) => s.x1 <= halfX + 1e-2);
  const src = kept.length ? kept : [working[0]];
  const scale = maxX / Math.max(1e-3, src[src.length - 1].x1);
  return src.map((s) => ({
    x0: clamp(s.x0 * scale, 0, maxX),
    y0: s.y0,
    cx1: clamp(s.cx1 * scale, 0, maxX),
    cy1: s.cy1,
    cx2: clamp(s.cx2 * scale, 0, maxX),
    cy2: s.cy2,
    x1: clamp(s.x1 * scale, 0, maxX),
    y1: s.y1,
  }));
}

/** Apply an amplitude fade-in or fade-out envelope across the full curve. */
export function fadeSegments(segments, beats = 4, direction = 'out') {
  if (!segments?.length) return [];
  const maxX = Math.max(1, beats * 100);
  const scaleY = (x, y) => {
    const t = clamp(x / maxX, 0, 1);
    const gain = direction === 'in' ? (0.12 + 0.88 * t) : (1 - 0.88 * t);
    const level = (100 - y) / 100;
    return clamp(100 - level * gain * 100, 0, 100);
  };
  return cloneSegments(segments).map((s) => ({
    x0: s.x0,
    y0: scaleY(s.x0, s.y0),
    cx1: s.cx1,
    cy1: scaleY(s.cx1, s.cy1),
    cx2: s.cx2,
    cy2: scaleY(s.cx2, s.cy2),
    x1: s.x1,
    y1: scaleY(s.x1, s.y1),
  }));
}

/** Sharpen (delta > 0) or smooth/linearize (delta < 0) all Bézier control handles. */
export function adjustTensionSegments(segments, delta = 0.25) {
  return cloneSegments(segments).map((s) => {
    const lin1x = s.x0 + (s.x1 - s.x0) / 3;
    const lin1y = s.y0 + (s.y1 - s.y0) / 3;
    const lin2x = s.x0 + ((s.x1 - s.x0) * 2) / 3;
    const lin2y = s.y0 + ((s.y1 - s.y0) * 2) / 3;
    if (delta < 0) {
      // Pull handles toward straight 1/3 and 2/3 positions (smoother / gentler)
      const k = clamp(-delta, 0, 0.9);
      return {
        ...s,
        cx1: s.cx1 + (lin1x - s.cx1) * k,
        cy1: s.cy1 + (lin1y - s.cy1) * k,
        cx2: s.cx2 + (lin2x - s.cx2) * k,
        cy2: s.cy2 + (lin2y - s.cy2) * k,
      };
    }
    // Pull handles tighter toward the start/end corners (punchier exponential bend)
    const k = clamp(delta, 0, 0.9);
    const target1x = s.x0 + (s.x1 - s.x0) * 0.12;
    const target1y = s.y1;
    const target2x = s.x0 + (s.x1 - s.x0) * 0.45;
    const target2y = s.y1;
    return {
      ...s,
      cx1: clamp(s.cx1 + (target1x - s.cx1) * k, Math.min(s.x0, s.x1), Math.max(s.x0, s.x1)),
      cy1: clamp(s.cy1 + (target1y - s.cy1) * k, 0, 100),
      cx2: clamp(s.cx2 + (target2x - s.cx2) * k, Math.min(s.x0, s.x1), Math.max(s.x0, s.x1)),
      cy2: clamp(s.cy2 + (target2y - s.cy2) * k, 0, 100),
    };
  });
}

/** Snap interior anchors to a rhythmic grid (div subdivisions per beat, e.g. 4 = 16ths). */
export function quantizeSegmentsX(segments, beats = 4, div = 4) {
  if (!segments?.length || !(div > 0)) return cloneSegments(segments);
  const maxX = beats * 100;
  const step = 100 / div;
  const out = cloneSegments(segments);
  // Collect anchor x positions
  const xs = [out[0].x0, ...out.map((s) => s.x1)];
  for (let i = 1; i < xs.length - 1; i += 1) {
    const snapped = clamp(Math.round(xs[i] / step) * step, xs[i - 1] + 0.5, maxX - 0.5);
    xs[i] = snapped;
  }
  // Ensure strict monotonicity from right to left
  for (let i = xs.length - 2; i >= 1; i -= 1) {
    if (xs[i] >= xs[i + 1] - 0.5) xs[i] = Math.max(xs[i - 1] + 0.25, xs[i + 1] - 0.5);
  }
  for (let i = 0; i < out.length; i += 1) {
    const s = out[i];
    const oldDx = Math.max(1e-4, s.x1 - s.x0);
    const f1 = clamp((s.cx1 - s.x0) / oldDx, 0, 1);
    const f2 = clamp((s.cx2 - s.x0) / oldDx, 0, 1);
    const nx0 = xs[i];
    const nx1 = xs[i + 1];
    const ndx = Math.max(0.1, nx1 - nx0);
    s.x0 = nx0;
    s.x1 = nx1;
    s.cx1 = nx0 + f1 * ndx;
    s.cx2 = nx0 + f2 * ndx;
  }
  return out;
}

/** Apply subtle timing + peak height humanization while keeping endpoints pinned. */
export function humanizeSegments(segments, beats = 4, amount = 0.1, seed = 1) {
  if (!segments?.length) return [];
  const rng = mulberry32(seed);
  const out = cloneSegments(segments);
  const maxX = beats * 100;
  const jitterX = clamp(amount, 0, 0.35) * 18;
  const jitterY = clamp(amount, 0, 0.35) * 28;

  for (let i = 1; i < out.length; i += 1) {
    const prev = out[i - 1];
    const curr = out[i];
    const minX = prev.x0 + 1;
    const limX = curr.x1 - 1;
    if (limX > minX) {
      const dx = (rng() - 0.5) * 2 * jitterX;
      const nx = clamp(curr.x0 + dx, minX, limX);
      const shiftX = nx - curr.x0;
      prev.x1 = nx;
      prev.cx2 = clamp(prev.cx2 + shiftX, prev.x0, prev.x1);
      curr.x0 = nx;
      curr.cx1 = clamp(curr.cx1 + shiftX, curr.x0, curr.x1);
    }
    // Only jitter non-floor points so valleys stay grounded
    if (curr.y0 < 94) {
      const ny = clamp(curr.y0 + (rng() - 0.5) * 2 * jitterY, 0, 96);
      const shiftY = ny - curr.y0;
      prev.y1 = ny;
      prev.cy2 = clamp(prev.cy2 + shiftY * 0.5, 0, 100);
      curr.y0 = ny;
      curr.cy1 = clamp(curr.cy1 + shiftY * 0.5, 0, 100);
    }
  }
  // Keep endpoints clamped in range
  out[0].x0 = clamp(out[0].x0, 0, maxX);
  out[out.length - 1].x1 = clamp(out[out.length - 1].x1, 0, maxX);
  return out;
}

/** Move anchor `anchorIdx` (0..segments.length) to (newX, newY) with optional beat-grid snap. */
export function moveAnchor(segments, anchorIdx, newX, newY, { beats = 4, snapDiv = 0 } = {}) {
  if (!segments?.length) return [];
  const out = cloneSegments(segments);
  const maxX = beats * 100;
  const ny = clamp(newY, 0, 100);
  const snapX = (x) => (snapDiv > 0 ? Math.round(x / (100 / snapDiv)) * (100 / snapDiv) : x);

  if (anchorIdx === 0) {
    const s = out[0];
    const dy = ny - s.y0;
    s.x0 = 0;
    s.y0 = ny;
    s.cy1 = clamp(s.cy1 + dy, -25, 125);
    return out;
  }
  if (anchorIdx === out.length) {
    const s = out[out.length - 1];
    const dy = ny - s.y1;
    s.x1 = maxX;
    s.y1 = ny;
    s.cy2 = clamp(s.cy2 + dy, -25, 125);
    return out;
  }
  if (anchorIdx < 0 || anchorIdx > out.length) return out;

  const prev = out[anchorIdx - 1];
  const next = out[anchorIdx];
  const minX = prev.x0 + 1;
  const hiX = next.x1 - 1;
  const nx = clamp(snapX(newX), minX, hiX);
  const dx = nx - next.x0;
  const dy = ny - next.y0;

  prev.x1 = nx;
  prev.y1 = ny;
  prev.cx2 = clamp(prev.cx2 + dx, prev.x0, prev.x1);
  prev.cy2 = clamp(prev.cy2 + dy, -25, 125);

  next.x0 = nx;
  next.y0 = ny;
  next.cx1 = clamp(next.cx1 + dx, next.x0, next.x1);
  next.cy1 = clamp(next.cy1 + dy, -25, 125);
  return out;
}

/** Move Bézier handle `which` ('c1' or 'c2') on segment `segIdx`. */
export function moveHandle(segments, segIdx, which, newX, newY) {
  if (!segments?.length || segIdx < 0 || segIdx >= segments.length) return cloneSegments(segments);
  const out = cloneSegments(segments);
  const s = out[segIdx];
  const loX = Math.min(s.x0, s.x1);
  const hiX = Math.max(s.x0, s.x1);
  const nx = clamp(newX, loX, hiX);
  const ny = clamp(newY, -20, 120);
  if (which === 'c1') {
    s.cx1 = nx;
    s.cy1 = ny;
  } else {
    s.cx2 = nx;
    s.cy2 = ny;
  }
  return out;
}

/** Insert a new anchor at `targetX` using exact de Casteljau subdivision. */
export function insertAnchorAt(segments, targetX, beats = 4) {
  if (!segments?.length) return [];
  const maxX = beats * 100;
  const tx = clamp(targetX, 0.5, maxX - 0.5);
  const out = cloneSegments(segments);
  const idx = out.findIndex((s) => tx > s.x0 + 0.5 && tx < s.x1 - 0.5);
  if (idx < 0) return out;
  const s = out[idx];

  // Solve approximate parameter t where cubic x(t) = tx via bisection
  let lo = 0;
  let hi = 1;
  for (let iter = 0; iter < 20; iter += 1) {
    const mid = 0.5 * (lo + hi);
    const u = 1 - mid;
    const x = u * u * u * s.x0 + 3 * u * u * mid * s.cx1 + 3 * u * mid * mid * s.cx2 + mid * mid * mid * s.x1;
    if (x < tx) lo = mid;
    else hi = mid;
  }
  const t = 0.5 * (lo + hi);
  const lerp = (a, b) => a + (b - a) * t;

  const p01x = lerp(s.x0, s.cx1); const p01y = lerp(s.y0, s.cy1);
  const p12x = lerp(s.cx1, s.cx2); const p12y = lerp(s.cy1, s.cy2);
  const p23x = lerp(s.cx2, s.x1); const p23y = lerp(s.cy2, s.y1);
  const p012x = lerp(p01x, p12x); const p012y = lerp(p01y, p12y);
  const p123x = lerp(p12x, p23x); const p123y = lerp(p12y, p23y);
  const midX = lerp(p012x, p123x); const midY = clamp(lerp(p012y, p123y), 0, 100);

  const left = {
    x0: s.x0, y0: s.y0,
    cx1: p01x, cy1: p01y,
    cx2: p012x, cy2: p012y,
    x1: midX, y1: midY,
  };
  const right = {
    x0: midX, y0: midY,
    cx1: p123x, cy1: p123y,
    cx2: p23x, cy2: p23y,
    x1: s.x1, y1: s.y1,
  };
  out.splice(idx, 1, left, right);
  return out;
}

/** Delete an interior anchor (1..segments.length - 1) and bridge its neighbors. */
export function deleteAnchorAt(segments, anchorIdx) {
  if (!segments || segments.length < 2) return cloneSegments(segments);
  if (anchorIdx <= 0 || anchorIdx >= segments.length) return cloneSegments(segments);
  const out = cloneSegments(segments);
  const left = out[anchorIdx - 1];
  const right = out[anchorIdx];
  const merged = {
    x0: left.x0,
    y0: left.y0,
    cx1: left.cx1,
    cy1: left.cy1,
    cx2: right.cx2,
    cy2: right.cy2,
    x1: right.x1,
    y1: right.y1,
  };
  out.splice(anchorIdx - 1, 2, merged);
  return out;
}
