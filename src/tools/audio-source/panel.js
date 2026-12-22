/**
 * Reusable "Generate Source -> Scrubber -> Resynthesize" browser UI component.
 * Supports:
 * - Free local audio drop / file picker (.wav, .mp3, .aiff, .ogg, .m4a)
 * - Member-gated Lyria 4 source generation + iterative refinement (previousInteractionId)
 * - Interactive HiDPI waveform scrubber (drag selection window or trim handles, step slices, audition audio)
 */

import { decodeRecording } from '../modal-preview/analyze.js';
import {
  arrayBufferToBase64,
  base64ToArrayBuffer,
  computeWaveformPeaks,
  encodePcm16MonoWav,
  mixAudioBufferToMono,
  sliceAudioWindow,
} from './resynth.js';
import { generateLyriaSource } from './client.js';
import { getPoolItemsForTarget, loadPoolSource } from './pool.js';
import { SOURCE_TRAY_TOOLS, loadSourceTray, saveSourceTray } from './tray.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function mountAudioSourcePanel(root, options = {}) {
  if (!root) return null;
  const {
    target = 'wavetable',
    getTarget,
    toolId = '',
    apiBase = '',
    membersApi = 'https://members.kyle-beck.com',
    defaultSliceSec = 3.5,
    minSliceSec = 0.4,
    maxSliceSec = 12,
    chips = [],
    refineChips = [],
    reimaginePlaceholder = 'Reimagine this slice with Lyria 4, e.g. played on bowed glass and prepared piano...',
    captureSynthLabel = '',
    onCaptureSynth,
    getBpm,
    resynthLabel = 'Resynthesize slice',
    onResynthesize,
    onAudioLoaded,
    onTrayAutoLoad,
  } = options;

  const $ = (s) => root.querySelector(s);
  const promptEl = $('[data-asrc-prompt]');
  const genBtn = $('[data-asrc-generate]');
  const cancelBtn = $('[data-asrc-cancel]');
  const fileInput = $('[data-asrc-file]');
  const refineRow = $('[data-asrc-refine-row]');
  const refineInput = $('[data-asrc-refine-input]');
  const refineBtn = $('[data-asrc-refine-btn]');
  const scrubber = $('[data-asrc-scrubber]');
  const metaEl = $('[data-asrc-meta]');
  const readoutEl = $('[data-asrc-readout]');
  const canvas = $('[data-asrc-wave]');
  const playBtn = $('[data-asrc-play]');
  const prevSliceBtn = $('[data-asrc-prev]');
  const nextSliceBtn = $('[data-asrc-next]');
  const autoCheck = $('[data-asrc-auto]');
  const resynthBtn = $('[data-asrc-resynth]');
  const statusEl = $('[data-asrc-status]');
  const chipsWrap = $('[data-asrc-chips]');
  const actionsCol = $('.asrc-actions-col');

  const state = {
    samples: null,
    sampleRate: 48000,
    duration: 0,
    peaks: [],
    startSec: 0,
    endSec: 0,
    title: '',
    sourceKind: 'file', // 'file' | 'lyria'
    interactionId: '',
    prompt: '',
    busy: false,
    abortCtrl: null,
    audioCtx: null,
    playNode: null,
    playStartWall: 0,
    playOffsetSec: 0,
    playEndSec: 0,
    playRaf: 0,
  };

  // ---------- Dynamically attach Unified Source Tray, Quick Refine Chips, Reimagine Bar, & Capture Synth ----------
  let trayBanner = $('[data-asrc-tray-banner]');
  if (!trayBanner) {
    trayBanner = document.createElement('div');
    trayBanner.className = 'asrc-tray-banner';
    trayBanner.dataset.asrcTrayBanner = '';
    trayBanner.hidden = true;
    const inputsEl = $('.asrc-inputs');
    if (inputsEl?.parentNode) inputsEl.parentNode.insertBefore(trayBanner, inputsEl);
    else root.prepend(trayBanner);
  }

  // Free curated "Flow Source Pool" strip so visitors can test scrubbing/resynthesis immediately
  let poolRow = $('[data-asrc-pool-row]');
  if (!poolRow && chipsWrap) {
    const poolItems = getPoolItemsForTarget(target).slice(0, 4);
    if (poolItems.length) {
      poolRow = document.createElement('div');
      poolRow.className = 'asrc-pool-row';
      poolRow.dataset.asrcPoolRow = '';
      const poolLabel = document.createElement('span');
      poolLabel.className = 'asrc-send-label';
      poolLabel.textContent = 'Free Flow Source Pool:';
      poolRow.appendChild(poolLabel);
      for (const item of poolItems) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'asrc-chip asrc-pool-chip';
        btn.title = item.blurb;
        btn.textContent = item.label;
        btn.addEventListener('click', async () => {
          if (state.busy) return;
          setStatus(`Loading "${item.label}" from Flow Source Pool...`);
          try {
            const loaded = await loadPoolSource(item.id, state.audioCtx);
            setStatus(`Loaded "${loaded.title}" (${loaded.duration.toFixed(1)}s · free 48 kHz pool texture). Scrub or reimagine with Lyria 4.`);
            loadDecodedAudio({
              samples: loaded.samples,
              sampleRate: loaded.sampleRate,
              title: loaded.title,
              sourceKind: 'file',
              interactionId: '',
            });
          } catch (err) {
            setStatus(err?.message || 'Could not load pool source.');
          }
        });
        poolRow.appendChild(btn);
      }
      chipsWrap.insertAdjacentElement('afterend', poolRow);
    }
  }

  let captureSynthBtn = $('[data-asrc-capture-synth]');
  if (!captureSynthBtn && typeof onCaptureSynth === 'function' && actionsCol) {
    captureSynthBtn = document.createElement('button');
    captureSynthBtn.type = 'button';
    captureSynthBtn.className = 'btn asrc-capture-btn';
    captureSynthBtn.dataset.asrcCaptureSynth = '';
    captureSynthBtn.textContent = captureSynthLabel || 'Capture synth as reference';
    actionsCol.appendChild(captureSynthBtn);
  }

  let refineChipsWrap = $('[data-asrc-refine-chips]');
  if (!refineChipsWrap && refineRow && refineChips.length) {
    refineChipsWrap = document.createElement('div');
    refineChipsWrap.className = 'asrc-chips asrc-refine-chips';
    refineChipsWrap.dataset.asrcRefineChips = '';
    refineChipsWrap.setAttribute('role', 'group');
    refineChipsWrap.setAttribute('aria-label', 'Quick Lyria 4 refine and stem actions');
    refineRow.appendChild(refineChipsWrap);
  }

  let reimagineRow = $('[data-asrc-reimagine-row]');
  let reimagineInput = $('[data-asrc-reimagine-input]');
  let reimagineBtn = $('[data-asrc-reimagine-btn]');
  if (!reimagineRow && scrubber && apiBase) {
    reimagineRow = document.createElement('div');
    reimagineRow.className = 'asrc-reimagine-row';
    reimagineRow.dataset.asrcReimagineRow = '';

    reimagineInput = document.createElement('input');
    reimagineInput.type = 'text';
    reimagineInput.className = 'asrc-refine-input';
    reimagineInput.dataset.asrcReimagineInput = '';
    reimagineInput.placeholder = reimaginePlaceholder;
    reimagineInput.setAttribute('aria-label', 'Prompt to reimagine the current audio slice with Lyria 4');

    reimagineBtn = document.createElement('button');
    reimagineBtn.type = 'button';
    reimagineBtn.className = 'btn';
    reimagineBtn.dataset.asrcReimagineBtn = '';
    reimagineBtn.textContent = 'Reimagine slice with Lyria 4';

    reimagineRow.append(reimagineInput, reimagineBtn);
    scrubber.appendChild(reimagineRow);
  }

  let sendBar = $('[data-asrc-send-bar]');
  if (!sendBar && scrubber && toolId) {
    const others = SOURCE_TRAY_TOOLS.filter((t) => t.id !== toolId);
    if (others.length) {
      sendBar = document.createElement('div');
      sendBar.className = 'asrc-send-bar';
      sendBar.dataset.asrcSendBar = '';
      const label = document.createElement('span');
      label.className = 'asrc-send-label';
      label.textContent = 'Send this audio to:';
      sendBar.appendChild(label);
      for (const dest of others) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'asrc-chip asrc-send-btn';
        btn.textContent = `${dest.label} →`;
        btn.addEventListener('click', async () => {
          if (!state.samples) return;
          await saveSourceTray({
            samples: state.samples,
            sampleRate: state.sampleRate,
            title: state.title,
            sourceKind: state.sourceKind,
            interactionId: state.interactionId,
            prompt: state.prompt,
            originTool: toolId,
          });
          window.location.href = dest.href;
        });
        sendBar.appendChild(btn);
      }
      scrubber.appendChild(sendBar);
    }
  }

  function setStatus(text, { memberLink = false } = {}) {
    if (!statusEl) return;
    if (!memberLink) {
      statusEl.textContent = text || '';
      return;
    }
    const link = document.createElement('a');
    const back = typeof location !== 'undefined' ? `${location.pathname}${location.search || ''}` : '';
    link.href = /^\/(?!\/)/.test(back) ? `/members/?return=${encodeURIComponent(back)}` : '/members/';
    link.textContent = 'Members page';
    statusEl.replaceChildren(document.createTextNode(`${text} `), link);
  }

  function ensureAudioCtx() {
    if (!state.audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error('This browser cannot decode audio.');
      state.audioCtx = new AC();
    }
    if (state.audioCtx.state === 'suspended') state.audioCtx.resume();
    return state.audioCtx;
  }

  function stopPreview() {
    if (state.playNode) {
      try { state.playNode.stop(); } catch { /* ended */ }
      try { state.playNode.disconnect(); } catch { /* gone */ }
      state.playNode = null;
    }
    if (state.playRaf) {
      cancelAnimationFrame(state.playRaf);
      state.playRaf = 0;
    }
    if (playBtn) {
      playBtn.textContent = 'Play slice';
      playBtn.setAttribute('aria-pressed', 'false');
    }
    drawWaveform();
  }

  function playPreview() {
    if (!state.samples) return;
    if (state.playNode) { stopPreview(); return; }
    let ctx;
    try { ctx = ensureAudioCtx(); } catch (err) { setStatus(err.message); return; }
    const slice = sliceAudioWindow(state.samples, state.sampleRate, state.startSec, state.endSec);
    const buf = ctx.createBuffer(1, slice.samples.length, slice.sampleRate);
    buf.getChannelData(0).set(slice.samples);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.value = 0.85;
    src.connect(gain).connect(ctx.destination);
    state.playNode = src;
    state.playStartWall = ctx.currentTime;
    state.playOffsetSec = slice.startSec;
    state.playEndSec = slice.endSec;
    src.onended = () => {
      if (state.playNode === src) stopPreview();
    };
    src.start();
    if (playBtn) {
      playBtn.textContent = 'Stop slice';
      playBtn.setAttribute('aria-pressed', 'true');
    }
    const tick = () => {
      if (!state.playNode) return;
      drawWaveform();
      state.playRaf = requestAnimationFrame(tick);
    };
    state.playRaf = requestAnimationFrame(tick);
  }

  function cssVar(name, fallback) {
    return getComputedStyle(root).getPropertyValue(name).trim() || fallback;
  }

  function drawWaveform() {
    if (!canvas || !state.peaks.length || !(state.duration > 0)) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth || 480;
    const h = canvas.clientHeight || 92;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    const card = cssVar('--card', '#fbf8f2');
    const line = cssVar('--line', '#d8d0c1');
    const muted = cssVar('--muted', '#6a655c');
    const accent = cssVar('--accent', '#c13816');
    const fg = cssVar('--fg', '#1a1916');

    g.fillStyle = card;
    g.fillRect(0, 0, w, h);

    // Selection window highlight
    const x0 = (state.startSec / state.duration) * w;
    const x1 = (state.endSec / state.duration) * w;
    g.fillStyle = accent;
    g.globalAlpha = 0.13;
    g.fillRect(x0, 0, Math.max(2, x1 - x0), h);
    g.globalAlpha = 1;

    // Center line
    g.strokeStyle = line;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, h / 2 + 0.5);
    g.lineTo(w, h / 2 + 0.5);
    g.stroke();

    // Waveform bars
    const count = state.peaks.length;
    const barW = w / count;
    const mid = h / 2;
    const amp = h * 0.42;
    for (let i = 0; i < count; i++) {
      const bx = i * barW;
      const t = (i + 0.5) / count;
      const sec = t * state.duration;
      const inSlice = sec >= state.startSec && sec <= state.endSec;
      const p = state.peaks[i];
      const yTop = mid - p.max * amp;
      const yBot = mid - p.min * amp;
      g.fillStyle = inSlice ? accent : muted;
      g.globalAlpha = inSlice ? 0.92 : 0.35;
      g.fillRect(bx, yTop, Math.max(1, barW - 0.5), Math.max(1.5, yBot - yTop));
    }
    g.globalAlpha = 1;

    // Trim handles
    g.fillStyle = accent;
    g.fillRect(x0 - 1.5, 0, 3, h);
    g.fillRect(x1 - 1.5, 0, 3, h);

    // Handle grips
    g.fillStyle = fg;
    g.fillRect(x0 - 3, mid - 12, 6, 24);
    g.fillRect(x1 - 3, mid - 12, 6, 24);

    // Playhead
    if (state.playNode && state.audioCtx) {
      const playSec = state.playOffsetSec + (state.audioCtx.currentTime - state.playStartWall);
      if (playSec >= state.playOffsetSec && playSec <= state.playEndSec) {
        const px = (playSec / state.duration) * w;
        g.strokeStyle = fg;
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(px, 0);
        g.lineTo(px, h);
        g.stroke();
      }
    }
  }

  function updateReadout() {
    if (!state.samples) return;
    if (metaEl) {
      const badge = state.sourceKind === 'lyria' ? 'Lyria 4' : 'Local file';
      metaEl.textContent = `${state.title} · ${state.duration.toFixed(1)}s (${badge})`;
    }
    if (readoutEl) {
      const span = state.endSec - state.startSec;
      readoutEl.textContent = `Slice ${state.startSec.toFixed(2)}s – ${state.endSec.toFixed(2)}s (${span.toFixed(2)}s)`;
    }
    if (refineRow) refineRow.hidden = !(state.sourceKind === 'lyria' && state.interactionId);
  }

  function triggerResynthesize() {
    if (!state.samples || !onResynthesize) return;
    try {
      const slice = sliceAudioWindow(state.samples, state.sampleRate, state.startSec, state.endSec);
      onResynthesize({
        ...slice,
        fullSamples: state.samples,
        fullDuration: state.duration,
        title: state.title,
        sourceKind: state.sourceKind,
        interactionId: state.interactionId,
      });
    } catch (err) {
      setStatus(err?.message || 'Could not resynthesize this slice.');
    }
  }

  function setSlice(nextStart, nextEnd, { resynth = false } = {}) {
    if (!(state.duration > 0)) return;
    const minLen = Math.min(minSliceSec, state.duration);
    const maxLen = Math.min(maxSliceSec, state.duration);
    let s = clamp(nextStart, 0, Math.max(0, state.duration - minLen));
    let e = clamp(nextEnd, s + minLen, state.duration);
    if (e - s > maxLen) e = s + maxLen;
    state.startSec = s;
    state.endSec = e;
    updateReadout();
    drawWaveform();
    if (resynth) triggerResynthesize();
  }

  function loadDecodedAudio({
    samples,
    sampleRate,
    title,
    sourceKind = 'file',
    interactionId = '',
    prompt = '',
    autoRun = true,
    persistTray = true,
  }) {
    stopPreview();
    state.samples = samples;
    state.sampleRate = sampleRate;
    state.duration = samples.length / sampleRate;
    state.peaks = computeWaveformPeaks(samples, 320);
    state.title = title || 'Audio source';
    state.sourceKind = sourceKind;
    state.interactionId = interactionId;
    state.prompt = prompt || state.prompt || '';

    // Pick a sensible initial slice near the first energetic region (skip leading silence).
    let startSec = 0;
    const step = Math.max(1, Math.floor(sampleRate * 0.05));
    let maxVal = 0;
    for (let i = 0; i < samples.length; i += 4) maxVal = Math.max(maxVal, Math.abs(samples[i]));
    const thresh = maxVal * 0.12;
    if (thresh > 0) {
      for (let i = 0; i < samples.length; i += step) {
        if (Math.abs(samples[i]) >= thresh) {
          startSec = Math.max(0, (i / sampleRate) - 0.05);
          break;
        }
      }
    }
    const span = Math.min(defaultSliceSec, state.duration);
    if (startSec + span > state.duration) startSec = Math.max(0, state.duration - span);
    state.startSec = startSec;
    state.endSec = Math.min(state.duration, startSec + span);

    if (scrubber) scrubber.hidden = false;
    if (trayBanner) trayBanner.hidden = true;
    updateReadout();
    requestAnimationFrame(drawWaveform);
    if (persistTray) {
      saveSourceTray({
        samples: state.samples,
        sampleRate: state.sampleRate,
        title: state.title,
        sourceKind: state.sourceKind,
        interactionId: state.interactionId,
        prompt: state.prompt,
        originTool: toolId,
      });
    }
    onAudioLoaded?.({
      samples: state.samples,
      sampleRate: state.sampleRate,
      duration: state.duration,
      title: state.title,
      sourceKind: state.sourceKind,
      interactionId: state.interactionId,
    });
    if (autoRun) triggerResynthesize();
  }

  // ---------- Interactive waveform scrubbing (mouse + touch) ----------
  let dragMode = null; // 'move' | 'left' | 'right' | 'new'
  let dragAnchorSec = 0;
  let dragOrigStart = 0;
  let dragOrigEnd = 0;

  function secFromPointer(event) {
    const rect = canvas.getBoundingClientRect();
    const frac = clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    return frac * state.duration;
  }

  canvas?.addEventListener('pointerdown', (event) => {
    if (!state.samples || !(state.duration > 0)) return;
    canvas.setPointerCapture(event.pointerId);
    const rect = canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const x0 = (state.startSec / state.duration) * rect.width;
    const x1 = (state.endSec / state.duration) * rect.width;
    const sec = secFromPointer(event);
    dragAnchorSec = sec;
    dragOrigStart = state.startSec;
    dragOrigEnd = state.endSec;

    if (Math.abs(px - x0) <= 12) dragMode = 'left';
    else if (Math.abs(px - x1) <= 12) dragMode = 'right';
    else if (px >= x0 && px <= x1) dragMode = 'move';
    else {
      // Jump selection window centered at click
      const span = state.endSec - state.startSec;
      const nextStart = clamp(sec - span / 2, 0, Math.max(0, state.duration - span));
      setSlice(nextStart, nextStart + span, { resynth: false });
      dragMode = 'move';
      dragAnchorSec = sec;
      dragOrigStart = state.startSec;
      dragOrigEnd = state.endSec;
    }
  });

  canvas?.addEventListener('pointermove', (event) => {
    if (!dragMode || !state.samples) return;
    const sec = secFromPointer(event);
    const minLen = Math.min(minSliceSec, state.duration);
    const maxLen = Math.min(maxSliceSec, state.duration);

    if (dragMode === 'move') {
      const span = dragOrigEnd - dragOrigStart;
      const delta = sec - dragAnchorSec;
      const nextStart = clamp(dragOrigStart + delta, 0, Math.max(0, state.duration - span));
      setSlice(nextStart, nextStart + span, { resynth: false });
    } else if (dragMode === 'left') {
      const nextStart = clamp(sec, Math.max(0, dragOrigEnd - maxLen), Math.max(0, dragOrigEnd - minLen));
      setSlice(nextStart, dragOrigEnd, { resynth: false });
    } else if (dragMode === 'right') {
      const nextEnd = clamp(sec, Math.min(state.duration, dragOrigStart + minLen), Math.min(state.duration, dragOrigStart + maxLen));
      setSlice(dragOrigStart, nextEnd, { resynth: false });
    }
  });

  const endDrag = () => {
    if (!dragMode) return;
    dragMode = null;
    if (state.playNode) stopPreview();
    if (!autoCheck || autoCheck.checked) triggerResynthesize();
  };
  canvas?.addEventListener('pointerup', endDrag);
  canvas?.addEventListener('pointercancel', endDrag);

  playBtn?.addEventListener('click', playPreview);
  resynthBtn?.addEventListener('click', triggerResynthesize);
  prevSliceBtn?.addEventListener('click', () => {
    if (!state.samples) return;
    const span = state.endSec - state.startSec;
    const nextStart = clamp(state.startSec - span * 0.85, 0, Math.max(0, state.duration - span));
    setSlice(nextStart, nextStart + span, { resynth: !autoCheck || autoCheck.checked });
  });
  nextSliceBtn?.addEventListener('click', () => {
    if (!state.samples) return;
    const span = state.endSec - state.startSec;
    const nextStart = clamp(state.startSec + span * 0.85, 0, Math.max(0, state.duration - span));
    setSlice(nextStart, nextStart + span, { resynth: !autoCheck || autoCheck.checked });
  });

  // ---------- Local audio drop & file picker (free) ----------
  async function handleFile(file) {
    if (!file) return;
    setStatus(`Decoding ${file.name}...`);
    try {
      const ctx = ensureAudioCtx();
      const decoded = await decodeRecording(file, ctx);
      const baseTitle = file.name.replace(/\.[^.]+$/, '');
      setStatus(`Loaded ${file.name} locally (never uploaded). Scrub to resynthesize any section.`);
      loadDecodedAudio({
        samples: decoded.samples,
        sampleRate: decoded.sampleRate,
        title: baseTitle,
        sourceKind: 'file',
        interactionId: '',
      });
    } catch (err) {
      setStatus(err?.message || 'Could not decode that audio file.');
    }
  }

  fileInput?.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) handleFile(file);
    fileInput.value = '';
  });

  root.addEventListener('dragover', (event) => {
    event.preventDefault();
    root.classList.add('is-over');
  });
  root.addEventListener('dragleave', (event) => {
    if (!root.contains(event.relatedTarget)) root.classList.remove('is-over');
  });
  root.addEventListener('drop', (event) => {
    event.preventDefault();
    root.classList.remove('is-over');
    const file = event.dataTransfer?.files?.[0];
    if (file) handleFile(file);
  });

  // ---------- Starter prompt chips ----------
  if (chipsWrap && chips.length) {
    chipsWrap.replaceChildren(...chips.map((chip) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'asrc-chip';
      btn.textContent = chip.label;
      btn.addEventListener('click', () => {
        if (promptEl) {
          promptEl.value = chip.prompt;
          promptEl.focus();
        }
      });
      return btn;
    }));
  }

  // ---------- Quick refine & stem-isolation chips ----------
  if (refineChipsWrap && refineChips.length) {
    refineChipsWrap.replaceChildren(...refineChips.map((chip) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'asrc-chip';
      btn.textContent = chip.label;
      btn.addEventListener('click', () => {
        if (!state.interactionId || state.busy) return;
        if (chip.stem) {
          runLyria(chip.prompt || '', { previousInteractionId: state.interactionId, stem: chip.stem });
        } else {
          if (refineInput) refineInput.value = chip.prompt || chip.label;
          runLyria(chip.prompt || chip.label, { previousInteractionId: state.interactionId });
        }
      });
      return btn;
    }));
  }

  // ---------- Lyria 4 generation, refinement, stem isolation, & audio-reference reimagining ----------
  function setBusy(busy) {
    state.busy = busy;
    if (genBtn) genBtn.disabled = busy;
    if (refineBtn) refineBtn.disabled = busy;
    if (reimagineBtn) reimagineBtn.disabled = busy;
    if (captureSynthBtn) captureSynthBtn.disabled = busy;
    if (cancelBtn) cancelBtn.hidden = !busy;
  }

  cancelBtn?.addEventListener('click', () => {
    state.abortCtrl?.abort();
  });

  function extractReferenceWindow() {
    if (!state.samples || !(state.sampleRate > 0)) return null;
    // Ensure at least 3.5s of real context around the selected slice when available
    let s = state.startSec;
    let e = state.endSec;
    const minWindow = Math.min(state.duration, 3.5);
    if (e - s < minWindow) {
      const mid = 0.5 * (s + e);
      s = clamp(mid - minWindow / 2, 0, Math.max(0, state.duration - minWindow));
      e = Math.min(state.duration, s + minWindow);
    }
    if (e - s > 18) e = s + 18;
    const slice = sliceAudioWindow(state.samples, state.sampleRate, s, e);
    const wav = encodePcm16MonoWav(slice.samples, slice.sampleRate, {
      targetSampleRate: 24000,
      minDurationSec: 3.2,
      maxDurationSec: 18,
    });
    return {
      base64: arrayBufferToBase64(wav.buffer),
      mimeType: wav.mimeType,
      duration: wav.duration,
    };
  }

  async function runLyria(promptText, {
    previousInteractionId = '',
    referenceAudioBase64 = '',
    referenceMimeType = '',
    stem = '',
  } = {}) {
    if (state.busy) return;
    const clean = String(promptText || '').trim();
    if (clean.length < 3 && !stem) {
      setStatus('Describe the sound texture you want first, or drop a local audio file.');
      (previousInteractionId ? refineInput : referenceAudioBase64 ? reimagineInput : promptEl)?.focus();
      return;
    }
    if (!apiBase) {
      setStatus('Lyria 4 endpoint is not configured.');
      return;
    }

    const bpm = typeof getBpm === 'function' ? Number(getBpm()) || null : null;
    const activeTarget = typeof getTarget === 'function' ? (getTarget() || target) : target;
    state.abortCtrl = new AbortController();
    setBusy(true);
    try {
      const result = await generateLyriaSource({
        apiBase,
        membersApi,
        prompt: clean,
        target: activeTarget,
        previousInteractionId,
        referenceAudioBase64,
        referenceMimeType,
        stem,
        bpm,
        signal: state.abortCtrl.signal,
        onProgress: (msg) => setStatus(msg),
      });

      if (!result.ok) {
        if (result.error === 'member_required') {
          if (result.reason === 'invalid_token') {
            setStatus('Your member token was rejected by uhm-api (MEMBER_TOKEN_SECRET mismatch or expired token). Try signing in again on the', { memberLink: true });
          } else if (result.reason === 'missing_member_token_in_session') {
            setStatus('Signed in as a member, but /session did not include a memberToken. Re-sign in on the', { memberLink: true });
          } else if (result.reason === 'no_active_subscription' || result.reason === 'customer_not_found') {
            setStatus(`Membership check did not find an active Polar subscription (${result.reason}). Check your plan on the`, { memberLink: true });
          } else {
            setStatus('Lyria 4 source generation is for members. Drop your own audio file for free, or sign in on the', { memberLink: true });
          }
        } else {
          setStatus(result.detail || 'Could not generate Lyria 4 audio.');
        }
        return;
      }

      setStatus('Decoding 48 kHz Lyria 4 audio...');
      const ctx = ensureAudioCtx();
      const rawBuf = base64ToArrayBuffer(result.audioBase64);
      const audioBuf = await ctx.decodeAudioData(rawBuf.slice(0));
      const mono = mixAudioBufferToMono(audioBuf);
      const left = typeof result.remaining === 'number' ? ` (${result.remaining} Lyria sources left today)` : '';
      const rawLabel = stem ? `${state.title} (${stem})` : (clean.split(/[,.]/)[0].trim() || 'Lyria 4 texture');
      const shortTitle = rawLabel.slice(0, 44);
      setStatus(`Lyria 4 ready${left}. Scrub anywhere across the ${mono.samples.length / mono.sampleRate | 0}s track — saved to Source Tray for all tools.`);
      if (previousInteractionId && refineInput) refineInput.value = '';
      if (referenceAudioBase64 && reimagineInput) reimagineInput.value = '';
      loadDecodedAudio({
        samples: mono.samples,
        sampleRate: mono.sampleRate,
        title: shortTitle,
        sourceKind: 'lyria',
        interactionId: result.interactionId || previousInteractionId,
        prompt: clean || stem,
      });
    } catch (err) {
      setStatus(err?.message || 'Could not decode Lyria 4 audio.');
    } finally {
      state.abortCtrl = null;
      setBusy(false);
    }
  }

  genBtn?.addEventListener('click', () => runLyria(promptEl?.value || ''));
  refineBtn?.addEventListener('click', () => {
    if (!state.interactionId) return;
    runLyria(refineInput?.value || '', { previousInteractionId: state.interactionId });
  });
  refineInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); refineBtn?.click(); }
  });

  reimagineBtn?.addEventListener('click', () => {
    if (!state.samples || state.busy) return;
    const text = (reimagineInput?.value || promptEl?.value || '').trim();
    if (text.length < 3) {
      setStatus('Describe how you want Lyria 4 to reimagine this slice first.');
      reimagineInput?.focus();
      return;
    }
    try {
      setStatus('Preparing instrumental audio reference...');
      const ref = extractReferenceWindow();
      if (!ref) return;
      runLyria(text, { referenceAudioBase64: ref.base64, referenceMimeType: ref.mimeType });
    } catch (err) {
      setStatus(err?.message || 'Could not encode audio slice as a reference.');
    }
  });
  reimagineInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); reimagineBtn?.click(); }
  });

  captureSynthBtn?.addEventListener('click', () => {
    if (state.busy || typeof onCaptureSynth !== 'function') return;
    try {
      const cap = onCaptureSynth();
      if (!cap?.samples?.length) return;
      setStatus(`Captured ${cap.title || 'synth sweep'} locally. Type a prompt below and click "Reimagine slice with Lyria 4" to transform it.`);
      loadDecodedAudio({
        samples: cap.samples,
        sampleRate: cap.sampleRate || 24000,
        title: cap.title || 'Synth capture',
        sourceKind: 'file',
        interactionId: '',
        autoRun: false,
      });
      reimagineInput?.focus();
    } catch (err) {
      setStatus(err?.message || 'Could not capture current synth output.');
    }
  });

  // ---------- Unified Source Tray hydration & ?source=tray auto-load ----------
  async function checkSourceTray() {
    const tray = await loadSourceTray();
    if (!tray) return;
    const urlParams = new URLSearchParams(window.location.search);
    const wantsAuto = urlParams.get('source') === 'tray';
    if (wantsAuto) {
      onTrayAutoLoad?.(tray);
      setStatus(`Loaded "${tray.title}" (${tray.duration.toFixed(1)}s) from Source Tray.`);
      loadDecodedAudio({
        samples: tray.samples,
        sampleRate: tray.sampleRate,
        title: tray.title,
        sourceKind: tray.sourceKind,
        interactionId: tray.interactionId,
        prompt: tray.prompt,
        persistTray: false,
      });
      return;
    }
    if (!state.samples && trayBanner) {
      const badge = tray.sourceKind === 'lyria' ? 'Lyria 4' : 'Local audio';
      const label = document.createElement('span');
      label.className = 'asrc-tray-text';
      label.textContent = `Source Tray ready: "${tray.title}" (${tray.duration.toFixed(1)}s · ${badge})`;
      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'btn';
      loadBtn.textContent = 'Load into scrubber';
      loadBtn.addEventListener('click', () => {
        setStatus(`Loaded "${tray.title}" from Source Tray.`);
        loadDecodedAudio({
          samples: tray.samples,
          sampleRate: tray.sampleRate,
          title: tray.title,
          sourceKind: tray.sourceKind,
          interactionId: tray.interactionId,
          prompt: tray.prompt,
          persistTray: false,
        });
      });
      trayBanner.replaceChildren(label, loadBtn);
      trayBanner.hidden = false;
    }
  }
  checkSourceTray();

  if (resynthBtn && resynthLabel) resynthBtn.textContent = resynthLabel;
  window.addEventListener('resize', drawWaveform);

  return {
    triggerResynthesize,
    stopPreview,
    hasAudio: () => Boolean(state.samples),
    loadDecodedAudio,
    getState: () => ({ ...state }),
  };
}
