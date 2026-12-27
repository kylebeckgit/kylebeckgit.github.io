import { createAudioEngine } from './audio.js';
import {
  LANES,
  LANE_META,
  PRESET_LIST,
  SLICE_MARKERS,
  STEP_COUNT,
  WAVEFORM_BARS,
  catchMoment,
  clearPattern,
  createState,
  getDot,
  hitsAtStep,
  loadPreset,
  mapDotToVoice,
  neighborDots,
  randomizePattern,
  resyncTransport,
  selectDot,
  setBpm,
  stepIntervalMs,
  toggleMute,
  toggleSolo,
  toggleStep,
  useDotInGroove,
  voiceForLane,
} from './engine.js';

function $(root, selector) {
  return root.querySelector(selector);
}

function $all(root, selector) {
  return [...root.querySelectorAll(selector)];
}

export function mountWalkthrough(root = document.querySelector('[data-moments-walkthrough]')) {
  if (!root) return null;

  const state = createState();
  const audio = createAudioEngine();
  const statusEl = $(root, '[data-audio-status]');
  const wave = $(root, '[data-wave]');
  const tapBtn = $(root, '[data-tap-moment]');
  const playBtn = $(root, '[data-seq-play]');
  const bpmInput = $(root, '[data-bpm]');
  const bpmValue = $(root, '[data-bpm-value]');
  const mapPill = $(root, '[data-map-pill]');
  const useBtn = $(root, '[data-use-groove]');
  const constellation = $(root, '[data-constellation]');
  let timer = null;
  let nextStepAt = 0;
  let previewing = false;

  function setStatus(text) {
    if (statusEl) statusEl.textContent = text;
  }

  async function ensureAudio() {
    setStatus('Loading sounds');
    try {
      await audio.unlock();
      const ok = await audio.load();
      if (!ok) {
        setStatus('Sounds could not load. The groove still edits visually.');
        return false;
      }
      setStatus('Sounds ready');
      return true;
    } catch {
      setStatus('Tap again to enable sound in this browser.');
      return false;
    }
  }

  function playLane(lane) {
    audio.playLane(lane, voiceForLane(state, lane));
  }

  function renderWave() {
    if (!wave) return;
    wave.classList.toggle('is-caught', state.caught);
    $all(wave, '[data-slice]').forEach((marker) => {
      marker.hidden = !state.caught;
    });
  }

  function renderSequencer() {
    for (const lane of LANES) {
      const row = $(root, `[data-lane="${lane}"]`);
      if (!row) continue;
      row.classList.toggle('is-muted', state.mute[lane]);
      row.classList.toggle('is-solo', state.solo[lane]);
      $(row, '[data-mute]')?.setAttribute('aria-pressed', String(state.mute[lane]));
      $(row, '[data-solo]')?.setAttribute('aria-pressed', String(state.solo[lane]));
      for (let step = 0; step < STEP_COUNT; step += 1) {
        const cell = $(row, `[data-step="${step}"]`);
        if (!cell) continue;
        const on = state.pattern[lane][step];
        cell.classList.toggle('is-on', on);
        cell.setAttribute('aria-pressed', String(on));
        cell.classList.toggle('is-playhead', state.playing && state.playhead === step);
      }
    }
    if (playBtn) playBtn.textContent = state.playing ? 'Stop' : 'Play';
    if (bpmInput) bpmInput.value = String(state.bpm);
    if (bpmValue) bpmValue.textContent = `${state.bpm} BPM`;
    $all(root, '[data-preset]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.preset === state.presetId);
    });
  }

  function renderMap() {
    const selected = getDot(state.selectedDotId);
    const voice = mapDotToVoice(selected);
    $all(root, '[data-map-dot]').forEach((btn) => {
      const on = btn.dataset.mapDot === state.selectedDotId;
      btn.classList.toggle('is-selected', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    if (mapPill && voice) mapPill.textContent = voice.pill;
    if (constellation && selected) {
      const neighbors = neighborDots(selected.id);
      constellation.innerHTML = neighbors.map((dot) => (
        `<line x1="${selected.x}" y1="${selected.y}" x2="${dot.x}" y2="${dot.y}"></line>`
      )).join('');
    }
  }

  function render() {
    renderWave();
    renderSequencer();
    renderMap();
  }

  function stopTransport() {
    state.playing = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    renderSequencer();
  }

  function tick() {
    const interval = stepIntervalMs(state.bpm) / 1000;
    const audioReady = audio.isReady();
    const now = performance.now() / 1000;
    const synced = resyncTransport(state.step, nextStepAt, now, interval);
    state.step = synced.step;
    nextStepAt = synced.nextStepAt;
    while (nextStepAt <= now + 0.12) {
      const step = state.step;
      state.playhead = step;
      if (audioReady) {
        for (const lane of hitsAtStep(state, step)) {
          const delay = Math.max(0, nextStepAt - performance.now() / 1000);
          audio.playLane(lane, voiceForLane(state, lane), delay);
        }
      }
      state.step = (state.step + 1) % STEP_COUNT;
      nextStepAt += interval;
    }
    renderSequencer();
  }

  async function startTransport() {
    await ensureAudio();
    state.playing = true;
    state.step = 0;
    state.playhead = 0;
    nextStepAt = performance.now() / 1000 + 0.05;
    if (timer) clearInterval(timer);
    timer = setInterval(tick, 25);
    tick();
  }

  async function auditionCatch() {
    const ok = await ensureAudio();
    if (!ok || previewing) return;
    previewing = true;
    LANES.forEach((lane, index) => {
      audio.playLane(lane, voiceForLane(state, lane), index * 0.22);
    });
    setTimeout(() => {
      previewing = false;
    }, 1000);
  }

  tapBtn?.addEventListener('click', async () => {
    catchMoment(state);
    render();
    $(root, '[data-step-panel="groove"]')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    $all(root, '[data-step-tab]').forEach((tab) => {
      const on = tab.dataset.stepTab === 'groove';
      tab.classList.toggle('is-active', on);
      tab.setAttribute('aria-selected', String(on));
    });
    await auditionCatch();
  });

  $all(root, '[data-slice]').forEach((marker) => {
    marker.addEventListener('click', async () => {
      await ensureAudio();
      playLane(marker.dataset.slice);
    });
  });

  $all(root, '[data-step]').forEach((cell) => {
    cell.addEventListener('click', async () => {
      const lane = cell.closest('[data-lane]')?.dataset.lane;
      const step = Number(cell.dataset.step);
      toggleStep(state, lane, step);
      renderSequencer();
      if (state.pattern[lane][step]) {
        await ensureAudio();
        playLane(lane);
      }
    });
  });

  $all(root, '[data-mute]').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleMute(state, btn.closest('[data-lane]')?.dataset.lane);
      renderSequencer();
    });
  });

  $all(root, '[data-solo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleSolo(state, btn.closest('[data-lane]')?.dataset.lane);
      renderSequencer();
    });
  });

  $all(root, '[data-audition-lane]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await ensureAudio();
      playLane(btn.dataset.auditionLane);
    });
  });

  playBtn?.addEventListener('click', async () => {
    if (state.playing) stopTransport();
    else await startTransport();
  });

  bpmInput?.addEventListener('input', () => {
    setBpm(state, bpmInput.value);
    renderSequencer();
  });

  $(root, '[data-bpm-down]')?.addEventListener('click', () => {
    setBpm(state, state.bpm - 1);
    renderSequencer();
  });
  $(root, '[data-bpm-up]')?.addEventListener('click', () => {
    setBpm(state, state.bpm + 1);
    renderSequencer();
  });

  $all(root, '[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      loadPreset(state, btn.dataset.preset);
      renderSequencer();
    });
  });

  $(root, '[data-randomize]')?.addEventListener('click', () => {
    randomizePattern(state);
    renderSequencer();
  });

  $(root, '[data-clear]')?.addEventListener('click', () => {
    clearPattern(state);
    renderSequencer();
  });

  $all(root, '[data-map-dot]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const voice = selectDot(state, btn.dataset.mapDot);
      renderMap();
      if (!voice) return;
      await ensureAudio();
      audio.playLane(voice.lane, voice);
    });
  });

  useBtn?.addEventListener('click', async () => {
    useDotInGroove(state);
    render();
    await ensureAudio();
    const selected = getDot(state.selectedDotId);
    if (selected) playLane(selected.lane);
    setStatus(`Loaded into ${LANE_META[selected.lane].label}`);
  });

  $all(root, '[data-step-tab]').forEach((tab) => {
    tab.addEventListener('click', () => {
      const id = tab.dataset.stepTab;
      $all(root, '[data-step-tab]').forEach((other) => {
        const on = other === tab;
        other.classList.toggle('is-active', on);
        other.setAttribute('aria-selected', String(on));
      });
      $(root, `[data-step-panel="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  if (wave && !wave.dataset.ready) {
    wave.dataset.ready = '1';
    const bars = $(wave, '[data-wave-bars]');
    if (bars && !bars.children.length) {
      bars.innerHTML = WAVEFORM_BARS.map((h) => `<span style="height:${h}%"></span>`).join('');
    }
  }

  setStatus('Tap Moment, Play, or a Sound Map dot to start sound.');
  render();
  audio.load().then((ok) => {
    if (ok) setStatus('Sounds loaded. Tap to play.');
  });

  return { state, audio, render };
}

export { PRESET_LIST, SLICE_MARKERS };
