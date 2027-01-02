// Browser UI for the Hive 2 .uhm wavetable generator.
import {
  CONTROLS, DEFAULTS, FRAME_SIZE, normalizeParams, randomize, renderFrames,
  generateScript, fileName, harmonics, modeName,
} from './engine.js';
import { renderScript, validateAndRender } from './validate.js';
import { LLM_EXAMPLES } from './samples.js';
import {
  createHistory, createAB, switchAB, copyAB,
  encodeParamsToQuery, decodeParamsFromSearch, scriptFileName,
  readUhmPresets, saveUhmPreset, deleteUhmPreset,
} from './panel-state.js';
import { allowProfileExport, showExportLimitMessage, hideExportLimitMessage } from '../modal-preview/export-limit.js';
import { fileShareSupported, gateShareClick, isShareAbort, makeExportFile, shareExportFile } from '../wavetable-shared/share-export.js';
import { pageUhmExportLimit, scriptLocked, lockedPreview, UHM_LIMIT_TEXT } from './export-gate.js';
import { mountAudioSourcePanel } from '../audio-source/panel.js';
import { extractWavetableFromAudio, renderWavetableReferenceClip } from '../audio-source/resynth.js';
import {
  HARMONIC_SCALES, IMAGE_STARTER_PATTERNS, MODIFIER_CONTROLS, MODIFIER_DEFAULTS,
  PAINTER_HARMONICS, appendModifiersToScript, applyHarmonicScale, applyModifiersFast,
  buildHybridMorphScript, buildKeyframeTableScript, buildVariationPackZip,
  encodeWavForTarget, generateStarterImageLuma, harmonicMacro, imageLumaToKeyframes,
  keyframeToWaveform, makeKeyframe, normalizeModifiers, renderKeyframeTableFast,
  waveformToKeyframe,
} from './sculpt.js';
import { encodeBitwigWt, framesToUhm } from '../spline-studio/uhm-bridge.js';
import { loadHandoffWavetable, saveHandoffWavetable } from '../wavetable-shared/handoff.js';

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
  'formant-sweep': 'Integer harmonics weighted by a Gaussian formant that rises across the table. Fold/FM amount narrows the formant.',
  'wavefold-pwm': 'A centered pulse that narrows across the table, folded and blended with a triangle. Brightness favors the folded pulse.',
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

  const initialParams = decodeParamsFromSearch(window.location.search) || normalizeParams(DEFAULTS);
  let params = initialParams;
  let mods = normalizeModifiers(MODIFIER_DEFAULTS);
  let custom = null; // null in built-in mode, or { title, summary, prompt, techniques, script }
  let baseFrames = [];
  let baseScript = '';
  let frames = [];
  let position = 0; // 0..1 morph position
  let octave = 0;
  let volume = 0.7;
  let voicePatch = 'dry'; // dry | pluck | pad
  let voiceUnison = false;

  const status = $('[data-status]');
  const say = (text, { memberLink = false } = {}) => {
    if (!status) return;
    if (!memberLink) { status.textContent = text; return; }
    const link = document.createElement('a');
    const back = typeof location !== 'undefined' ? `${location.pathname}${location.search || ''}` : '';
    link.href = /^\/(?!\/)/.test(back) ? `/members/?return=${encodeURIComponent(back)}` : '/members/';
    link.textContent = 'Members page';
    status.replaceChildren(document.createTextNode(`${text} `), link);
  };

  function snapshot() {
    if (custom) return { kind: 'script', ...custom, params: { ...params }, mods: { ...mods } };
    return { kind: 'builtin', params: { ...params }, mods: { ...mods } };
  }

  const history = createHistory(snapshot());
  let ab = createAB();

  function syncHistoryUi() {
    const undoBtn = $('[data-undo]');
    const redoBtn = $('[data-redo]');
    if (undoBtn) undoBtn.disabled = !history.canUndo();
    if (redoBtn) redoBtn.disabled = !history.canRedo();
    for (const b of root.querySelectorAll('[data-ab]')) {
      b.setAttribute('aria-pressed', String(b.dataset.ab === ab.active));
    }
  }

  function applySnapshot(snap, { record = false, settle = false } = {}) {
    if (!snap) return;
    if (snap.params) params = normalizeParams(snap.params);
    mods = normalizeModifiers(snap.mods || MODIFIER_DEFAULTS);
    if (snap.kind === 'script' && snap.script) {
      custom = {
        title: snap.title || 'Custom wavetable',
        summary: snap.summary || '',
        prompt: snap.prompt || '',
        techniques: Array.isArray(snap.techniques) ? snap.techniques : [],
        script: snap.script,
      };
      if (!renderActive({ record, settle })) {
        say('Could not load saved script');
        return;
      }
    } else {
      custom = null;
      update({ record: false, settle: false });
      if (record) history.commit(snapshot());
      else if (settle) history.settle(snapshot());
    }
    syncHistoryUi();
  }

  // ---------- controls ----------
  const controlsSection = root.querySelector('.uhm-controls');
  const aiBanner = $('[data-ai-banner]');
  const aiTitle = $('[data-ai-title]');
  const aiSummary = $('[data-ai-summary]');
  const aiTechs = $('[data-ai-techs]');
  const seedInput = $('[data-seed]');

  function syncControls() {
    for (const c of CONTROLS) {
      const input = root.querySelector(`[data-ctl="${c.id}"]`);
      if (input) input.value = String(params[c.id]);
      const out = root.querySelector(`[data-out="${c.id}"]`);
      if (out) out.textContent = c.step === 1 ? String(params[c.id]) : params[c.id].toFixed(2);
    }
    for (const c of MODIFIER_CONTROLS) {
      const input = root.querySelector(`[data-mod="${c.id}"]`);
      if (input) input.value = String(mods[c.id]);
      const out = root.querySelector(`[data-mod-out="${c.id}"]`);
      if (out) out.textContent = mods[c.id].toFixed(2);
    }
    const bodySelect = $('[data-mod-body]');
    if (bodySelect) bodySelect.value = mods.body || 'none';
    const curveSelect = $('[data-mod-curve]');
    if (curveSelect) curveSelect.value = mods.curve || 'ramp';
    const orderSelect = $('[data-mod-order]');
    if (orderSelect) orderSelect.value = mods.order || 'wave-spec-filt';
    for (const b of root.querySelectorAll('[data-mode]')) {
      b.setAttribute('aria-pressed', String(!custom && b.dataset.mode === params.mode));
    }
    const modeSelect = $('[data-mode-select]');
    if (modeSelect) modeSelect.value = params.mode;
    if (seedInput) {
      if (seedInput.tagName === 'INPUT') seedInput.value = String(params.seed);
      else seedInput.textContent = String(params.seed);
    }
    const modeNote = $('[data-mode-note]');
    if (modeNote) {
      modeNote.textContent = custom
        ? 'Showing a multi-technique .uhm script. Move any control or pick a mode to return to built-in generation.'
        : (MODE_NOTES[params.mode] || '');
    }
    if (controlsSection) controlsSection.classList.toggle('dimmed', Boolean(custom));
    if (aiBanner) {
      aiBanner.hidden = !custom;
      if (custom) {
        if (aiTitle) aiTitle.textContent = custom.title;
        if (aiSummary) aiSummary.textContent = custom.summary || '';
        if (aiTechs) {
          aiTechs.replaceChildren(...(custom.techniques || []).map((t) => {
            const pill = document.createElement('span');
            pill.className = 'uhm-tech-pill';
            pill.textContent = t;
            return pill;
          }));
        }
      }
    }
    syncHistoryUi();
  }

  let pendingFrame = 0;
  function scheduleUpdate() {
    if (pendingFrame) return;
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = 0;
      update({ record: false });
    });
  }

  for (const input of root.querySelectorAll('[data-ctl]')) {
    input.addEventListener('input', () => {
      custom = null;
      params = normalizeParams({ ...params, [input.dataset.ctl]: Number(input.value) });
      scheduleUpdate();
    });
    input.addEventListener('change', () => {
      custom = null;
      params = normalizeParams({ ...params, [input.dataset.ctl]: Number(input.value) });
      update({ record: true });
    });
  }
  for (const input of root.querySelectorAll('[data-mod]')) {
    input.addEventListener('input', () => {
      mods = normalizeModifiers({ ...mods, [input.dataset.mod]: Number(input.value) });
      scheduleModUpdate();
    });
    input.addEventListener('change', () => {
      mods = normalizeModifiers({ ...mods, [input.dataset.mod]: Number(input.value) });
      applyModsOnly({ record: true });
    });
  }
  $('[data-mod-body]')?.addEventListener('change', (e) => {
    mods = normalizeModifiers({ ...mods, body: e.target.value || 'none' });
    applyModsOnly({ record: true });
  });
  $('[data-mod-curve]')?.addEventListener('change', (e) => {
    mods = normalizeModifiers({ ...mods, curve: e.target.value || 'ramp' });
    applyModsOnly({ record: true });
  });
  $('[data-mod-order]')?.addEventListener('change', (e) => {
    mods = normalizeModifiers({ ...mods, order: e.target.value || 'wave-spec-filt' });
    applyModsOnly({ record: true });
  });
  $('[data-mod-reset]')?.addEventListener('click', () => {
    mods = normalizeModifiers(MODIFIER_DEFAULTS);
    applyModsOnly({ record: true });
    say('Modifiers reset');
  });
  for (const b of root.querySelectorAll('[data-mode]')) {
    b.addEventListener('click', () => {
      custom = null;
      params = normalizeParams({ ...params, mode: b.dataset.mode });
      update({ record: true });
      say(modeName(params.mode));
    });
  }
  $('[data-mode-select]')?.addEventListener('change', (event) => {
    custom = null;
    params = normalizeParams({ ...params, mode: event.target.value });
    update({ record: true });
    say(modeName(params.mode));
  });
  if (seedInput && seedInput.tagName === 'INPUT') {
    seedInput.addEventListener('change', () => {
      custom = null;
      params = normalizeParams({ ...params, seed: Number(seedInput.value) });
      update({ record: true });
      say(`Seed ${params.seed}`);
    });
  }
  $('[data-random]')?.addEventListener('click', () => {
    custom = null;
    const seed = Math.floor(Math.random() * 2147483646) + 1;
    params = randomize(params, seed);
    update({ record: true });
    say(`Randomized, seed ${params.seed}`);
  });
  $('[data-reset]')?.addEventListener('click', () => {
    custom = null;
    params = normalizeParams({ ...DEFAULTS, mode: params.mode });
    mods = normalizeModifiers(MODIFIER_DEFAULTS);
    setPosition(0);
    update({ record: true });
    say('Reset');
  });
  $('[data-back-builtin]')?.addEventListener('click', () => {
    custom = null;
    update({ record: true });
    say(`Built-in: ${modeName(params.mode)}`);
  });

  // Undo / Redo / A/B / Share / Saved presets
  $('[data-undo]')?.addEventListener('click', () => {
    const prev = history.undo();
    if (prev) { applySnapshot(prev, { settle: true }); say('Undo'); }
  });
  $('[data-redo]')?.addEventListener('click', () => {
    const next = history.redo();
    if (next) { applySnapshot(next, { settle: true }); say('Redo'); }
  });
  for (const b of root.querySelectorAll('[data-ab]')) {
    b.addEventListener('click', () => {
      const res = switchAB(ab, snapshot(), b.dataset.ab);
      ab = res.ab;
      if (res.load) { applySnapshot(res.load, { settle: true }); say(`Loaded slot ${ab.active.toUpperCase()}`); }
      else syncHistoryUi();
    });
  }
  $('[data-ab-copy]')?.addEventListener('click', () => {
    const other = ab.active === 'a' ? 'B' : 'A';
    ab = copyAB(ab, snapshot());
    syncHistoryUi();
    say(`Copied to slot ${other}`);
  });
  function renderSnapshotFrames(snap) {
    if (!snap) return null;
    let raw = null;
    if (snap.kind === 'script' && snap.script) {
      const res = validateAndRender(snap.script);
      if (!res.ok) return null;
      raw = res.frames;
    } else {
      raw = renderFrames(normalizeParams(snap.params || DEFAULTS));
    }
    return applyModifiersFast(raw, normalizeModifiers(snap.mods || MODIFIER_DEFAULTS));
  }
  $('[data-ab-morph]')?.addEventListener('click', () => {
    const cur = snapshot();
    const slotA = ab.active === 'a' ? cur : ab.a;
    const slotB = ab.active === 'b' ? cur : ab.b;
    if (!slotA || !slotB) {
      const missing = !slotB ? 'B' : 'A';
      say(`Switch to slot ${missing} and design or load a second sound first, then click Morph A → B.`);
      return;
    }
    const framesA = renderSnapshotFrames(slotA);
    const framesB = renderSnapshotFrames(slotB);
    if (!framesA || !framesB) {
      say('Could not render both A and B slots for hybrid morph.');
      return;
    }
    try {
      const targetFrames = Math.max(16, Math.min(64, params.frames || 64));
      const labelA = slotA.kind === 'script' ? (slotA.title || 'Slot A') : modeName(slotA.params?.mode);
      const labelB = slotB.kind === 'script' ? (slotB.title || 'Slot B') : modeName(slotB.params?.mode);
      const hybrid = buildHybridMorphScript(framesA, framesB, {
        numFrames: targetFrames,
        keyframes: 8,
        harmonics: 28,
        name: `${labelA} to ${labelB}`,
      });
      mods = normalizeModifiers(MODIFIER_DEFAULTS);
      if (loadCustomScript({
        title: `Hybrid: ${labelA} → ${labelB}`,
        summary: `Spectral morph from Slot A (${labelA}) into Slot B (${labelB})`,
        prompt: '',
        techniques: ['Spectral hybrid morph', 'A → B blend'],
        script: hybrid.script,
      }, { record: true })) {
        say(`Built hybrid morph: ${labelA} → ${labelB} (${targetFrames}f)`);
      }
    } catch (err) {
      say(err?.message || 'Could not build hybrid morph.');
    }
  });
  $('[data-share]')?.addEventListener('click', async () => {
    if (custom) {
      say('Share links work for built-in settings. Save or download custom .uhm scripts.');
      return;
    }
    const url = `${window.location.origin}${window.location.pathname}${encodeParamsToQuery(params)}`;
    try {
      await navigator.clipboard.writeText(url);
      say('Link copied');
    } catch {
      window.history.replaceState(null, '', encodeParamsToQuery(params));
      say('Updated address bar with share link');
    }
  });

  const presetSelect = $('[data-preset-select]');
  const presetDel = $('[data-preset-del]');
  function refreshPresets(selectedName = '') {
    if (!presetSelect) return;
    const list = readUhmPresets(window.localStorage);
    presetSelect.replaceChildren();
    const blank = document.createElement('option');
    blank.value = '';
    blank.textContent = list.length ? `Saved presets (${list.length})` : 'Saved presets';
    presetSelect.append(blank);
    for (const item of list) {
      const opt = document.createElement('option');
      opt.value = item.name;
      opt.textContent = item.state?.kind === 'script' ? `${item.name} (multi-tech)` : item.name;
      if (item.name === selectedName) opt.selected = true;
      presetSelect.append(opt);
    }
    if (presetDel) presetDel.disabled = !presetSelect.value;
  }
  presetSelect?.addEventListener('change', () => {
    const name = presetSelect.value;
    if (presetDel) presetDel.disabled = !name;
    if (!name) return;
    const found = readUhmPresets(window.localStorage).find((p) => p.name === name);
    if (found) {
      applySnapshot(found.state, { record: true });
      say(`Loaded "${found.name}"`);
    }
  });
  $('[data-preset-save]')?.addEventListener('click', () => {
    const suggested = custom ? custom.title : `${modeName(params.mode)} ${params.seed}`;
    const name = window.prompt('Save preset to this browser:', suggested);
    if (!name || !name.trim()) return;
    const saved = saveUhmPreset(window.localStorage, { name, state: snapshot() });
    refreshPresets(saved);
    say(`Saved "${saved}"`);
  });
  presetDel?.addEventListener('click', () => {
    const name = presetSelect?.value;
    if (!name) return;
    if (deleteUhmPreset(window.localStorage, name)) {
      refreshPresets('');
      say(`Deleted "${name}"`);
    }
  });

  // ---------- AI multi-technique composer ----------
  const host = window.location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1';
  const uhmApi = (root.dataset.api || (isLocal ? 'http://127.0.0.1:8788' : '')).replace(/\/$/, '');
  const membersApi = (root.dataset.members || 'https://members.kyle-beck.com').replace(/\/$/, '');
  const aiPrompt = $('[data-ai-prompt]');
  const aiBtn = $('[data-ai-generate]');
  let memberToken = '';
  let generating = false;

  async function refreshMemberToken() {
    try {
      const res = await fetch(`${membersApi}/session`, { method: 'GET', credentials: 'include', cache: 'no-store' });
      if (!res.ok) return memberToken;
      const json = await res.json();
      memberToken = json?.isMember === true && json.memberToken ? json.memberToken : '';
    } catch { /* keep existing token */ }
    return memberToken;
  }

  function loadCustomScript({ title, summary, prompt, techniques, script }, { record = true } = {}) {
    const checked = validateAndRender(script);
    if (!checked.ok) {
      say(`Script error: ${checked.errors[0]}`);
      return false;
    }
    custom = { title, summary: summary || '', prompt: prompt || '', techniques: techniques || [], script };
    baseFrames = checked.frames;
    baseScript = script;
    frames = applyModifiersFast(baseFrames, mods);
    currentScript = appendModifiersToScript(baseScript, mods);
    syncAfterRender();
    if (record) history.commit(snapshot());
    else history.settle(snapshot());
    syncHistoryUi();
    return true;
  }

  for (const chip of root.querySelectorAll('[data-example-id]')) {
    chip.addEventListener('click', () => {
      const ex = LLM_EXAMPLES.find((item) => item.id === chip.dataset.exampleId);
      if (!ex) return;
      if (aiPrompt) aiPrompt.value = ex.prompt;
      if (loadCustomScript({
        title: ex.label,
        summary: ex.prompt,
        prompt: ex.prompt,
        techniques: ex.techniques,
        script: ex.script,
      })) {
        say(`Loaded example: ${ex.label}`);
      }
    });
  }

  aiBtn?.addEventListener('click', async () => {
    if (generating) return;
    const prompt = String(aiPrompt?.value || '').trim();
    if (prompt.length < 3) {
      say('Describe the wavetable you want first.');
      aiPrompt?.focus();
      return;
    }
    if (!uhmApi) {
      say('AI wavetable endpoint is not configured.');
      return;
    }
    generating = true;
    aiBtn.disabled = true;
    say('Generating multi-technique .uhm script...');
    try {
      await refreshMemberToken();
      const res = await fetch(`${uhmApi}/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt,
          frames: Math.max(16, Math.min(128, params.frames)),
          seed: params.seed,
          memberToken: memberToken || undefined,
        }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.script) {
        if (loadCustomScript({
          title: body.title || 'AI wavetable',
          summary: body.summary || prompt,
          prompt,
          techniques: body.techniques || [],
          script: body.script,
        })) {
          const left = typeof body.remaining === 'number' ? ` (${body.remaining} left today)` : '';
          say(`Generated ${body.title || 'wavetable'}${left}`);
        }
      } else if (body?.error === 'member_required' || res.status === 403) {
        say('AI wavetables are for members. Sign in on the', { memberLink: true });
      } else {
        say(body?.detail || 'Could not generate a wavetable right now. Try again.');
      }
    } catch {
      say('Could not reach the AI wavetable server. Try again later.');
    } finally {
      generating = false;
      aiBtn.disabled = false;
    }
  });

  // ---------- AI / Audio tab switch + Lyria 4 / Local Audio -> Wavetable ----------
  const aiTabs = [...root.querySelectorAll('[data-ai-tab]')];
  const aiPanes = [...root.querySelectorAll('[data-ai-pane]')];
  function selectAiTab(targetTab) {
    for (const t of aiTabs) {
      const on = t.dataset.aiTab === targetTab;
      t.setAttribute('aria-selected', String(on));
      t.setAttribute('aria-pressed', String(on));
    }
    for (const pane of aiPanes) {
      pane.hidden = pane.dataset.aiPane !== targetTab;
    }
    if (targetTab === 'paint') drawActiveEditor();
    if (targetTab === 'image') drawImagePreview();
  }
  for (const tab of aiTabs) {
    tab.addEventListener('click', () => selectAiTab(tab.dataset.aiTab));
  }

  // ---------- Multi-Keyframe Draw & Paint (Waveform / Harmonics / Phase + Scale Lock) ----------
  const MAX_KEYFRAMES = 6;
  let keyframes = [makeKeyframe('saw', PAINTER_HARMONICS), makeKeyframe('vocal', PAINTER_HARMONICS)];
  let activeKf = 0;
  let drawView = 'mag'; // 'wave' | 'mag' | 'phase'
  let paintScale = 'all';
  let paintSpread = 0.15;
  let waveScratch = null; // Float64Array(128) while freehand drawing

  const drawCanvas = $('[data-draw-canvas]');
  const kfListEl = $('[data-kf-list]');
  const kfAddBtn = $('[data-kf-add]');
  const kfDupBtn = $('[data-kf-dup]');
  const kfDelBtn = $('[data-kf-del]');
  const paintScaleSelect = $('[data-paint-scale]');

  function currentScaleSet() {
    return HARMONIC_SCALES.find((s) => s.id === paintScale)?.keep || null;
  }

  function renderKeyframeBar() {
    if (!kfListEl) return;
    kfListEl.replaceChildren(...keyframes.map((_, idx) => {
      const pct = keyframes.length > 1 ? Math.round((idx / (keyframes.length - 1)) * 100) : 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn uhm-chip';
      btn.textContent = `KF ${idx + 1} (${pct}%)`;
      btn.setAttribute('aria-pressed', String(idx === activeKf));
      btn.addEventListener('click', () => {
        activeKf = idx;
        waveScratch = null;
        renderKeyframeBar();
        drawActiveEditor();
        if (keyframes.length > 1) setPosition(idx / (keyframes.length - 1));
      });
      return btn;
    }));
    if (kfAddBtn) kfAddBtn.disabled = keyframes.length >= MAX_KEYFRAMES;
    if (kfDupBtn) kfDupBtn.disabled = keyframes.length >= MAX_KEYFRAMES;
    if (kfDelBtn) kfDelBtn.disabled = keyframes.length <= 2;
  }

  function drawActiveEditor() {
    if (!drawCanvas) return;
    const kf = keyframes[activeKf] || keyframes[0];
    if (!kf) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = drawCanvas.clientWidth || 700;
    const h = drawCanvas.clientHeight || 158;
    if (drawCanvas.width !== Math.round(w * dpr) || drawCanvas.height !== Math.round(h * dpr)) {
      drawCanvas.width = Math.round(w * dpr);
      drawCanvas.height = Math.round(h * dpr);
    }
    const g = drawCanvas.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bg = css('--bg') || '#f2ede3';
    const line = css('--line') || '#d8d0c1';
    const fg = css('--fg') || '#1a1916';
    const muted = css('--muted') || '#6a655c';
    const accent = css('--accent') || '#d4421c';

    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);

    const padL = 8;
    const padR = 8;
    const padT = 10;
    const padB = 20;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    if (drawView === 'wave') {
      const wave = waveScratch || keyframeToWaveform(kf, 256);
      const midY = padT + plotH * 0.5;
      g.strokeStyle = line;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(padL, midY + 0.5);
      g.lineTo(w - padR, midY + 0.5);
      g.moveTo(padL + plotW * 0.5 + 0.5, padT);
      g.lineTo(padL + plotW * 0.5 + 0.5, padT + plotH);
      g.stroke();

      g.strokeStyle = accent;
      g.lineWidth = 2;
      g.beginPath();
      for (let i = 0; i < wave.length; i += 1) {
        const x = padL + (i / (wave.length - 1)) * plotW;
        const y = midY - wave[i] * (plotH * 0.45);
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();

      g.fillStyle = muted;
      g.font = '13px Figtree, sans-serif';
      g.textAlign = 'left';
      g.fillText('Drag to draw cycle (bandlimited to 32 partials)', padL + 2, h - 5);
      return;
    }

    const n = PAINTER_HARMONICS;
    const slotW = plotW / n;
    const barW = Math.max(3, slotW - 3);
    const midY = padT + plotH * 0.5;

    g.strokeStyle = line;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(padL, midY + 0.5);
    g.lineTo(w - padR, midY + 0.5);
    g.stroke();

    if (drawView === 'phase') {
      for (let i = 0; i < n; i += 1) {
        const ph = Math.max(-Math.PI, Math.min(Math.PI, kf.phase[i] || 0));
        const activeMag = (kf.mag[i] || 0) > 0.005;
        const x = padL + i * slotW + 1.5;
        g.fillStyle = line;
        g.globalAlpha = 0.22;
        g.fillRect(x, padT, barW, plotH);
        g.globalAlpha = activeMag ? 0.9 : 0.3;
        const norm = ph / Math.PI; // -1..1
        const bh = Math.abs(norm) * (plotH * 0.48);
        const y = norm >= 0 ? midY - bh : midY;
        g.fillStyle = norm >= 0 ? accent : fg;
        g.fillRect(x, y, barW, Math.max(2, bh));
        g.globalAlpha = 1;

        const k = i + 1;
        if (k === 1 || k === 4 || k === 8 || k === 16 || k === 24 || k === 32) {
          g.fillStyle = muted;
          g.font = '13px Figtree, sans-serif';
          g.textAlign = 'center';
          g.fillText(String(k), x + barW * 0.5, h - 5);
        }
      }
      return;
    }

    // Harmonics (magnitude) view
    const keepSet = currentScaleSet();
    for (let i = 0; i < n; i += 1) {
      const k = i + 1;
      const allowed = !keepSet || keepSet.has(k);
      const val = Math.max(0, Math.min(1, kf.mag[i] || 0));
      const x = padL + i * slotW + 1.5;
      const bh = Math.max(val > 0.005 ? 2 : 0, val * plotH);
      const y = padT + plotH - bh;
      g.fillStyle = line;
      g.globalAlpha = allowed ? 0.28 : 0.08;
      g.fillRect(x, padT, barW, plotH);
      g.globalAlpha = allowed ? (i % 2 === 0 ? 0.92 : 0.74) : 0.2;
      g.fillStyle = i % 2 === 0 ? accent : fg;
      g.fillRect(x, y, barW, bh);
      g.globalAlpha = 1;

      if (k === 1 || k === 4 || k === 8 || k === 16 || k === 24 || k === 32) {
        g.fillStyle = allowed ? muted : line;
        g.font = '13px Figtree, sans-serif';
        g.textAlign = 'center';
        g.fillText(String(k), x + barW * 0.5, h - 5);
      }
    }
  }

  function applyDrawnTable({ record = true, title = 'Drawn Wavetable', summary = '' } = {}) {
    const targetFrames = Math.max(8, Math.min(128, params.frames || 64));
    const script = buildKeyframeTableScript(keyframes, {
      numFrames: targetFrames,
      phaseSpread: paintSpread,
      title,
    });
    custom = {
      title,
      summary: summary || `${keyframes.length}-keyframe drawn morph (${targetFrames} frames)`,
      prompt: '',
      techniques: ['Multi-keyframe morph', 'Harmonic & phase draw'],
      script,
    };
    baseFrames = renderKeyframeTableFast(keyframes, { numFrames: targetFrames, phaseSpread: paintSpread });
    baseScript = script;
    frames = applyModifiersFast(baseFrames, mods);
    currentScript = appendModifiersToScript(baseScript, mods);
    syncAfterRender();
    if (record) {
      history.commit(snapshot());
      say(`Applied ${title.toLowerCase()} (${keyframes.length} keyframes)`);
    } else {
      history.settle(snapshot());
    }
    syncHistoryUi();
  }

  let paintRaf = 0;
  function schedulePaintApply() {
    if (paintRaf) return;
    paintRaf = requestAnimationFrame(() => {
      paintRaf = 0;
      applyDrawnTable({ record: false });
    });
  }

  for (const btn of root.querySelectorAll('[data-draw-view]')) {
    btn.addEventListener('click', () => {
      drawView = btn.dataset.drawView || 'mag';
      waveScratch = null;
      for (const b of root.querySelectorAll('[data-draw-view]')) {
        b.setAttribute('aria-pressed', String(b.dataset.drawView === drawView));
      }
      drawActiveEditor();
    });
  }

  if (drawCanvas) {
    let painting = false;
    let lastIdx = -1;
    let lastVal = 0;

    const paintAt = (ev) => {
      const kf = keyframes[activeKf];
      if (!kf) return;
      const rect = drawCanvas.getBoundingClientRect();
      const padL = 8;
      const padR = 8;
      const padT = 10;
      const padB = 20;
      const plotW = Math.max(1, rect.width - padL - padR);
      const plotH = Math.max(1, rect.height - padT - padB);
      const relX = Math.max(0, Math.min(0.9999, (ev.clientX - rect.left - padL) / plotW));
      const relY = Math.max(0, Math.min(1, (ev.clientY - rect.top - padT) / plotH));

      if (drawView === 'wave') {
        if (!waveScratch) waveScratch = keyframeToWaveform(kf, 128);
        const len = waveScratch.length;
        const idx = Math.max(0, Math.min(len - 1, Math.round(relX * (len - 1))));
        const val = Math.max(-1, Math.min(1, (0.5 - relY) / 0.45));
        if (lastIdx >= 0 && Math.abs(idx - lastIdx) > 1) {
          const steps = Math.abs(idx - lastIdx);
          const dir = idx > lastIdx ? 1 : -1;
          for (let s = 1; s <= steps; s += 1) {
            waveScratch[lastIdx + dir * s] = lastVal + (val - lastVal) * (s / steps);
          }
        } else {
          waveScratch[idx] = val;
        }
        lastIdx = idx;
        lastVal = val;
        const parsed = waveformToKeyframe(waveScratch, PAINTER_HARMONICS);
        kf.mag = applyHarmonicScale(parsed.mag, paintScale);
        kf.phase = parsed.phase;
      } else if (drawView === 'phase') {
        const idx = Math.max(0, Math.min(PAINTER_HARMONICS - 1, Math.floor(relX * PAINTER_HARMONICS)));
        const norm = Math.max(-1, Math.min(1, (0.5 - relY) / 0.48));
        const val = Math.abs(norm) < 0.05 ? 0 : norm * Math.PI;
        if (lastIdx >= 0 && Math.abs(idx - lastIdx) > 1) {
          const steps = Math.abs(idx - lastIdx);
          const dir = idx > lastIdx ? 1 : -1;
          for (let s = 1; s <= steps; s += 1) {
            kf.phase[lastIdx + dir * s] = lastVal + (val - lastVal) * (s / steps);
          }
        } else {
          kf.phase[idx] = val;
        }
        lastIdx = idx;
        lastVal = val;
      } else {
        const keepSet = currentScaleSet();
        const idx = Math.max(0, Math.min(PAINTER_HARMONICS - 1, Math.floor(relX * PAINTER_HARMONICS)));
        const invY = 1 - relY;
        const val = Math.max(0, Math.min(1, invY < 0.04 ? 0 : invY));
        const setBar = (barIdx, barVal) => {
          if (keepSet && !keepSet.has(barIdx + 1)) {
            kf.mag[barIdx] = 0;
            return;
          }
          kf.mag[barIdx] = barVal;
        };
        if (lastIdx >= 0 && Math.abs(idx - lastIdx) > 1) {
          const steps = Math.abs(idx - lastIdx);
          const dir = idx > lastIdx ? 1 : -1;
          for (let s = 1; s <= steps; s += 1) {
            setBar(lastIdx + dir * s, lastVal + (val - lastVal) * (s / steps));
          }
        } else {
          setBar(idx, val);
        }
        lastIdx = idx;
        lastVal = val;
      }
      drawActiveEditor();
      schedulePaintApply();
    };

    drawCanvas.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      painting = true;
      lastIdx = -1;
      if (drawView === 'wave') waveScratch = keyframeToWaveform(keyframes[activeKf], 128);
      try { drawCanvas.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
      paintAt(ev);
    });
    drawCanvas.addEventListener('pointermove', (ev) => {
      if (painting) paintAt(ev);
    });
    const endPaint = () => {
      if (!painting) return;
      painting = false;
      lastIdx = -1;
      waveScratch = null;
      drawActiveEditor();
      applyDrawnTable({ record: true });
    };
    drawCanvas.addEventListener('pointerup', endPaint);
    drawCanvas.addEventListener('pointercancel', endPaint);
  }

  kfAddBtn?.addEventListener('click', () => {
    if (keyframes.length >= MAX_KEYFRAMES) return;
    const a = keyframes[activeKf];
    const b = keyframes[Math.min(keyframes.length - 1, activeKf + 1)];
    const midMag = new Float32Array(PAINTER_HARMONICS);
    const midPhase = new Float32Array(PAINTER_HARMONICS);
    for (let i = 0; i < PAINTER_HARMONICS; i += 1) {
      midMag[i] = (a.mag[i] + b.mag[i]) * 0.5;
      midPhase[i] = (a.phase[i] + b.phase[i]) * 0.5;
    }
    const insertAt = Math.min(keyframes.length, activeKf + 1);
    keyframes.splice(insertAt, 0, { mag: midMag, phase: midPhase });
    activeKf = insertAt;
    waveScratch = null;
    renderKeyframeBar();
    drawActiveEditor();
    applyDrawnTable({ record: true });
  });
  kfDupBtn?.addEventListener('click', () => {
    if (keyframes.length >= MAX_KEYFRAMES) return;
    const src = keyframes[activeKf];
    const copy = { mag: new Float32Array(src.mag), phase: new Float32Array(src.phase) };
    keyframes.splice(activeKf + 1, 0, copy);
    activeKf += 1;
    waveScratch = null;
    renderKeyframeBar();
    drawActiveEditor();
    applyDrawnTable({ record: true });
  });
  kfDelBtn?.addEventListener('click', () => {
    if (keyframes.length <= 2) return;
    keyframes.splice(activeKf, 1);
    activeKf = Math.max(0, Math.min(keyframes.length - 1, activeKf));
    waveScratch = null;
    renderKeyframeBar();
    drawActiveEditor();
    applyDrawnTable({ record: true });
  });

  for (const btn of root.querySelectorAll('[data-paint-macro]')) {
    btn.addEventListener('click', () => {
      const preset = String(btn.dataset.paintMacro || 'saw');
      keyframes[activeKf] = {
        mag: applyHarmonicScale(harmonicMacro(preset, PAINTER_HARMONICS), paintScale),
        phase: new Float32Array(PAINTER_HARMONICS),
      };
      waveScratch = null;
      drawActiveEditor();
      applyDrawnTable({ record: true });
    });
  }
  $('[data-phase-zero]')?.addEventListener('click', () => {
    keyframes[activeKf].phase = new Float32Array(PAINTER_HARMONICS);
    waveScratch = null;
    drawActiveEditor();
    applyDrawnTable({ record: true });
  });
  $('[data-phase-rand]')?.addEventListener('click', () => {
    const ph = new Float32Array(PAINTER_HARMONICS);
    for (let i = 1; i < PAINTER_HARMONICS; i += 1) ph[i] = (Math.random() * 2 - 1) * Math.PI;
    keyframes[activeKf].phase = ph;
    waveScratch = null;
    drawActiveEditor();
    applyDrawnTable({ record: true });
  });
  paintScaleSelect?.addEventListener('change', () => {
    paintScale = paintScaleSelect.value || 'all';
    if (paintScale !== 'all') {
      keyframes[activeKf].mag = applyHarmonicScale(keyframes[activeKf].mag, paintScale);
    }
    waveScratch = null;
    drawActiveEditor();
    applyDrawnTable({ record: true });
  });
  $('[data-paint-apply]')?.addEventListener('click', () => applyDrawnTable({ record: true }));
  const paintSpreadInput = $('[data-paint-spread]');
  paintSpreadInput?.addEventListener('input', () => {
    paintSpread = Number(paintSpreadInput.value) || 0;
    const out = $('[data-paint-spread-out]');
    if (out) out.textContent = paintSpread.toFixed(2);
    schedulePaintApply();
  });
  paintSpreadInput?.addEventListener('change', () => applyDrawnTable({ record: true }));
  renderKeyframeBar();

  // ---------- Image -> Wavetable (local PNG/JPG/WebP + starter patterns) ----------
  const imgPreview = $('[data-img-preview]');
  const imgFileInput = $('[data-img-file]');
  const imgModeSelect = $('[data-img-mode]');
  const imgKfSelect = $('[data-img-keyframes]');
  const imgContrastInput = $('[data-img-contrast]');
  const imgContrastOut = $('[data-img-contrast-out]');
  const imgMeta = $('[data-img-meta]');
  const imgPane = root.querySelector('[data-ai-pane="image"]');

  let imgData = { ...generateStarterImageLuma('ridge', 64, 64), label: 'Mountain ridge' };

  function drawImagePreview() {
    if (!imgPreview || !imgData) return;
    const g = imgPreview.getContext('2d');
    if (!g) return;
    const w = imgPreview.width;
    const h = imgPreview.height;
    const off = document.createElement('canvas');
    off.width = imgData.width;
    off.height = imgData.height;
    const og = off.getContext('2d');
    const idata = og.createImageData(imgData.width, imgData.height);
    for (let i = 0; i < imgData.luma.length; i += 1) {
      const v = Math.round(Math.max(0, Math.min(1, imgData.luma[i])) * 255);
      idata.data[i * 4] = v;
      idata.data[i * 4 + 1] = v;
      idata.data[i * 4 + 2] = v;
      idata.data[i * 4 + 3] = 255;
    }
    og.putImageData(idata, 0, 0);
    g.clearRect(0, 0, w, h);
    g.imageSmoothingEnabled = true;
    g.drawImage(off, 0, 0, w, h);

    // Draw horizontal scanline guides for each sampled keyframe
    const kfCount = Math.max(2, Math.min(8, Number(imgKfSelect?.value || 6)));
    const accent = css('--accent') || '#d4421c';
    g.strokeStyle = accent;
    g.lineWidth = 1.25;
    g.globalAlpha = 0.8;
    for (let k = 0; k < kfCount; k += 1) {
      const y = Math.round(((k / (kfCount - 1)) * (h - 2)) + 1) + 0.5;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  function applyImageWavetable({ record = true } = {}) {
    if (!imgData) return;
    const scanMode = imgModeSelect?.value === 'waveform' ? 'waveform' : 'spectral';
    const kfCount = Math.max(2, Math.min(8, Number(imgKfSelect?.value || 6)));
    const contrast = Number(imgContrastInput?.value || 1.1);
    const kfs = imageLumaToKeyframes(imgData.luma, imgData.width, imgData.height, {
      mode: scanMode,
      keyframes: kfCount,
      harmonics: PAINTER_HARMONICS,
      contrast,
    });
    const targetFrames = Math.max(8, Math.min(128, params.frames || 64));
    const title = `Image: ${imgData.label}`;
    const script = buildKeyframeTableScript(kfs, {
      numFrames: targetFrames,
      phaseSpread: 0.1,
      title,
    });
    custom = {
      title,
      summary: `${scanMode === 'waveform' ? 'Waveform' : 'Spectral'} image scan (${kfCount} keyframes, ${targetFrames} frames)`,
      prompt: '',
      techniques: ['Image → wavetable', scanMode === 'waveform' ? 'Waveform scan' : 'Spectral scan'],
      script,
    };
    baseFrames = renderKeyframeTableFast(kfs, { numFrames: targetFrames, phaseSpread: 0.1 });
    baseScript = script;
    frames = applyModifiersFast(baseFrames, mods);
    currentScript = appendModifiersToScript(baseScript, mods);
    drawImagePreview();
    syncAfterRender();
    if (record) {
      history.commit(snapshot());
      say(`Scanned "${imgData.label}" into ${targetFrames}-frame wavetable`);
    } else {
      history.settle(snapshot());
    }
    syncHistoryUi();
    if (imgMeta) imgMeta.textContent = `${imgData.label} · ${kfCount} keyframes (${scanMode})`;
  }

  async function loadImageFile(file) {
    if (!file) return;
    try {
      const url = URL.createObjectURL(file);
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error('Could not decode image file.'));
        img.src = url;
      });
      URL.revokeObjectURL(url);
      const w = 64;
      const h = 64;
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const og = off.getContext('2d');
      og.drawImage(img, 0, 0, w, h);
      const rgba = og.getImageData(0, 0, w, h).data;
      const luma = new Float32Array(w * h);
      for (let i = 0; i < w * h; i += 1) {
        luma[i] = (0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]) / 255;
      }
      const cleanName = String(file.name || 'Uploaded image').replace(/\.[^.]+$/, '').slice(0, 32);
      imgData = { luma, width: w, height: h, label: cleanName };
      applyImageWavetable({ record: true });
    } catch (err) {
      say(err?.message || 'Could not load that image.');
    }
  }

  for (const btn of root.querySelectorAll('[data-img-starter]')) {
    btn.addEventListener('click', () => {
      const id = btn.dataset.imgStarter || 'ridge';
      const label = IMAGE_STARTER_PATTERNS.find((p) => p.id === id)?.name || id;
      imgData = { ...generateStarterImageLuma(id, 64, 64), label };
      applyImageWavetable({ record: true });
    });
  }
  imgFileInput?.addEventListener('change', () => {
    const f = imgFileInput.files?.[0];
    if (f) loadImageFile(f);
    imgFileInput.value = '';
  });
  imgPane?.addEventListener('dragover', (e) => { e.preventDefault(); });
  imgPane?.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f && f.type.startsWith('image/')) loadImageFile(f);
  });
  imgModeSelect?.addEventListener('change', () => applyImageWavetable({ record: true }));
  imgKfSelect?.addEventListener('change', () => applyImageWavetable({ record: true }));
  imgContrastInput?.addEventListener('input', () => {
    if (imgContrastOut) imgContrastOut.textContent = Number(imgContrastInput.value).toFixed(1);
    applyImageWavetable({ record: false });
  });
  imgContrastInput?.addEventListener('change', () => applyImageWavetable({ record: true }));
  $('[data-img-apply]')?.addEventListener('click', () => applyImageWavetable({ record: true }));

  const audioPane = root.querySelector('[data-uhm-audio-source]');
  if (audioPane) {
    const kfSelect = audioPane.querySelector('[data-uhm-asrc-keyframes]');
    const rootHzInput = audioPane.querySelector('[data-uhm-asrc-root]');
    const zeroPhaseInput = audioPane.querySelector('[data-uhm-asrc-zerophase]');

    const uhmSource = mountAudioSourcePanel(audioPane, {
      target: 'wavetable',
      toolId: 'uhm',
      apiBase: uhmApi,
      membersApi,
      defaultSliceSec: 4.0,
      minSliceSec: 0.4,
      maxSliceSec: 15,
      resynthLabel: 'Resynthesize wavetable',
      captureSynthLabel: 'Capture synth → reference',
      reimaginePlaceholder: 'Reimagine this slice with AI, e.g. played on bowed glass and warm analog brass...',
      onCaptureSynth() {
        if (!frames.length) throw new Error('No rendered wavetable frames yet.');
        const clip = renderWavetableReferenceClip(frames, { sampleRate: 24000, durationSec: 4.0, baseHz: 130.8128 });
        const title = custom?.title || `${modeName(params.mode)} wavetable`;
        return { samples: clip.samples, sampleRate: clip.sampleRate, title };
      },
      onTrayAutoLoad() {
        selectAiTab('audio');
      },
      chips: [
        { label: 'Bowed cello to glass', prompt: 'Sustained solo bowed cello harmonic slowly morphing into crystalline glass choir overtone drone' },
        { label: 'Choir vowel morph', prompt: 'Solo baritone and soprano vocal choir gliding smoothly from oo to oh to ah to ee on a steady sustained C2 drone, dry studio capture' },
        { label: 'Throat formant sweep', prompt: 'Solo sustained vocal formant drone sweeping slowly from warm ooh to bright metallic ahh overtones' },
        { label: 'Brass harmonic swell', prompt: 'Sustained solo brass horn note swelling softly with rich upper harmonic bloom and subtle analog drift' },
        { label: 'Metallic resonance pad', prompt: 'Evolving solo bowed bronze gong harmonic drone with shifting spectral peaks, dry studio capture' },
      ],
      refineChips: [
        { label: 'Brighter harmonics', prompt: 'Add brighter upper harmonic shimmer and clearer overtone motion' },
        { label: 'Slower morph', prompt: 'Slow down the timbral evolution so each harmonic state holds longer' },
        { label: 'Drier / less reverb', prompt: 'Make the capture drier and closer-mic with minimal room reverb tail' },
        { label: 'More metallic', prompt: 'Shift the timbre toward glassy, metallic bowed overtones' },
        { label: 'Isolate tonal layer', stem: 'lead tonal synth and harmonic drone' },
      ],
      onResynthesize(slice) {
        try {
          const targetFrames = Math.max(16, Math.min(128, params.frames || 64));
          const keyframes = Number(kfSelect?.value || 8);
          const rootHz = Number(rootHzInput?.value || 0) || null;
          const zeroPhase = Boolean(zeroPhaseInput?.checked);
          const result = extractWavetableFromAudio(slice.samples, slice.sampleRate, {
            frames: targetFrames,
            keyframes,
            harmonics: 20,
            zeroPhase,
            rootHz,
            title: slice.title,
            startSec: slice.startSec,
            endSec: slice.endSec,
          });
          if (loadCustomScript({
            title: result.title,
            summary: result.summary,
            prompt: slice.title,
            techniques: result.techniques,
            script: result.script,
          })) {
            say(`Resynthesized ${result.frameCount} frames (${Math.round(result.detectedHz)} Hz root)`);
          }
        } catch (err) {
          say(err?.message || 'Could not resynthesize this audio slice.');
        }
      },
    });

    for (const ctl of [kfSelect, rootHzInput, zeroPhaseInput]) {
      ctl?.addEventListener('change', () => {
        if (uhmSource?.hasAudio()) uhmSource.triggerResynthesize();
      });
    }
  }

  // ---------- morph & auto-morph LFO ----------
  const posInput = $('[data-position]');
  const lfoToggle = $('[data-lfo-toggle]');
  const lfoRateInput = $('[data-lfo-rate]');
  const lfoOut = $('[data-lfo-out]');
  let lfoOn = false;
  let lfoRate = 0.25; // Hz (full ping-pong cycle per 1/rate sec)
  let lfoPhase = 0; // 0..2 triangle phase
  let lfoLastTs = 0;
  let lfoRaf = 0;

  function setPosition(nextPos) {
    position = Math.max(0, Math.min(1, nextPos));
    if (posInput) posInput.value = (position * 100).toFixed(1);
    draw();
    updateVoices();
  }

  posInput?.addEventListener('input', (e) => {
    if (lfoOn) stopLfo();
    position = Number(e.target.value) / 100;
    lfoPhase = position;
    draw();
    updateVoices();
  });

  function lfoTick(ts) {
    if (!lfoOn) return;
    if (lfoLastTs) {
      const dt = Math.min(0.1, (ts - lfoLastTs) / 1000);
      lfoPhase = (lfoPhase + dt * lfoRate * 2) % 2;
      const tri = lfoPhase <= 1 ? lfoPhase : 2 - lfoPhase;
      setPosition(tri);
    }
    lfoLastTs = ts;
    lfoRaf = requestAnimationFrame(lfoTick);
  }
  function startLfo() {
    if (lfoOn) return;
    lfoOn = true;
    lfoPhase = position;
    lfoLastTs = 0;
    lfoToggle?.setAttribute('aria-pressed', 'true');
    lfoRaf = requestAnimationFrame(lfoTick);
  }
  function stopLfo() {
    if (!lfoOn) return;
    lfoOn = false;
    cancelAnimationFrame(lfoRaf);
    lfoToggle?.setAttribute('aria-pressed', 'false');
  }
  lfoToggle?.addEventListener('click', () => {
    if (lfoOn) stopLfo(); else startLfo();
  });
  lfoRateInput?.addEventListener('input', (e) => {
    lfoRate = Number(e.target.value) || 0.25;
    if (lfoOut) lfoOut.textContent = `${lfoRate.toFixed(2)} Hz`;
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
    const ctx2d = canvas.getContext('2d');
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx2d, w, h };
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
    const { ctx: g, w, h } = fit(c2);
    const line = css('--line') || '#d8d0c1';
    const accent = css('--accent') || '#d4421c';
    g.clearRect(0, 0, w, h);
    g.strokeStyle = line;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, h / 2 + 0.5); g.lineTo(w, h / 2 + 0.5);
    g.moveTo(w / 2 + 0.5, 0); g.lineTo(w / 2 + 0.5, h);
    g.stroke();
    const { data, index } = frameAt(position);
    const pad = 10;
    g.strokeStyle = accent;
    g.lineWidth = 1.8;
    g.beginPath();
    for (let i = 0; i <= FRAME_SIZE; i++) {
      const x = (i / FRAME_SIZE) * w;
      const y = h / 2 - data[i % FRAME_SIZE] * (h / 2 - pad);
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
    const whole = Math.abs(index - Math.round(index)) < 1e-6;
    $('[data-frame-out]').textContent = whole ? String(Math.round(index) + 1) : `${Math.floor(index) + 1} to ${Math.floor(index) + 2}`;
    $('[data-pos-out]').textContent = `${Math.round(position * 100)}%`;
  }
  function draw3d() {
    const { ctx: g, w, h } = fit(c3);
    const muted = css('--muted') || '#6a655c';
    const accent = css('--accent') || '#d4421c';
    const card = css('--card') || '#fbf8f2';
    g.clearRect(0, 0, w, h);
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
      g.beginPath();
      for (let i = 0; i <= 256; i++) {
        const k = Math.min(FRAME_SIZE - 1, Math.round((i / 256) * (FRAME_SIZE - 1)));
        const x = ox + (i / 256) * width;
        const y = oy - data[k] * amp;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      // Hide lines behind: paint the background under each trace.
      g.lineTo(ox + width, oy + amp + 2);
      g.lineTo(ox, oy + amp + 2);
      g.closePath();
      g.fillStyle = card;
      g.fill();
      const near = Math.abs(f - cur) <= (n - 1) / Math.max(1, shown - 1) / 2 + 1e-9;
      g.strokeStyle = near ? accent : muted;
      g.lineWidth = near ? 1.8 : 1;
      g.globalAlpha = near ? 1 : 0.75;
      g.beginPath();
      for (let i = 0; i <= 256; i++) {
        const k = Math.min(FRAME_SIZE - 1, Math.round((i / 256) * (FRAME_SIZE - 1)));
        const x = ox + (i / 256) * width;
        const y = oy - data[k] * amp;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
      g.globalAlpha = 1;
    }
  }
  function draw() { if (frames.length) { draw2d(); draw3d(); } }
  const viewsPanel = $('.uhm-views');
  for (const btn of root.querySelectorAll('[data-preview-view]')) {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-preview-view') === '3d' ? '3d' : '2d';
      if (viewsPanel) viewsPanel.dataset.preview = mode;
      for (const other of root.querySelectorAll('[data-preview-view]')) {
        other.setAttribute('aria-pressed', other === btn ? 'true' : 'false');
      }
      draw();
    });
  }
  window.addEventListener('resize', () => { draw(); drawActiveEditor(); });
  if (typeof ResizeObserver === 'function') {
    const previewResize = new ResizeObserver(() => { draw(); });
    if (c2) previewResize.observe(c2);
    if (c3) previewResize.observe(c3);
  }

  // ---------- script and export limit ----------
  const scriptBox = $('[data-script]');
  const downloadBtn = $('[data-download]');
  const exportLimit = pageUhmExportLimit(); // starts the members check at page load
  let currentScript = '';

  function currentFileName() {
    return custom ? scriptFileName(custom.title, frames.length) : fileName(params);
  }

  function renderScriptBox() {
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
    const record = { filename: currentFileName(), csv: currentScript };
    const allowed = allowProfileExport(record, exportLimit);
    if (allowed !== true && !(await allowed)) {
      renderScriptBox();
      showUhmLimit();
      say(UHM_LIMIT_TEXT);
      return;
    }
    hideExportLimitMessage(downloadBtn);
    fn();
    renderScriptBox();
  }
  const memberPill = $('[data-member-pill]');
  exportLimit.ready.then(() => {
    renderScriptBox();
    if (memberPill) memberPill.hidden = !exportLimit.isMember();
  });

  downloadBtn.addEventListener('click', () => gatedExport(() => {
    const blob = new Blob([currentScript], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = currentFileName();
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    say(`Downloaded ${a.download}`);
  }));
  const wavTargetSelect = $('[data-wav-target]');
  const downloadWavBtn = $('[data-download-wav]');
  downloadWavBtn?.addEventListener('click', () => gatedExport(() => {
    if (!frames.length) return;
    const targetId = wavTargetSelect?.value || 'serum';
    const { bytes, format, frameCount, frameSize } = encodeWavForTarget(frames, targetId);
    const blob = new Blob([bytes], { type: 'audio/wav' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = currentFileName().replace(/\.uhm$/i, '') + format.suffix;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const detail = format.srge && frameCount
      ? `${frameCount}f × ${frameSize}, native frame count, 48 kHz float32 + srge chunk`
      : format.note;
    say(`Downloaded ${a.download} (${detail})`);
  }));
  const shareBtn = $('[data-share-export]');
  const shareNote = $('[data-share-note]');
  if (shareBtn && fileShareSupported()) {
    shareBtn.hidden = false;
    if (shareNote) shareNote.hidden = false;
  }
  function buildSelectedWavFile() {
    const targetId = wavTargetSelect?.value || 'serum';
    const { bytes, format } = encodeWavForTarget(frames, targetId);
    const name = currentFileName().replace(/\.uhm$/i, '') + format.suffix;
    return makeExportFile(bytes, name, 'audio/wav');
  }
  shareBtn?.addEventListener('click', () => {
    if (shareBtn.hidden || !frames.length) return;
    let file;
    try { file = buildSelectedWavFile(); }
    catch {
      downloadWavBtn?.click();
      return;
    }
    const record = { filename: currentFileName(), csv: currentScript };
    const allowed = allowProfileExport(record, exportLimit);
    const showBlocked = () => {
      renderScriptBox();
      showUhmLimit();
      say(UHM_LIMIT_TEXT);
    };
    gateShareClick(allowed, {
      share: () => {
        hideExportLimitMessage(downloadBtn);
        shareExportFile(file, { title: file.name }).then(() => {
          say(`Shared ${file.name}`);
          renderScriptBox();
        }).catch((err) => {
          if (isShareAbort(err)) return;
          downloadWavBtn?.click();
        });
      },
      onBlocked: showBlocked,
      onPending: (pending) => {
        Promise.resolve(pending).then((ok) => {
          if (!ok) { showBlocked(); return; }
          downloadWavBtn?.click();
        });
      },
    });
  });
  const downloadWtBtn = $('[data-download-wt]');
  downloadWtBtn?.addEventListener('click', () => gatedExport(() => {
    if (!frames.length) return;
    const wtFrames = frames.length > 512 ? resampleFrameCount(frames, 256) : frames;
    const wtBytes = encodeBitwigWt(wtFrames);
    const blob = new Blob([wtBytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = currentFileName().replace(/\.uhm$/i, '') + '.wt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    say(`Downloaded ${a.download} (${wtFrames.length}f native Bitwig / Surge .wt)`);
  }));
  const downloadPackBtn = $('[data-download-pack]');
  downloadPackBtn?.addEventListener('click', () => gatedExport(async () => {
    if (!frames.length) return;
    downloadPackBtn.disabled = true;
    say('Building 6-variation pack (.zip) for Tonverk, Bitwig & Hive 2...');
    try {
      const title = custom ? custom.title : `${modeName(params.mode)} seed ${params.seed}`;
      const pack = await buildVariationPackZip({
        baseFrames: baseFrames.length ? baseFrames : frames,
        baseScript: baseScript || currentScript,
        name: title,
        currentMods: mods,
      });
      const blob = new Blob([pack.zip], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = pack.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      say(`Downloaded ${pack.filename} (6 variations × Tonverk .wav, Bitwig .wt & Hive 2 .uhm)`);
    } catch (err) {
      say(err?.message || 'Could not build variation pack.');
    } finally {
      downloadPackBtn.disabled = false;
    }
  }));
  for (const sendBtn of document.querySelectorAll('[data-send-bridge]')) {
    sendBtn.addEventListener('click', () => gatedExport(async () => {
      if (!frames.length) return;
      try {
        const title = custom ? custom.title : `${modeName(params.mode)} (seed ${params.seed})`;
        await saveHandoffWavetable({
          name: title,
          source: 'generator',
          frames,
          script: currentScript,
        });
        window.location.href = '/tools/wavetable-bridge/?handoff=1';
      } catch {
        window.location.href = '/tools/wavetable-bridge/';
      }
    }));
  }
  $('[data-copy]').addEventListener('click', () => gatedExport(async () => {
    try { await navigator.clipboard.writeText(currentScript); say('Script copied'); }
    catch { scriptBox.select(); say('Select and copy the script'); }
  }));
  // Copying the script text by hand counts as an export too.
  scriptBox.addEventListener('copy', (e) => {
    if (scriptLocked(exportLimit)) { e.preventDefault(); showUhmLimit(); return; }
    const record = { filename: currentFileName(), csv: currentScript };
    const allowed = allowProfileExport(record, exportLimit);
    if (allowed !== true) {
      e.preventDefault();
      Promise.resolve(allowed).then(async (ok) => {
        if (ok) { try { await navigator.clipboard.writeText(currentScript); say('Script copied'); } catch { /* ignore */ } renderScriptBox(); }
        else { renderScriptBox(); showUhmLimit(); }
      });
    }
  });

  // ---------- audio ----------
  let ctx = null;
  let master = null;
  let waves = [];
  const voices = new Map(); // key -> { oscA, oscB, mixA, mixB, gain, midi }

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
    // Lazy cache: build PeriodicWave only for frames actually played/scrubbed
    waves = new Array(frames.length).fill(null);
    updateVoices();
  }
  function waveAt(i) {
    if (!ctx || !frames.length) return null;
    const idx = Math.max(0, Math.min(frames.length - 1, i));
    if (!waves[idx]) {
      const { real, imag } = harmonics(frames[idx], 128);
      waves[idx] = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
    }
    return waves[idx];
  }
  function wavePair() {
    const n = frames.length;
    const x = position * (n - 1);
    const i = Math.floor(x);
    return { a: waveAt(i), b: waveAt(Math.min(n - 1, i + 1)), t: x - i };
  }
  function updateVoices() {
    if (!ctx || !frames.length || !voices.size) return;
    const { a, b, t } = wavePair();
    if (!a || !b) return;
    // Linear crossfade matches 2D frame interpolation and avoids the +3 dB
    // equal-power bump on correlated adjacent wavetable frames.
    const gainA = 1 - t;
    const gainB = t;
    for (const v of voices.values()) {
      v.oscA.setPeriodicWave(a);
      v.oscB.setPeriodicWave(b);
      v.mixA.gain.setTargetAtTime(gainA, ctx.currentTime, 0.01);
      v.mixB.gain.setTargetAtTime(gainB, ctx.currentTime, 0.01);
      if (v.oscA2 && v.oscB2) {
        v.oscA2.setPeriodicWave(a);
        v.oscB2.setPeriodicWave(b);
        v.mixA2.gain.setTargetAtTime(gainA, ctx.currentTime, 0.01);
        v.mixB2.gain.setTargetAtTime(gainB, ctx.currentTime, 0.01);
      }
    }
  }
  function noteOn(key, midi, velocity = 0.85) {
    ensureAudio();
    if (!ctx || voices.has(key)) return;
    const { a, b, t } = wavePair();
    const baseHz = midiHz(midi);
    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    oscA.setPeriodicWave(a);
    oscB.setPeriodicWave(b);
    oscA.frequency.value = baseHz;
    oscB.frequency.value = baseHz;
    if (voiceUnison) {
      oscA.detune.value = -9;
      oscB.detune.value = -9;
    }
    const mixA = ctx.createGain();
    const mixB = ctx.createGain();
    mixA.gain.value = 1 - t;
    mixB.gain.value = t;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    const peak = (voiceUnison ? 0.17 : 0.24) * Math.max(0.15, Math.min(1, velocity));

    if (voicePatch === 'pluck') {
      filter.Q.value = 2.4;
      filter.frequency.setValueAtTime(5400, now);
      filter.frequency.exponentialRampToValueAtTime(420, now + 0.42);
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(peak * 1.15, now + 0.005);
      gain.gain.exponentialRampToValueAtTime(peak * 0.22, now + 0.5);
    } else if (voicePatch === 'pad') {
      filter.Q.value = 1.4;
      filter.frequency.setValueAtTime(520, now);
      filter.frequency.exponentialRampToValueAtTime(3800, now + 0.65);
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.28);
    } else {
      filter.Q.value = 0.7;
      filter.frequency.setValueAtTime(18000, now);
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.008);
    }

    const extras = [];
    let oscA2 = null;
    let oscB2 = null;
    let mixA2 = null;
    let mixB2 = null;

    if (voiceUnison && typeof ctx.createStereoPanner === 'function') {
      const panL = ctx.createStereoPanner();
      panL.pan.value = -0.45;
      oscA.connect(mixA).connect(panL).connect(filter);
      oscB.connect(mixB).connect(panL);
      extras.push(panL);

      oscA2 = ctx.createOscillator();
      oscB2 = ctx.createOscillator();
      oscA2.setPeriodicWave(a);
      oscB2.setPeriodicWave(b);
      oscA2.frequency.value = baseHz;
      oscB2.frequency.value = baseHz;
      oscA2.detune.value = 9;
      oscB2.detune.value = 9;
      mixA2 = ctx.createGain();
      mixB2 = ctx.createGain();
      mixA2.gain.value = 1 - t;
      mixB2.gain.value = t;
      const panR = ctx.createStereoPanner();
      panR.pan.value = 0.45;
      oscA2.connect(mixA2).connect(panR).connect(filter);
      oscB2.connect(mixB2).connect(panR);
      oscA2.start();
      oscB2.start();
      extras.push(oscA2, oscB2, mixA2, mixB2, panR);
    } else {
      oscA.connect(mixA).connect(filter);
      oscB.connect(mixB).connect(filter);
    }

    filter.connect(gain);
    gain.connect(master);
    oscA.start();
    oscB.start();
    voices.set(key, { oscA, oscB, mixA, mixB, oscA2, oscB2, mixA2, mixB2, filter, gain, extras, midi });
    markKey(midi, true);
  }
  function noteOff(key) {
    const v = voices.get(key);
    if (!v) return;
    voices.delete(key);
    const now = ctx.currentTime;
    const relTau = voicePatch === 'pad' ? 0.14 : 0.035;
    const stopAfter = voicePatch === 'pad' ? 0.85 : 0.3;
    v.gain.gain.cancelScheduledValues(now);
    v.gain.gain.setTargetAtTime(0, now, relTau);
    v.oscA.stop(now + stopAfter);
    v.oscB.stop(now + stopAfter);
    if (v.oscA2) v.oscA2.stop(now + stopAfter);
    if (v.oscB2) v.oscB2.stop(now + stopAfter);
    const release = () => {
      try { v.oscA.disconnect(); } catch { /* already gone */ }
      try { v.oscB.disconnect(); } catch { /* already gone */ }
      try { v.mixA.disconnect(); } catch { /* already gone */ }
      try { v.mixB.disconnect(); } catch { /* already gone */ }
      try { v.filter?.disconnect(); } catch { /* already gone */ }
      try { v.gain.disconnect(); } catch { /* already gone */ }
      for (const node of v.extras || []) {
        try { node.disconnect(); } catch { /* already gone */ }
      }
    };
    v.oscA.addEventListener('ended', release, { once: true });
    const stillHeld = [...voices.values()].some((other) => other.midi === v.midi);
    markKey(v.midi, stillHeld);
  }
  function stopAll() { for (const k of [...voices.keys()]) noteOff(k); }
  $('[data-stop]').addEventListener('click', stopAll);
  $('[data-voice-patch]')?.addEventListener('change', (e) => {
    voicePatch = e.target.value || 'dry';
  });
  const unisonBtn = $('[data-voice-unison]');
  unisonBtn?.addEventListener('click', () => {
    voiceUnison = !voiceUnison;
    unisonBtn.setAttribute('aria-pressed', String(voiceUnison));
  });
  $('[data-volume]').addEventListener('input', (e) => {
    volume = Number(e.target.value) / 100;
    $('[data-vol-out]').textContent = `${e.target.value}%`;
    if (master) master.gain.setTargetAtTime(volume * 0.5, ctx.currentTime, 0.01);
  });

  // ---------- Web MIDI (optional) ----------
  const midiStatus = $('[data-midi-status]');
  if (typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function') {
    navigator.requestMIDIAccess().then((access) => {
      const bindInputs = () => {
        let connected = 0;
        for (const input of access.inputs.values()) {
          if (input.state === 'connected') connected++;
          input.onmidimessage = (ev) => {
            const [st, d1, d2] = ev.data || [];
            const cmd = st & 0xf0;
            if (cmd === 0x90 && d2 > 0) noteOn(`m${d1}`, d1, d2 / 127);
            else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) noteOff(`m${d1}`);
            else if (cmd === 0xb0 && d1 === 1) {
              // Mod wheel controls morph position.
              if (lfoOn) stopLfo();
              setPosition(d2 / 127);
            }
          };
        }
        if (midiStatus) {
          midiStatus.hidden = connected === 0;
          midiStatus.textContent = connected ? `MIDI connected (${connected})` : '';
        }
      };
      bindInputs();
      access.onstatechange = bindInputs;
    }).catch(() => { /* Web MIDI unavailable or denied */ });
  }

  // ---------- piano strip (pointer-capture touch & mouse glide) ----------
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

  const pointerNotes = new Map(); // pointerId -> midi
  function keyAtPoint(x, y) {
    const el = document.elementFromPoint(x, y);
    const key = el?.closest?.('[data-midi]');
    return key && keysBox.contains(key) ? Number(key.dataset.midi) : null;
  }
  keysBox.addEventListener('pointerdown', (e) => {
    const k = e.target.closest('[data-midi]');
    if (!k) return;
    e.preventDefault();
    try { keysBox.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const m = Number(k.dataset.midi);
    pointerNotes.set(e.pointerId, m);
    noteOn(`p${e.pointerId}`, m);
  });
  keysBox.addEventListener('pointermove', (e) => {
    if (!pointerNotes.has(e.pointerId)) return;
    const prev = pointerNotes.get(e.pointerId);
    const next = keyAtPoint(e.clientX, e.clientY);
    if (next == null || next === prev) return;
    noteOff(`p${e.pointerId}`);
    pointerNotes.set(e.pointerId, next);
    noteOn(`p${e.pointerId}`, next);
  });
  const endPointer = (e) => {
    if (!pointerNotes.has(e.pointerId)) return;
    pointerNotes.delete(e.pointerId);
    noteOff(`p${e.pointerId}`);
  };
  keysBox.addEventListener('pointerup', endPointer);
  keysBox.addEventListener('pointercancel', endPointer);
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', endPointer);

  function setOctave(d) {
    stopAll();
    octave = Math.max(-2, Math.min(2, octave + d));
    buildKeys();
  }
  for (const b of root.querySelectorAll('[data-oct]')) b.addEventListener('click', () => setOctave(Number(b.dataset.oct)));

  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z' && !isTyping(e.target)) {
      e.preventDefault();
      if (e.shiftKey) {
        const next = history.redo();
        if (next) { applySnapshot(next, { settle: true }); say('Redo'); }
      } else {
        const prev = history.undo();
        if (prev) { applySnapshot(prev, { settle: true }); say('Undo'); }
      }
      return;
    }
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
  window.addEventListener('blur', () => { stopAll(); stopLfo(); });

  // ---------- update ----------
  function syncAfterRender() {
    syncControls();
    renderScriptBox();
    draw();
    buildWaves();
  }

  let pendingModFrame = 0;
  function scheduleModUpdate() {
    if (pendingModFrame) return;
    pendingModFrame = requestAnimationFrame(() => {
      pendingModFrame = 0;
      applyModsOnly({ record: false });
    });
  }

  function applyModsOnly({ record = false, settle = false } = {}) {
    if (!baseFrames.length) {
      renderActive({ record, settle });
      return;
    }
    frames = applyModifiersFast(baseFrames, mods);
    currentScript = appendModifiersToScript(baseScript, mods);
    if (record) history.commit(snapshot());
    else if (settle) history.settle(snapshot());
    syncAfterRender();
  }

  function renderActive({ record = false, settle = false } = {}) {
    if (custom) {
      const checked = validateAndRender(custom.script);
      if (!checked.ok) return false;
      baseFrames = checked.frames;
      baseScript = custom.script;
    } else {
      baseFrames = renderFrames(params);
      baseScript = generateScript(params);
    }
    frames = applyModifiersFast(baseFrames, mods);
    currentScript = appendModifiersToScript(baseScript, mods);
    if (record) history.commit(snapshot());
    else if (settle) history.settle(snapshot());
    syncAfterRender();
    return true;
  }

  function update({ record = false, settle = false } = {}) {
    renderActive({ record, settle });
  }

  buildKeys();
  refreshPresets();
  update({ settle: true });

  // Receive 1-click handoff from Wavetable Bridge (/tools/wavetable-generator/?handoff=1)
  if (new URLSearchParams(window.location.search).get('handoff') === '1') {
    loadHandoffWavetable().then((rec) => {
      if (!rec) return;
      let scriptToLoad = rec.script;
      if (!scriptToLoad || !validateAndRender(scriptToLoad).ok) {
        const conv = framesToUhm(rec.frames, {
          keyframes: Math.min(8, Math.max(2, rec.frames.length)),
          harmonics: 28,
          numFrames: rec.frames.length === 1 ? 1 : 64,
          name: rec.name,
        });
        scriptToLoad = conv.script;
      }
      if (loadCustomScript({
        title: rec.name,
        summary: `Sent from Wavetable Bridge (${rec.frames.length} frames)`,
        prompt: '',
        techniques: ['Wavetable Bridge handoff'],
        script: scriptToLoad,
      }, { record: true })) {
        say(`Loaded "${rec.name}" from Wavetable Bridge`);
      }
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('handoff');
        window.history.replaceState(null, '', url.pathname + url.search);
      } catch { /* ignore */ }
    });
  }
  void renderScript;
}
