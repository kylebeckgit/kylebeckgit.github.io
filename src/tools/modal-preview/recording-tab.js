// Dedicated "From recording" tab for Modal Resonator Suite.
// Lets visitors drop an audio file or record live from a microphone, extract
// modal partials locally in the browser, A/B compare the original recording
// against the resynthesized modal body, open it in Designer, or export CSV.

import { analyzeSamples, decodeRecording, frequencyToNote, parseRoot } from './analyze.js';
import { beginAudio, resumeInGesture } from './audio-session.js';
import { defaultCamera, paintModalView } from './modal-view.js';
import { decayBadgeText, downloadExport, exportFromSound, exportLimit, leftOutNote, partialsLeftOut, exportMovesRow, showExportInstructions } from './export-file.js';
import { allowProfileExport, hideExportLimitMessage, showExportLimitMessage } from './export-limit.js';

const MAX_MIC_SECONDS = 8;

function trimFileName(name) {
  const clean = String(name || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return clean.slice(0, 60) || 'From recording';
}

function playRawAudio(audio, samples, sampleRate, activeRef) {
  stopSource(activeRef);
  if (!audio || !samples?.length) return;
  const buf = audio.createBuffer(1, samples.length, sampleRate);
  buf.getChannelData(0).set(samples);
  const src = audio.createBufferSource();
  src.buffer = buf;
  const gain = audio.createGain();
  gain.gain.value = 0.85;
  src.connect(gain);
  gain.connect(audio.destination);
  src.start();
  activeRef.node = src;
  src.onended = () => { if (activeRef.node === src) activeRef.node = null; };
}

function stopSource(activeRef) {
  if (!activeRef?.node) return;
  try { activeRef.node.stop(); } catch { /* already stopped */ }
  try { activeRef.node.disconnect(); } catch { /* already disconnected */ }
  activeRef.node = null;
}

function playModalStrike(audio, partials, fundamentalHz, velocity = 0.8, activeRef) {
  stopSource(activeRef);
  if (!audio || !partials?.length) return;
  const sampleRate = audio.sampleRate;
  const maxDecay = Math.min(4.5, Math.max(0.4, ...partials.map((p) => p.decay || 0.4)));
  const length = Math.max(1024, Math.floor(sampleRate * (maxDecay + 0.15)));
  const buffer = audio.createBuffer(1, length, sampleRate);
  const out = buffer.getChannelData(0);
  const nyquist = sampleRate * 0.45;
  const amps = partials.map((p) => 10 ** ((p.gainDb ?? 0) / 20));
  const ampSum = amps.reduce((s, a) => s + a, 0) || 1;
  const scale = (0.75 * Math.min(1, Math.max(0.15, velocity))) / Math.max(ampSum * 0.35, 0.25);

  for (let i = 0; i < partials.length; i += 1) {
    const p = partials[i];
    const freq = fundamentalHz * p.ratio;
    if (!(freq >= 20 && freq < nyquist)) continue;
    const amp = amps[i] * scale;
    if (!(amp > 1e-5)) continue;
    const decay = Math.max(0.015, Math.min(8, p.decay || 0.4));
    const tau = decay / Math.log(1000);
    const omega = (2 * Math.PI * freq) / sampleRate;
    const envStep = Math.exp(-1 / (tau * sampleRate));
    const attackSamples = Math.min(64, Math.max(4, Math.round(sampleRate * 0.0015)));
    let env = 1;
    const stopAt = Math.min(length, Math.ceil(decay * sampleRate * 1.15));
    for (let n = 0; n < stopAt; n += 1) {
      const a = n < attackSamples ? n / attackSamples : 1;
      out[n] += Math.sin(omega * n) * amp * env * a;
      env *= envStep;
    }
  }
  let peak = 0;
  for (let n = 0; n < out.length; n += 1) peak = Math.max(peak, Math.abs(out[n]));
  if (peak > 0.92) {
    const norm = 0.92 / peak;
    for (let n = 0; n < out.length; n += 1) out[n] *= norm;
  }

  const src = audio.createBufferSource();
  src.buffer = buffer;
  src.connect(audio.destination);
  src.start();
  activeRef.node = src;
  src.onended = () => { if (activeRef.node === src) activeRef.node = null; };
}

export function mountRecordingTab(root, { openInDesigner } = {}) {
  if (!root || typeof document === 'undefined') return null;

  const q = (sel) => root.querySelector(sel);
  const drop = q('[data-rec-drop]');
  const fileInput = q('[data-rec-file]');
  const micStartBtn = q('[data-rec-mic-start]');
  const micStopBtn = q('[data-rec-mic-stop]');
  const fundamentalInput = q('[data-rec-fundamental]');
  const thresholdInput = q('[data-rec-threshold]');
  const thresholdOut = q('[data-rec-threshold-out]');
  const maxPartialsInput = q('[data-rec-max-partials]');
  const analyzeBtn = q('[data-rec-analyze]');
  const rootDownBtn = q('[data-rec-root-down]');
  const rootUpBtn = q('[data-rec-root-up]');
  const rootReadout = q('[data-rec-root-readout]');
  const statusEl = q('[data-rec-status]');
  const hearOriginalBtn = q('[data-rec-hear-original]');
  const hearModalBtn = q('[data-rec-hear-modal]');
  const openBtn = q('[data-rec-open-designer]');
  const exportBtn = q('[data-rec-export]');
  const decayBadge = q('[data-rec-decay-badge]');
  const cutoffNote = q('[data-rec-cutoff-note]');
  const exportHint = q('[data-rec-export-hint]');
  const exportWhere = q('[data-rec-export-where]');
  const canvas = q('[data-rec-view]');
  const nameInput = q('[data-rec-name]');

  const state = {
    audio: null,
    recording: null,
    partials: [],
    rootHz: 220,
    rootConfidence: 'auto',
    profileName: 'From recording',
    micStream: null,
    micRecorder: null,
    micChunks: [],
    micTimer: 0,
  };
  const playback = { node: null };

  const setStatus = (msg) => { if (statusEl) statusEl.textContent = msg || ''; };

  async function ensureAudio() {
    if (!state.audio) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) throw new Error('This browser cannot play audio.');
      state.audio = new Ctx();
      beginAudio(state.audio);
    }
    await resumeInGesture(state.audio);
    return state.audio;
  }

  function paintCanvas() {
    if (!canvas) return;
    const width = Math.max(320, Math.round(canvas.clientWidth || 540));
    const height = Math.round(width / 1.45);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!state.partials.length) {
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = getComputedStyle(canvas).getPropertyValue('--muted') || '#6a655c';
      ctx.font = '14px Figtree, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Drop an audio file or tap Record to extract partials', width / 2, height / 2);
      return;
    }
    paintModalView(ctx, state.partials, {
      width,
      height,
      camera: defaultCamera(),
      style: 'fast',
    });
  }

  function buildSoundPayload() {
    const cleanName = (nameInput?.value || state.profileName || 'From recording').trim() || 'From recording';
    return {
      name: cleanName,
      description: cleanName,
      partials: state.partials.map((p) => ({ ratio: p.ratio, gainDb: p.gainDb, decay: p.decay })),
      fundamental: state.rootHz,
      referenceHz: state.rootHz,
      source: 'recording',
    };
  }

  function syncUi() {
    const hasRecording = Boolean(state.recording?.samples?.length);
    const hasPartials = state.partials.length > 0;
    if (analyzeBtn) analyzeBtn.disabled = !hasRecording;
    if (hearOriginalBtn) hearOriginalBtn.disabled = !hasRecording;
    if (hearModalBtn) hearModalBtn.disabled = !hasPartials;
    if (openBtn) openBtn.disabled = !hasPartials;
    if (exportBtn) exportBtn.disabled = !hasPartials;
    if (rootDownBtn) rootDownBtn.disabled = !hasPartials;
    if (rootUpBtn) rootUpBtn.disabled = !hasPartials;

    if (rootReadout) {
      if (hasPartials && state.rootHz > 0) {
        rootReadout.textContent = `Root: ${frequencyToNote(state.rootHz)} (${state.rootHz.toFixed(1)} Hz)`;
      } else {
        rootReadout.textContent = 'Root appears after analysis.';
      }
    }

    if (hasPartials) {
      const sound = buildSoundPayload();
      const exported = exportFromSound(sound);
      const limit = exportLimit(sound);
      const opts = { fundamental: state.rootHz, referenceHz: state.rootHz, limitHz: limit.limitHz };
      const leftOut = partialsLeftOut(state.partials, opts);
      const moved = exportMovesRow(state.partials, opts);
      if (decayBadge) {
        decayBadge.textContent = decayBadgeText(exported);
        decayBadge.hidden = false;
      }
      if (cutoffNote) {
        const note = leftOutNote(leftOut, { moved, limitHz: limit.limitHz });
        cutoffNote.textContent = note;
        cutoffNote.hidden = !note;
      }
      if (exportHint) exportHint.textContent = exported.hint;
    } else {
      if (decayBadge) decayBadge.hidden = true;
      if (cutoffNote) cutoffNote.hidden = true;
      if (exportHint) exportHint.textContent = 'Analyze a recording first to preview export settings.';
    }
    paintCanvas();
  }

  function runAnalysis({ hear = true } = {}) {
    if (!state.recording?.samples?.length) {
      setStatus('Drop a recording or record a tap first.');
      return false;
    }
    const requested = parseRoot(fundamentalInput?.value || '');
    const thresholdDb = Number(thresholdInput?.value ?? 40);
    const maxPartials = Number(maxPartialsInput?.value ?? 64);
    try {
      const result = analyzeSamples(state.recording.samples, state.recording.sampleRate, {
        fundamental: requested || undefined,
        thresholdDb,
        maxPartials,
      });
      state.partials = result.partials;
      state.rootHz = result.fundamental;
      state.rootConfidence = result.confidence;
      setStatus(`Found ${result.partials.length} partials at ${frequencyToNote(result.fundamental)} (${result.fundamental.toFixed(1)} Hz).${result.usedFallbackDecay ? ' Some noisy decays used a typical value.' : ''}`);
      syncUi();
      if (hear && state.audio) {
        playModalStrike(state.audio, state.partials, state.rootHz, 0.8, playback);
      }
      return true;
    } catch (error) {
      setStatus(error?.message || 'Could not analyze that recording.');
      return false;
    }
  }

  function retargetRoot(nextHz) {
    if (!(nextHz > 0) || !state.partials.length) return;
    const scale = state.rootHz / nextHz;
    state.partials = state.partials.map((p) => ({ ...p, ratio: Number((p.ratio * scale).toFixed(5)) }));
    state.rootHz = nextHz;
    syncUi();
    if (state.audio) playModalStrike(state.audio, state.partials, state.rootHz, 0.8, playback);
  }

  async function takeFile(file) {
    if (!file) return;
    try {
      const audio = await ensureAudio();
      state.recording = await decodeRecording(file, audio);
      state.profileName = trimFileName(file.name);
      if (nameInput) nameInput.value = state.profileName;
      runAnalysis({ hear: true });
    } catch (error) {
      state.recording = null;
      setStatus(error?.message || 'Could not decode that audio file.');
      syncUi();
    }
  }

  function stopMicCapture() {
    clearTimeout(state.micTimer);
    state.micTimer = 0;
    if (state.micRecorder && state.micRecorder.state !== 'inactive') {
      try { state.micRecorder.stop(); } catch { /* ignore */ }
    }
    if (state.micStream) {
      for (const track of state.micStream.getTracks()) track.stop();
      state.micStream = null;
    }
    if (micStartBtn) micStartBtn.disabled = false;
    if (micStopBtn) micStopBtn.disabled = true;
  }

  async function startMicCapture() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setStatus('Microphone recording is not available in this browser. Drop a wav, mp3, or aiff file instead.');
      return;
    }
    try {
      await ensureAudio();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      state.micStream = stream;
      state.micChunks = [];
      const rec = new MediaRecorder(stream);
      state.micRecorder = rec;
      rec.ondataavailable = (ev) => { if (ev.data?.size) state.micChunks.push(ev.data); };
      rec.onstop = async () => {
        const blob = new Blob(state.micChunks, { type: rec.mimeType || 'audio/webm' });
        state.micChunks = [];
        if (blob.size > 0) {
          try {
            const audio = await ensureAudio();
            const file = new File([blob], 'Mic recording.webm', { type: blob.type });
            state.recording = await decodeRecording(file, audio);
            state.profileName = 'Mic recording';
            if (nameInput) nameInput.value = state.profileName;
            runAnalysis({ hear: true });
          } catch (err) {
            setStatus(err?.message || 'Could not decode the microphone recording.');
          }
        }
      };
      rec.start();
      if (micStartBtn) micStartBtn.disabled = true;
      if (micStopBtn) micStopBtn.disabled = false;
      setStatus(`Recording... tap or strike your object (stops after ${MAX_MIC_SECONDS} s).`);
      state.micTimer = setTimeout(stopMicCapture, MAX_MIC_SECONDS * 1000);
    } catch (error) {
      stopMicCapture();
      setStatus(error?.name === 'NotAllowedError' ? 'Microphone access was denied.' : 'Could not start microphone recording.');
    }
  }

  fileInput?.addEventListener('change', () => takeFile(fileInput.files?.[0]));
  drop?.addEventListener('dragover', (event) => { event.preventDefault(); drop.classList.add('is-over'); });
  drop?.addEventListener('dragleave', () => drop.classList.remove('is-over'));
  drop?.addEventListener('drop', (event) => {
    event.preventDefault();
    drop.classList.remove('is-over');
    takeFile(event.dataTransfer?.files?.[0]);
  });

  micStartBtn?.addEventListener('click', startMicCapture);
  micStopBtn?.addEventListener('click', stopMicCapture);

  thresholdInput?.addEventListener('input', () => {
    if (thresholdOut) thresholdOut.textContent = thresholdInput.value;
  });
  analyzeBtn?.addEventListener('click', () => runAnalysis({ hear: true }));
  rootDownBtn?.addEventListener('click', () => retargetRoot(state.rootHz / 2));
  rootUpBtn?.addEventListener('click', () => retargetRoot(state.rootHz * 2));
  fundamentalInput?.addEventListener('change', () => {
    const hz = parseRoot(fundamentalInput.value);
    if (hz) retargetRoot(hz);
  });

  hearOriginalBtn?.addEventListener('click', async () => {
    if (!state.recording) return;
    try {
      const audio = await ensureAudio();
      playRawAudio(audio, state.recording.samples, state.recording.sampleRate, playback);
    } catch (error) {
      setStatus(error?.message || 'Could not play the original recording.');
    }
  });
  hearModalBtn?.addEventListener('click', async () => {
    if (!state.partials.length) return;
    try {
      const audio = await ensureAudio();
      playModalStrike(audio, state.partials, state.rootHz, 0.8, playback);
    } catch (error) {
      setStatus(error?.message || 'Could not play the modal sound.');
    }
  });

  openBtn?.addEventListener('click', () => {
    if (!state.partials.length) return;
    stopSource(playback);
    openInDesigner?.(buildSoundPayload());
  });

  exportBtn?.addEventListener('click', async () => {
    if (!state.partials.length) return;
    const sound = buildSoundPayload();
    const exported = exportFromSound(sound);
    const allowed = await Promise.resolve(allowProfileExport(exported));
    if (!allowed) {
      showExportLimitMessage(exportHint || exportBtn, document);
      return;
    }
    hideExportLimitMessage(exportHint || exportBtn);
    downloadExport(exported);
    showExportInstructions(exportWhere, exported);
    setStatus(`Exported ${exported.filename}.`);
  });

  root.addEventListener('toolshown', () => paintCanvas());
  syncUi();

  return {
    playNote: async (midi, velocity = 0.8) => {
      if (!state.partials.length) return;
      try {
        const audio = await ensureAudio();
        const hz = 440 * 2 ** ((midi - 69) / 12);
        playModalStrike(audio, state.partials, hz, velocity, playback);
      } catch { /* ignore */ }
    },
    releaseHeld: () => {
      stopSource(playback);
      stopMicCapture();
    },
    currentName: () => nameInput?.value || state.profileName || 'From recording',
  };
}
