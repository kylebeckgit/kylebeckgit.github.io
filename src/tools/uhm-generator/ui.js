// Browser UI for the Hive 2 .uhm wavetable generator.
import {
  CONTROLS, DEFAULTS, MODES, FRAME_SIZE, normalizeParams, randomize, renderFrames,
  generateScript, fileName, harmonics, modeName,
} from './engine.js';
import { allowProfileExport, showExportLimitMessage, hideExportLimitMessage } from '../modal-preview/export-limit.js';
import { pageUhmExportLimit, scriptLocked, lockedPreview, UHM_LIMIT_TEXT } from './export-gate.js';

const KEY_SEMITONES = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7,
  KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16,
};
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const BLACK = new Set([1, 3, 6, 8, 10]);
const midiHz = (m) => 440 * 2 ** ((m - 69) / 12);
const midiName = (m) => `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;

const MODE_NOTES = {
  'harmonic-morph': 'Starts as a sine and adds harmonics across the table. Brightness sets how fast they roll off.',
  'fm-bell': 'Two-operator FM. Fold/FM amount sets the index, brightness sets the modulator ratio.',
  'formant-sweep': 'A windowed sine whose formant rises across the table. Fold/FM amount narrows the window.',
  'wavefold-pwm': 'A pulse that narrows across the table, folded and blended with a saw. Brightness favors the folded pulse.',
  'additive-organ': 'Drawbar harmonics whose levels move across the table.',
  'evolving-pad': 'Harmonics that fade in and out at different rates across the table, set by the seed.',
};

function isTyping(t) {
  if (!t || !t.tagName) return false;
  const tag = t.tagName.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') return !['range', 'button', 'checkbox', 'radio'].includes(String(t.type).toLowerCase());
  return Boolean(t.isContentEditable);
}

export function mount(root) {
  if (!root) return;
  const $ = (s) => root.querySelector(s);
  let params = normalizeParams(DEFAULTS);
  let frames = [];
  let position = 0; // 0..1 morph position
  let octave = 0;
  let volume = 0.7;

  const status = $('[data-status]');
  const say = (t) => { status.textContent = t; };

  // ---------- controls ----------
  function syncControls() {
    for (const c of CONTROLS) {
      const input = root.querySelector(`[data-ctl="${c.id}"]`);
      input.value = String(params[c.id]);
      root.querySelector(`[data-out="${c.id}"]`).textContent = c.step === 1 ? String(params[c.id]) : params[c.id].toFixed(2);
    }
    for (const b of root.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === params.mode));
    $('[data-seed]').textContent = String(params.seed);
    $('[data-mode-note]').textContent = MODE_NOTES[params.mode] || '';
  }

  for (const input of root.querySelectorAll('[data-ctl]')) {
    input.addEventListener('input', () => {
      params = normalizeParams({ ...params, [input.dataset.ctl]: Number(input.value) });
      update();
    });
  }
  for (const b of root.querySelectorAll('[data-mode]')) {
    b.addEventListener('click', () => {
      params = normalizeParams({ ...params, mode: b.dataset.mode });
      update();
    });
  }
  $('[data-random]').addEventListener('click', () => {
    const seed = (Math.floor(Math.random() * 2147483646) + 1);
    params = randomize(params, seed);
    update();
    say(`Randomized, seed ${params.seed}`);
  });
  $('[data-reset]').addEventListener('click', () => {
    params = normalizeParams({ ...DEFAULTS, mode: params.mode });
    position = 0;
    $('[data-position]').value = '0';
    update();
    say('Reset');
  });
  $('[data-position]').addEventListener('input', (e) => {
    position = Number(e.target.value) / 100;
    draw();
    updateVoices();
  });

  // ---------- drawing ----------
  const c2 = $('[data-view-2d]');
  const c3 = $('[data-view-3d]');
  function css(name) { return getComputedStyle(root).getPropertyValue(name).trim(); }
  function fit(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth || 480;
    const h = canvas.clientHeight || 220;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }
  function frameAt(pos) {
    const n = frames.length;
    const x = pos * (n - 1);
    const i = Math.floor(x);
    const t = x - i;
    const a = frames[i];
    const b = frames[Math.min(n - 1, i + 1)];
    const out = new Float64Array(FRAME_SIZE);
    for (let k = 0; k < FRAME_SIZE; k++) out[k] = a[k] * (1 - t) + b[k] * t;
    return { data: out, index: x };
  }
  function draw2d() {
    const { ctx, w, h } = fit(c2);
    const line = css('--line') || '#d8d0c1';
    const fg = css('--fg') || '#1a1916';
    const accent = css('--accent') || '#d4421c';
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2 + 0.5); ctx.lineTo(w, h / 2 + 0.5);
    ctx.moveTo(w / 2 + 0.5, 0); ctx.lineTo(w / 2 + 0.5, h);
    ctx.stroke();
    const { data, index } = frameAt(position);
    const pad = 10;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let i = 0; i <= FRAME_SIZE; i++) {
      const x = (i / FRAME_SIZE) * w;
      const y = h / 2 - data[i % FRAME_SIZE] * (h / 2 - pad);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    const whole = Math.abs(index - Math.round(index)) < 1e-6;
    $('[data-frame-out]').textContent = whole ? String(Math.round(index) + 1) : `${Math.floor(index) + 1} to ${Math.floor(index) + 2}`;
    $('[data-pos-out]').textContent = `${Math.round(position * 100)}%`;
    void fg;
  }
  function draw3d() {
    const { ctx, w, h } = fit(c3);
    const line = css('--line') || '#d8d0c1';
    const muted = css('--muted') || '#6a655c';
    const accent = css('--accent') || '#d4421c';
    const card = css('--card') || '#fbf8f2';
    ctx.clearRect(0, 0, w, h);
    const n = frames.length;
    const shown = Math.min(n, 64);
    const depthX = w * 0.22;
    const depthY = h * 0.55;
    const left = 8;
    const width = w - depthX - 16;
    const amp = h * 0.16;
    const baseY = h - amp - 10;
    const cur = position * (n - 1);
    for (let s = shown - 1; s >= 0; s--) {
      const f = shown === 1 ? 0 : Math.round((s * (n - 1)) / (shown - 1));
      const d = n > 1 ? f / (n - 1) : 0;
      const ox = left + d * depthX;
      const oy = baseY - d * depthY;
      const data = frames[f];
      ctx.beginPath();
      for (let i = 0; i <= 256; i++) {
        const k = Math.min(FRAME_SIZE - 1, Math.round((i / 256) * (FRAME_SIZE - 1)));
        const x = ox + (i / 256) * width;
        const y = oy - data[k] * amp;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      // Hide lines behind: paint the background under each trace.
      ctx.lineTo(ox + width, oy + amp + 2);
      ctx.lineTo(ox, oy + amp + 2);
      ctx.closePath();
      ctx.fillStyle = card;
      ctx.fill();
      const near = Math.abs(f - cur) <= (n - 1) / Math.max(1, shown - 1) / 2 + 1e-9;
      ctx.strokeStyle = near ? accent : muted;
      ctx.lineWidth = near ? 1.8 : 1;
      ctx.globalAlpha = near ? 1 : 0.75;
      ctx.beginPath();
      for (let i = 0; i <= 256; i++) {
        const k = Math.min(FRAME_SIZE - 1, Math.round((i / 256) * (FRAME_SIZE - 1)));
        const x = ox + (i / 256) * width;
        const y = oy - data[k] * amp;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    void line;
  }
  function draw() { if (frames.length) { draw2d(); draw3d(); } }
  window.addEventListener('resize', draw);

  // ---------- script and export limit ----------
  const scriptBox = $('[data-script]');
  const downloadBtn = $('[data-download]');
  const exportLimit = pageUhmExportLimit(); // starts the members check at page load
  let currentScript = '';

  function renderScript() {
    const locked = scriptLocked(exportLimit);
    scriptBox.value = locked ? lockedPreview(currentScript) : currentScript;
    scriptBox.classList.toggle('locked', locked);
    if (locked) showUhmLimit();
    else hideExportLimitMessage(downloadBtn);
  }
  function showUhmLimit() {
    const note = showExportLimitMessage(downloadBtn);
    if (note) {
      const span = note.querySelector('span');
      if (span) span.textContent = UHM_LIMIT_TEXT + ' ';
    }
  }
  // Runs fn only if this export is within the free allowance or the visitor is a member.
  async function gatedExport(fn) {
    const record = { filename: fileName(params), csv: currentScript };
    const allowed = allowProfileExport(record, exportLimit);
    if (allowed !== true && !(await allowed)) {
      renderScript();
      showUhmLimit();
      say(UHM_LIMIT_TEXT);
      return;
    }
    hideExportLimitMessage(downloadBtn);
    fn();
    renderScript();
  }
  exportLimit.ready.then(() => renderScript());

  downloadBtn.addEventListener('click', () => gatedExport(() => {
    const blob = new Blob([currentScript], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName(params);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    say(`Downloaded ${a.download}`);
  }));
  $('[data-copy]').addEventListener('click', () => gatedExport(async () => {
    try { await navigator.clipboard.writeText(currentScript); say('Script copied'); }
    catch { scriptBox.select(); say('Select and copy the script'); }
  }));
  // Copying the script text by hand counts as an export too.
  scriptBox.addEventListener('copy', (e) => {
    if (scriptLocked(exportLimit)) { e.preventDefault(); showUhmLimit(); return; }
    const record = { filename: fileName(params), csv: currentScript };
    const allowed = allowProfileExport(record, exportLimit);
    if (allowed !== true) {
      // The session check is still pending: let this copy through only if it settles as allowed.
      e.preventDefault();
      Promise.resolve(allowed).then(async (ok) => {
        if (ok) { try { await navigator.clipboard.writeText(currentScript); say('Script copied'); } catch { /* ignore */ } renderScript(); }
        else { renderScript(); showUhmLimit(); }
      });
    }
  });

  // ---------- audio ----------
  let ctx = null;
  let master = null;
  let waves = [];
  const voices = new Map(); // key -> { oscA, oscB, gain, midi }

  function ensureAudio() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { say('This browser cannot play audio'); return; }
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = volume * 0.5;
    master.connect(ctx.destination);
    buildWaves();
  }
  function buildWaves() {
    if (!ctx) return;
    waves = frames.map((fr) => {
      const { real, imag } = harmonics(fr, 128);
      return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
    });
    updateVoices();
  }
  function wavePair() {
    const n = waves.length;
    const x = position * (n - 1);
    const i = Math.floor(x);
    return { a: waves[i], b: waves[Math.min(n - 1, i + 1)], t: x - i };
  }
  function updateVoices() {
    if (!ctx || !waves.length) return;
    const { a, b, t } = wavePair();
    for (const v of voices.values()) {
      v.oscA.setPeriodicWave(a);
      v.oscB.setPeriodicWave(b);
      v.mixA.gain.setTargetAtTime(Math.cos((t * Math.PI) / 2), ctx.currentTime, 0.01);
      v.mixB.gain.setTargetAtTime(Math.sin((t * Math.PI) / 2), ctx.currentTime, 0.01);
    }
  }
  function noteOn(key, midi) {
    ensureAudio();
    if (!ctx || voices.has(key)) return;
    const { a, b, t } = wavePair();
    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    oscA.setPeriodicWave(a);
    oscB.setPeriodicWave(b);
    oscA.frequency.value = midiHz(midi);
    oscB.frequency.value = midiHz(midi);
    const mixA = ctx.createGain();
    const mixB = ctx.createGain();
    mixA.gain.value = Math.cos((t * Math.PI) / 2);
    mixB.gain.value = Math.sin((t * Math.PI) / 2);
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.008);
    oscA.connect(mixA).connect(gain);
    oscB.connect(mixB).connect(gain);
    gain.connect(master);
    oscA.start();
    oscB.start();
    voices.set(key, { oscA, oscB, mixA, mixB, gain, midi });
    markKey(midi, true);
  }
  function noteOff(key) {
    const v = voices.get(key);
    if (!v) return;
    voices.delete(key);
    const now = ctx.currentTime;
    v.gain.gain.cancelScheduledValues(now);
    v.gain.gain.setTargetAtTime(0, now, 0.03);
    v.oscA.stop(now + 0.3);
    v.oscB.stop(now + 0.3);
    const release = () => {
      try { v.oscA.disconnect(); } catch { /* already gone */ }
      try { v.oscB.disconnect(); } catch { /* already gone */ }
      try { v.mixA.disconnect(); } catch { /* already gone */ }
      try { v.mixB.disconnect(); } catch { /* already gone */ }
      try { v.gain.disconnect(); } catch { /* already gone */ }
    };
    v.oscA.addEventListener('ended', release, { once: true });
    const stillHeld = [...voices.values()].some((other) => other.midi === v.midi);
    markKey(v.midi, stillHeld);
  }
  function stopAll() { for (const k of [...voices.keys()]) noteOff(k); }
  $('[data-stop]').addEventListener('click', stopAll);
  $('[data-volume]').addEventListener('input', (e) => {
    volume = Number(e.target.value) / 100;
    $('[data-vol-out]').textContent = `${e.target.value}%`;
    if (master) master.gain.setTargetAtTime(volume * 0.5, ctx.currentTime, 0.01);
  });

  // ---------- piano strip ----------
  const keysBox = $('[data-keys]');
  function buildKeys() {
    const low = 48 + octave * 12;
    const count = 25;
    keysBox.innerHTML = '';
    let whites = 0;
    for (let i = 0; i < count; i++) if (!BLACK.has((low + i) % 12)) whites++;
    const ww = 100 / whites;
    let wi = 0;
    for (let i = 0; i < count; i++) {
      const midi = low + i;
      const black = BLACK.has(midi % 12);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = black ? 'uhm-key black' : 'uhm-key white';
      b.dataset.midi = String(midi);
      b.setAttribute('aria-label', midiName(midi));
      if (black) {
        b.style.left = `${wi * ww - ww * 0.3}%`;
        b.style.width = `${ww * 0.6}%`;
      } else {
        b.style.left = `${wi * ww}%`;
        b.style.width = `${ww}%`;
        wi++;
        if (midi % 12 === 0) b.textContent = midiName(midi);
      }
      keysBox.appendChild(b);
    }
    $('[data-oct-out]').textContent = `${midiName(low)} to ${midiName(low + count - 1)}`;
  }
  function markKey(midi, on) {
    const el = keysBox.querySelector(`[data-midi="${midi}"]`);
    if (el) el.classList.toggle('on', on);
  }
  let pointerMidi = null;
  keysBox.addEventListener('pointerdown', (e) => {
    const k = e.target.closest('[data-midi]');
    if (!k) return;
    e.preventDefault();
    pointerMidi = Number(k.dataset.midi);
    noteOn(`p${pointerMidi}`, pointerMidi);
  });
  keysBox.addEventListener('pointerover', (e) => {
    if (pointerMidi == null || e.buttons === 0) return;
    const k = e.target.closest('[data-midi]');
    if (!k) return;
    const m = Number(k.dataset.midi);
    if (m !== pointerMidi) { noteOff(`p${pointerMidi}`); pointerMidi = m; noteOn(`p${m}`, m); }
  });
  const endPointer = () => { if (pointerMidi != null) { noteOff(`p${pointerMidi}`); pointerMidi = null; } };
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', endPointer);

  function setOctave(d) {
    stopAll();
    octave = Math.max(-2, Math.min(2, octave + d));
    buildKeys();
  }
  for (const b of root.querySelectorAll('[data-oct]')) b.addEventListener('click', () => setOctave(Number(b.dataset.oct)));

  window.addEventListener('keydown', (e) => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
    if (e.code === 'KeyZ') { setOctave(-1); return; }
    if (e.code === 'KeyX') { setOctave(1); return; }
    if (Object.hasOwn(KEY_SEMITONES, e.code)) {
      e.preventDefault();
      noteOn(`k${e.code}`, 48 + octave * 12 + KEY_SEMITONES[e.code]);
    }
  });
  window.addEventListener('keyup', (e) => {
    if (Object.hasOwn(KEY_SEMITONES, e.code)) noteOff(`k${e.code}`);
  });
  window.addEventListener('blur', stopAll);

  // ---------- update ----------
  function update() {
    frames = renderFrames(params);
    syncControls();
    currentScript = generateScript(params);
    renderScript();
    draw();
    buildWaves();
  }

  buildKeys();
  update();
  void modeName;
}
