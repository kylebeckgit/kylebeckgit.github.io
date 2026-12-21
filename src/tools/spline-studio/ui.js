// Interactive UI for Zebra 3 Spline Studio:
//   Tab 1: MSEG & Curve Generator (Euclidean, Bouncing ball, Polyrhythm, Pump & ratchet, Audio envelope)
//   Tab 2: .uhm <-> Zebra 3 Oscillator Spline (SVG) two-way converter + 32-bit float WAV export

import { MSEG_DEFAULTS, MSEG_MODES, extractAudioEnvelope, generateMseg } from './mseg.js';
import { parseSvgToSegments, sampleSegments } from './svg.js';
import { UHM_SAMPLES, ZEBRA_SVG_EXAMPLE, encodeWav32Float, evaluateUhmScript, uhmFrameToZebraSvg, zebraSvgToUhm } from './uhm-bridge.js';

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

  // Bind MSEG mode buttons & inputs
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
  // TAB 2: .UHM <-> ZEBRA 3 SPLINE CONVERTER
  // =========================================================================
  const bridgeState = {
    dir: 'uhm-to-svg', // uhm-to-svg | svg-to-uhm
    uhmScript: UHM_SAMPLES[0].script,
    uhmEval: null,
    frameIdx: 0,
    maxAnchors: 16,
    smooth: 0,
    uhmOut: null,

    svgInputs: [ZEBRA_SVG_EXAMPLE],
    harmonics: 32,
    numFrames: 16,
    svgOut: null,

    oscNodes: [],
  };

  const bridgeCanvas = q('[data-bridge-canvas]');
  const bridgeStatus = q('[data-bridge-status]');
  const bridgeMatch = q('[data-bridge-match]');
  const uhmInputBox = q('[data-uhm-input]');
  const uhmFrameInput = q('[data-uhm-frame]');
  const uhmFrameOut = q('[data-uhm-frame-out]');
  const uhmSvgOutBox = q('[data-uhm-svg-out]');
  const svgInputBox = q('[data-svg-input]');
  const svgUhmOutBox = q('[data-svg-uhm-out]');
  const dirButtons = qa('[data-bridge-dir]');

  function syncBridgeDir() {
    dirButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.bridgeDir === bridgeState.dir)));
    const a = q('[data-bridge-pane="uhm-to-svg"]');
    const b = q('[data-bridge-pane="svg-to-uhm"]');
    if (a) a.hidden = bridgeState.dir !== 'uhm-to-svg';
    if (b) b.hidden = bridgeState.dir !== 'svg-to-uhm';
    if (bridgeState.dir === 'uhm-to-svg') runUhmToSvg();
    else runSvgToUhm();
  }
  dirButtons.forEach((b) => b.addEventListener('click', () => {
    stopOscAudition();
    bridgeState.dir = b.dataset.bridgeDir;
    syncBridgeDir();
  }));

  function runUhmToSvg() {
    try {
      const ev = evaluateUhmScript(bridgeState.uhmScript);
      bridgeState.uhmEval = ev;
      if (uhmFrameInput) {
        uhmFrameInput.max = String(Math.max(0, ev.numFrames - 1));
        if (bridgeState.frameIdx >= ev.numFrames) bridgeState.frameIdx = ev.numFrames - 1;
        uhmFrameInput.value = String(bridgeState.frameIdx);
      }
      if (uhmFrameOut) uhmFrameOut.textContent = `${bridgeState.frameIdx + 1} / ${ev.numFrames}`;
      const frame = ev.frames[bridgeState.frameIdx];
      bridgeState.uhmOut = uhmFrameToZebraSvg(frame, {
        maxAnchors: bridgeState.maxAnchors,
        smooth: bridgeState.smooth,
      });
      if (uhmSvgOutBox) uhmSvgOutBox.value = bridgeState.uhmOut.svg;
      if (bridgeMatch) {
        bridgeMatch.textContent = `Match ${bridgeState.uhmOut.match.toFixed(1)}% · ${bridgeState.uhmOut.anchorCount} anchors`;
      }
      if (bridgeStatus) bridgeStatus.textContent = '';
    } catch (err) {
      if (bridgeStatus) bridgeStatus.textContent = err?.message || 'Could not evaluate that .uhm script.';
    }
    drawBridgeCanvas();
  }

  function runSvgToUhm() {
    try {
      const res = zebraSvgToUhm(bridgeState.svgInputs, {
        harmonics: bridgeState.harmonics,
        numFrames: bridgeState.numFrames,
        name: 'Zebra 3 Spline',
      });
      bridgeState.svgOut = res;
      if (svgUhmOutBox) svgUhmOutBox.value = res.script;
      if (bridgeMatch) {
        bridgeMatch.textContent = `Match ${res.match.toFixed(1)}% · ${res.harmonicCount} harmonics${bridgeState.svgInputs.length > 1 ? ` · ${bridgeState.svgInputs.length} SVGs morphed` : ''}`;
      }
      if (bridgeStatus) bridgeStatus.textContent = '';
    } catch (err) {
      bridgeState.svgOut = null;
      if (bridgeStatus) bridgeStatus.textContent = err?.message || 'Could not parse that SVG.';
    }
    drawBridgeCanvas();
  }

  function drawBridgeCanvas() {
    if (!bridgeCanvas) return;
    const width = Math.max(320, Math.round(bridgeCanvas.clientWidth || 720));
    const height = Math.round(width * 0.42);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    bridgeCanvas.width = Math.round(width * dpr);
    bridgeCanvas.height = Math.round(height * dpr);
    const ctx = bridgeCanvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const style = getComputedStyle(app);
    const bg = style.getPropertyValue('--bg').trim() || '#f2ede3';
    const line = style.getPropertyValue('--line').trim() || '#d8d0c1';
    const fg = style.getPropertyValue('--fg').trim() || '#1a1916';
    const muted = style.getPropertyValue('--muted').trim() || '#6a655c';
    const accent = style.getPropertyValue('--accent').trim() || '#c13816';

    const pad = 18;
    const plotW = width - pad * 2;
    const plotH = height - pad * 2;

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // Zero line + quarters
    ctx.strokeStyle = line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, pad + plotH * 0.5);
    ctx.lineTo(pad + plotW, pad + plotH * 0.5);
    ctx.stroke();

    const drawWave = (samples, color, lw, dash = []) => {
      if (!samples?.length) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.setLineDash(dash);
      ctx.beginPath();
      const step = Math.max(1, Math.floor(samples.length / 512));
      for (let i = 0; i < samples.length; i += step) {
        const x = pad + (i / (samples.length - 1)) * plotW;
        const y = pad + (0.5 - 0.46 * samples[i]) * plotH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    };

    if (bridgeState.dir === 'uhm-to-svg' && bridgeState.uhmEval && bridgeState.uhmOut) {
      const orig = bridgeState.uhmEval.frames[bridgeState.frameIdx];
      drawWave(orig, muted, 1.5, [4, 3]);
      drawWave(bridgeState.uhmOut.resampled, accent, 2.25);
      // Draw fitted spline anchors
      ctx.fillStyle = fg;
      for (const s of bridgeState.uhmOut.segments) {
        const x = pad + (s.x0 / 400) * plotW;
        const y = pad + (0.5 - 0.46 * ((50 - s.y0) / 50)) * plotH;
        ctx.beginPath();
        ctx.arc(x, y, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (bridgeState.dir === 'svg-to-uhm' && bridgeState.svgOut) {
      drawWave(bridgeState.svgOut.originalWave, muted, 1.5, [4, 3]);
      drawWave(bridgeState.svgOut.renderedFrames[0], accent, 2.25);
    }
  }

  function stopOscAudition() {
    for (const node of bridgeState.oscNodes) {
      try { node.stop?.(); } catch { /* ignore */ }
      try { node.disconnect?.(); } catch { /* ignore */ }
    }
    bridgeState.oscNodes = [];
  }

  async function auditionWave(samples, freqHz = 130.81) {
    stopOscAudition();
    if (!samples?.length) return;
    try {
      const ctx = await getAudio();
      // Build PeriodicWave from FFT or play looped single-cycle buffer
      const buf = ctx.createBuffer(1, samples.length, ctx.sampleRate);
      buf.getChannelData(0).set(samples);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.playbackRate.value = (freqHz * samples.length) / ctx.sampleRate;
      const gain = ctx.createGain();
      const now = ctx.currentTime;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.28, now + 0.02);
      gain.gain.setValueAtTime(0.28, now + 1.1);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 1.5);
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + 1.55);
      bridgeState.oscNodes.push(src, gain);
    } catch (err) {
      if (bridgeStatus) bridgeStatus.textContent = err?.message || 'Could not play waveform.';
    }
  }

  // Bind UHM -> SVG controls
  if (uhmInputBox) {
    uhmInputBox.value = bridgeState.uhmScript;
    uhmInputBox.addEventListener('input', () => {
      bridgeState.uhmScript = uhmInputBox.value;
      runUhmToSvg();
    });
  }
  qa('[data-uhm-sample]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sample = UHM_SAMPLES.find((s) => s.id === btn.dataset.uhmSample);
      if (!sample) return;
      bridgeState.uhmScript = sample.script;
      bridgeState.frameIdx = Math.floor(16 / 2);
      if (uhmInputBox) uhmInputBox.value = sample.script;
      runUhmToSvg();
    });
  });
  q('[data-uhm-file]')?.addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    bridgeState.uhmScript = await f.text();
    bridgeState.frameIdx = 0;
    if (uhmInputBox) uhmInputBox.value = bridgeState.uhmScript;
    runUhmToSvg();
  });
  uhmFrameInput?.addEventListener('input', () => {
    bridgeState.frameIdx = Number(uhmFrameInput.value);
    runUhmToSvg();
  });
  q('[data-uhm-anchors]')?.addEventListener('input', (e) => {
    bridgeState.maxAnchors = Number(e.target.value);
    const out = q('[data-uhm-anchors-out]');
    if (out) out.textContent = String(bridgeState.maxAnchors);
    runUhmToSvg();
  });
  q('[data-uhm-smooth]')?.addEventListener('input', (e) => {
    bridgeState.smooth = Number(e.target.value);
    const out = q('[data-uhm-smooth-out]');
    if (out) out.textContent = bridgeState.smooth.toFixed(2);
    runUhmToSvg();
  });
  q('[data-uhm-copy-svg]')?.addEventListener('click', () => {
    if (!bridgeState.uhmOut) return;
    copyText(bridgeState.uhmOut.svg, bridgeStatus, 'Copied Zebra 3 Oscillator SVG. Right-click a Zebra 3 osc curve and choose Paste.');
  });
  q('[data-uhm-download-svg]')?.addEventListener('click', () => {
    if (!bridgeState.uhmOut) return;
    downloadText(`${slug(bridgeState.uhmEval?.info, 'uhm-spline')}-f${bridgeState.frameIdx + 1}.svg`, bridgeState.uhmOut.svg, 'image/svg+xml');
  });

  // Bind SVG -> UHM controls
  if (svgInputBox) {
    svgInputBox.value = ZEBRA_SVG_EXAMPLE;
    svgInputBox.addEventListener('input', () => {
      bridgeState.svgInputs = [svgInputBox.value];
      runSvgToUhm();
    });
  }
  q('[data-svg-example]')?.addEventListener('click', () => {
    bridgeState.svgInputs = [ZEBRA_SVG_EXAMPLE];
    if (svgInputBox) svgInputBox.value = ZEBRA_SVG_EXAMPLE;
    runSvgToUhm();
  });
  q('[data-svg-files]')?.addEventListener('change', async (e) => {
    const files = [...(e.target.files || [])];
    if (!files.length) return;
    const texts = await Promise.all(files.map((f) => f.text()));
    bridgeState.svgInputs = texts;
    if (svgInputBox) svgInputBox.value = texts[0];
    runSvgToUhm();
  });
  q('[data-svg-harmonics]')?.addEventListener('input', (e) => {
    bridgeState.harmonics = Number(e.target.value);
    const out = q('[data-svg-harmonics-out]');
    if (out) out.textContent = String(bridgeState.harmonics);
    runSvgToUhm();
  });
  q('[data-svg-frames]')?.addEventListener('change', (e) => {
    bridgeState.numFrames = Number(e.target.value);
    runSvgToUhm();
  });
  q('[data-svg-copy-uhm]')?.addEventListener('click', () => {
    if (!bridgeState.svgOut) return;
    copyText(bridgeState.svgOut.script, bridgeStatus, 'Copied Hive 2 .uhm script.');
  });
  q('[data-svg-download-uhm]')?.addEventListener('click', () => {
    if (!bridgeState.svgOut) return;
    downloadText('zebra3-spline.uhm', bridgeState.svgOut.script, 'text/plain;charset=utf-8');
  });
  q('[data-svg-download-wav]')?.addEventListener('click', () => {
    if (!bridgeState.svgOut?.renderedFrames?.length) return;
    const wav = encodeWav32Float(bridgeState.svgOut.renderedFrames, 48000);
    downloadBytes('zebra3-spline-wavetable.wav', wav, 'audio/wav');
    if (bridgeStatus) bridgeStatus.textContent = 'Downloaded 32-bit float 48 kHz WAV (Tonverk / Serum / Vital).';
  });

  // Shared A/B Audio Audition buttons on Bridge tab
  q('[data-bridge-hear-orig]')?.addEventListener('click', () => {
    if (bridgeState.dir === 'uhm-to-svg') auditionWave(bridgeState.uhmEval?.frames?.[bridgeState.frameIdx]);
    else auditionWave(bridgeState.svgOut?.originalWave);
  });
  q('[data-bridge-hear-conv]')?.addEventListener('click', () => {
    if (bridgeState.dir === 'uhm-to-svg') auditionWave(bridgeState.uhmOut?.resampled);
    else auditionWave(bridgeState.svgOut?.renderedFrames?.[0]);
  });
  q('[data-bridge-stop]')?.addEventListener('click', stopOscAudition);

  // Boot initial state
  syncModeVisibility();
  recomputeMseg();
  runUhmToSvg();
  window.addEventListener('resize', () => {
    if (!panels.mseg?.hidden) drawMsegCanvas();
    else drawBridgeCanvas();
  });
}
