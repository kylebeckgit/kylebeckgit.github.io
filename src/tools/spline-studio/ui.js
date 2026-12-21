// Interactive UI for Zebra 3 Spline Studio:
//   Tab 1: MSEG & Curve Generator (Euclidean, Bouncing ball, Polyrhythm, Pump & ratchet, Audio envelope)
//   Tab 2: .uhm <-> Zebra 3 Oscillator Spline (SVG) two-way converter + 32-bit float WAV export

import { MSEG_DEFAULTS, MSEG_MODES, MSEG_STARTERS, extractAudioEnvelope, generateMseg } from './mseg.js';
import { parseZebraCurve, sampleSegments } from './svg.js';
import {
  FRAME_SIZE, UHM_SAMPLES, ZEBRA_WAV_DEMOS, buildDemoZebraWavFrames,
  encodeBitwigWt, encodeWav32Float, evaluateUhmScript, extractKeyframesForZebra,
  fft, framesToUhm, parseWavToFrames, parseWtToFrames, processWavetableFrames,
  resampleFrameCount, uhmFrameToZebraSvg,
} from './uhm-bridge.js';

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

  // --- Top-level Tabs ---
  const tabs = qa('[data-spline-tab]');
  const panels = {
    mseg: q('#panel-mseg'),
    bridge: q('#panel-bridge'),
  };
  function showTab(name) {
    stopMsegAudition();
    stopOscAudition();
    for (const tab of tabs) {
      tab.setAttribute('aria-selected', String(tab.dataset.splineTab === name));
    }
    for (const [key, el] of Object.entries(panels)) {
      if (el) el.hidden = key !== name;
    }
    if (name === 'mseg') drawMsegCanvas();
    else drawBridgeCanvas();
  }
  tabs.forEach((tab) => tab.addEventListener('click', () => showTab(tab.dataset.splineTab)));

  // =========================================================================
  // TAB 1: MSEG & CURVE GENERATOR
  // =========================================================================
  const msegState = {
    ...MSEG_DEFAULTS,
    bpm: 118,
    target: 'both', // both | filter | amp | pitch
    showHandles: true,
    maxAnchors: 24,
    smooth: 0.25,
    audioSamples: null,
    audioRate: 44100,
    result: null,
    sampled: null,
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

  function syncModeVisibility() {
    const mode = msegState.mode;
    qa('[data-only-mode]').forEach((el) => {
      const allowed = el.dataset.onlyMode.split(',').map((s) => s.trim());
      el.hidden = !allowed.includes(mode);
    });
    const info = MSEG_MODES.find((m) => m.id === mode);
    if (msegModeNote && info) msegModeNote.textContent = info.note;
    msegModeButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.msegMode === mode)));
  }

  function recomputeMseg() {
    if (msegState.mode === 'envelope') {
      if (msegState.audioSamples) {
        msegState.result = extractAudioEnvelope(msegState.audioSamples, msegState.audioRate, {
          beats: msegState.beats,
          maxAnchors: msegState.maxAnchors,
          smooth: msegState.smooth,
        });
      } else {
        // Fallback placeholder curve until audio is dropped
        msegState.result = generateMseg({ ...msegState, mode: 'euclidean' });
        msegState.result.summary = 'Drop an audio file or record mic to extract an envelope';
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
    drawMsegCanvas();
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
      ctx.font = '11px sans-serif';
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

      // Anchor dots (and optional control handles when <= 24 segments)
      for (let i = 0; i < segs.length; i += 1) {
        const s = segs[i];
        const [x0, y0] = toPx(s.x0, s.y0);
        const [x1, y1] = toPx(s.x1, s.y1);
        if (msegState.showHandles && segs.length <= 28) {
          const [c1x, c1y] = toPx(s.cx1, s.cy1);
          const [c2x, c2y] = toPx(s.cx2, s.cy2);
          ctx.strokeStyle = muted;
          ctx.globalAlpha = 0.45;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x0, y0); ctx.lineTo(c1x, c1y);
          ctx.moveTo(x1, y1); ctx.lineTo(c2x, c2y);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.arc(x0, y0, 3, 0, Math.PI * 2);
        ctx.fill();
        if (i === segs.length - 1) {
          ctx.beginPath();
          ctx.arc(x1, y1, 3, 0, Math.PI * 2);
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
    } else if (msegState.mode === 'ratchet') {
      msegState.ratchetStyle = ['pump', 'trill', 'riser', 'stutter'][Math.floor(Math.random() * 4)];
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

  msegPlayBtn?.addEventListener('click', startMsegAudition);
  msegStopBtn?.addEventListener('click', stopMsegAudition);

  // Audio envelope file & mic input
  async function loadEnvelopeAudio(file) {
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
      msegState.audioSamples = mono;
      msegState.audioRate = buf.sampleRate;
      if (msegStatus) msegStatus.textContent = `Extracted envelope from ${file.name} (${(buf.duration).toFixed(2)} s).`;
      recomputeMseg();
    } catch (err) {
      if (msegStatus) msegStatus.textContent = err?.message || 'Could not decode that audio file.';
    }
  }
  const envFile = q('[data-mseg-file]');
  envFile?.addEventListener('change', () => loadEnvelopeAudio(envFile.files?.[0]));
  const envDrop = q('[data-mseg-drop]');
  envDrop?.addEventListener('dragover', (e) => { e.preventDefault(); envDrop.classList.add('is-over'); });
  envDrop?.addEventListener('dragleave', () => envDrop.classList.remove('is-over'));
  envDrop?.addEventListener('drop', (e) => {
    e.preventDefault();
    envDrop.classList.remove('is-over');
    loadEnvelopeAudio(e.dataTransfer?.files?.[0]);
  });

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
        if (blob.size) loadEnvelopeAudio(new File([blob], 'mic-envelope.webm', { type: blob.type }));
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

  // =========================================================================
  // TAB 2: UNIFIED WAVETABLE BRIDGE (TONVERK / BITWIG / HIVE 2 / ZEBRA 3)
  // =========================================================================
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
  };

  const wtCanvas = q('[data-wt-canvas]');
  const wtDrop = q('[data-wt-drop]');
  const wtSourceBadge = q('[data-wt-source-badge]');
  const wtStatus = q('[data-wt-status]');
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

  function renderZebraKeyStrip() {
    if (!wtKeyStrip) return;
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
        ? `✓ Copied #${kf.keyIndex + 1}`
        : `Copy #${kf.keyIndex + 1}`;
      btn.addEventListener('click', async () => {
        const text = wtState.zebraFormat === 'svg' ? kf.svg : kf.uhe;
        const ok = await copyText(
          text,
          wtStatus,
          `Copied Zebra 3 Curve ${kf.keyIndex + 1} (${kf.positionPct}%). Right-click Zebra 3’s OSC curve and choose Paste.`,
        );
        if (ok) {
          wtState.copiedKeys.add(kf.keyIndex);
          setActiveFrame(kf.frameIndex);
          renderZebraKeyStrip();
        }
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
    if (wtState.zebraKeyframeCount === 1 && !fromSweep) {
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

    // Build Hive 2 .uhm conversion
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

    // Extract Zebra 3 OSC keyframes
    wtState.copiedKeys.clear();
    if (wtState.zebraKeyframeCount === 1) {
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

    // Perspective waterfall geometry (back frames sit slightly higher & narrower)
    const padX = 24;
    const backLift = total > 1 ? Math.min(72, height * 0.25) : 0;
    const backInset = total > 1 ? Math.min(44, width * 0.06) : 0;
    const waveAmp = (height - backLift - 44) * 0.44;
    const baseCenterY = height - 24 - waveAmp;

    const plotSlice = (samples, depthT, strokeStyle, lineWidth, alpha, fillBg = false) => {
      // depthT = 0 is back (frame N-1), depthT = 1 is front (frame 0) — or map depth smoothly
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

    // Draw stacked waterfall ribbon from back (frame N-1) to front (frame 0)
    const sliceCount = total === 1 ? 1 : Math.min(18, total);
    const activeDepth = total > 1 ? 1 - active / (total - 1) : 1;

    // Subtle baseline guide for active slice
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
        const depthT = 1 - fIdx / (total - 1); // 0 = back (end), 1 = front (start)
        const isNear = Math.abs(fIdx - active) <= Math.ceil(total / sliceCount / 2);
        plotSlice(frames[fIdx], depthT, muted, isNear ? 1.2 : 0.95, 0.2 + 0.25 * depthT, true);
      }
    }

    // Highlight active frame clearly on top
    plotSlice(frames[active], activeDepth, accent, 2.5, 1, false);

    // Subtle position label in corner
    ctx.fillStyle = fg;
    ctx.globalAlpha = 0.65;
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`Frame ${active + 1} / ${total}`, width - 14, 18);
    ctx.globalAlpha = 1;
  }

  // Auto-detect text input (Zebra 3 Copy / CopySVG or Hive 2 .uhm script)
  function loadTextInput(rawText, label = 'Pasted input') {
    const text = String(rawText || '').trim();
    if (!text) {
      if (wtStatus) wtStatus.textContent = 'Nothing to load — paste a Zebra 3 curve or Hive 2 .uhm script.';
      return false;
    }
    // Try Zebra 3 native Bezier or SVG first
    if (/u-he Bezier Curve|<svg|<path|\bPX\s+XY\s*=/i.test(text)) {
      const { segments } = parseZebraCurve(text);
      if (segments.length) {
        const wave = sampleSegments(segments, FRAME_SIZE, { mode: 'osc' });
        wtState.rawFrames = [wave];
        wtState.sourceName = label;
        wtState.sourceKind = 'Zebra 3 spline';
        recomputeWavetable();
        if (wtStatus) wtStatus.textContent = `Loaded Zebra 3 spline (${segments.length} Bézier segments).`;
        return true;
      }
    }
    // Otherwise try Hive 2 .uhm script
    if (/\b(Wave|Spectrum|Phase|NumFrames)\b/i.test(text)) {
      const ev = evaluateUhmScript(text);
      if (ev.frames.length) {
        wtState.rawFrames = ev.frames;
        wtState.sourceName = ev.info || label;
        wtState.sourceKind = 'Hive 2 .uhm';
        recomputeWavetable();
        if (wtStatus) wtStatus.textContent = `Loaded .uhm wavetable "${wtState.sourceName}" (${ev.frames.length} frames).`;
        return true;
      }
    }
    if (wtStatus) wtStatus.textContent = 'Could not recognize that text as a Zebra 3 curve or Hive 2 .uhm script.';
    return false;
  }

  async function loadWavetableFile(file) {
    if (!file) return;
    stopOscAudition();
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'Wavetable';
    try {
      if (/\.wt$/i.test(file.name)) {
        const parsed = parseWtToFrames(await file.arrayBuffer());
        wtState.rawFrames = parsed.frames;
        wtState.sourceName = baseName;
        wtState.sourceKind = 'Bitwig .wt';
        recomputeWavetable();
        if (wtStatus) wtStatus.textContent = `Loaded Bitwig .wt "${file.name}" (${parsed.numFrames} frames × ${parsed.frameSize} samples).`;
        return;
      }
      if (/\.wav$/i.test(file.name)) {
        const hintMatch = file.name.match(/_wt(\d+)/i);
        const hintSize = hintMatch ? Number(hintMatch[1]) : FRAME_SIZE;
        const parsed = parseWavToFrames(await file.arrayBuffer(), { frameSize: hintSize });
        wtState.rawFrames = parsed.frames;
        wtState.sourceName = baseName;
        wtState.sourceKind = 'WAV wavetable';
        recomputeWavetable();
        if (wtStatus) wtStatus.textContent = `Loaded "${file.name}" (${parsed.numFrames} frames × ${parsed.frameSize} samples, ${parsed.sampleRate} Hz).`;
        return;
      }
      const text = await file.text();
      if (wtPasteBox) wtPasteBox.value = text;
      loadTextInput(text, baseName);
    } catch (err) {
      if (wtStatus) wtStatus.textContent = err?.message || `Could not read "${file.name}".`;
    }
  }

  // File picker & drag-and-drop
  q('[data-wt-file]')?.addEventListener('change', (e) => {
    loadWavetableFile(e.target.files?.[0]);
    e.target.value = '';
  });
  wtDrop?.addEventListener('dragover', (e) => { e.preventDefault(); wtDrop.classList.add('is-over'); });
  wtDrop?.addEventListener('dragleave', () => wtDrop.classList.remove('is-over'));
  wtDrop?.addEventListener('drop', (e) => {
    e.preventDefault();
    wtDrop.classList.remove('is-over');
    loadWavetableFile(e.dataTransfer?.files?.[0]);
  });

  // Paste from clipboard button (falls back to opening drawer if browser blocks clipboard read)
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

  // Demo pills
  qa('[data-wt-demo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const spec = btn.dataset.wtDemo || '';
      if (spec.startsWith('zebra:')) {
        const id = spec.slice(6);
        const demo = ZEBRA_WAV_DEMOS.find((d) => d.id === id);
        if (!demo) return;
        wtState.rawFrames = buildDemoZebraWavFrames(demo.id);
        wtState.sourceName = demo.label.replace(/^Demo:\s*/, '').replace(/\s*\(101f\)$/, '');
        wtState.sourceKind = 'Zebra 3 demo';
        recomputeWavetable();
        auditionMorphSweep(wtState.frames);
      } else if (spec.startsWith('uhm:')) {
        const id = spec.slice(4);
        const sample = UHM_SAMPLES.find((s) => s.id === id);
        if (!sample) return;
        const ev = evaluateUhmScript(sample.script);
        wtState.rawFrames = ev.frames;
        wtState.sourceName = ev.info || sample.label;
        wtState.sourceKind = 'Hive 2 demo';
        if (wtPasteBox) wtPasteBox.value = sample.script;
        recomputeWavetable();
        auditionMorphSweep(wtState.frames);
      }
    });
  });

  // Canvas drag-to-scrub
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

  // Scrubber & transport
  wtFrameInput?.addEventListener('input', () => setActiveFrame(Number(wtFrameInput.value)));
  q('[data-wt-play-sweep]')?.addEventListener('click', () => auditionMorphSweep(wtState.frames));
  wtScrubBtn?.addEventListener('click', toggleScrubAudio);
  wtStopBtn?.addEventListener('click', stopOscAudition);

  // Prep toggles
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

  // Export actions
  q('[data-wt-dl-tonverk]')?.addEventListener('click', () => {
    if (!wtState.frames.length) return;
    const tonverkFrames = resampleFrameCount(wtState.frames, 64);
    const wav = encodeWav32Float(tonverkFrames, 48000);
    downloadBytes(`${slug(wtState.sourceName, 'wavetable')}-tonverk-64f.wav`, wav, 'audio/wav');
    if (wtStatus) wtStatus.textContent = 'Downloaded 64-frame, 48 kHz mono 32-bit float .wav for Elektron Tonverk.';
  });
  q('[data-wt-dl-bitwig]')?.addEventListener('click', () => {
    if (!wtState.frames.length) return;
    const bwFrames = wtState.frames.length > 512 ? resampleFrameCount(wtState.frames, 256) : wtState.frames;
    const wt = encodeBitwigWt(bwFrames);
    downloadBytes(`${slug(wtState.sourceName, 'wavetable')}-${bwFrames.length}f.wt`, wt, 'application/octet-stream');
    if (wtStatus) wtStatus.textContent = `Downloaded native Bitwig .wt (${bwFrames.length} frames × 2048, float32). Right-click Wavetables in Polymer → Import Wavetables.`;
  });
  q('[data-wt-dl-uhm]')?.addEventListener('click', () => {
    if (!wtState.uhmOut) return;
    downloadText(`${slug(wtState.sourceName, 'wavetable')}.uhm`, wtState.uhmOut.script, 'text/plain;charset=utf-8');
    if (wtStatus) wtStatus.textContent = 'Downloaded Hive 2 .uhm script.';
  });
  q('[data-wt-copy-uhm]')?.addEventListener('click', () => {
    if (!wtState.uhmOut) return;
    copyText(wtState.uhmOut.script, wtStatus, 'Copied Hive 2 .uhm script.');
  });

  // Zebra 3 OSC keyframes & fine-tune controls
  q('[data-wt-zebra-kfs]')?.addEventListener('change', (e) => {
    wtState.zebraKeyframeCount = Number(e.target.value);
    recomputeWavetable({ preserveIdx: true });
  });
  q('[data-wt-copy-active-zebra]')?.addEventListener('click', () => {
    const frame = wtState.frames[wtState.frameIdx];
    if (!frame) return;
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

  // Boot initial state
  syncModeVisibility();
  recomputeMseg();
  recomputeWavetable();
  window.addEventListener('resize', () => {
    if (!panels.mseg?.hidden) drawMsegCanvas();
    else drawBridgeCanvas();
  });
}
