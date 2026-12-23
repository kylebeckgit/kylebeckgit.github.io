/**
 * Interactive browser UI for Tonverk Sample-Chain & Multisample Forger (/tools/sample-forge/).
 * Powered by the shared audio-source panel (Lyria 4 + Free Flow Source Pool + Local Audio + Unified Source Tray).
 */

import { mountAudioSourcePanel } from '../audio-source/panel.js';
import {
  buildElmultiToml,
  buildIndividualHitsZip,
  buildMultisampleZip,
  buildSampleChainWav,
  buildStereoWavBytes,
  detectTransientSlices,
  extractMultisampleZones,
  midiToNoteName,
  processImpulseResponse,
  slugifyName,
} from './forge.js';

const BLACK_NOTES = new Set([1, 3, 6, 8, 10]);

function downloadBlob(filename, bytes, mime) {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

export function mountSampleForge(app) {
  if (!app || typeof document === 'undefined') return;
  const $ = (s) => app.querySelector(s);
  const $$ = (s) => [...app.querySelectorAll(s)];

  let audioCtx = null;
  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error('Web Audio unavailable.');
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  const state = {
    mode: 'chain', // 'chain' | 'multisample' | 'ir'
    sourceSamples: null,
    sourceRate: 48000,
    sourceTitle: 'Sample Forge',
    slices: [],
    zones: [],
    irData: null,
    auditionTimer: 0,
    activeVoices: new Map(),
  };

  const modeBtns = $$('[data-forge-mode]');
  const chainPane = $('[data-forge-pane="chain"]');
  const multiPane = $('[data-forge-pane="multisample"]');
  const irPane = $('[data-forge-pane="ir"]');

  // Chain controls
  const kitNameEl = $('[data-fg-kit-name]');
  const slotCountEl = $('[data-fg-slots]');
  const sensEl = $('[data-fg-sens]');
  const sensOut = $('[data-fg-sens-out]');
  const minGapEl = $('[data-fg-gap]');
  const minGapOut = $('[data-fg-gap-out]');
  const bitDepthEl = $('[data-fg-bits]');
  const normEl = $('[data-fg-norm]');
  const padsWrap = $('[data-fg-pads]');
  const chainMetaEl = $('[data-fg-chain-meta]');
  const chainStatusEl = $('[data-fg-chain-status]');
  const auditionBtn = $('[data-fg-audition]');
  const dlChainBtn = $('[data-fg-dl-chain]');
  const dlHitsBtn = $('[data-fg-dl-hits]');

  // Multisample controls
  const instNameEl = $('[data-fg-inst-name]');
  const maxZonesEl = $('[data-fg-max-zones]');
  const maxZonesOut = $('[data-fg-max-zones-out]');
  const zonesWrap = $('[data-fg-zones]');
  const keysWrap = $('[data-fg-keys]');
  const tomlBox = $('[data-fg-toml]');
  const multiMetaEl = $('[data-fg-multi-meta]');
  const multiStatusEl = $('[data-fg-multi-status]');
  const dlMultiBtn = $('[data-fg-dl-multi]');

  // IR controls
  const irNameEl = $('[data-fg-ir-name]');
  const irDecayEl = $('[data-fg-ir-decay]');
  const irDecayOut = $('[data-fg-ir-decay-out]');
  const irFadeEl = $('[data-fg-ir-fade]');
  const irFadeOut = $('[data-fg-ir-fade-out]');
  const irWidthEl = $('[data-fg-ir-width]');
  const irWidthOut = $('[data-fg-ir-width-out]');
  const irBitsEl = $('[data-fg-ir-bits]');
  const irMetaEl = $('[data-fg-ir-meta]');
  const irStatusEl = $('[data-fg-ir-status]');
  const irTestSnareBtn = $('[data-fg-ir-test-snare]');
  const irTestPluckBtn = $('[data-fg-ir-test-pluck]');
  const dlIrBtn = $('[data-fg-dl-ir]');

  function stopAudition() {
    clearTimeout(state.auditionTimer);
    state.auditionTimer = 0;
    for (const p of $$('.fg-pad.is-playing')) p.classList.remove('is-playing');
  }

  function playOneShot(samples, sampleRate, playbackRate = 1, { loop = false, loopStart = 0, loopEnd = 0 } = {}) {
    const ctx = ensureAudio();
    const buf = ctx.createBuffer(1, samples.length, sampleRate);
    buf.getChannelData(0).set(samples);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = playbackRate;
    if (loop && loopEnd > loopStart) {
      src.loop = true;
      src.loopStart = loopStart / sampleRate;
      src.loopEnd = loopEnd / sampleRate;
    }
    const gain = ctx.createGain();
    gain.gain.value = 0.85;
    src.connect(gain).connect(ctx.destination);
    src.start();
    return { src, gain, ctx };
  }

  function renderChainPads() {
    if (!padsWrap) return;
    if (!state.slices.length) {
      padsWrap.replaceChildren();
      if (chainMetaEl) chainMetaEl.textContent = 'Load a starter pool kit, drop audio, or generate an AI kit above to slice hits.';
      if (dlChainBtn) dlChainBtn.disabled = true;
      if (dlHitsBtn) dlHitsBtn.disabled = true;
      if (auditionBtn) auditionBtn.disabled = true;
      return;
    }

    const enabledCount = state.slices.filter((s) => s.enabled).length;
    const slots = Number(slotCountEl?.value || 16);
    if (chainMetaEl) {
      chainMetaEl.textContent = `${enabledCount} active hit${enabledCount === 1 ? '' : 's'} ready → ${slots}-slot 48 kHz equal-grid WAV chain.`;
    }
    if (dlChainBtn) dlChainBtn.disabled = enabledCount === 0;
    if (dlHitsBtn) dlHitsBtn.disabled = enabledCount === 0;
    if (auditionBtn) auditionBtn.disabled = enabledCount === 0;

    padsWrap.replaceChildren(...state.slices.map((slice, idx) => {
      const card = document.createElement('div');
      card.className = `fg-pad${slice.enabled ? '' : ' is-muted'}`;
      card.dataset.padIndex = String(idx);

      const top = document.createElement('div');
      top.className = 'fg-pad-top';
      const title = document.createElement('span');
      title.textContent = slice.label;
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'fg-pad-toggle';
      toggle.textContent = slice.enabled ? 'Mute' : 'Enable';
      toggle.addEventListener('click', () => {
        slice.enabled = !slice.enabled;
        renderChainPads();
      });
      top.append(title, toggle);

      const meta = document.createElement('span');
      meta.className = 'fg-pad-meta';
      meta.textContent = `${slice.durationMs} ms · @${slice.startSec.toFixed(2)}s`;

      const play = document.createElement('button');
      play.type = 'button';
      play.className = 'btn fg-pad-play';
      play.textContent = 'Play hit';
      play.addEventListener('click', () => {
        stopAudition();
        card.classList.add('is-playing');
        const v = playOneShot(slice.samples, slice.sampleRate);
        v.src.onended = () => card.classList.remove('is-playing');
      });

      card.append(top, meta, play);
      return card;
    }));
  }

  function recomputeChain() {
    if (!state.sourceSamples) {
      state.slices = [];
      renderChainPads();
      return;
    }
    try {
      const slots = Number(slotCountEl?.value || 16);
      const sensitivity = Number(sensEl?.value || 0.55);
      const minGapMs = Number(minGapEl?.value || 140);
      const normalizeEach = Boolean(normEl?.checked);
      state.slices = detectTransientSlices(state.sourceSamples, state.sourceRate, {
        maxSlices: slots,
        sensitivity,
        minGapMs,
        normalizeEach,
      });
      if (chainStatusEl) chainStatusEl.textContent = '';
    } catch (err) {
      state.slices = [];
      if (chainStatusEl) chainStatusEl.textContent = err?.message || 'Could not detect slices in this audio.';
    }
    renderChainPads();
  }

  function renderMultisampleUI() {
    if (zonesWrap) {
      zonesWrap.replaceChildren(...state.zones.map((z, idx) => {
        const chip = document.createElement('div');
        chip.className = 'fg-zone';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'fg-zone-play';
        btn.textContent = z.noteName;
        btn.title = `Audition ${z.noteName} (${Math.round(z.hz)} Hz)`;
        btn.addEventListener('click', () => playOneShot(z.samples, z.sampleRate));

        const sub = document.createElement('span');
        sub.className = 'fg-zone-sub';
        sub.textContent = `${Math.round(z.hz)} Hz · ${z.durationSec.toFixed(2)}s${z.loopable ? ' · loop' : ''}`;

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'fg-zone-del';
        del.setAttribute('aria-label', `Remove ${z.noteName} zone`);
        del.textContent = '×';
        del.addEventListener('click', () => {
          state.zones.splice(idx, 1);
          renderMultisampleUI();
        });

        chip.append(btn, sub, del);
        return chip;
      }));
    }

    const name = instNameEl?.value.trim() || state.sourceTitle || 'Tonverk Instrument';
    if (state.zones.length) {
      if (multiMetaEl) {
        const low = state.zones[0].noteName;
        const high = state.zones[state.zones.length - 1].noteName;
        multiMetaEl.textContent = `${state.zones.length} pitched zone${state.zones.length === 1 ? '' : 's'} (${low}–${high}) ready for Elektron Tonverk (.elmulti + .sfz + 48 kHz WAVs).`;
      }
      if (tomlBox) tomlBox.value = buildElmultiToml(name, state.zones);
      if (dlMultiBtn) dlMultiBtn.disabled = false;
    } else {
      if (multiMetaEl) multiMetaEl.textContent = 'Load Prepared piano harp from the starter pool, drop a sparse melodic recording, or generate an AI multisample above.';
      if (tomlBox) tomlBox.value = '';
      if (dlMultiBtn) dlMultiBtn.disabled = true;
    }
    buildKeyboard();
  }

  function recomputeMultisample() {
    if (!state.sourceSamples) {
      state.zones = [];
      renderMultisampleUI();
      return;
    }
    try {
      const name = instNameEl?.value.trim() || state.sourceTitle || 'Tonverk Instrument';
      const maxZones = Number(maxZonesEl?.value || 12);
      state.zones = extractMultisampleZones(state.sourceSamples, state.sourceRate, {
        maxZones,
        instrumentName: name,
      });
      if (multiStatusEl) multiStatusEl.textContent = '';
    } catch (err) {
      state.zones = [];
      if (multiStatusEl) multiStatusEl.textContent = err?.message || 'Could not detect pitched notes in this audio.';
    }
    renderMultisampleUI();
  }

  function nearestZone(midi) {
    if (!state.zones.length) return null;
    let best = state.zones[0];
    let bestDiff = Math.abs(midi - best.midi);
    for (let i = 1; i < state.zones.length; i += 1) {
      const d = Math.abs(midi - state.zones[i].midi);
      if (d < bestDiff) {
        bestDiff = d;
        best = state.zones[i];
      }
    }
    return best;
  }

  function noteDown(midi, keyEl) {
    const z = nearestZone(midi);
    if (!z) return;
    noteUp(midi);
    const rate = Math.pow(2, (midi - z.midi) / 12);
    const voice = playOneShot(z.samples, z.sampleRate, rate, {
      loop: z.loopable,
      loopStart: z.loopStart,
      loopEnd: z.loopEnd,
    });
    state.activeVoices.set(midi, { ...voice, keyEl });
    keyEl?.classList.add('is-down');
  }

  function noteUp(midi) {
    const v = state.activeVoices.get(midi);
    if (!v) return;
    state.activeVoices.delete(midi);
    v.keyEl?.classList.remove('is-down');
    try {
      const now = v.ctx.currentTime;
      v.gain.gain.cancelScheduledValues(now);
      v.gain.gain.setValueAtTime(v.gain.gain.value, now);
      v.gain.gain.linearRampToValueAtTime(0.0001, now + 0.14);
      v.src.stop(now + 0.16);
    } catch { /* ended */ }
  }

  function buildKeyboard() {
    if (!keysWrap) return;
    const zoneSet = new Set(state.zones.map((z) => z.midi));
    const startMidi = 36; // C2
    const endMidi = 72; // C5
    const whites = [];
    for (let m = startMidi; m <= endMidi; m += 1) {
      if (!BLACK_NOTES.has(m % 12)) whites.push(m);
    }
    const wPct = 100 / whites.length;
    const frag = document.createDocumentFragment();
    let whiteIdx = 0;
    for (let m = startMidi; m <= endMidi; m += 1) {
      const isBlack = BLACK_NOTES.has(m % 12);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `fg-key ${isBlack ? 'black' : 'white'}${zoneSet.has(m) ? ' is-zone' : ''}`;
      btn.setAttribute('aria-label', midiToNoteName(m));
      if (!isBlack) {
        btn.style.left = `${whiteIdx * wPct}%`;
        btn.style.width = `${wPct}%`;
        if (m % 12 === 0) btn.textContent = midiToNoteName(m);
        whiteIdx += 1;
      } else {
        btn.style.left = `${(whiteIdx - 0.34) * wPct}%`;
        btn.style.width = `${wPct * 0.68}%`;
      }
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        noteDown(m, btn);
      });
      const release = () => noteUp(m);
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointerleave', release);
      btn.addEventListener('pointercancel', release);
      frag.appendChild(btn);
    }
    keysWrap.replaceChildren(frag);
  }

  function recomputeIr() {
    if (!state.sourceSamples) {
      state.irData = null;
      if (irTestSnareBtn) irTestSnareBtn.disabled = true;
      if (irTestPluckBtn) irTestPluckBtn.disabled = true;
      if (dlIrBtn) dlIrBtn.disabled = true;
      return;
    }
    try {
      state.irData = processImpulseResponse(state.sourceSamples, state.sourceRate, {
        maxDurationSec: Number(irDecayEl?.value || 4.0),
        fadeOutMs: Number(irFadeEl?.value || 180),
        stereoWidth: Number(irWidthEl?.value || 65) / 100,
        normalize: true,
        targetSampleRate: 48000,
      });
      if (irMetaEl) {
        irMetaEl.textContent = `Ready: ${state.irData.durationSec.toFixed(2)}s stereo IR @ 48 kHz (${Math.round(Number(irWidthEl?.value || 65))}% stereo width). Test with a dry snare or pluck below.`;
      }
      if (irTestSnareBtn) irTestSnareBtn.disabled = false;
      if (irTestPluckBtn) irTestPluckBtn.disabled = false;
      if (dlIrBtn) dlIrBtn.disabled = false;
    } catch (err) {
      state.irData = null;
      if (irMetaEl) irMetaEl.textContent = err?.message || 'Could not process impulse response.';
      if (irTestSnareBtn) irTestSnareBtn.disabled = true;
      if (irTestPluckBtn) irTestPluckBtn.disabled = true;
      if (dlIrBtn) dlIrBtn.disabled = true;
    }
  }

  function auditionIrConvolve(kind = 'snare') {
    if (!state.irData) return;
    const ctx = ensureAudio();
    const irBuf = ctx.createBuffer(2, state.irData.length, state.irData.sampleRate);
    irBuf.getChannelData(0).set(state.irData.left);
    irBuf.getChannelData(1).set(state.irData.right);

    const conv = ctx.createConvolver();
    conv.buffer = irBuf;
    const wetGain = ctx.createGain();
    wetGain.gain.value = 0.72;
    const dryGain = ctx.createGain();
    dryGain.gain.value = 0.35;
    conv.connect(wetGain).connect(ctx.destination);
    dryGain.connect(ctx.destination);

    // Synthesize a clean dry test transient (snare hit or plucked string)
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * (kind === 'snare' ? 0.14 : 0.32));
    const dryBuf = ctx.createBuffer(1, len, sr);
    const d = dryBuf.getChannelData(0);
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      if (kind === 'snare') {
        const body = Math.sin(2 * Math.PI * 195 * t) * Math.exp(-t * 36);
        const snap = (Math.random() * 2 - 1) * Math.exp(-t * 24);
        d[i] = (body * 0.55 + snap * 0.65) * 0.85;
      } else {
        const f0 = 329.63; // E4
        const v = (Math.sin(2 * Math.PI * f0 * t)
          + 0.48 * Math.sin(2 * Math.PI * f0 * 2 * t)
          + 0.22 * Math.sin(2 * Math.PI * f0 * 3 * t)) * Math.exp(-t * 11);
        d[i] = v * 0.55;
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = dryBuf;
    src.connect(conv);
    src.connect(dryGain);
    src.start();
  }

  function setMode(nextMode) {
    state.mode = nextMode === 'multisample' ? 'multisample' : nextMode === 'ir' ? 'ir' : 'chain';
    for (const b of modeBtns) {
      const on = b.dataset.forgeMode === state.mode;
      b.setAttribute('aria-pressed', String(on));
    }
    if (chainPane) chainPane.hidden = state.mode !== 'chain';
    if (multiPane) multiPane.hidden = state.mode !== 'multisample';
    if (irPane) irPane.hidden = state.mode !== 'ir';
    if (state.sourceSamples) {
      if (state.mode === 'chain') recomputeChain();
      else if (state.mode === 'multisample') recomputeMultisample();
      else recomputeIr();
    }
  }

  for (const b of modeBtns) {
    b.addEventListener('click', () => setMode(b.dataset.forgeMode));
  }

  // Mount shared Lyria 4 + Flow Source Pool + Unified Source Tray panel
  const audioEl = $('[data-forge-audio-source]');
  const host = window.location.hostname;
  const local = host === 'localhost' || host === '127.0.0.1';
  const apiBase = (app.dataset.api || (local ? 'http://127.0.0.1:8788' : '')).replace(/\/$/, '');
  const membersApi = (app.dataset.members || 'https://members.kyle-beck.com').replace(/\/$/, '');

  const forgeSource = mountAudioSourcePanel(audioEl, {
    target: 'chain',
    getTarget: () => state.mode,
    toolId: 'forge',
    apiBase,
    membersApi,
    defaultSliceSec: 12,
    minSliceSec: 1.0,
    maxSliceSec: 45,
    resynthLabel: 'Re-analyze slice',
    reimaginePlaceholder: 'Reimagine this clip into a sibling kit or solo instrument with AI...',
    chips: [
      { label: 'Ceramic & wood kit', prompt: 'Sparse dry close-mic ceramic bowls, wooden clacks, muted frame drum thumps, and brushed metal hits with clean silent gaps between each strike' },
      { label: 'Analog FM percussion', prompt: 'Dry modular FM drum kit hits: punchy sub kicks, metallic rims, crisp noise snaps, and zappy toms separated by brief silence' },
      { label: 'Found-object Foley kit', prompt: 'Close-mic studio Foley percussion one-shots: glass taps, spring twangs, paper tears, and metal scrapes with silence between hits' },
      { label: 'Prepared piano multisample', prompt: 'Solo prepared piano playing 8 slow sustained single notes stepping from low C2 up to C4, clean dry studio decay with silence between each note, no chords' },
      { label: 'Bowed glass harp notes', prompt: 'Solo glass harmonica and bowed crystal playing 8 spaced single sustained notes from low to high registers with silent gaps between notes' },
      { label: 'Ice cathedral reverb (IR)', prompt: 'Single crisp dry impulse clap decaying into a cavernous crystalline ice cathedral hall with shimmering high harmonics' },
    ],
    refineChips: [
      { label: 'Isolate percussion', stem: 'drums and percussion' },
      { label: 'Isolate melodic solo', stem: 'solo melodic instrument' },
      { label: 'Drier / less reverb', prompt: 'Make the capture bone dry with tighter silent gaps between hits or notes' },
      { label: 'More metallic', prompt: 'Shift the materials toward resonant bronze, steel, and glass' },
    ],
    onResynthesize(slice) {
      state.sourceSamples = slice.samples;
      state.sourceRate = slice.sampleRate;
      state.sourceTitle = slice.title || 'Sample Forge';
      if (kitNameEl && !kitNameEl.dataset.dirty) kitNameEl.value = state.sourceTitle;
      if (instNameEl && !instNameEl.dataset.dirty) instNameEl.value = state.sourceTitle;
      if (irNameEl && !irNameEl.dataset.dirty) irNameEl.value = state.sourceTitle;
      if (state.mode === 'chain') recomputeChain();
      else if (state.mode === 'multisample') recomputeMultisample();
      else recomputeIr();
    },
  });

  // Chain control bindings
  kitNameEl?.addEventListener('input', () => { kitNameEl.dataset.dirty = '1'; });
  instNameEl?.addEventListener('input', () => {
    instNameEl.dataset.dirty = '1';
    if (state.zones.length) renderMultisampleUI();
  });
  sensEl?.addEventListener('input', () => {
    if (sensOut) sensOut.textContent = Number(sensEl.value).toFixed(2);
    recomputeChain();
  });
  minGapEl?.addEventListener('input', () => {
    if (minGapOut) minGapOut.textContent = `${minGapEl.value} ms`;
    recomputeChain();
  });
  slotCountEl?.addEventListener('change', recomputeChain);
  normEl?.addEventListener('change', recomputeChain);
  maxZonesEl?.addEventListener('input', () => {
    if (maxZonesOut) maxZonesOut.textContent = maxZonesEl.value;
    recomputeMultisample();
  });

  auditionBtn?.addEventListener('click', () => {
    const active = state.slices.map((s, idx) => ({ s, idx })).filter(({ s }) => s.enabled);
    if (!active.length) return;
    stopAudition();
    let step = 0;
    const next = () => {
      if (step >= active.length) { stopAudition(); return; }
      const { s, idx } = active[step];
      for (const p of $$('.fg-pad.is-playing')) p.classList.remove('is-playing');
      const card = padsWrap?.querySelector(`[data-pad-index="${idx}"]`);
      card?.classList.add('is-playing');
      playOneShot(s.samples, s.sampleRate);
      step += 1;
      state.auditionTimer = setTimeout(next, Math.max(160, Math.min(480, s.durationMs + 70)));
    };
    next();
  });

  dlChainBtn?.addEventListener('click', () => {
    try {
      const slots = Number(slotCountEl?.value || 16);
      const bitDepth = Number(bitDepthEl?.value || 16);
      const res = buildSampleChainWav(state.slices, {
        sampleRate: 48000,
        slotCount: slots,
        bitDepth,
        normalizeEach: Boolean(normEl?.checked),
      });
      const base = slugifyName(kitNameEl?.value || state.sourceTitle, 'tonverk-chain');
      const filename = `${base}-${res.slotCount}chain-48k-${res.bitDepth}bit.wav`;
      downloadBlob(filename, res.wavBytes, 'audio/wav');
      if (chainStatusEl) {
        chainStatusEl.textContent = `Exported ${filename} (${res.slotCount} uniform ${res.slotMs} ms slots · ${res.totalDurationSec.toFixed(2)}s @ 48 kHz).`;
      }
    } catch (err) {
      if (chainStatusEl) chainStatusEl.textContent = err?.message || 'Could not export sample chain.';
    }
  });

  dlHitsBtn?.addEventListener('click', async () => {
    try {
      const res = await buildIndividualHitsZip(kitNameEl?.value || state.sourceTitle, state.slices, { sampleRate: 48000 });
      downloadBlob(res.filename, res.zipBytes, 'application/zip');
      if (chainStatusEl) chainStatusEl.textContent = `Exported ${res.filename} (${res.fileCount} individual 48 kHz WAV hits).`;
    } catch (err) {
      if (chainStatusEl) chainStatusEl.textContent = err?.message || 'Could not export hits zip.';
    }
  });

  dlMultiBtn?.addEventListener('click', async () => {
    try {
      const name = instNameEl?.value.trim() || state.sourceTitle || 'Tonverk Instrument';
      const res = await buildMultisampleZip(name, state.zones, { sampleRate: 48000 });
      downloadBlob(res.filename, res.zipBytes, 'application/zip');
      if (multiStatusEl) {
        multiStatusEl.textContent = `Exported ${res.filename} (${state.zones.length} pitched 48 kHz WAVs + .elmulti + .sfz). Copy the folder to your Tonverk SD card.`;
      }
    } catch (err) {
      if (multiStatusEl) multiStatusEl.textContent = err?.message || 'Could not export multisample zip.';
    }
  });

  // IR control bindings
  irNameEl?.addEventListener('input', () => { irNameEl.dataset.dirty = '1'; });
  irDecayEl?.addEventListener('input', () => {
    if (irDecayOut) irDecayOut.textContent = `${Number(irDecayEl.value).toFixed(1)} s`;
    recomputeIr();
  });
  irFadeEl?.addEventListener('input', () => {
    if (irFadeOut) irFadeOut.textContent = `${irFadeEl.value} ms`;
    recomputeIr();
  });
  irWidthEl?.addEventListener('input', () => {
    if (irWidthOut) irWidthOut.textContent = `${irWidthEl.value}%`;
    recomputeIr();
  });
  irTestSnareBtn?.addEventListener('click', () => auditionIrConvolve('snare'));
  irTestPluckBtn?.addEventListener('click', () => auditionIrConvolve('pluck'));
  dlIrBtn?.addEventListener('click', () => {
    if (!state.irData) return;
    try {
      const bitDepth = Number(irBitsEl?.value || 32);
      const bytes = buildStereoWavBytes(state.irData.left, state.irData.right, state.irData.sampleRate, { bitDepth });
      const base = slugifyName(irNameEl?.value || state.sourceTitle, 'space-ir');
      const filename = `${base}-ir-48k-${bitDepth === 32 ? '32f' : '16b'}-stereo.wav`;
      downloadBlob(filename, bytes, 'audio/wav');
      if (irStatusEl) {
        irStatusEl.textContent = `Exported ${filename} (${state.irData.durationSec.toFixed(2)}s stereo @ 48 kHz). Drop directly into Bitwig Convolution or Ableton Hybrid Reverb.`;
      }
    } catch (err) {
      if (irStatusEl) irStatusEl.textContent = err?.message || 'Could not export IR WAV.';
    }
  });

  renderChainPads();
  renderMultisampleUI();
  void forgeSource;
}
