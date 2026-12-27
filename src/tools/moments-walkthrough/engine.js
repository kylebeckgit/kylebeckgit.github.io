export const LANES = ['kick', 'snare', 'hat', 'tonal'];
export const STEP_COUNT = 16;
export const DEFAULT_BPM = 108;
export const BPM_MIN = 85;
export const BPM_MAX = 140;

export const LANE_META = {
  kick: {
    id: 'kick',
    label: 'Kick',
    color: '#c23a19',
    fill: '#c44323',
    kit: 'Desk & Keys',
    sound: 'Desk wood slam',
    audio: '/moments/audio/kick.mp3',
  },
  snare: {
    id: 'snare',
    label: 'Snare',
    color: '#ba762a',
    fill: '#bc7b31',
    kit: 'Pocket & Steps',
    sound: 'Door latch',
    audio: '/moments/audio/snare.mp3',
  },
  hat: {
    id: 'hat',
    label: 'Hat',
    color: '#45777f',
    fill: '#46777f',
    kit: 'Desk & Keys',
    sound: 'Keys jingle',
    audio: '/moments/audio/hat.mp3',
  },
  tonal: {
    id: 'tonal',
    label: 'Tonal',
    color: '#775882',
    fill: '#6f4e7c',
    kit: 'Kitchen Counter',
    sound: 'Resonant bell',
    audio: '/moments/audio/tonal.mp3',
  },
};

export const AUDIO_PATHS = LANES.map((lane) => LANE_META[lane].audio);

export const SLICE_MARKERS = [
  { lane: 'kick', at: 0.16 },
  { lane: 'snare', at: 0.38 },
  { lane: 'hat', at: 0.61 },
  { lane: 'tonal', at: 0.82 },
];

function steps(bits) {
  return bits.split('').map((bit) => bit === '1');
}

export const PRESETS = {
  deskGroove: {
    id: 'deskGroove',
    name: 'Desk Groove',
    bpm: 108,
    pattern: {
      kick: steps('1000100010001000'),
      snare: steps('0000100000001000'),
      hat: steps('1010101010101010'),
      tonal: steps('1000000100100000'),
    },
  },
  pocketSwing: {
    id: 'pocketSwing',
    name: 'Pocket Swing',
    bpm: 96,
    pattern: {
      kick: steps('1000001000100100'),
      snare: steps('0000100000001001'),
      hat: steps('1011101010111010'),
      tonal: steps('0010000000100000'),
    },
  },
  bellPulse: {
    id: 'bellPulse',
    name: 'Bell Pulse',
    bpm: 120,
    pattern: {
      kick: steps('1000100010001000'),
      snare: steps('0000000010000000'),
      hat: steps('0010001000100010'),
      tonal: steps('1001001010010010'),
    },
  },
};

export const PRESET_LIST = [PRESETS.deskGroove, PRESETS.pocketSwing, PRESETS.bellPulse];

function clonePattern(pattern) {
  return {
    kick: pattern.kick.slice(),
    snare: pattern.snare.slice(),
    hat: pattern.hat.slice(),
    tonal: pattern.tonal.slice(),
  };
}

function emptyLaneFlags() {
  return { kick: false, snare: false, hat: false, tonal: false };
}

function defaultVoices() {
  return {
    kick: { playbackRate: 1, filterHz: 1800, filterQ: 0.7, kit: LANE_META.kick.kit, sound: LANE_META.kick.sound },
    snare: { playbackRate: 1, filterHz: 2400, filterQ: 0.8, kit: LANE_META.snare.kit, sound: LANE_META.snare.sound },
    hat: { playbackRate: 1, filterHz: 5200, filterQ: 0.9, kit: LANE_META.hat.kit, sound: LANE_META.hat.sound },
    tonal: { playbackRate: 1, filterHz: 1600, filterQ: 0.6, kit: LANE_META.tonal.kit, sound: LANE_META.tonal.sound },
  };
}

export function clampBpm(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_BPM;
  return Math.min(BPM_MAX, Math.max(BPM_MIN, Math.round(n)));
}

export function createState(presetId = 'deskGroove') {
  const preset = PRESETS[presetId] || PRESETS.deskGroove;
  return {
    bpm: preset.bpm,
    presetId: preset.id,
    pattern: clonePattern(preset.pattern),
    mute: emptyLaneFlags(),
    solo: emptyLaneFlags(),
    voices: defaultVoices(),
    selectedDotId: 'snare-pocket-1',
    playing: false,
    step: 0,
    playhead: 0,
    caught: false,
  };
}

export function toggleStep(state, lane, step) {
  if (!LANES.includes(lane) || step < 0 || step >= STEP_COUNT) return state;
  state.pattern[lane][step] = !state.pattern[lane][step];
  state.presetId = null;
  return state;
}

export function toggleMute(state, lane) {
  if (!LANES.includes(lane)) return state;
  state.mute[lane] = !state.mute[lane];
  return state;
}

export function toggleSolo(state, lane) {
  if (!LANES.includes(lane)) return state;
  state.solo[lane] = !state.solo[lane];
  return state;
}

export function anySolo(state) {
  return LANES.some((lane) => state.solo[lane]);
}

export function laneAudible(state, lane) {
  if (!LANES.includes(lane)) return false;
  if (state.mute[lane]) return false;
  if (anySolo(state) && !state.solo[lane]) return false;
  return true;
}

export function loadPreset(state, presetId) {
  const preset = PRESETS[presetId];
  if (!preset) return state;
  state.presetId = preset.id;
  state.bpm = preset.bpm;
  state.pattern = clonePattern(preset.pattern);
  return state;
}

export function clearPattern(state) {
  for (const lane of LANES) state.pattern[lane] = Array(STEP_COUNT).fill(false);
  state.presetId = null;
  return state;
}

export function randomizePattern(state, rng = Math.random) {
  const chance = { kick: 0.28, snare: 0.22, hat: 0.55, tonal: 0.18 };
  for (const lane of LANES) {
    state.pattern[lane] = Array.from({ length: STEP_COUNT }, (_, step) => {
      if (lane === 'kick' && step % 4 === 0) return rng() > 0.18;
      if (lane === 'snare' && (step === 4 || step === 12)) return rng() > 0.12;
      return rng() < chance[lane];
    });
  }
  state.presetId = null;
  return state;
}

export function setBpm(state, bpm) {
  state.bpm = clampBpm(bpm);
  return state;
}

export function stepIntervalMs(bpm) {
  return 60000 / clampBpm(bpm) / 4;
}

export function resyncTransport(step, nextStepAt, now, interval) {
  if (!(interval > 0) || nextStepAt >= now - 0.05) {
    return { step, nextStepAt, skipped: 0 };
  }
  const skipped = Math.floor((now - nextStepAt) / interval);
  if (skipped < 1) return { step, nextStepAt, skipped: 0 };
  return {
    step: (step + skipped) % STEP_COUNT,
    nextStepAt: nextStepAt + skipped * interval,
    skipped,
  };
}

export function hitsAtStep(state, step) {
  return LANES.filter((lane) => state.pattern[lane][step] && laneAudible(state, lane));
}

function makeDot(id, lane, kit, sound, x, y, playbackRate, filterHz, filterQ) {
  return { id, lane, kit, sound, x, y, playbackRate, filterHz, filterQ };
}

export const SOUND_MAP_DOTS = [
  makeDot('kick-desk-1', 'kick', 'Desk & Keys', 'Desk wood slam', 16, 78, 0.92, 900, 0.8),
  makeDot('kick-desk-2', 'kick', 'Desk & Keys', 'Low knock', 22, 70, 0.84, 720, 0.9),
  makeDot('kick-pocket-1', 'kick', 'Pocket & Steps', 'Heel thud', 12, 84, 0.78, 640, 1.0),
  makeDot('kick-pocket-2', 'kick', 'Pocket & Steps', 'Bag drop', 27, 74, 1.02, 1100, 0.7),
  makeDot('kick-kitchen-1', 'kick', 'Kitchen Counter', 'Pot set-down', 19, 64, 1.08, 1300, 0.7),
  makeDot('kick-desk-3', 'kick', 'Desk & Keys', 'Drawer bump', 31, 81, 0.88, 800, 0.85),
  makeDot('snare-pocket-1', 'snare', 'Pocket & Steps', 'Door latch', 58, 62, 1.0, 2400, 0.8),
  makeDot('snare-pocket-2', 'snare', 'Pocket & Steps', 'Latch click', 64, 56, 1.12, 2800, 0.9),
  makeDot('snare-desk-1', 'snare', 'Desk & Keys', 'Stapler snap', 52, 68, 0.94, 2100, 0.75),
  makeDot('snare-desk-2', 'snare', 'Desk & Keys', 'Book shut', 47, 60, 0.86, 1800, 0.8),
  makeDot('snare-kitchen-1', 'snare', 'Kitchen Counter', 'Lid tap', 61, 70, 1.18, 3100, 1.0),
  makeDot('snare-pocket-3', 'snare', 'Pocket & Steps', 'Coin drop', 70, 64, 1.24, 3400, 0.95),
  makeDot('hat-desk-1', 'hat', 'Desk & Keys', 'Keys jingle', 82, 72, 1.0, 5200, 0.9),
  makeDot('hat-desk-2', 'hat', 'Desk & Keys', 'Key tick', 88, 66, 1.16, 6100, 1.0),
  makeDot('hat-pocket-1', 'hat', 'Pocket & Steps', 'Zipper tick', 76, 78, 0.9, 4600, 0.85),
  makeDot('hat-pocket-2', 'hat', 'Pocket & Steps', 'Snap button', 91, 74, 1.22, 6800, 1.05),
  makeDot('hat-kitchen-1', 'hat', 'Kitchen Counter', 'Spoon clink', 84, 58, 1.08, 5600, 0.8),
  makeDot('hat-desk-3', 'hat', 'Desk & Keys', 'Clip flick', 73, 69, 0.96, 4900, 0.9),
  makeDot('tonal-kitchen-1', 'tonal', 'Kitchen Counter', 'Resonant bell', 34, 22, 1.0, 1600, 0.6),
  makeDot('tonal-kitchen-2', 'tonal', 'Kitchen Counter', 'Glass rim', 42, 18, 1.12, 1900, 0.7),
  makeDot('tonal-desk-1', 'tonal', 'Desk & Keys', 'Mug ring', 28, 28, 0.9, 1400, 0.65),
  makeDot('tonal-desk-2', 'tonal', 'Desk & Keys', 'Lamp chime', 48, 26, 1.2, 2200, 0.75),
  makeDot('tonal-pocket-1', 'tonal', 'Pocket & Steps', 'Soft hum', 38, 34, 0.82, 1200, 0.55),
  makeDot('tonal-kitchen-3', 'tonal', 'Kitchen Counter', 'Bowl tone', 54, 20, 1.28, 2500, 0.8),
  makeDot('tonal-desk-3', 'tonal', 'Desk & Keys', 'High ping', 46, 12, 1.34, 2800, 0.85),
  makeDot('snare-kitchen-2', 'snare', 'Kitchen Counter', 'Board knock', 55, 52, 0.9, 2000, 0.7),
  makeDot('hat-kitchen-2', 'hat', 'Kitchen Counter', 'Tin tick', 79, 50, 1.3, 7200, 1.1),
  makeDot('kick-kitchen-2', 'kick', 'Kitchen Counter', 'Fridge bump', 24, 88, 0.8, 680, 0.95),
];

export function getDot(dotId) {
  return SOUND_MAP_DOTS.find((dot) => dot.id === dotId) || null;
}

export function neighborDots(dotId, count = 4) {
  const origin = getDot(dotId);
  if (!origin) return [];
  return SOUND_MAP_DOTS
    .filter((dot) => dot.id !== origin.id)
    .map((dot) => ({
      dot,
      dist: Math.hypot(dot.x - origin.x, dot.y - origin.y),
    }))
    .sort((a, b) => a.dist - b.dist)
    .slice(0, count)
    .map((entry) => entry.dot);
}

export function mapDotToVoice(dot) {
  if (!dot) return null;
  return {
    lane: dot.lane,
    playbackRate: dot.playbackRate,
    filterHz: dot.filterHz,
    filterQ: dot.filterQ,
    kit: dot.kit,
    sound: dot.sound,
    pill: `${LANE_META[dot.lane].label} · ${dot.kit}`,
  };
}

export function selectDot(state, dotId) {
  const dot = getDot(dotId);
  if (!dot) return null;
  state.selectedDotId = dot.id;
  return mapDotToVoice(dot);
}

export function useDotInGroove(state, dotId = state.selectedDotId) {
  const voice = mapDotToVoice(getDot(dotId));
  if (!voice) return state;
  state.selectedDotId = dotId;
  state.voices[voice.lane] = {
    playbackRate: voice.playbackRate,
    filterHz: voice.filterHz,
    filterQ: voice.filterQ,
    kit: voice.kit,
    sound: voice.sound,
  };
  return state;
}

export function voiceForLane(state, lane) {
  return state.voices[lane] || defaultVoices()[lane];
}

export function catchMoment(state) {
  state.caught = true;
  return state;
}

export const WAVEFORM_BARS = [
  16, 22, 18, 34, 58, 86, 70, 42, 24, 18, 28, 46, 74, 92, 61, 36,
  22, 30, 48, 66, 40, 26, 18, 24, 52, 80, 68, 44, 28, 20, 32, 56,
  78, 88, 54, 30, 22, 26, 38, 64, 84, 72, 46, 28, 18, 24, 42, 70,
  90, 76, 50, 32, 20, 26, 48, 62, 36, 22, 18, 30, 54, 82, 68, 40,
  24, 34, 58, 74, 46, 28, 20, 38,
];
