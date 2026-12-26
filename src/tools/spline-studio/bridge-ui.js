// Interactive UI for Wavetable Bridge:
// Universal wavetable loader (Zebra 3 .wav, Tonverk .wav, Bitwig .wt, Hive 2 .uhm, Zebra 3 curves)
// with 3D waterfall preview, live PeriodicWave scrub audition, prep toggles, and native exports.

import { parseZebraCurve, sampleSegments, serializeUheBezier, serializeZebraSvg } from './svg.js';
import {
  FRAME_SIZE, UHM_SAMPLES, ZEBRA_WAV_DEMOS, buildBatchExportZip, buildDemoZebraWavFrames,
  encodeBitwigWt, encodeWav32Float, evaluateUhmScript, extractKeyframesForZebra,
  fft, framesToUhm, parseWavToFrames, parseWtToFrames, processWavetableFrames,
  resampleFrameCount, uhmFrameToZebraSvg,
} from './uhm-bridge.js';
import { loadHandoffWavetable, saveHandoffWavetable } from '../wavetable-shared/handoff.js';
import { applyOrder, createOrderHistory, describeOrder } from './frame-order.js';
import {
  curvesToFrames, looksLikeZebraCurveFile, parseZebraCurveSet, serializeNativeCurveSet, renumberCurveId,
  formatSingleCurveCopy, formatLoadFailures, zebraCurveSetFilename, zebraCopyStatus,
} from './zebra-curve-set.js';
import {
  parseH2p, listCurveSets, curveSetNativeRecords, looksLikeBinaryH2p, h2pKind,
  exportReorderedH2p, buildOscH2pFromFrames, h2pExportHelp,
} from '../wavetable-shared/z3-h2p.js';
import { allowProfileExport, showExportLimitMessage, hideExportLimitMessage } from '../modal-preview/export-limit.js';
import { pageUhmExportLimit, UHM_LIMIT_TEXT } from '../uhm-generator/export-gate.js';
import { mountAudioSourcePanel } from '../audio-source/panel.js';
import { extractWavetableFromAudio, renderWavetableReferenceClip } from '../audio-source/resynth.js';

function downloadText(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadBytes(filename, bytes, mime = 'audio/wav') {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyText(text, statusEl, okMessage) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      if (statusEl) statusEl.textContent = okMessage;
      return true;
    }
  } catch { /* fallback below */ }
  if (statusEl) statusEl.textContent = 'Clipboard blocked — select and copy from the Fine-tune & inspect code box below.';
  return false;
}

function slug(text, fallback = 'wavetable') {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || fallback;
}

export function createBridgeExportGate(limit) {
  return async function gateBridgeExport(record, fn, onBlocked) {
    const allowed = allowProfileExport(record, limit);
    if (allowed !== true && !(await allowed)) {
      if (onBlocked) onBlocked();
      return false;
    }
    await fn();
    return true;
  };
}

export function mountWavetableBridge(app) {
  if (!app || typeof document === 'undefined') return;
  const q = (sel) => app.querySelector(sel);
  const qa = (sel) => [...app.querySelectorAll(sel)];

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

  const wtState = {
    sourceName: 'Saw → Folded Bell',
    sourceKind: 'Zebra 3 demo',
    rawFrames: buildDemoZebraWavFrames('saw-folded-bell'),
    frames: [],
    frameIdx: 0,

    // Prep pipeline
    removeDcNormalize: true,
    phaseAlign: false,
    pingPong: false,

    // Tuning (in Fine-tune drawer)
    harmonics: 28,
    uhmKeyframes: 8,
    zebraKeyframeCount: 4,
    maxAnchors: 16,
    smooth: 0,
    zebraFormat: 'uhe', // uhe | svg
    morphType: 'Peaks And Valleys',

    // Derived outputs
    uhmOut: null,
    zebraKeyframes: [],
    copiedKeys: new Set(),

    // Audio state
    oscNodes: [],
    sweepRaf: 0,
    scrubbingAudio: false,
    scrubOsc: null,
    scrubGain: null,

    // Batch queue (active when 2+ files are dropped/loaded)
    batchItems: [],
    activeBatchIdx: 0,

    // Frame / curve order (permutation of loadedFrames)
    loadedFrames: [],
    orderHistory: createOrderHistory(0),
    // Native Zebra 3 curve records aligned with loadedFrames, or null
    nativeCurves: null,
    curveGroups: null,
    curveGroupIndex: 0,
    curveSourceExt: '',
    h2pBytes: null,
    h2pKind: '',
    h2pSection: '',
    activeBatchItem: null,
  };

  const wtCanvas = q('[data-wt-canvas]');
  const wtDrop = q('[data-wt-drop]');
  const wtSourceBadge = q('[data-wt-source-badge]');
  const wtStatus = q('[data-wt-status]');
  const exportLimit = pageUhmExportLimit();
  const gateBridgeExport = createBridgeExportGate(exportLimit);

  function bridgeExportRecord(kind, extraKey = '') {
    const base = slug(wtState.sourceName, 'wavetable');
    const fingerprint = wtState.uhmOut?.script || `${base}:${wtState.frames.length}:${extraKey}`;
    return { filename: `${base}.${kind}`, csv: `${kind}:${fingerprint}` };
  }

  function showBridgeLimit(anchor) {
    const note = showExportLimitMessage(anchor || wtStatus);
    if (note) {
      const span = note.querySelector('span');
      if (span) span.textContent = UHM_LIMIT_TEXT + ' ';
    }
    if (wtStatus) wtStatus.textContent = UHM_LIMIT_TEXT;
  }

  async function gatedBridgeExport(anchor, kind, fn, extraKey = '') {
    const ok = await gateBridgeExport(
      bridgeExportRecord(kind, extraKey),
      async () => {
        hideExportLimitMessage(anchor || wtStatus);
        await fn();
      },
      () => showBridgeLimit(anchor),
    );
    return ok;
  }
  const wtBatchBar = q('[data-wt-batch-bar]');
  const wtBatchTitle = q('[data-wt-batch-title]');
  const wtBatchChips = q('[data-wt-batch-chips]');
  const wtBatchZipBtn = q('[data-wt-batch-zip]');
  const wtFrameInput = q('[data-wt-frame]');
  const wtFrameOut = q('[data-wt-frame-out]');
  const wtBitwigBadge = q('[data-wt-bitwig-badge]');
  const wtUhmBadge = q('[data-wt-uhm-badge]');
  const wtZebraBadge = q('[data-wt-zebra-badge]');
  const wtKeyStrip = q('[data-wt-keystrip]');
  const wtUhmPreview = q('[data-wt-uhm-preview]');
  const wtPasteBox = q('[data-wt-paste-box]');
  const wtAdvanced = q('[data-wt-advanced]');
  const wtScrubBtn = q('[data-wt-scrub-audio]');
  const wtStopBtn = q('[data-wt-stop]');

  function drawMiniWave(canvas, samples) {
    const ctx = canvas.getContext('2d');
    if (!ctx || !samples?.length) return;
    const w = canvas.width;
    const h = canvas.height;
    const style = getComputedStyle(app);
    ctx.fillStyle = style.getPropertyValue('--bg').trim() || '#f2ede3';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = style.getPropertyValue('--accent').trim() || '#c13816';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    const step = Math.max(1, Math.floor(samples.length / w));
    for (let i = 0; i < samples.length; i += step) {
      const x = (i / (samples.length - 1)) * w;
      const y = (0.5 - 0.42 * samples[i]) * h;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  function makePeriodicWaveFromFrame(ctx, frame, maxHarmonics = 96) {
    const n = frame.length;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    re.set(frame);
    fft(re, im, false);
    const count = Math.min(maxHarmonics, Math.floor(n / 2) - 1);
    const real = new Float32Array(count + 1);
    const imag = new Float32Array(count + 1);
    const scale = 2 / n;
    for (let k = 1; k <= count; k += 1) {
      real[k] = re[k] * scale;
      imag[k] = -im[k] * scale;
    }
    return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
  }

  function updateScrubOscWave() {
    if (!wtState.scrubbingAudio || !wtState.scrubOsc || !audioCtx) return;
    const frame = wtState.frames[wtState.frameIdx];
    if (!frame) return;
    try {
      wtState.scrubOsc.setPeriodicWave(makePeriodicWaveFromFrame(audioCtx, frame));
    } catch { /* ignore */ }
  }

  function stopOscAudition() {
    cancelAnimationFrame(wtState.sweepRaf);
    wtState.sweepRaf = 0;
    wtState.scrubbingAudio = false;
    wtState.scrubOsc = null;
    wtState.scrubGain = null;
    for (const node of wtState.oscNodes) {
      try { node.stop?.(); } catch { /* ignore */ }
      try { node.disconnect?.(); } catch { /* ignore */ }
    }
    wtState.oscNodes = [];
    if (wtScrubBtn) wtScrubBtn.setAttribute('aria-pressed', 'false');
    if (wtStopBtn) wtStopBtn.disabled = true;
  }

  async function toggleScrubAudio() {
    if (wtState.scrubbingAudio) {
      stopOscAudition();
      return;
    }
    stopOscAudition();
    const frame = wtState.frames[wtState.frameIdx];
    if (!frame) return;
    try {
      const ctx = await getAudio();
      const osc = ctx.createOscillator();
      osc.frequency.value = 130.81; // C3
      osc.setPeriodicWave(makePeriodicWaveFromFrame(ctx, frame));
      const gain = ctx.createGain();
      const now = ctx.currentTime;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.24, now + 0.03);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      wtState.oscNodes.push(osc, gain);
      wtState.scrubOsc = osc;
      wtState.scrubGain = gain;
      wtState.scrubbingAudio = true;
      if (wtScrubBtn) wtScrubBtn.setAttribute('aria-pressed', 'true');
      if (wtStopBtn) wtStopBtn.disabled = false;
      if (wtStatus) wtStatus.textContent = 'Drag the morph slider or across the waterfall to audition frames live.';
    } catch (err) {
      if (wtStatus) wtStatus.textContent = err?.message || 'Could not start live audition.';
      stopOscAudition();
    }
  }

  async function auditionMorphSweep(frames, freqHz = 130.81, durSec = 2.4) {
    stopOscAudition();
    if (!frames?.length) return;
    try {
      const ctx = await getAudio();
      const sr = ctx.sampleRate;
      const totalSamples = Math.floor(sr * durSec);
      const buf = ctx.createBuffer(1, totalSamples, sr);
      const out = buf.getChannelData(0);
      const nFrames = frames.length;
      const fLen = frames[0].length;
      let phase = 0;
      const phaseInc = (freqHz * fLen) / sr;
      for (let i = 0; i < totalSamples; i += 1) {
        const progress = totalSamples > 1 ? i / (totalSamples - 1) : 0;
        const fPos = progress * (nFrames - 1);
        const f0 = Math.floor(fPos);
        const f1 = Math.min(nFrames - 1, f0 + 1);
        const ft = fPos - f0;
        const p0 = Math.floor(phase) % fLen;
        const p1 = (p0 + 1) % fLen;
        const pt = phase - Math.floor(phase);
        const s0 = frames[f0][p0] * (1 - pt) + frames[f0][p1] * pt;
        const s1 = frames[f1][p0] * (1 - pt) + frames[f1][p1] * pt;
        const env = Math.min(1, i / (sr * 0.025)) * Math.min(1, (totalSamples - 1 - i) / (sr * 0.08));
        out[i] = (s0 * (1 - ft) + s1 * ft) * 0.26 * env;
        phase += phaseInc;
        if (phase >= fLen) phase -= fLen;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      const startAt = ctx.currentTime;
      src.start(startAt);
      src.onended = () => {
        if (!wtState.scrubbingAudio) {
          wtState.oscNodes = wtState.oscNodes.filter((n) => n !== src);
          if (!wtState.oscNodes.length && wtStopBtn) wtStopBtn.disabled = true;
        }
      };
      wtState.oscNodes.push(src);
      if (wtStopBtn) wtStopBtn.disabled = false;

      const animateSweep = () => {
        if (!wtState.oscNodes.length || wtState.scrubbingAudio) return;
        const frac = (ctx.currentTime - startAt) / durSec;
        if (frac >= 1) {
          wtState.sweepRaf = 0;
          return;
        }
        const idx = Math.min(wtState.frames.length - 1, Math.max(0, Math.round(frac * (wtState.frames.length - 1))));
        setActiveFrame(idx, { fromSweep: true });
        wtState.sweepRaf = requestAnimationFrame(animateSweep);
      };
      wtState.sweepRaf = requestAnimationFrame(animateSweep);
    } catch (err) {
      if (wtStatus) wtStatus.textContent = err?.message || 'Could not play morph sweep.';
    }
  }

  function renderNativeCurveStrip() {
    const curves = orderedNativeCurves() || [];
    const order = wtState.orderHistory.order;
    wtKeyStrip.hidden = !curves.length;
    wtKeyStrip.replaceChildren(...curves.map((c, i) => {
      const card = document.createElement('div');
      card.className = 'sp-kf-card' + (i === wtState.frameIdx ? ' is-active' : '');
      const mini = document.createElement('canvas');
      mini.width = 140;
      mini.height = 54;
      mini.className = 'sp-kf-canvas';
      if (c.kind === 'mseg') {
        const env = sampleSegments(c.segments, 512, { mode: 'mseg' });
        const bipolar = new Float32Array(env.length);
        for (let s = 0; s < env.length; s += 1) bipolar[s] = env[s] * 2 - 1;
        drawMiniWave(mini, bipolar);
      } else {
        drawMiniWave(mini, sampleSegments(c.segments, 512, { mode: 'osc' }));
      }
      mini.addEventListener('click', () => setActiveFrame(i));
      const meta = document.createElement('div');
      meta.className = 'sp-kf-meta';
      const src = order[i] != null ? order[i] + 1 : i + 1;
      meta.textContent = src === i + 1 ? `Curve ${i + 1}` : `Curve ${i + 1} (was ${src})`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sp-btn sp-kf-btn' + (wtState.copiedKeys.has(i) ? ' is-copied' : '');
      btn.textContent = wtState.copiedKeys.has(i) ? `Copied #${i + 1}` : `Copy #${i + 1}`;
      btn.addEventListener('click', async () => {
        const format = wtState.zebraFormat === 'svg' ? 'svg' : 'uhe';
        const text = formatSingleCurveCopy(c, i + 1, format, { morphType: c.morphType || wtState.morphType });
        const ok = await copyText(
          text,
          wtStatus,
          zebraCopyStatus({ kind: 'copy', format, index: i + 1, total: curves.length }),
        );
        if (ok) {
          wtState.copiedKeys.add(i);
          setActiveFrame(i);
          renderZebraKeyStrip();
        }
      });
      card.draggable = curves.length > 1;
      card.dataset.wtKfIndex = String(i);
      card.addEventListener('dragstart', (ev) => {
        ev.dataTransfer?.setData('text/plain', String(i));
        card.classList.add('is-dragging');
      });
      card.addEventListener('dragend', () => card.classList.remove('is-dragging'));
      card.addEventListener('dragover', (ev) => { ev.preventDefault(); });
      card.addEventListener('drop', (ev) => {
        ev.preventDefault();
        const from = Number(ev.dataTransfer?.getData('text/plain'));
        reorderByDrag(from, i);
      });
      card.append(mini, meta, btn);
      return card;
    }));
  }

  function renderZebraKeyStrip() {
    if (!wtKeyStrip) return;
    if (wtState.nativeCurves) {
      renderNativeCurveStrip();
      return;
    }
    const list = wtState.zebraKeyframes;
    if (!list.length) {
      wtKeyStrip.hidden = true;
      wtKeyStrip.replaceChildren();
      return;
    }
    wtKeyStrip.hidden = false;
    wtKeyStrip.replaceChildren(...list.map((kf) => {
      const card = document.createElement('div');
      card.className = 'sp-kf-card' + (kf.frameIndex === wtState.frameIdx ? ' is-active' : '');
      const mini = document.createElement('canvas');
      mini.width = 140;
      mini.height = 54;
      mini.className = 'sp-kf-canvas';
      drawMiniWave(mini, kf.resampled);
      mini.addEventListener('click', () => setActiveFrame(kf.frameIndex));
      const meta = document.createElement('div');
      meta.className = 'sp-kf-meta';
      meta.textContent = list.length === 1
        ? `Active · F${kf.frameIndex + 1}`
        : `Curve ${kf.keyIndex + 1} · ${kf.positionPct}%`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sp-btn sp-kf-btn' + (wtState.copiedKeys.has(kf.keyIndex) ? ' is-copied' : '');
      btn.textContent = wtState.copiedKeys.has(kf.keyIndex)
        ? `Copied #${kf.keyIndex + 1}`
        : `Copy #${kf.keyIndex + 1}`;
      btn.addEventListener('click', async () => {
        const text = wtState.zebraFormat === 'svg' ? kf.svg : renumberCurveId(kf.uhe, kf.keyIndex + 1);
        const ok = await copyText(
          text,
          wtStatus,
          wtState.zebraFormat === 'svg'
            ? `Copied Zebra 3 SVG curve #${kf.keyIndex + 1} (${kf.positionPct}%). Right-click Zebra 3's OSC curve and choose Paste.`
            : `Copied Zebra 3 Curve ${kf.keyIndex + 1} (${kf.positionPct}%). Right-click Zebra 3’s OSC curve and choose Paste.`,
        );
        if (ok) {
          wtState.copiedKeys.add(kf.keyIndex);
          setActiveFrame(kf.frameIndex);
          renderZebraKeyStrip();
        }
      });
      const canDragFrames = list.length > 1 && list.length === wtState.loadedFrames.length;
      card.draggable = canDragFrames;
      card.dataset.wtKfIndex = String(kf.frameIndex);
      card.addEventListener('dragstart', (ev) => {
        if (!canDragFrames) return;
        ev.dataTransfer?.setData('text/plain', String(kf.frameIndex));
        card.classList.add('is-dragging');
      });
      card.addEventListener('dragend', () => card.classList.remove('is-dragging'));
      card.addEventListener('dragover', (ev) => { ev.preventDefault(); });
      card.addEventListener('drop', (ev) => {
        ev.preventDefault();
        if (!canDragFrames) return;
        const from = Number(ev.dataTransfer?.getData('text/plain'));
        reorderByDrag(from, kf.frameIndex);
      });
      card.append(mini, meta, btn);
      return card;
    }));
  }

  function setActiveFrame(idx, { fromSweep = false } = {}) {
    const total = wtState.frames.length || 1;
    wtState.frameIdx = Math.max(0, Math.min(total - 1, idx));
    if (wtFrameInput) wtFrameInput.value = String(wtState.frameIdx);
    if (wtFrameOut) wtFrameOut.textContent = `Frame ${wtState.frameIdx + 1} / ${total}`;
    if (!fromSweep) updateScrubOscWave();
    if (wtState.nativeCurves && !fromSweep) {
      renderZebraKeyStrip();
    } else if (wtState.zebraKeyframeCount === 1 && !fromSweep) {
      const f = wtState.frames[wtState.frameIdx];
      if (f) {
        const fit = uhmFrameToZebraSvg(f, {
          maxAnchors: wtState.maxAnchors,
          smooth: wtState.smooth,
          morphType: wtState.morphType,
          curveId: 1,
        });
        wtState.zebraKeyframes = [{
          keyIndex: 0,
          frameIndex: wtState.frameIdx,
          positionPct: total > 1 ? Math.round((wtState.frameIdx / (total - 1)) * 100) : 0,
          original: f,
          ...fit,
        }];
        if (wtZebraBadge) wtZebraBadge.textContent = `Match ${fit.match.toFixed(1)}% · ${fit.anchorCount} anchors`;
        renderZebraKeyStrip();
      }
    }
    drawBridgeCanvas();
  }

  function recomputeWavetable({ preserveIdx = false } = {}) {
    wtState.frames = processWavetableFrames(wtState.rawFrames, {
      removeDcNormalize: wtState.removeDcNormalize,
      phaseAlign: wtState.phaseAlign,
      pingPong: wtState.pingPong,
    });
    const total = wtState.frames.length || 1;
    if (!preserveIdx || wtState.frameIdx >= total) wtState.frameIdx = 0;

    if (wtFrameInput) {
      wtFrameInput.max = String(Math.max(0, total - 1));
      wtFrameInput.value = String(wtState.frameIdx);
    }
    if (wtFrameOut) wtFrameOut.textContent = `Frame ${wtState.frameIdx + 1} / ${total}`;
    if (wtSourceBadge) {
      const suffix = wtState.pingPong ? ' (ping-pong)' : '';
      wtSourceBadge.textContent = `${wtState.sourceName} · ${total} ${total === 1 ? 'frame' : 'frames'}${suffix}`;
    }
    if (wtBitwigBadge) {
      const bwCount = Math.min(512, total);
      wtBitwigBadge.textContent = `${bwCount}f · native .wt`;
    }

    try {
      wtState.uhmOut = framesToUhm(wtState.frames, {
        keyframes: wtState.uhmKeyframes,
        harmonics: wtState.harmonics,
        numFrames: total === 1 ? 1 : 64,
        name: wtState.sourceName,
      });
      if (wtUhmBadge) wtUhmBadge.textContent = `${wtState.uhmOut.renderedFrames.length}f · Match ${wtState.uhmOut.match.toFixed(1)}%`;
      if (wtUhmPreview) wtUhmPreview.value = wtState.uhmOut.script;
    } catch {
      wtState.uhmOut = null;
      if (wtUhmBadge) wtUhmBadge.textContent = '64f · .uhm';
    }

    wtState.copiedKeys.clear();
    if (wtState.nativeCurves) {
      const n = wtState.nativeCurves.length;
      if (wtZebraBadge) wtZebraBadge.textContent = `${n} native ${n === 1 ? 'curve' : 'curves'}`;
    } else if (wtState.zebraKeyframeCount === 1) {
      const f = wtState.frames[wtState.frameIdx];
      const fit = uhmFrameToZebraSvg(f, {
        maxAnchors: wtState.maxAnchors,
        smooth: wtState.smooth,
        morphType: wtState.morphType,
        curveId: 1,
      });
      wtState.zebraKeyframes = [{
        keyIndex: 0,
        frameIndex: wtState.frameIdx,
        positionPct: total > 1 ? Math.round((wtState.frameIdx / (total - 1)) * 100) : 0,
        original: f,
        ...fit,
      }];
      if (wtZebraBadge) wtZebraBadge.textContent = `Match ${fit.match.toFixed(1)}% · ${fit.anchorCount} anchors`;
    } else {
      wtState.zebraKeyframes = extractKeyframesForZebra(wtState.frames, {
        keyframeCount: wtState.zebraKeyframeCount,
        maxAnchors: wtState.maxAnchors,
        smooth: wtState.smooth,
        morphType: wtState.morphType,
      });
      const avgMatch = wtState.zebraKeyframes.reduce((s, k) => s + k.match, 0) / Math.max(1, wtState.zebraKeyframes.length);
      if (wtZebraBadge) wtZebraBadge.textContent = `Avg match ${avgMatch.toFixed(1)}%`;
    }
    renderZebraKeyStrip();
    updateOrderControls();
    updateScrubOscWave();
    drawBridgeCanvas();
  }

  function drawBridgeCanvas() {
    if (!wtCanvas || !wtState.frames.length) return;
    const width = Math.max(320, Math.round(wtCanvas.clientWidth || 760));
    const height = Math.round(Math.min(340, Math.max(210, width * 0.38)));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    wtCanvas.width = Math.round(width * dpr);
    wtCanvas.height = Math.round(height * dpr);
    const ctx = wtCanvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const style = getComputedStyle(app);
    const bg = style.getPropertyValue('--bg').trim() || '#f2ede3';
    const line = style.getPropertyValue('--line').trim() || '#d8d0c1';
    const fg = style.getPropertyValue('--fg').trim() || '#1a1916';
    const muted = style.getPropertyValue('--muted').trim() || '#6a655c';
    const accent = style.getPropertyValue('--accent').trim() || '#c13816';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const frames = wtState.frames;
    const total = frames.length;
    const active = Math.min(total - 1, Math.max(0, wtState.frameIdx));

    const padX = 24;
    const backLift = total > 1 ? Math.min(72, height * 0.25) : 0;
    const backInset = total > 1 ? Math.min(44, width * 0.06) : 0;
    const waveAmp = (height - backLift - 44) * 0.44;
    const baseCenterY = height - 24 - waveAmp;

    const plotSlice = (samples, depthT, strokeStyle, lineWidth, alpha, fillBg = false) => {
      const inset = (1 - depthT) * backInset;
      const x0 = padX + inset;
      const w = width - (padX + inset) * 2;
      const cy = baseCenterY - (1 - depthT) * backLift;
      const amp = waveAmp * (0.76 + 0.24 * depthT);
      const step = Math.max(1, Math.floor(samples.length / 320));

      if (fillBg) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(x0, cy + amp + 6);
        for (let i = 0; i < samples.length; i += step) {
          const x = x0 + (i / (samples.length - 1)) * w;
          const y = cy - samples[i] * amp;
          ctx.lineTo(x, y);
        }
        ctx.lineTo(x0 + w, cy + amp + 6);
        ctx.closePath();
        ctx.fillStyle = bg;
        ctx.globalAlpha = 0.72;
        ctx.fill();
        ctx.restore();
      }

      ctx.save();
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      for (let i = 0; i < samples.length; i += step) {
        const x = x0 + (i / (samples.length - 1)) * w;
        const y = cy - samples[i] * amp;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    };

    const sliceCount = total === 1 ? 1 : Math.min(18, total);
    const activeDepth = total > 1 ? 1 - active / (total - 1) : 1;

    const activeInset = (1 - activeDepth) * backInset;
    const activeCy = baseCenterY - (1 - activeDepth) * backLift;
    ctx.strokeStyle = line;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(padX + activeInset, activeCy);
    ctx.lineTo(width - padX - activeInset, activeCy);
    ctx.stroke();
    ctx.setLineDash([]);

    if (total > 1) {
      for (let s = sliceCount - 1; s >= 0; s -= 1) {
        const fIdx = Math.round((s / (sliceCount - 1)) * (total - 1));
        const depthT = 1 - fIdx / (total - 1);
        const isNear = Math.abs(fIdx - active) <= Math.ceil(total / sliceCount / 2);
        plotSlice(frames[fIdx], depthT, muted, isNear ? 1.2 : 0.95, 0.2 + 0.25 * depthT, true);
      }
    }

    plotSlice(frames[active], activeDepth, accent, 2.5, 1, false);

    ctx.fillStyle = fg;
    ctx.globalAlpha = 0.65;
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`Frame ${active + 1} / ${total}`, width - 14, 18);
    ctx.globalAlpha = 1;
  }


  const wtOrderRow = q('[data-wt-order]');
  const wtShuffleBtn = q('[data-wt-shuffle]');
  const wtReverseBtn = q('[data-wt-reverse]');
  const wtMirrorBtn = q('[data-wt-mirror]');
  const wtRotateBtn = q('[data-wt-rotate]');
  const wtUndoBtn = q('[data-wt-undo-order]');
  const wtResetOrderBtn = q('[data-wt-reset-order]');
  const wtH2pBtn = q('[data-wt-dl-h2p]');
  const wtH2pHelp = q('[data-wt-h2p-help]');
  const wtGroupLabel = q('[data-wt-curve-group-label]');
  const wtOrderOut = q('[data-wt-order-out]');
  const wtGroupWrap = q('[data-wt-curve-group-wrap]');
  const wtGroupSelect = q('[data-wt-curve-group]');
  const wtCurveSetRow = q('[data-wt-curve-set-actions]');

  function frameSignature(frame) {
    if (!frame) return '';
    let out = '';
    const step = Math.max(1, Math.floor(frame.length / 64));
    for (let i = 0; i < frame.length; i += step) out += Math.round(frame[i] * 1000) + ',';
    return out;
  }

  function syncOrderedRawFrames() {
    wtState.rawFrames = applyOrder(wtState.loadedFrames, wtState.orderHistory.order);
    if (wtState.activeBatchItem) wtState.activeBatchItem.rawFrames = wtState.rawFrames;
  }

  function updateOrderControls() {
    const n = wtState.loadedFrames.length;
    const hist = wtState.orderHistory;
    const few = n < 2;
    if (wtShuffleBtn) wtShuffleBtn.disabled = few;
    if (wtReverseBtn) wtReverseBtn.disabled = few;
    if (wtMirrorBtn) wtMirrorBtn.disabled = few;
    if (wtRotateBtn) wtRotateBtn.disabled = few;
    if (wtUndoBtn) wtUndoBtn.disabled = few || !hist.canUndo;
    if (wtResetOrderBtn) wtResetOrderBtn.disabled = few || hist.isOriginal;
    if (wtOrderRow) wtOrderRow.dataset.wtOrder = hist.order.map((i) => i + 1).join(',');
    if (wtOrderOut) {
      wtOrderOut.textContent = describeOrder(hist.order, {
        kind: wtState.nativeCurves ? 'curves' : 'frames',
        lastAction: wtState.lastOrderAction,
      });
    }
    updateNativeControls();
    updateH2pExportUi();
  }

  function updateNativeControls() {
    const sel = q('[data-wt-zebra-kfs]');
    if (!sel) return;
    const native = !!wtState.nativeCurves;
    sel.disabled = native;
    const note = native
      ? 'Native Zebra 3 curves are kept directly, so keyframe extraction is not used.'
      : 'Number of Zebra 3 keyframes to extract';
    sel.title = note;
    sel.setAttribute('aria-label', note);
    const helper = q('[data-wt-zebra-kfs-note]');
    if (helper) helper.hidden = !native;
  }

  function updateH2pExportUi() {
    if (!wtH2pBtn) return;
    const kind = wtState.h2pKind;
    if (kind === 'full-patch') {
      wtH2pBtn.textContent = 'Download Zebra 3 patch .h2p';
      if (wtH2pHelp) wtH2pHelp.textContent = h2pExportHelp('full-patch');
    } else if (kind === 'osc-preset' || kind === 'mseg-preset') {
      wtH2pBtn.textContent = kind === 'mseg-preset' ? 'Download Zebra 3 MSEG .h2p' : 'Download Zebra 3 Osc .h2p';
      if (wtH2pHelp) wtH2pHelp.textContent = h2pExportHelp(kind);
    } else {
      wtH2pBtn.textContent = 'Download Zebra 3 Osc .h2p';
      if (wtH2pHelp) wtH2pHelp.textContent = h2pExportHelp('generated-osc');
    }
  }

  function saveActiveBatchState() {
    const item = wtState.activeBatchItem;
    if (!item) return;
    item.loadedFrames = wtState.loadedFrames.slice();
    item.rawFrames = wtState.rawFrames;
    item.order = wtState.orderHistory.order;
    item.orderSnapshot = wtState.orderHistory.snapshot();
    item.lastOrderAction = wtState.lastOrderAction || null;
    item.nativeCurves = wtState.nativeCurves;
    item.curveGroups = wtState.curveGroups;
    item.curveGroupIndex = wtState.curveGroupIndex;
    item.curveSourceExt = wtState.curveSourceExt;
    item.h2pBytes = wtState.h2pBytes;
    item.h2pKind = wtState.h2pKind;
    item.h2pSection = wtState.h2pSection;
    item.name = wtState.sourceName;
    item.kind = wtState.sourceKind;
  }

  function renderCurveGroupPicker() {
    const groups = wtState.curveGroups;
    if (!wtGroupWrap || !wtGroupSelect) return;
    if (!groups || groups.length < 2) {
      wtGroupWrap.hidden = true;
      wtGroupSelect.replaceChildren();
      return;
    }
    wtGroupWrap.hidden = false;
    const oscOnly = groups.every((g) => g.kind === 'osc');
    if (wtGroupLabel) wtGroupLabel.textContent = oscOnly ? 'Oscillator' : 'Curve set';
    wtGroupSelect.setAttribute('aria-label', oscOnly ? 'Oscillator to inspect and reorder' : 'Curve set to load from this preset');
    wtGroupSelect.replaceChildren(...groups.map((g, i) => {
      const opt = document.createElement('option');
      opt.value = String(i);
      const label = oscOnly && /^Osc \d$/.test(g.name) ? g.name : g.name;
      opt.textContent = `${label} (${g.curves.length} ${g.curves.length === 1 ? 'curve' : 'curves'})`;
      return opt;
    }));
    wtGroupSelect.value = String(wtState.curveGroupIndex);
  }

  /** Load a freshly decoded table: resets order history and native curve data. */
  function adoptLoaded(item, { batchItem = null } = {}) {
    wtState.loadedFrames = (item.loadedFrames || item.rawFrames || []).slice();
    wtState.nativeCurves = item.nativeCurves || null;
    wtState.curveGroups = item.curveGroups || null;
    wtState.curveGroupIndex = item.curveGroupIndex || 0;
    wtState.curveSourceExt = item.curveSourceExt || '';
    wtState.h2pBytes = item.h2pBytes || null;
    wtState.h2pKind = item.h2pKind || '';
    wtState.h2pSection = item.h2pSection || '';
    wtState.orderHistory.reset(wtState.loadedFrames.length);
    wtState.lastOrderAction = null;
    if (item.orderSnapshot && item.orderSnapshot.order?.length === wtState.loadedFrames.length) {
      wtState.orderHistory.restore(item.orderSnapshot);
      wtState.lastOrderAction = item.orderSnapshot.action !== undefined
        ? item.orderSnapshot.action
        : (item.lastOrderAction || null);
    } else if (Array.isArray(item.order) && item.order.length === wtState.loadedFrames.length) {
      wtState.orderHistory.apply(item.order);
    }
    wtState.sourceName = item.name;
    wtState.sourceKind = item.kind;
    wtState.activeBatchItem = batchItem;
    if (batchItem && !batchItem.loadedFrames) batchItem.loadedFrames = wtState.loadedFrames.slice();
    syncOrderedRawFrames();
    if (item.text && wtPasteBox) wtPasteBox.value = item.text;
    renderCurveGroupPicker();
  }

  function orderedNativeCurves() {
    if (!wtState.nativeCurves) return null;
    return applyOrder(wtState.nativeCurves, wtState.orderHistory.order);
  }

  function curveSetExportText() {
    const native = orderedNativeCurves();
    const format = wtState.zebraFormat === 'svg' ? 'svg' : 'uhe';
    if (native) {
      if (format === 'svg') {
        return native.map((c) => (c.format === 'svg' ? c.text : serializeZebraSvg(c.segments))).join('');
      }
      return serializeNativeCurveSet(native, { morphType: wtState.morphType });
    }
    if (format === 'svg') return wtState.zebraKeyframes.map((kf) => kf.svg).join('');
    return wtState.zebraKeyframes.map((kf, i) => renumberCurveId(kf.uhe, i + 1)).join('');
  }

  function loadTextInput(rawText, label = 'Pasted input') {
    const text = String(rawText || '').trim();
    if (!text) {
      if (wtStatus) wtStatus.textContent = 'Nothing to load — paste a Zebra 3 curve or Hive 2 .uhm script.';
      return false;
    }
    if (looksLikeZebraCurveFile(text)) {
      const set = parseZebraCurveSet(text);
      if (set.ok) {
        const item = curveSetItem(set, label, '');
        adoptLoaded(item);
        recomputeWavetable();
        if (wtStatus) wtStatus.textContent = item.summary;
        return true;
      }
      if (set.preset) {
        if (wtStatus) wtStatus.textContent = set.error;
        return false;
      }
    }
    if (/u-he Bezier Curve|<svg|<path|\bPX\s+XY\s*=/i.test(text)) {
      const { segments } = parseZebraCurve(text);
      if (segments.length) {
        const wave = sampleSegments(segments, FRAME_SIZE, { mode: 'osc' });
        adoptLoaded({ name: label, kind: 'Zebra 3 spline', rawFrames: [wave] });
        recomputeWavetable();
        if (wtStatus) wtStatus.textContent = `Loaded Zebra 3 spline (${segments.length} Bézier segments).`;
        return true;
      }
    }
    if (/\b(Wave|Spectrum|Phase|NumFrames)\b/i.test(text)) {
      const ev = evaluateUhmScript(text);
      if (ev.frames.length) {
        adoptLoaded({ name: ev.info || label, kind: 'Hive 2 .uhm', rawFrames: ev.frames });
        recomputeWavetable();
        if (wtStatus) wtStatus.textContent = `Loaded .uhm wavetable "${wtState.sourceName}" (${ev.frames.length} frames).`;
        return true;
      }
    }
    if (wtStatus) wtStatus.textContent = 'Could not recognize that text as a Zebra 3 curve or Hive 2 .uhm script.';
    return false;
  }


  function nativeRecordsFromH2pSet(set) {
    return curveSetNativeRecords(set).map((c, i) => {
      const widthX = Math.max(1, ...c.segments.flatMap((s) => [s.x0, s.x1]));
      return {
        ...c,
        text: serializeUheBezier(c.segments, { morphType: c.morphType, curveId: i + 1, widthX }),
      };
    });
  }

  function h2pCurveSetItem(bytes, filename) {
    const doc = parseH2p(bytes);
    const sets = listCurveSets(doc).filter((s) => s.curves.length);
    if (!sets.length) throw new Error(`"${filename}" has no active oscillator or MSEG curves.`);
    const groups = sets.map((s) => ({
      label: s.label,
      name: s.name,
      kind: s.kind,
      curves: nativeRecordsFromH2pSet(s),
    }));
    let pick = groups.findIndex((g) => g.kind === 'osc');
    if (pick < 0) pick = 0;
    const group = groups[pick];
    const frames = curvesToFrames(group.curves, FRAME_SIZE);
    const kind = h2pKind(doc);
    const count = group.curves.length;
    let summary = `Loaded ${count} Zebra 3 ${count === 1 ? 'curve' : 'curves'} from "${filename}"`;
    if (groups.length > 1) {
      summary += `. Using ${group.name}; pick another oscillator or curve set above`;
    }
    summary += '.';
    return {
      name: filename.replace(/\.[^.]+$/, '') || 'Zebra 3 preset',
      kind: kind === 'full-patch' ? 'Zebra 3 patch .h2p' : 'Zebra 3 Osc .h2p',
      rawFrames: frames,
      loadedFrames: frames,
      nativeCurves: group.curves,
      curveGroups: groups,
      curveGroupIndex: pick,
      curveSourceExt: 'h2p',
      curveKind: group.kind,
      h2pBytes: bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes),
      h2pKind: kind,
      h2pSection: group.label,
      summary,
    };
  }

  function curveSetItem(set, name, filename) {
    const frames = curvesToFrames(set.curves, FRAME_SIZE);
    const group = set.groups[set.groupIndex];
    const ext = (String(filename).match(/\.([a-z0-9]+)$/i) || [])[1] || '';
    const count = set.curves.length;
    let summary = `Loaded ${count} Zebra 3 ${count === 1 ? 'curve' : 'curves'}`;
    if (filename) summary += ` from "${filename}"`;
    if (set.groups.length > 1) {
      summary += `. Using ${group.name}; ${set.groups.length} curve sections found, pick another in "Curve set"`;
    } else if (group.kind === 'mseg') {
      summary += ` (${group.name})`;
    }
    if (group.kind === 'mseg') {
      summary += ' MSEG curves are envelopes, shown as unipolar shapes mapped to the wavetable range.';
    }
    summary += '.';
    return {
      name,
      kind: 'Zebra 3 curve set',
      rawFrames: frames,
      loadedFrames: frames,
      nativeCurves: set.curves,
      curveGroups: set.groups,
      curveGroupIndex: set.groupIndex,
      curveSourceExt: ext,
      curveKind: group.kind,
      summary,
    };
  }

  async function decodeSingleFile(file) {
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'Wavetable';
    if (/\.wt$/i.test(file.name)) {
      const parsed = parseWtToFrames(await file.arrayBuffer());
      return {
        name: baseName,
        kind: 'Bitwig .wt',
        rawFrames: parsed.frames,
        summary: `Loaded Bitwig .wt "${file.name}" (${parsed.numFrames} frames × ${parsed.frameSize} samples).`,
      };
    }
    if (/\.wav$/i.test(file.name)) {
      const hintMatch = file.name.match(/_wt(\d+)/i);
      const hintSize = hintMatch ? Number(hintMatch[1]) : FRAME_SIZE;
      const parsed = parseWavToFrames(await file.arrayBuffer(), { frameSize: hintSize });
      return {
        name: baseName,
        kind: 'WAV wavetable',
        rawFrames: parsed.frames,
        summary: `Loaded "${file.name}" (${parsed.numFrames} frames × ${parsed.frameSize} samples, ${parsed.sampleRate} Hz).`,
      };
    }
    if (/\.h2p$/i.test(file.name)) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (looksLikeBinaryH2p(bytes)) {
        try {
          return h2pCurveSetItem(bytes, file.name);
        } catch (err) {
          throw new Error(err?.message || `Could not read "${file.name}" as a Zebra 3 .h2p preset.`);
        }
      }
      const text = new TextDecoder('latin1').decode(bytes);
      const set = parseZebraCurveSet(text, { filename: file.name });
      if (set.ok) {
        const item = curveSetItem(set, baseName, file.name);
        item.text = text;
        return item;
      }
      throw new Error(set.error);
    }
    const text = await file.text();
    const zebraExt = /\.(h2p|z3[a-z0-9]*)$/i.test(file.name);
    if (zebraExt || looksLikeZebraCurveFile(text, file.name)) {
      const set = parseZebraCurveSet(text, { filename: file.name });
      if (set.ok) {
        const item = curveSetItem(set, baseName, file.name);
        item.text = text;
        return item;
      }
      if (zebraExt || set.preset) throw new Error(set.error);
    }
    if (/u-he Bezier Curve|<svg|<path|\bPX\s+XY\s*=/i.test(text)) {
      const { segments } = parseZebraCurve(text);
      if (segments.length) {
        return {
          name: baseName,
          kind: 'Zebra 3 spline',
          rawFrames: [sampleSegments(segments, FRAME_SIZE, { mode: 'osc' })],
          text,
          summary: `Loaded Zebra 3 spline "${file.name}" (${segments.length} Bézier segments).`,
        };
      }
    }
    if (/\b(Wave|Spectrum|Phase|NumFrames)\b/i.test(text)) {
      const ev = evaluateUhmScript(text);
      if (ev.frames.length) {
        return {
          name: ev.info || baseName,
          kind: 'Hive 2 .uhm',
          rawFrames: ev.frames,
          text,
          summary: `Loaded .uhm "${file.name}" (${ev.frames.length} frames).`,
        };
      }
    }
    throw new Error(`Could not recognize "${file.name}" as a wavetable or spline.`);
  }

  function renderBatchBar() {
    if (!wtBatchBar) return;
    if (wtState.batchItems.length < 2) {
      wtBatchBar.hidden = true;
      wtBatchChips?.replaceChildren();
      return;
    }
    wtBatchBar.hidden = false;
    if (wtBatchTitle) {
      wtBatchTitle.textContent = `Batch queue · ${wtState.batchItems.length} wavetables ready`;
    }
    if (wtBatchChips) {
      wtBatchChips.replaceChildren(...wtState.batchItems.map((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sp-btn';
        btn.setAttribute('aria-pressed', String(idx === wtState.activeBatchIdx));
        btn.textContent = `${item.name} (${item.rawFrames.length}f)`;
        btn.addEventListener('click', () => {
          saveActiveBatchState();
          wtState.activeBatchIdx = idx;
            adoptLoaded(item, { batchItem: item });
          recomputeWavetable();
          renderBatchBar();
        });
        return btn;
      }));
    }
  }

  async function loadWavetableFiles(fileList) {
    const files = [...(fileList || [])].filter(Boolean);
    if (!files.length) return;
    stopOscAudition();
    if (files.length === 1) {
      wtState.batchItems = [];
      wtState.activeBatchIdx = 0;
      renderBatchBar();
      try {
        const item = await decodeSingleFile(files[0]);
        adoptLoaded(item);
        recomputeWavetable();
        if (wtStatus) wtStatus.textContent = item.summary;
      } catch (err) {
        if (wtStatus) wtStatus.textContent = err?.message || `Could not read "${files[0].name}".`;
      }
      return;
    }

    // Multi-file batch mode
    const loaded = [];
    const failures = [];
    for (const f of files) {
      try {
        loaded.push(await decodeSingleFile(f));
      } catch (err) {
        const reason = String(err?.message || 'could not be read').replace(`"${f.name}" is `, '');
        failures.push({ name: f.name, reason });
      }
    }
    const failureText = formatLoadFailures(failures);
    const failureNote = failureText ? ` ${failureText}` : '';
    if (!loaded.length) {
      if (wtStatus) wtStatus.textContent = `None of those files could be parsed as wavetables.${failureNote}`;
      return;
    }
    if (loaded.length === 1) {
      wtState.batchItems = [];
      wtState.activeBatchIdx = 0;
      wtState.activeBatchItem = null;
      renderBatchBar();
      adoptLoaded(loaded[0]);
      recomputeWavetable();
      if (wtStatus) wtStatus.textContent = `${loaded[0].summary || `Loaded "${loaded[0].name}".`}${failureNote}`;
      return;
    }
    wtState.batchItems = loaded;
    wtState.activeBatchIdx = 0;
    adoptLoaded(loaded[0], { batchItem: loaded[0] });
    recomputeWavetable();
    renderBatchBar();
    if (wtStatus) {
      wtStatus.textContent = `Loaded ${loaded.length} wavetables into Batch queue. Click Download Batch .zip when ready.${failureNote}`;
    }
  }

  q('[data-wt-file]')?.addEventListener('change', (e) => {
    loadWavetableFiles(e.target.files);
    e.target.value = '';
  });
  wtDrop?.addEventListener('dragover', (e) => { e.preventDefault(); wtDrop.classList.add('is-over'); });
  wtDrop?.addEventListener('dragleave', () => wtDrop.classList.remove('is-over'));
  wtDrop?.addEventListener('drop', (e) => {
    e.preventDefault();
    wtDrop.classList.remove('is-over');
    loadWavetableFiles(e.dataTransfer?.files);
  });

  q('[data-wt-batch-clear]')?.addEventListener('click', () => {
    wtState.batchItems = [];
    wtState.activeBatchIdx = 0;
    renderBatchBar();
    if (wtStatus) wtStatus.textContent = 'Cleared batch queue.';
  });

  wtBatchZipBtn?.addEventListener('click', () => {
    if (wtState.batchItems.length < 2) return;
    const batchKey = wtState.batchItems.map((it) => it.name || '').join('|');
    gatedBridgeExport(wtBatchZipBtn, 'zip', async () => {
    wtBatchZipBtn.disabled = true;
    if (wtStatus) wtStatus.textContent = `Converting ${wtState.batchItems.length} wavetables into Tonverk .wav, Bitwig .wt & Hive 2 .uhm...`;
    try {
      const res = await buildBatchExportZip(wtState.batchItems, {
        removeDcNormalize: wtState.removeDcNormalize,
        phaseAlign: wtState.phaseAlign,
        pingPong: wtState.pingPong,
        harmonics: wtState.harmonics,
        keyframes: wtState.uhmKeyframes,
      });
      downloadBytes(res.filename, res.zip, 'application/zip');
      if (wtStatus) wtStatus.textContent = `Downloaded ${res.filename} (${res.count} wavetables × Tonverk .wav, Bitwig .wt & Hive 2 .uhm).`;
    } catch (err) {
      if (wtStatus) wtStatus.textContent = err?.message || 'Could not export batch ZIP.';
    } finally {
      wtBatchZipBtn.disabled = false;
    }
    }, batchKey);
  });

  q('[data-wt-paste-btn]')?.addEventListener('click', async () => {
    try {
      if (navigator.clipboard?.readText) {
        const clip = await navigator.clipboard.readText();
        if (clip && clip.trim()) {
          if (wtPasteBox) wtPasteBox.value = clip;
          loadTextInput(clip, 'Clipboard curve');
          return;
        }
      }
    } catch { /* fall through to drawer */ }
    if (wtAdvanced) wtAdvanced.open = true;
    wtPasteBox?.focus();
    if (wtStatus) wtStatus.textContent = 'Paste your Zebra 3 curve or .uhm script into the box below and click Load pasted text.';
  });

  q('[data-wt-apply-text]')?.addEventListener('click', () => {
    loadTextInput(wtPasteBox?.value, 'Pasted curve');
  });

  qa('[data-wt-demo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const spec = btn.dataset.wtDemo || '';
      if (spec.startsWith('zebra:')) {
        const id = spec.slice(6);
        const demo = ZEBRA_WAV_DEMOS.find((d) => d.id === id);
        if (!demo) return;
        adoptLoaded({
          rawFrames: buildDemoZebraWavFrames(demo.id),
          name: demo.label.replace(/^Demo:\s*/, '').replace(/\s*\(101f\)$/, ''),
          kind: 'Zebra 3 demo',
        });
        recomputeWavetable();
        auditionMorphSweep(wtState.frames);
      } else if (spec.startsWith('uhm:')) {
        const id = spec.slice(4);
        const sample = UHM_SAMPLES.find((s) => s.id === id);
        if (!sample) return;
        const ev = evaluateUhmScript(sample.script);
        adoptLoaded({ rawFrames: ev.frames, name: ev.info || sample.label, kind: 'Hive 2 demo', text: sample.script });
        recomputeWavetable();
        auditionMorphSweep(wtState.frames);
      }
    });
  });

  if (wtCanvas) {
    let dragging = false;
    const scrubFromPointer = (ev) => {
      if (wtState.frames.length <= 1) return;
      const rect = wtCanvas.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
      const idx = Math.round(frac * (wtState.frames.length - 1));
      setActiveFrame(idx);
    };
    wtCanvas.addEventListener('pointerdown', (ev) => {
      dragging = true;
      wtCanvas.setPointerCapture?.(ev.pointerId);
      scrubFromPointer(ev);
    });
    wtCanvas.addEventListener('pointermove', (ev) => {
      if (dragging) scrubFromPointer(ev);
    });
    const endDrag = () => { dragging = false; };
    wtCanvas.addEventListener('pointerup', endDrag);
    wtCanvas.addEventListener('pointercancel', endDrag);
  }

  wtFrameInput?.addEventListener('input', () => setActiveFrame(Number(wtFrameInput.value)));
  q('[data-wt-play-sweep]')?.addEventListener('click', () => auditionMorphSweep(wtState.frames));
  wtScrubBtn?.addEventListener('click', toggleScrubAudio);
  wtStopBtn?.addEventListener('click', stopOscAudition);


  function afterOrderChange(message) {
    syncOrderedRawFrames();
    saveActiveBatchState();
    recomputeWavetable({ preserveIdx: true });
    updateOrderControls();
    if (wtStatus) wtStatus.textContent = message || '';
  }

  function reorderByDrag(from, to) {
    const order = wtState.orderHistory.order.slice();
    if (!Number.isInteger(from) || !Number.isInteger(to) || from === to) return;
    if (from < 0 || to < 0 || from >= order.length || to >= order.length) return;
    const next = order.slice();
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    if (wtState.orderHistory.apply(next, 'drag')) {
      wtState.lastOrderAction = wtState.orderHistory.lastAction;
      afterOrderChange('Reordered by drag. Preview and exports use the new order.');
    }
  }

  wtReverseBtn?.addEventListener('click', () => {
    if (wtState.orderHistory.reverse()) {
      wtState.lastOrderAction = wtState.orderHistory.lastAction;
      afterOrderChange('Reversed frame order. Preview and exports use the new order.');
    }
  });
  wtMirrorBtn?.addEventListener('click', () => {
    if (wtState.orderHistory.reverse()) {
      wtState.lastOrderAction = 'mirror';
      afterOrderChange('Mirrored frame order. Preview and exports use the new order.');
    }
  });
  wtRotateBtn?.addEventListener('click', () => {
    if (wtState.orderHistory.rotate(1)) {
      wtState.lastOrderAction = wtState.orderHistory.lastAction;
      afterOrderChange('Rotated frame order. Preview and exports use the new order.');
    }
  });
  wtShuffleBtn?.addEventListener('click', () => {
    const frames = wtState.loadedFrames;
    const changed = wtState.orderHistory.shuffle({
      signature: (i) => frameSignature(frames[i]),
    });
    if (changed) {
      wtState.lastOrderAction = wtState.orderHistory.lastAction;
      afterOrderChange('');
    }
  });
  wtUndoBtn?.addEventListener('click', () => {
    if (wtState.orderHistory.undo()) {
      wtState.lastOrderAction = wtState.orderHistory.lastAction;
      afterOrderChange('Undid the last order change.');
    }
  });
  wtResetOrderBtn?.addEventListener('click', () => {
    if (wtState.orderHistory.resetOrder()) {
      wtState.lastOrderAction = wtState.orderHistory.lastAction;
      afterOrderChange('Reset to the original loaded order.');
    }
  });

  wtGroupSelect?.addEventListener('change', () => {
    const groups = wtState.curveGroups;
    if (!groups) return;
    const idx = Number(wtGroupSelect.value);
    const group = groups[idx];
    if (!group) return;
    const frames = curvesToFrames(group.curves, FRAME_SIZE);
    const name = wtState.sourceName;
    const batchItem = wtState.activeBatchItem;
    if (batchItem) {
      // Replace this batch item's curve set, and clear its saved order history.
      batchItem.orderSnapshot = null;
      batchItem.order = null;
      batchItem.loadedFrames = frames.slice();
    }
    adoptLoaded({
      name,
      kind: 'Zebra 3 curve set',
      rawFrames: frames,
      loadedFrames: frames,
      nativeCurves: group.curves,
      curveGroups: groups,
      curveGroupIndex: idx,
      curveSourceExt: wtState.curveSourceExt,
      curveKind: group.kind,
      h2pBytes: wtState.h2pBytes,
      h2pKind: wtState.h2pKind,
      h2pSection: group.label || wtState.h2pSection,
    }, { batchItem });
    if (batchItem) {
      batchItem.loadedFrames = frames.slice();
      saveActiveBatchState();
    }
    recomputeWavetable();
    renderBatchBar();
    const msegNote = group.kind === 'mseg' ? ' MSEG curves are envelopes, shown as unipolar shapes mapped to the wavetable range.' : '';
    if (wtStatus) wtStatus.textContent = `Loaded ${group.name} (${group.curves.length} ${group.curves.length === 1 ? 'curve' : 'curves'}).${msegNote}`;
  });

  function zebraSetFilename() {
    return zebraCurveSetFilename(wtState.sourceName, wtState.curveSourceExt, wtState.zebraFormat);
  }

  wtH2pBtn?.addEventListener('click', () => {
    gatedBridgeExport(wtH2pBtn, 'h2p', () => {
      const base = slug(wtState.sourceName, 'zebra3-osc');
      if (wtState.h2pBytes && wtState.h2pSection) {
        const bytes = exportReorderedH2p(wtState.h2pBytes, wtState.h2pSection, wtState.orderHistory.order);
        const filename = wtState.h2pKind === 'full-patch' ? `${base}-patch.h2p` : `${base}.h2p`;
        downloadBytes(filename, bytes, 'application/octet-stream');
        if (wtStatus) {
          if (wtState.h2pKind === 'full-patch') {
            wtStatus.textContent = "Downloaded the updated Zebra 3 patch .h2p. Drag onto Zebra 3's Data Display (top preset bar) to load all curves in one step.";
          } else if (wtState.h2pKind === 'mseg-preset') {
            wtStatus.textContent = 'Downloaded the updated Zebra 3 MSEG .h2p. Drop into Modules/MSEG/User/ and load from the MSEG preset menu.';
          } else {
            wtStatus.textContent = 'Downloaded the updated Zebra 3 Osc .h2p. Drop into Modules/Oscillator/User/ and load from the Osc preset menu.';
          }
        }
        return;
      }
      if (!wtState.frames.length) return;
      const count = wtState.nativeCurves
        ? Math.min(16, wtState.nativeCurves.length)
        : wtState.zebraKeyframeCount;
      const sourceFrames = wtState.nativeCurves
        ? curvesToFrames(orderedNativeCurves(), FRAME_SIZE)
        : wtState.frames;
      const bytes = buildOscH2pFromFrames(sourceFrames, {
        keyframeCount: count,
        maxPoints: 128,
        activeFrameIndex: wtState.frameIdx,
      });
      downloadBytes(`${base}-osc.h2p`, bytes, 'application/octet-stream');
      if (wtStatus) {
        wtStatus.textContent = 'Downloaded Zebra 3 Osc .h2p. Drop into Modules/Oscillator/User/ and load from the Osc preset menu.';
      }
    });
  });

  const dlZebraSetBtn = q('[data-wt-dl-zebra-set]');
  dlZebraSetBtn?.addEventListener('click', () => {
    const text = curveSetExportText();
    if (!text) return;
    gatedBridgeExport(dlZebraSetBtn, 'zebra', () => {
      const file = zebraSetFilename();
      downloadText(file.filename, text, file.mime);
      if (wtStatus) {
        wtStatus.textContent = wtState.nativeCurves
          ? 'Downloaded Zebra 3 curves in the current order, with the original Bezier points and handles.'
          : 'Downloaded Zebra 3 curves for the current keyframes, in the current frame order.';
      }
    });
  });
  const copyZebraSetBtn = q('[data-wt-copy-zebra-set]');
  copyZebraSetBtn?.addEventListener('click', () => {
    const text = curveSetExportText();
    if (!text) return;
    gatedBridgeExport(copyZebraSetBtn, 'zebra', () => {
      copyText(text, wtStatus, zebraCopyStatus({
        kind: 'set',
        format: wtState.zebraFormat === 'svg' ? 'svg' : 'uhe',
        nativeCurves: !!wtState.nativeCurves,
      }));
    });
  });

  q('[data-wt-norm]')?.addEventListener('change', (e) => {
    wtState.removeDcNormalize = e.target.checked;
    recomputeWavetable({ preserveIdx: true });
  });
  q('[data-wt-align]')?.addEventListener('change', (e) => {
    wtState.phaseAlign = e.target.checked;
    recomputeWavetable({ preserveIdx: true });
  });
  q('[data-wt-pingpong]')?.addEventListener('change', (e) => {
    wtState.pingPong = e.target.checked;
    recomputeWavetable({ preserveIdx: true });
  });

  const dlTonverkBtn = q('[data-wt-dl-tonverk]');
  dlTonverkBtn?.addEventListener('click', () => {
    if (!wtState.frames.length) return;
    gatedBridgeExport(dlTonverkBtn, 'wav', () => {
      const tonverkFrames = resampleFrameCount(wtState.frames, 64);
      const wav = encodeWav32Float(tonverkFrames, 48000);
      downloadBytes(`${slug(wtState.sourceName, 'wavetable')}-tonverk-64f.wav`, wav, 'audio/wav');
      if (wtStatus) wtStatus.textContent = 'Downloaded 64-frame, 48 kHz mono 32-bit float .wav for Elektron Tonverk.';
    });
  });
  const dlBitwigBtn = q('[data-wt-dl-bitwig]');
  dlBitwigBtn?.addEventListener('click', () => {
    if (!wtState.frames.length) return;
    gatedBridgeExport(dlBitwigBtn, 'wt', () => {
      const bwFrames = wtState.frames.length > 512 ? resampleFrameCount(wtState.frames, 256) : wtState.frames;
      const wt = encodeBitwigWt(bwFrames);
      downloadBytes(`${slug(wtState.sourceName, 'wavetable')}-${bwFrames.length}f.wt`, wt, 'application/octet-stream');
      if (wtStatus) wtStatus.textContent = `Downloaded native Bitwig .wt (${bwFrames.length} frames × 2048, float32). Right-click Wavetables in Polymer → Import Wavetables.`;
    });
  });
  const dlUhmBtn = q('[data-wt-dl-uhm]');
  dlUhmBtn?.addEventListener('click', () => {
    if (!wtState.uhmOut) return;
    gatedBridgeExport(dlUhmBtn, 'uhm', () => {
      downloadText(`${slug(wtState.sourceName, 'wavetable')}.uhm`, wtState.uhmOut.script, 'text/plain;charset=utf-8');
      if (wtStatus) wtStatus.textContent = 'Downloaded Hive 2 .uhm script.';
    });
  });
  const copyUhmBtn = q('[data-wt-copy-uhm]');
  copyUhmBtn?.addEventListener('click', () => {
    if (!wtState.uhmOut) return;
    gatedBridgeExport(copyUhmBtn, 'uhm', () => {
      copyText(wtState.uhmOut.script, wtStatus, 'Copied Hive 2 .uhm script.');
    });
  });

  q('[data-wt-zebra-kfs]')?.addEventListener('change', (e) => {
    wtState.zebraKeyframeCount = Number(e.target.value);
    recomputeWavetable({ preserveIdx: true });
  });
  q('[data-wt-copy-active-zebra]')?.addEventListener('click', () => {
    const frame = wtState.frames[wtState.frameIdx];
    if (!frame) return;
    if (wtState.nativeCurves) {
      const curves = orderedNativeCurves();
      const c = curves[Math.min(curves.length - 1, wtState.frameIdx)];
      if (c) {
        const format = wtState.zebraFormat === 'svg' ? 'svg' : 'uhe';
        const pos = Math.min(curves.length - 1, wtState.frameIdx) + 1;
        const text = formatSingleCurveCopy(c, pos, format, { morphType: c.morphType || wtState.morphType });
        copyText(text, wtStatus, zebraCopyStatus({
          kind: 'active',
          format,
          index: Math.min(curves.length - 1, wtState.frameIdx) + 1,
          total: curves.length,
        }));
        return;
      }
    }
    const fit = uhmFrameToZebraSvg(frame, {
      maxAnchors: wtState.maxAnchors,
      smooth: wtState.smooth,
      morphType: wtState.morphType,
      curveId: 1,
    });
    const isSvg = wtState.zebraFormat === 'svg';
    copyText(
      isSvg ? fit.svg : fit.uhe,
      wtStatus,
      `Copied active frame (${wtState.frameIdx + 1} / ${wtState.frames.length}) in ${isSvg ? 'Zebra 3 SVG' : 'native Zebra 3 Bezier'} format.`,
    );
  });
  q('[data-wt-dl-zebra-svg]')?.addEventListener('click', () => {
    const frame = wtState.frames[wtState.frameIdx];
    if (!frame) return;
    const fit = uhmFrameToZebraSvg(frame, {
      maxAnchors: wtState.maxAnchors,
      smooth: wtState.smooth,
      morphType: wtState.morphType,
      curveId: 1,
    });
    downloadText(`${slug(wtState.sourceName, 'zebra3-osc')}-f${wtState.frameIdx + 1}.svg`, fit.svg, 'image/svg+xml');
  });

  q('[data-wt-harmonics]')?.addEventListener('input', (e) => {
    wtState.harmonics = Number(e.target.value);
    const out = q('[data-wt-harmonics-out]');
    if (out) out.textContent = String(wtState.harmonics);
    recomputeWavetable({ preserveIdx: true });
  });
  q('[data-wt-uhm-kfs]')?.addEventListener('change', (e) => {
    wtState.uhmKeyframes = Number(e.target.value);
    recomputeWavetable({ preserveIdx: true });
  });
  q('[data-wt-anchors]')?.addEventListener('input', (e) => {
    wtState.maxAnchors = Number(e.target.value);
    const out = q('[data-wt-anchors-out]');
    if (out) out.textContent = String(wtState.maxAnchors);
    recomputeWavetable({ preserveIdx: true });
  });
  q('[data-wt-smooth]')?.addEventListener('input', (e) => {
    wtState.smooth = Number(e.target.value);
    const out = q('[data-wt-smooth-out]');
    if (out) out.textContent = wtState.smooth.toFixed(2);
    recomputeWavetable({ preserveIdx: true });
  });
  q('[data-wt-zebra-format]')?.addEventListener('change', (e) => {
    wtState.zebraFormat = e.target.value;
    renderZebraKeyStrip();
  });
  q('[data-wt-morphtype]')?.addEventListener('change', (e) => {
    wtState.morphType = e.target.value;
    recomputeWavetable({ preserveIdx: true });
  });

  q('[data-wt-send-gen]')?.addEventListener('click', async () => {
    if (!wtState.frames.length) return;
    try {
      await saveHandoffWavetable({
        name: wtState.sourceName || 'Wavetable',
        source: 'bridge',
        frames: wtState.frames,
        script: wtState.uhmOut?.script || '',
      });
      window.location.href = '/tools/wavetable-generator/?handoff=1';
    } catch {
      window.location.href = '/tools/wavetable-generator/';
    }
  });

  adoptLoaded({ rawFrames: wtState.rawFrames, name: wtState.sourceName, kind: wtState.sourceKind });
  recomputeWavetable();
  window.addEventListener('resize', drawBridgeCanvas);

  // Mount shared AI Audio / Reimagine panel inside Wavetable Bridge
  const wtAudioEl = q('[data-wt-audio-source]');
  const wtAiDrawer = q('[data-wt-ai-drawer]');
  if (wtAudioEl) {
    const host = window.location.hostname;
    const local = host === 'localhost' || host === '127.0.0.1';
    const apiBase = (app.dataset.api || (local ? 'http://127.0.0.1:8788' : '')).replace(/\/$/, '');
    const membersApi = (app.dataset.members || 'https://members.kyle-beck.com').replace(/\/$/, '');
    mountAudioSourcePanel(wtAudioEl, {
      target: 'wavetable',
      toolId: 'bridge',
      apiBase,
      membersApi,
      defaultSliceSec: 3.5,
      minSliceSec: 0.4,
      maxSliceSec: 12,
      resynthLabel: 'Resynthesize to Bridge',
      captureSynthLabel: 'Capture current wavetable',
      reimaginePlaceholder: 'Reimagine this wavetable as bowed glass, choir formants, or brass...',
      chips: [
        { label: 'Chordspeak vowel morph', prompt: 'Sustained warm vocal chord drone gliding smoothly through speech vowels oo, oh, ah, eh, ee with steady pitch' },
        { label: 'Bowed bronze glass', prompt: 'Solo bowed glass harmonica and bronze singing bowl overtone drone slowly morphing in timbre' },
        { label: 'Analog tape brass', prompt: 'Sustained vintage analog brass synth drone with slow filter harmonic sweep and subtle tape warmth' },
      ],
      refineChips: [
        { label: 'Brighter harmonics', prompt: 'Add richer upper metallic and glass harmonics while keeping pitch steady' },
        { label: 'More vocal', prompt: 'Shift the timbre toward an expressive human choir vowel formant glide' },
      ],
      onCaptureSynth() {
        if (!wtState.frames.length) return null;
        const res = renderWavetableReferenceClip(wtState.frames, {
          sampleRate: 24000,
          durationSec: 4.5,
          freqHz: 110,
        });
        return {
          samples: res.samples,
          sampleRate: res.sampleRate,
          title: `${wtState.sourceName || 'Wavetable'} sweep`,
        };
      },
      onTrayAutoLoad() {
        if (wtAiDrawer) wtAiDrawer.open = true;
      },
      onResynthesize(slice) {
        try {
          const out = extractWavetableFromAudio(slice.samples, slice.sampleRate, {
            frames: 64,
            frameSize: FRAME_SIZE,
          });
          if (!out?.frames?.length) return;
          adoptLoaded({ rawFrames: out.frames, name: slice.title || 'AI Wavetable', kind: 'Audio resynthesis' });
          recomputeWavetable();
          if (wtStatus) {
            wtStatus.textContent = `Resynthesized "${wtState.sourceName}" into 64 frames — scrub the waterfall or export for Tonverk, Bitwig, Hive 2, and Zebra 3.`;
          }
        } catch (err) {
          if (wtStatus) wtStatus.textContent = err?.message || 'Could not resynthesize wavetable from audio.';
        }
      },
    });
  }

  // Receive 1-click handoff from Wavetable Generator (/tools/wavetable-bridge/?handoff=1)
  if (new URLSearchParams(window.location.search).get('handoff') === '1') {
    loadHandoffWavetable().then((rec) => {
      if (!rec?.frames?.length) return;
      adoptLoaded({ rawFrames: rec.frames, name: rec.name || 'From Generator', kind: 'Generator handoff', text: rec.script || '' });
      recomputeWavetable();
      if (wtStatus) wtStatus.textContent = `Loaded "${wtState.sourceName}" (${rec.frames.length} frames) from Wavetable Generator.`;
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('handoff');
        window.history.replaceState(null, '', url.pathname + url.search);
      } catch { /* ignore */ }
    });
  }
}
