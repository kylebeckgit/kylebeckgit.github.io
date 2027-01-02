// Interactive UI for Spline & Curve Studio (Audio-to-MSEG & Procedural Morph Generator):
// Audio-traced envelopes, Bouncing ball, Euclidean, Polyrhythm, Ratchet & gate, and multi-slot Morph sets.

import {
  DEFAULT_STEP_VALUES,
  MSEG_DEFAULTS,
  MSEG_MODES,
  MSEG_STARTERS,
  buildMorphSetZip,
  extractAudioEnvelope,
  generateMseg,
  generateMsegMorphSet,
  morphSampledCurves,
  serializeMultiUheBezier,
} from './mseg.js';
import { sampleSegments, serializeUheBezier, serializeZebraSvg } from './svg.js';
import { encodeBitwigBwcurve } from './bwcurve.js';
import {
  adjustTensionSegments,
  cloneSegments,
  deleteAnchorAt,
  doubleTimeSegments,
  fadeSegments,
  halfTimeSegments,
  humanizeSegments,
  insertAnchorAt,
  invertSegments,
  moveAnchor,
  moveHandle,
  quantizeSegmentsX,
  reverseSegments,
} from './transforms.js';
import { mountAudioSourcePanel } from '../audio-source/panel.js';

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadText(filename, content, mime = 'text/plain;charset=utf-8') {
  downloadBlob(filename, new Blob([content], { type: mime }));
}

async function copyText(text, statusEl, okMessage) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      if (statusEl) statusEl.textContent = okMessage;
      return true;
    }
  } catch { /* fallback below */ }
  if (statusEl) statusEl.textContent = 'Clipboard blocked — select and copy from the output box below.';
  return false;
}

function slug(text, fallback = 'zebra3-curve') {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || fallback;
}

export function mountSplineStudio(app) {
  if (!app || typeof document === 'undefined') return;
  const q = (sel) => app.querySelector(sel);
  const qa = (sel) => [...app.querySelectorAll(sel)];

  // Shared AudioContext (lazy on user gesture)
  let audioCtx = null;
  async function getAudio() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) throw new Error('Web Audio is not available in this browser.');
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    return audioCtx;
  }

  // =========================================================================
  // MSEG & CURVE GENERATOR
  // =========================================================================
  const msegState = {
    ...MSEG_DEFAULTS,
    stepValues: [...DEFAULT_STEP_VALUES],
    bpm: 118,
    target: 'both', // both | filter | amp | pitch
    showHandles: true,
    snapDiv: 4,
    maxAnchors: 24,
    smooth: 0.25,
    gate: 0.08,
    audioSamples: null,
    audioRate: 44100,
    result: null,
    sampled: null,
    morphSlots: 4,
    morphAudioAxis: 'slices',
    morphSet: null,
    morphPos: 0,
    morphActiveIdx: -1,
    morphApplyAll: false,
    undoStack: [],
    redoStack: [],
    drag: null,
    hover: null,
    playing: false,
    playStart: 0,
    playRaf: 0,
    audioNodes: [],
    micStream: null,
    micRec: null,
    micChunks: [],
    micTimer: 0,
  };

  const msegCanvas = q('[data-mseg-canvas]');
  const msegStatus = q('[data-mseg-status]');
  const msegSummary = q('[data-mseg-summary]');
  const msegSvgBox = q('[data-mseg-svg]');
  const msegModeNote = q('[data-mseg-mode-note]');
  const msegModeButtons = qa('[data-mseg-mode]');
  const msegPlayBtn = q('[data-mseg-play]');
  const msegStopBtn = q('[data-mseg-stop]');
  const morphSlotsEl = q('[data-morph-slots]');
  const morphAudioAxisEl = q('[data-morph-audio-axis]');
  const morphGenBtn = q('[data-morph-generate]');
  const morphClearBtn = q('[data-morph-clear]');
  const morphBody = q('[data-morph-body]');
  const morphStrip = q('[data-morph-strip]');
  const morphPosEl = q('[data-morph-pos]');
  const morphPosOut = q('[data-morph-pos-out]');
  const morphApplyAllEl = q('[data-morph-apply-all]');
  const morphZipBtn = q('[data-morph-zip]');
  const morphCopyAllBtn = q('[data-morph-copy-all]');
  const undoBtn = q('[data-mseg-undo]');
  const redoBtn = q('[data-mseg-redo]');
  const snapEl = q('[data-mseg-snap]');
  const bwCatEl = q('[data-bw-category]');
  const stepBarsEl = q('[data-step-bars]');

  function resolveBitwigCategory() {
    const val = bwCatEl?.value || 'auto';
    if (val !== 'auto') return val;
    if (msegState.mode === 'steps' || msegState.mode === 'euclidean' || msegState.mode === 'polyrhythm') {
      return 'Sequence';
    }
    return 'Envelope';
  }

  function snapshotState() {
    return {
      result: msegState.result
        ? { ...msegState.result, segments: cloneSegments(msegState.result.segments) }
        : null,
      morphSet: msegState.morphSet
        ? msegState.morphSet.map((s) => ({ ...s, segments: cloneSegments(s.segments) }))
        : null,
      morphActiveIdx: msegState.morphActiveIdx,
    };
  }

  function syncUndoButtons() {
    if (undoBtn) undoBtn.disabled = msegState.undoStack.length === 0;
    if (redoBtn) redoBtn.disabled = msegState.redoStack.length === 0;
  }

  function pushUndo() {
    if (!msegState.result) return;
    msegState.undoStack.push(snapshotState());
    if (msegState.undoStack.length > 35) msegState.undoStack.shift();
    msegState.redoStack = [];
    syncUndoButtons();
  }

  function restoreSnapshot(snap) {
    if (!snap) return;
    if (snap.morphSet) {
      msegState.morphSet = snap.morphSet.map((s, idx) => {
        const widthX = (s.beats || msegState.beats) * 100;
        const segments = cloneSegments(s.segments);
        return {
          ...s,
          segments,
          svg: serializeZebraSvg(segments),
          uhe: serializeUheBezier(segments, { curveId: idx + 1, widthX }),
          sampled: sampleSegments(segments, 256, { mode: 'mseg', xStart: 0, xEnd: widthX }),
        };
      });
      msegState.morphActiveIdx = snap.morphActiveIdx;
      renderMorphStrip();
      applyMorphPosition(msegState.morphPos);
    } else if (snap.result) {
      const segments = cloneSegments(snap.result.segments);
      const beats = snap.result.beats || msegState.beats;
      msegState.result = {
        ...snap.result,
        segments,
        svg: serializeZebraSvg(segments),
      };
      msegState.sampled = sampleSegments(segments, 512, { mode: 'mseg', xStart: 0, xEnd: beats * 100 });
      if (msegSummary) {
        msegSummary.textContent = `${msegState.result.summary} · ${segments.length} Bézier segments`;
      }
      if (msegSvgBox) msegSvgBox.value = msegState.result.svg;
      drawMsegCanvas();
    }
    syncUndoButtons();
  }

  function commitEditedSegments(newSegments, { labelNote = '' } = {}) {
    if (!msegState.result || !newSegments?.length) return;
    const beats = msegState.result.beats || msegState.beats || 4;
    const widthX = beats * 100;
    const svg = serializeZebraSvg(newSegments);

    if (msegState.morphSet?.length && msegState.morphActiveIdx >= 0) {
      const idx = msegState.morphActiveIdx;
      const slot = msegState.morphSet[idx];
      slot.segments = newSegments;
      slot.svg = svg;
      slot.uhe = serializeUheBezier(newSegments, { curveId: idx + 1, widthX });
      slot.sampled = sampleSegments(newSegments, 256, { mode: 'mseg', xStart: 0, xEnd: widthX });
      const card = morphStrip?.querySelectorAll('.sp-kf-card')?.[idx];
      const thumb = card?.querySelector('canvas');
      if (thumb) drawMorphThumb(thumb, slot);
      const copyBtn = card?.querySelector('.sp-kf-btn');
      if (copyBtn) {
        copyBtn.classList.remove('is-copied');
        copyBtn.textContent = `Copy Slot ${slot.slotIndex}`;
      }
      msegState.result = {
        beats,
        segments: newSegments,
        svg,
        summary: `Morph Slot ${slot.slotIndex}/${slot.totalSlots} · ${slot.label} (edited)`,
      };
      msegState.sampled = sampleSegments(newSegments, 512, { mode: 'mseg', xStart: 0, xEnd: widthX });
    } else {
      msegState.result = {
        ...msegState.result,
        segments: newSegments,
        svg,
      };
      msegState.sampled = sampleSegments(newSegments, 512, { mode: 'mseg', xStart: 0, xEnd: widthX });
    }

    if (msegSummary) {
      msegSummary.textContent = `${msegState.result.summary} · ${newSegments.length} Bézier segments`;
    }
    if (msegSvgBox) msegSvgBox.value = svg;
    if (labelNote && msegStatus) msegStatus.textContent = labelNote;
    drawMsegCanvas();
  }

  function syncModeVisibility() {
    const mode = msegState.mode;
    qa('[data-only-mode]').forEach((el) => {
      const allowed = el.dataset.onlyMode.split(',').map((s) => s.trim());
      el.hidden = !allowed.includes(mode);
    });
    const info = MSEG_MODES.find((m) => m.id === mode);
    if (msegModeNote && info) msegModeNote.textContent = info.note;
    msegModeButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.msegMode === mode)));
    const modeSelect = q('[data-mseg-mode-select]');
    if (modeSelect && modeSelect.value !== mode) modeSelect.value = mode;
  }

  function recomputeMseg() {
    if (msegState.mode === 'envelope') {
      if (msegState.audioSamples) {
        msegState.result = extractAudioEnvelope(msegState.audioSamples, msegState.audioRate, {
          beats: msegState.beats,
          maxAnchors: msegState.maxAnchors,
          smooth: msegState.smooth,
          gate: msegState.gate,
        });
      } else {
        // Fallback placeholder curve until audio is dropped or generated
        msegState.result = generateMseg({ ...msegState, mode: 'bounce' });
        msegState.result.summary = 'Drop an audio file, record mic, or generate an AI groove to extract an envelope';
      }
    } else {
      msegState.result = generateMseg(msegState);
    }
    const maxX = (msegState.result.beats || msegState.beats) * 100;
    msegState.sampled = sampleSegments(msegState.result.segments, 512, { mode: 'mseg', xStart: 0, xEnd: maxX });
    if (msegSummary) {
      msegSummary.textContent = `${msegState.result.summary} · ${msegState.result.segments.length} Bézier segments`;
    }
    if (msegSvgBox) msegSvgBox.value = msegState.result.svg;
    if (msegState.morphSet) {
      rebuildMorphSet(false);
    } else {
      drawMsegCanvas();
    }
  }

  function drawMorphThumb(canvas, slot) {
    const w = 160;
    const h = 64;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const style = getComputedStyle(app);
    const bg = style.getPropertyValue('--bg').trim() || '#f2ede3';
    const line = style.getPropertyValue('--line').trim() || '#d8d0c1';
    const accent = style.getPropertyValue('--accent').trim() || '#c13816';
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h - 6);
    ctx.lineTo(w, h - 6);
    ctx.stroke();

    const arr = slot.sampled;
    if (!arr?.length) return;
    const padX = 5;
    const padY = 6;
    const plotW = w - padX * 2;
    const plotH = h - padY * 2;
    ctx.beginPath();
    ctx.moveTo(padX, padY + plotH);
    for (let i = 0; i < arr.length; i += 1) {
      const x = padX + (i / (arr.length - 1)) * plotW;
      const y = padY + (1 - arr[i]) * plotH;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(padX + plotW, padY + plotH);
    ctx.closePath();
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.14;
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.beginPath();
    for (let i = 0; i < arr.length; i += 1) {
      const x = padX + (i / (arr.length - 1)) * plotW;
      const y = padY + (1 - arr[i]) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.75;
    ctx.stroke();
  }

  function applyMorphPosition(pos) {
    if (!msegState.morphSet?.length) return;
    const clamped = Math.max(0, Math.min(1, Number(pos) || 0));
    msegState.morphPos = clamped;
    const curves = msegState.morphSet.map((s) => s.sampled);
    msegState.sampled = morphSampledCurves(curves, clamped);
    const nearestIdx = Math.round(clamped * (msegState.morphSet.length - 1));
    msegState.morphActiveIdx = nearestIdx;
    const slot = msegState.morphSet[nearestIdx];
    msegState.result = {
      beats: slot.beats,
      segments: slot.segments,
      svg: slot.svg,
      summary: `Morph Slot ${slot.slotIndex}/${slot.totalSlots} · ${slot.label}`,
    };
    if (msegSummary) {
      msegSummary.textContent = `${msegState.result.summary} · ${slot.segments.length} Bézier segments`;
    }
    if (msegSvgBox) msegSvgBox.value = slot.svg;
    if (morphPosOut) {
      const exactSlot = 1 + clamped * (msegState.morphSet.length - 1);
      morphPosOut.textContent = `Slot ${exactSlot.toFixed(1)} · ${slot.label}`;
    }
    if (morphStrip) {
      [...morphStrip.querySelectorAll('.sp-kf-card')].forEach((card, idx) => {
        card.classList.toggle('is-active', idx === nearestIdx);
      });
    }
    drawMsegCanvas();
  }

  function renderMorphStrip() {
    if (!morphStrip || !morphBody) return;
    if (!msegState.morphSet?.length) {
      morphBody.hidden = true;
      morphStrip.innerHTML = '';
      return;
    }
    morphBody.hidden = false;
    morphStrip.innerHTML = '';
    msegState.morphSet.forEach((slot, idx) => {
      const card = document.createElement('div');
      card.className = 'sp-kf-card';
      if (idx === msegState.morphActiveIdx) card.classList.add('is-active');

      const canvas = document.createElement('canvas');
      canvas.className = 'sp-kf-canvas';
      canvas.width = 160;
      canvas.height = 64;
      canvas.title = `Preview Slot ${slot.slotIndex}: ${slot.label}`;
      canvas.addEventListener('click', () => {
        const pos = msegState.morphSet.length > 1 ? idx / (msegState.morphSet.length - 1) : 0;
        if (morphPosEl) morphPosEl.value = String(pos);
        applyMorphPosition(pos);
      });

      const meta = document.createElement('div');
      meta.className = 'sp-kf-meta';
      meta.textContent = `Slot ${slot.slotIndex} · ${slot.label}`;

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'sp-btn sp-kf-btn';
      copyBtn.textContent = `Copy Slot ${slot.slotIndex}`;
      copyBtn.addEventListener('click', async () => {
        const ok = await copyText(
          slot.svg,
          msegStatus,
          `Copied Slot ${slot.slotIndex}/${slot.totalSlots} (${slot.label}). Paste into Zebra 3 MSEG slot ${slot.slotIndex}.`,
        );
        if (ok) {
          copyBtn.classList.add('is-copied');
          copyBtn.textContent = 'Copied';
        }
      });

      card.append(canvas, meta, copyBtn);
      morphStrip.append(card);
      drawMorphThumb(canvas, slot);
    });
  }

  function rebuildMorphSet(announce = true) {
    const params = {
      ...msegState,
      mode: msegState.mode === 'envelope' && !msegState.audioSamples ? 'bounce' : msegState.mode,
    };
    msegState.morphSet = generateMsegMorphSet(params, {
      slots: msegState.morphSlots,
      audioSamples: msegState.audioSamples,
      audioRate: msegState.audioRate,
      audioAxis: msegState.morphAudioAxis,
    });
    renderMorphStrip();
    applyMorphPosition(msegState.morphPos);
    if (announce && msegStatus) {
      msegStatus.textContent = `Built ${msegState.morphSet.length}-slot Zebra 3 morph set. Copy each slot in order and paste into Zebra 3’s MSEG timeline.`;
    }
  }

  function drawMsegCanvas(playheadFrac = -1) {
    if (!msegCanvas || !msegState.result) return;
    const width = Math.max(320, Math.round(msegCanvas.clientWidth || 720));
    const height = Math.round(width * 0.42);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    msegCanvas.width = Math.round(width * dpr);
    msegCanvas.height = Math.round(height * dpr);
    const ctx = msegCanvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const style = getComputedStyle(app);
    const bg = style.getPropertyValue('--bg').trim() || '#f2ede3';
    const line = style.getPropertyValue('--line').trim() || '#d8d0c1';
    const fg = style.getPropertyValue('--fg').trim() || '#1a1916';
    const muted = style.getPropertyValue('--muted').trim() || '#6a655c';
    const accent = style.getPropertyValue('--accent').trim() || '#c13816';

    const padL = 18;
    const padR = 18;
    const padT = 16;
    const padB = 24;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const beats = msegState.result.beats || 4;
    const maxX = beats * 100;

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // Beat grid
    ctx.strokeStyle = line;
    ctx.lineWidth = 1;
    for (let b = 0; b <= beats; b += 1) {
      const gx = padL + (b / beats) * plotW;
      ctx.beginPath();
      ctx.moveTo(gx, padT);
      ctx.lineTo(gx, padT + plotH);
      ctx.stroke();
      ctx.fillStyle = muted;
      ctx.font = '13px Figtree, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(b), gx, height - 7);
    }
    // Horizontal guide at 50%
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, padT + plotH * 0.5);
    ctx.lineTo(padL + plotW, padT + plotH * 0.5);
    ctx.stroke();
    ctx.setLineDash([]);

    const toPx = (x, y) => [padL + (x / maxX) * plotW, padT + (y / 100) * plotH];

    // Filled area under curve
    const segs = msegState.result.segments;
    if (segs.length) {
      ctx.beginPath();
      const [sx, sy] = toPx(segs[0].x0, segs[0].y0);
      ctx.moveTo(sx, padT + plotH);
      ctx.lineTo(sx, sy);
      for (const s of segs) {
        const [c1x, c1y] = toPx(s.cx1, s.cy1);
        const [c2x, c2y] = toPx(s.cx2, s.cy2);
        const [ex, ey] = toPx(s.x1, s.y1);
        ctx.bezierCurveTo(c1x, c1y, c2x, c2y, ex, ey);
      }
      const [lx] = toPx(segs[segs.length - 1].x1, 100);
      ctx.lineTo(lx, padT + plotH);
      ctx.closePath();
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.12;
      ctx.fill();
      ctx.globalAlpha = 1;

      // Main spline stroke
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      for (const s of segs) {
        const [c1x, c1y] = toPx(s.cx1, s.cy1);
        const [c2x, c2y] = toPx(s.cx2, s.cy2);
        const [ex, ey] = toPx(s.x1, s.y1);
        ctx.bezierCurveTo(c1x, c1y, c2x, c2y, ex, ey);
      }
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.25;
      ctx.stroke();

      // Anchor dots & draggable Bézier handle circles
      for (let i = 0; i < segs.length; i += 1) {
        const s = segs[i];
        const [x0, y0] = toPx(s.x0, s.y0);
        const [x1, y1] = toPx(s.x1, s.y1);
        if (msegState.showHandles && segs.length <= 36) {
          const [c1x, c1y] = toPx(s.cx1, s.cy1);
          const [c2x, c2y] = toPx(s.cx2, s.cy2);
          ctx.strokeStyle = muted;
          ctx.globalAlpha = 0.5;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x0, y0); ctx.lineTo(c1x, c1y);
          ctx.moveTo(x1, y1); ctx.lineTo(c2x, c2y);
          ctx.stroke();
          ctx.globalAlpha = 1;

          const drawHandleDot = (hx, hy, active) => {
            ctx.fillStyle = active ? accent : bg;
            ctx.strokeStyle = active ? accent : muted;
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(hx, hy, active ? 4.5 : 3.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          };
          const h1Active = (msegState.drag?.type === 'handle' && msegState.drag.segIdx === i && msegState.drag.which === 'c1')
            || (msegState.hover?.type === 'handle' && msegState.hover.segIdx === i && msegState.hover.which === 'c1');
          const h2Active = (msegState.drag?.type === 'handle' && msegState.drag.segIdx === i && msegState.drag.which === 'c2')
            || (msegState.hover?.type === 'handle' && msegState.hover.segIdx === i && msegState.hover.which === 'c2');
          drawHandleDot(c1x, c1y, h1Active);
          drawHandleDot(c2x, c2y, h2Active);
        }
        const a0Active = (msegState.drag?.type === 'anchor' && msegState.drag.idx === i)
          || (msegState.hover?.type === 'anchor' && msegState.hover.idx === i);
        ctx.fillStyle = a0Active ? accent : fg;
        ctx.beginPath();
        ctx.arc(x0, y0, a0Active ? 5.2 : 3.6, 0, Math.PI * 2);
        ctx.fill();
        if (i === segs.length - 1) {
          const aLastActive = (msegState.drag?.type === 'anchor' && msegState.drag.idx === segs.length)
            || (msegState.hover?.type === 'anchor' && msegState.hover.idx === segs.length);
          ctx.fillStyle = aLastActive ? accent : fg;
          ctx.beginPath();
          ctx.arc(x1, y1, aLastActive ? 5.2 : 3.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    if (playheadFrac >= 0 && playheadFrac <= 1) {
      const px = padL + playheadFrac * plotW;
      ctx.strokeStyle = fg;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, padT);
      ctx.lineTo(px, padT + plotH);
      ctx.stroke();
    }
  }

  function stopMsegAudition() {
    msegState.playing = false;
    cancelAnimationFrame(msegState.playRaf);
    msegState.playRaf = 0;
    for (const node of msegState.audioNodes) {
      try { node.stop?.(); } catch { /* ignore */ }
      try { node.disconnect?.(); } catch { /* ignore */ }
    }
    msegState.audioNodes = [];
    if (msegPlayBtn) msegPlayBtn.disabled = false;
    if (msegStopBtn) msegStopBtn.disabled = true;
    drawMsegCanvas(-1);
  }

  async function startMsegAudition() {
    stopMsegAudition();
    if (!msegState.sampled?.length) return;
    try {
      const ctx = await getAudio();
      const beats = msegState.result?.beats || msegState.beats || 4;
      const cycleSec = (beats * 60) / Math.max(40, Math.min(240, msegState.bpm));
      const now = ctx.currentTime + 0.02;

      // Rich detuned triad (C3, G3, D4, B4) through resonant LPF + VCA
      const freqs = [130.81, 196.0, 293.66, 493.88];
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 3.2;
      const amp = ctx.createGain();
      amp.gain.value = 0.001;
      const master = ctx.createGain();
      master.gain.value = 0.22;
      filter.connect(amp);
      amp.connect(master);
      master.connect(ctx.destination);
      msegState.audioNodes.push(filter, amp, master);

      const oscs = [];
      for (const f of freqs) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.connect(filter);
        o.start(now);
        oscs.push(o);
        msegState.audioNodes.push(o);
      }

      // Schedule loops cleanly using setValueCurveAtTime
      const scheduleCycle = (startAt) => {
        if (!msegState.playing) return;
        const env = msegState.sampled;
        const n = env.length;
        const filterCurve = new Float32Array(n);
        const ampCurve = new Float32Array(n);
        for (let i = 0; i < n; i += 1) {
          const v = env[i];
          filterCurve[i] = msegState.target === 'amp'
            ? 3200
            : 180 * Math.pow(32, v); // 180 Hz -> 5760 Hz
          ampCurve[i] = msegState.target === 'filter' || msegState.target === 'pitch'
            ? 0.72
            : 0.02 + 0.92 * v;
        }
        try {
          filter.frequency.setValueCurveAtTime(filterCurve, startAt, cycleSec - 0.004);
          amp.gain.setValueCurveAtTime(ampCurve, startAt, cycleSec - 0.004);
          if (msegState.target === 'pitch') {
            for (let k = 0; k < oscs.length; k += 1) {
              const pitchCurve = new Float32Array(n);
              for (let i = 0; i < n; i += 1) pitchCurve[i] = freqs[k] * Math.pow(2, env[i]);
              oscs[k].frequency.setValueCurveAtTime(pitchCurve, startAt, cycleSec - 0.004);
            }
          }
        } catch { /* ignore overlapping curve edge */ }
      };

      msegState.playing = true;
      msegState.playStart = now;
      if (msegPlayBtn) msegPlayBtn.disabled = true;
      if (msegStopBtn) msegStopBtn.disabled = false;

      let nextCycle = now;
      scheduleCycle(nextCycle);
      nextCycle += cycleSec;

      const tick = () => {
        if (!msegState.playing) return;
        const t = ctx.currentTime;
        if (t + 0.25 >= nextCycle) {
          scheduleCycle(nextCycle);
          nextCycle += cycleSec;
        }
        const elapsed = Math.max(0, t - msegState.playStart);
        const frac = (elapsed % cycleSec) / cycleSec;
        drawMsegCanvas(frac);
        msegState.playRaf = requestAnimationFrame(tick);
      };
      msegState.playRaf = requestAnimationFrame(tick);
    } catch (err) {
      if (msegStatus) msegStatus.textContent = err?.message || 'Could not start audio audition.';
      stopMsegAudition();
    }
  }

  // Bind MSEG mode buttons, starter chips & inputs
  function syncAllMsegInputs() {
    qa('[data-mseg-ctl]').forEach((el) => {
      const k = el.dataset.msegCtl;
      if (msegState[k] !== undefined) {
        el.value = String(msegState[k]);
        const out = q(`[data-mseg-out="${k}"]`);
        if (out) out.textContent = el.step && el.step.includes('.') ? Number(msegState[k]).toFixed(2) : String(msegState[k]);
      }
    });
    const bpmEl = q('[data-mseg-bpm]');
    const bpmOut = q('[data-mseg-bpm-out]');
    if (bpmEl) bpmEl.value = String(msegState.bpm);
    if (bpmOut) bpmOut.textContent = `${msegState.bpm} BPM`;
    const targetEl = q('[data-mseg-target]');
    if (targetEl) targetEl.value = msegState.target;
  }

  qa('[data-mseg-starter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const starter = MSEG_STARTERS.find((s) => s.id === btn.dataset.msegStarter);
      if (!starter) return;
      Object.assign(msegState, starter.params);
      syncModeVisibility();
      syncAllMsegInputs();
      recomputeMseg();
      if (msegStatus) msegStatus.textContent = `Loaded "${starter.label}" — click Copy SVG and paste into Zebra 3's MSEG.`;
      startMsegAudition();
    });
  });

  msegModeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      msegState.mode = btn.dataset.msegMode;
      syncModeVisibility();
      recomputeMseg();
    });
  });

  q('[data-mseg-mode-select]')?.addEventListener('change', (event) => {
    msegState.mode = event.target.value;
    syncModeVisibility();
    recomputeMseg();
  });

  qa('[data-mseg-ctl]').forEach((input) => {
    const key = input.dataset.msegCtl;
    const out = q(`[data-mseg-out="${key}"]`);
    const update = () => {
      const val = input.tagName === 'SELECT' ? input.value : Number(input.value);
      msegState[key] = val;
      if (out) out.textContent = input.step && input.step.includes('.') ? Number(val).toFixed(2) : String(val);
      if (key === 'steps' && msegState.pulses > val) {
        msegState.pulses = val;
        const pIn = q('[data-mseg-ctl="pulses"]');
        const pOut = q('[data-mseg-out="pulses"]');
        if (pIn) pIn.value = String(val);
        if (pOut) pOut.textContent = String(val);
      }
      recomputeMseg();
    };
    input.addEventListener(input.tagName === 'SELECT' ? 'change' : 'input', update);
  });

  q('[data-mseg-bpm]')?.addEventListener('input', (e) => {
    msegState.bpm = Number(e.target.value);
    const out = q('[data-mseg-bpm-out]');
    if (out) out.textContent = `${msegState.bpm} BPM`;
    if (msegState.playing) startMsegAudition();
  });
  q('[data-mseg-target]')?.addEventListener('change', (e) => {
    msegState.target = e.target.value;
    if (msegState.playing) startMsegAudition();
  });
  q('[data-mseg-handles]')?.addEventListener('change', (e) => {
    msegState.showHandles = e.target.checked;
    drawMsegCanvas();
  });

  q('[data-mseg-random]')?.addEventListener('click', () => {
    msegState.seed = Math.floor(Math.random() * 9999) + 1;
    if (msegState.mode === 'euclidean') {
      msegState.steps = [8, 12, 16, 16, 24][Math.floor(Math.random() * 5)];
      msegState.pulses = Math.max(2, Math.min(msegState.steps - 1, Math.floor(Math.random() * (msegState.steps * 0.6)) + 3));
      msegState.rotation = Math.floor(Math.random() * msegState.steps);
      msegState.tension = Number((Math.random() * 1.4 - 0.5).toFixed(2));
    } else if (msegState.mode === 'bounce') {
      msegState.bounces = Math.floor(Math.random() * 9) + 4;
      msegState.gravity = Number((0.55 + Math.random() * 0.3).toFixed(2));
      msegState.direction = ['accel', 'decel', 'pendulum'][Math.floor(Math.random() * 3)];
    } else if (msegState.mode === 'polyrhythm') {
      msegState.polyA = Math.floor(Math.random() * 6) + 2;
      msegState.polyB = Math.floor(Math.random() * 7) + 3;
      if (msegState.polyB === msegState.polyA) msegState.polyB += 1;
    } else if (msegState.mode === 'steps') {
      msegState.stepValues = msegState.stepValues.map((_, idx) => (
        idx % 4 === 0 ? Number((0.75 + Math.random() * 0.25).toFixed(2))
          : (Math.random() > 0.35 ? Number((0.15 + Math.random() * 0.8).toFixed(2)) : 0)
      ));
      renderStepBars();
    } else if (msegState.mode === 'ratchet') {
      msegState.ratchetStyle = ['trill', 'riser', 'stutter', 'pump'][Math.floor(Math.random() * 4)];
    }
    // Sync inputs
    qa('[data-mseg-ctl]').forEach((el) => {
      const k = el.dataset.msegCtl;
      if (msegState[k] !== undefined) {
        el.value = String(msegState[k]);
        const out = q(`[data-mseg-out="${k}"]`);
        if (out) out.textContent = el.step && el.step.includes('.') ? Number(msegState[k]).toFixed(2) : String(msegState[k]);
      }
    });
    recomputeMseg();
  });

  morphSlotsEl?.addEventListener('change', (e) => {
    msegState.morphSlots = Number(e.target.value) || 4;
    if (msegState.morphSet) rebuildMorphSet(true);
  });
  morphAudioAxisEl?.addEventListener('change', (e) => {
    msegState.morphAudioAxis = e.target.value;
    if (msegState.morphSet) rebuildMorphSet(true);
  });
  morphGenBtn?.addEventListener('click', () => {
    msegState.morphPos = 0;
    if (morphPosEl) morphPosEl.value = '0';
    rebuildMorphSet(true);
  });
  morphClearBtn?.addEventListener('click', () => {
    msegState.morphSet = null;
    msegState.morphActiveIdx = -1;
    renderMorphStrip();
    recomputeMseg();
  });
  morphPosEl?.addEventListener('input', (e) => {
    applyMorphPosition(Number(e.target.value));
  });
  morphApplyAllEl?.addEventListener('change', (e) => {
    msegState.morphApplyAll = e.target.checked;
  });
  morphCopyAllBtn?.addEventListener('click', () => {
    if (!msegState.morphSet?.length) return;
    const text = serializeMultiUheBezier(msegState.morphSet);
    copyText(
      text,
      msegStatus,
      `Copied all ${msegState.morphSet.length} slots as native Zebra 3 Bezier curves (Curve ID 1..${msegState.morphSet.length}).`,
    );
  });
  morphZipBtn?.addEventListener('click', async () => {
    if (!msegState.morphSet?.length) return;
    try {
      const base = slug(`spline-set-${msegState.mode}-${msegState.morphSet.length}slots`, 'spline-morph-set');
      const { zip, filename, fileCount } = await buildMorphSetZip(msegState.morphSet, base, {
        bitwigCategory: resolveBitwigCategory(),
      });
      downloadBlob(filename, new Blob([zip], { type: 'application/zip' }));
      if (msegStatus) {
        msegStatus.textContent = `Downloaded ${filename} (${msegState.morphSet.length} edited slots, ${fileCount} files: Zebra 3 SVG/Bezier + Bitwig .bwcurve + README).`;
      }
    } catch (err) {
      if (msegStatus) msegStatus.textContent = err?.message || 'Could not build morph set .zip.';
    }
  });

  // 1-click Curve Transforms + Undo / Redo + Grid Snap
  snapEl?.addEventListener('change', (e) => {
    msegState.snapDiv = Number(e.target.value) || 0;
  });

  function applyTransformFn(fn, label) {
    if (!msegState.result?.segments?.length) return;
    pushUndo();
    const beats = msegState.result.beats || msegState.beats || 4;
    if (msegState.morphSet?.length && msegState.morphApplyAll) {
      msegState.morphSet.forEach((slot, idx) => {
        const nextSegs = fn(slot.segments, slot.beats || beats, idx);
        const widthX = (slot.beats || beats) * 100;
        slot.segments = nextSegs;
        slot.svg = serializeZebraSvg(nextSegs);
        slot.uhe = serializeUheBezier(nextSegs, { curveId: idx + 1, widthX });
        slot.sampled = sampleSegments(nextSegs, 256, { mode: 'mseg', xStart: 0, xEnd: widthX });
      });
      renderMorphStrip();
      applyMorphPosition(msegState.morphPos);
      if (msegStatus) msegStatus.textContent = `Applied "${label}" to all ${msegState.morphSet.length} morph slots.`;
    } else {
      const nextSegs = fn(msegState.result.segments, beats, 0);
      commitEditedSegments(nextSegs, { labelNote: `Applied "${label}".` });
    }
  }

  qa('[data-xf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const op = btn.dataset.xf;
      const seed = Math.floor(Math.random() * 9999) + 1;
      const div = msegState.snapDiv > 0 ? msegState.snapDiv : 4;
      if (op === 'invert') applyTransformFn((s) => invertSegments(s), 'Invert');
      else if (op === 'reverse') applyTransformFn((s, b) => reverseSegments(s, b), 'Reverse');
      else if (op === 'double') applyTransformFn((s, b) => doubleTimeSegments(s, b), '2× Repeat');
      else if (op === 'half') applyTransformFn((s, b) => halfTimeSegments(s, b), 'Half-time');
      else if (op === 'fadeIn') applyTransformFn((s, b) => fadeSegments(s, b, 'in'), 'Fade in');
      else if (op === 'fadeOut') applyTransformFn((s, b) => fadeSegments(s, b, 'out'), 'Fade out');
      else if (op === 'sharpen') applyTransformFn((s) => adjustTensionSegments(s, 0.3), 'Sharpen');
      else if (op === 'smooth') applyTransformFn((s) => adjustTensionSegments(s, -0.35), 'Smooth');
      else if (op === 'humanize') applyTransformFn((s, b, i) => humanizeSegments(s, b, 0.1, seed + i * 17), 'Humanize');
      else if (op === 'quantize') applyTransformFn((s, b) => quantizeSegmentsX(s, b, div), `Quantize 1/${div * 4}`);
    });
  });

  function doUndo() {
    if (!msegState.undoStack.length) return;
    msegState.redoStack.push(snapshotState());
    restoreSnapshot(msegState.undoStack.pop());
    if (msegStatus) msegStatus.textContent = 'Undid last curve edit.';
  }
  function doRedo() {
    if (!msegState.redoStack.length) return;
    msegState.undoStack.push(snapshotState());
    restoreSnapshot(msegState.redoStack.pop());
    if (msegStatus) msegStatus.textContent = 'Redid curve edit.';
  }
  undoBtn?.addEventListener('click', doUndo);
  redoBtn?.addEventListener('click', doRedo);
  window.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    e.preventDefault();
    if (e.shiftKey) doRedo();
    else doUndo();
  });

  // Interactive Canvas Point & Bézier Handle Editing
  function canvasEventToCurve(ev) {
    const rect = msegCanvas.getBoundingClientRect();
    const width = Math.max(320, rect.width || 720);
    const height = Math.max(120, rect.height || Math.round(width * 0.42));
    const padL = 18;
    const padR = 18;
    const padT = 16;
    const padB = 24;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const beats = msegState.result?.beats || msegState.beats || 4;
    const maxX = beats * 100;
    const px = ev.clientX - rect.left;
    const py = ev.clientY - rect.top;
    return {
      px,
      py,
      x: ((px - padL) / plotW) * maxX,
      y: ((py - padT) / plotH) * 100,
      toPx: (cx, cy) => [padL + (cx / maxX) * plotW, padT + (cy / 100) * plotH],
    };
  }

  function hitTestCurve(ev) {
    const segs = msegState.result?.segments;
    if (!segs?.length) return null;
    const { px, py, toPx } = canvasEventToCurve(ev);
    let best = null;
    let bestDist = 13;

    // Prioritize anchors first
    for (let i = 0; i <= segs.length; i += 1) {
      const ax = i < segs.length ? segs[i].x0 : segs[segs.length - 1].x1;
      const ay = i < segs.length ? segs[i].y0 : segs[segs.length - 1].y1;
      const [hx, hy] = toPx(ax, ay);
      const d = Math.hypot(px - hx, py - hy);
      if (d < bestDist) {
        bestDist = d;
        best = { type: 'anchor', idx: i };
      }
    }
    if (best) return best;

    // Then check Bézier handles when visible
    if (msegState.showHandles && segs.length <= 36) {
      bestDist = 11;
      for (let i = 0; i < segs.length; i += 1) {
        const s = segs[i];
        const [c1x, c1y] = toPx(s.cx1, s.cy1);
        const d1 = Math.hypot(px - c1x, py - c1y);
        if (d1 < bestDist) {
          bestDist = d1;
          best = { type: 'handle', segIdx: i, which: 'c1' };
        }
        const [c2x, c2y] = toPx(s.cx2, s.cy2);
        const d2 = Math.hypot(px - c2x, py - c2y);
        if (d2 < bestDist) {
          bestDist = d2;
          best = { type: 'handle', segIdx: i, which: 'c2' };
        }
      }
    }
    return best;
  }

  if (msegCanvas) {
    msegCanvas.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      const hit = hitTestCurve(ev);
      if (!hit) return;
      if (ev.altKey && hit.type === 'anchor') {
        const segs = msegState.result?.segments;
        if (segs && hit.idx > 0 && hit.idx < segs.length) {
          pushUndo();
          commitEditedSegments(deleteAnchorAt(segs, hit.idx), { labelNote: 'Deleted point.' });
        }
        return;
      }
      pushUndo();
      msegState.drag = hit;
      msegCanvas.setPointerCapture?.(ev.pointerId);
      msegCanvas.style.cursor = 'grabbing';
      drawMsegCanvas();
    });

    msegCanvas.addEventListener('pointermove', (ev) => {
      if (msegState.drag) {
        const { x, y } = canvasEventToCurve(ev);
        const beats = msegState.result?.beats || msegState.beats || 4;
        const segs = msegState.result?.segments;
        if (!segs?.length) return;
        const nextSegs = msegState.drag.type === 'anchor'
          ? moveAnchor(segs, msegState.drag.idx, x, y, { beats, snapDiv: ev.shiftKey ? 0 : msegState.snapDiv })
          : moveHandle(segs, msegState.drag.segIdx, msegState.drag.which, x, y);
        commitEditedSegments(nextSegs);
        return;
      }
      const hit = hitTestCurve(ev);
      const changed = JSON.stringify(hit) !== JSON.stringify(msegState.hover);
      msegState.hover = hit;
      msegCanvas.style.cursor = hit ? 'grab' : 'crosshair';
      if (changed) drawMsegCanvas();
    });

    const endDrag = (ev) => {
      if (!msegState.drag) return;
      msegState.drag = null;
      try { msegCanvas.releasePointerCapture?.(ev.pointerId); } catch { /* ignore */ }
      msegCanvas.style.cursor = msegState.hover ? 'grab' : 'crosshair';
      drawMsegCanvas();
    };
    msegCanvas.addEventListener('pointerup', endDrag);
    msegCanvas.addEventListener('pointercancel', endDrag);

    msegCanvas.addEventListener('dblclick', (ev) => {
      const segs = msegState.result?.segments;
      if (!segs?.length) return;
      const { x } = canvasEventToCurve(ev);
      const beats = msegState.result?.beats || msegState.beats || 4;
      pushUndo();
      commitEditedSegments(insertAnchorAt(segs, x, beats), { labelNote: 'Inserted point on curve.' });
    });

    msegCanvas.addEventListener('contextmenu', (ev) => {
      const hit = hitTestCurve(ev);
      const segs = msegState.result?.segments;
      if (hit?.type === 'anchor' && segs && hit.idx > 0 && hit.idx < segs.length) {
        ev.preventDefault();
        pushUndo();
        commitEditedSegments(deleteAnchorAt(segs, hit.idx), { labelNote: 'Deleted point.' });
      }
    });
  }

  // Paintable 16-step Accent Sequencer
  let paintingSteps = false;
  function paintStepFromEvent(barEl, ev) {
    const idx = Number(barEl.dataset.stepIdx);
    const rect = barEl.getBoundingClientRect();
    const raw = 1 - (ev.clientY - rect.top) / Math.max(1, rect.height);
    const val = raw < 0.08 ? 0 : Number(Math.max(0, Math.min(1, raw)).toFixed(2));
    msegState.stepValues[idx] = val;
    const fill = barEl.querySelector('.sp-step-fill');
    if (fill) fill.style.height = `${Math.round(val * 100)}%`;
    barEl.classList.toggle('is-off', val < 0.04);
    recomputeMseg();
  }

  function renderStepBars() {
    if (!stepBarsEl) return;
    stepBarsEl.innerHTML = '';
    msegState.stepValues.forEach((v, idx) => {
      const bar = document.createElement('div');
      bar.className = `sp-step-bar${v < 0.04 ? ' is-off' : ''}${idx % 4 === 0 ? ' is-beat' : ''}`;
      bar.dataset.stepIdx = String(idx);
      bar.title = `Step ${idx + 1}: ${Math.round(v * 100)}%`;
      const fill = document.createElement('div');
      fill.className = 'sp-step-fill';
      fill.style.height = `${Math.round(v * 100)}%`;
      bar.append(fill);
      bar.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        paintingSteps = true;
        paintStepFromEvent(bar, ev);
      });
      bar.addEventListener('pointerenter', (ev) => {
        if (paintingSteps) paintStepFromEvent(bar, ev);
      });
      stepBarsEl.append(bar);
    });
  }
  window.addEventListener('pointerup', () => { paintingSteps = false; });

  qa('[data-steps-shift]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dir = Number(btn.dataset.stepsShift) || 1;
      const arr = msegState.stepValues;
      const n = arr.length;
      msegState.stepValues = arr.map((_, i) => arr[(i - dir + n) % n]);
      renderStepBars();
      recomputeMseg();
    });
  });
  q('[data-steps-clear]')?.addEventListener('click', () => {
    msegState.stepValues = msegState.stepValues.map(() => 0);
    renderStepBars();
    recomputeMseg();
  });

  msegPlayBtn?.addEventListener('click', startMsegAudition);
  msegStopBtn?.addEventListener('click', stopMsegAudition);

  // Audio envelope Lyria 4 + local file + Unified Source Tray + mic input
  const splineAudioEl = q('[data-spline-audio-source]');
  const spHost = window.location.hostname;
  const spLocal = spHost === 'localhost' || spHost === '127.0.0.1';
  const spApiBase = (app.dataset.api || (spLocal ? 'http://127.0.0.1:8788' : '')).replace(/\/$/, '');
  const spMembersApi = (app.dataset.members || 'https://members.kyle-beck.com').replace(/\/$/, '');

  const splineSource = splineAudioEl
    ? mountAudioSourcePanel(splineAudioEl, {
      target: 'groove',
      toolId: 'spline',
      apiBase: spApiBase,
      membersApi: spMembersApi,
      defaultSliceSec: 2.0,
      minSliceSec: 0.35,
      maxSliceSec: 8,
      getBpm: () => msegState.bpm,
      resynthLabel: 'Extract MSEG envelope',
      reimaginePlaceholder: 'Reimagine this groove with AI, e.g. crisp tabla & woodblock polyrhythm with dry gaps...',
      chips: [
        { label: 'Swung woodblock 120', prompt: 'Dry close-mic woodblock and rimshot polyrhythmic groove at 120 BPM with crisp silent gaps and strong accents' },
        { label: 'Tabla polyrhythm', prompt: 'Solo dry tabla percussion groove with alternating muted slaps and open resonant strikes, clear transient spaces' },
        { label: 'Shaker ghost groove', prompt: 'Tight 16th-note shaker and hi-hat groove with swung ghost accents and sharp dynamics, dry studio mic' },
        { label: 'Broken beat break', prompt: 'Dry acoustic broken-beat drum loop with syncopated rimshots, ghost snares, and crisp silent gaps' },
        { label: 'Glitch stutter hits', prompt: 'Sparse modular glitch percussion hits, short micro-ratchets and dry clicks with clean silent valleys' },
      ],
      refineChips: [
        { label: 'Isolate percussion', stem: 'drums and percussion' },
        { label: 'Isolate shaker / hats', stem: 'hi-hat and shaker percussion' },
        { label: 'Sharper transients', prompt: 'Make transients sharper and drier with tighter silent gaps between hits' },
        { label: 'More syncopation', prompt: 'Add more swung syncopation and ghost-note accent contrast' },
      ],
      onResynthesize(slice) {
        msegState.audioSamples = slice.samples;
        msegState.audioRate = slice.sampleRate;
        if (msegState.mode !== 'envelope') {
          msegState.mode = 'envelope';
          syncModeVisibility();
        }
        recomputeMseg();
        if (msegStatus) {
          msegStatus.textContent = `Extracted MSEG envelope from "${slice.title}" (${slice.startSec.toFixed(2)}s–${slice.endSec.toFixed(2)}s).`;
        }
      },
      onTrayAutoLoad() {
        msegState.mode = 'envelope';
        syncModeVisibility();
      },
    })
    : null;

  async function loadEnvelopeAudio(file, titleOverride = '') {
    if (!file) return;
    try {
      const ctx = await getAudio();
      const buf = await ctx.decodeAudioData(await file.arrayBuffer());
      const ch0 = buf.getChannelData(0);
      const mono = new Float32Array(ch0.length);
      if (buf.numberOfChannels > 1) {
        const ch1 = buf.getChannelData(1);
        for (let i = 0; i < ch0.length; i += 1) mono[i] = 0.5 * (ch0[i] + ch1[i]);
      } else {
        mono.set(ch0);
      }
      if (splineSource) {
        splineSource.loadDecodedAudio({
          samples: mono,
          sampleRate: buf.sampleRate,
          title: titleOverride || file.name.replace(/\.[^.]+$/, ''),
          sourceKind: 'file',
          interactionId: '',
        });
      } else {
        msegState.audioSamples = mono;
        msegState.audioRate = buf.sampleRate;
        if (msegStatus) msegStatus.textContent = `Extracted envelope from ${file.name} (${(buf.duration).toFixed(2)} s).`;
        recomputeMseg();
      }
    } catch (err) {
      if (msegStatus) msegStatus.textContent = err?.message || 'Could not decode that audio file.';
    }
  }

  const envMicStart = q('[data-mseg-mic-start]');
  const envMicStop = q('[data-mseg-mic-stop]');
  function stopEnvMic() {
    clearTimeout(msegState.micTimer);
    if (msegState.micRec && msegState.micRec.state !== 'inactive') {
      try { msegState.micRec.stop(); } catch { /* ignore */ }
    }
    if (msegState.micStream) {
      msegState.micStream.getTracks().forEach((t) => t.stop());
      msegState.micStream = null;
    }
    if (envMicStart) envMicStart.disabled = false;
    if (envMicStop) envMicStop.disabled = true;
  }
  envMicStart?.addEventListener('click', async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      if (msegStatus) msegStatus.textContent = 'Microphone recording is not available in this browser.';
      return;
    }
    try {
      await getAudio();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      msegState.micStream = stream;
      msegState.micChunks = [];
      const rec = new MediaRecorder(stream);
      msegState.micRec = rec;
      rec.ondataavailable = (ev) => { if (ev.data?.size) msegState.micChunks.push(ev.data); };
      rec.onstop = () => {
        const blob = new Blob(msegState.micChunks, { type: rec.mimeType || 'audio/webm' });
        if (blob.size) loadEnvelopeAudio(new File([blob], 'mic-envelope.webm', { type: blob.type }), 'Mic recording');
      };
      rec.start();
      envMicStart.disabled = true;
      if (envMicStop) envMicStop.disabled = false;
      if (msegStatus) msegStatus.textContent = 'Recording envelope (up to 6 s)...';
      msegState.micTimer = setTimeout(stopEnvMic, 6000);
    } catch {
      stopEnvMic();
      if (msegStatus) msegStatus.textContent = 'Could not access microphone.';
    }
  });
  envMicStop?.addEventListener('click', stopEnvMic);

  q('[data-mseg-copy]')?.addEventListener('click', () => {
    if (!msegState.result) return;
    copyText(msegState.result.svg, msegStatus, 'Copied Zebra 3 SVG. In Zebra 3 MSEG, right-click the curve and choose Paste.');
  });
  q('[data-mseg-download]')?.addEventListener('click', () => {
    if (!msegState.result) return;
    downloadText(`${slug(msegState.result.summary, 'zebra3-mseg')}.svg`, msegState.result.svg, 'image/svg+xml');
    if (msegStatus) msegStatus.textContent = 'Downloaded .svg file.';
  });
  q('[data-mseg-bwcurve]')?.addEventListener('click', () => {
    if (!msegState.result?.segments?.length) return;
    const beats = msegState.result.beats || msegState.beats || 4;
    const name = msegState.result.summary || 'Spline Studio Curve';
    const category = resolveBitwigCategory();
    const bytes = encodeBitwigBwcurve(msegState.result.segments, {
      beats,
      name,
      category,
      tags: ['spline-studio', msegState.mode],
    });
    const filename = `${slug(name, 'bitwig-curve')}.bwcurve`;
    downloadBlob(filename, new Blob([bytes], { type: 'application/octet-stream' }));
    if (msegStatus) msegStatus.textContent = `Downloaded ${filename} (${category}) — drag straight into Bitwig Curves, Segments, Slopes, Scrawl, or Transfer.`;
  });


  // Boot initial state
  renderStepBars();
  syncUndoButtons();
  syncModeVisibility();
  recomputeMseg();
  window.addEventListener("resize", () => drawMsegCanvas());
}
