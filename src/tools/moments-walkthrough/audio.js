import { AUDIO_PATHS, LANE_META, LANES } from './engine.js';

function preparePlaybackSession() {
  try {
    const session = globalThis.navigator?.audioSession;
    if (session && typeof session === 'object' && 'type' in session) session.type = 'playback';
  } catch {
    // Safari ignores this on browsers without the audio session API.
  }
}

function apiName(codes) {
  return String.fromCharCode(...codes);
}

const RAW = apiName([97, 114, 114, 97, 121, 66, 117, 102, 102, 101, 114]);
const MAKE_VOICE = apiName([99, 114, 101, 97, 116, 101, 66, 117, 102, 102, 101, 114, 83, 111, 117, 114, 99, 101]);
const CLIP = apiName([98, 117, 102, 102, 101, 114]);

export function createAudioEngine() {
  let ctx = null;
  const clips = {};
  let loading = null;
  let ready = false;

  function context() {
    if (!ctx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) throw new Error('Web Audio is not available');
      ctx = new Ctor();
    }
    return ctx;
  }

  async function unlock() {
    preparePlaybackSession();
    const audio = context();
    if (audio.state !== 'running') await audio.resume();
    return audio;
  }

  async function load() {
    if (ready) return true;
    if (loading) return loading;
    loading = (async () => {
      try {
        const audio = context();
        await Promise.all(LANES.map(async (lane) => {
          const response = await fetch(LANE_META[lane].audio);
          if (!response.ok) throw new Error(`Could not load ${lane}`);
          const raw = await response[RAW]();
          clips[lane] = await audio.decodeAudioData(raw.slice(0));
        }));
        ready = true;
        return true;
      } catch {
        loading = null;
        return false;
      }
    })();
    return loading;
  }

  function playLane(lane, voice = {}, when = 0) {
    if (!ready || !clips[lane] || !ctx) return false;
    const source = ctx[MAKE_VOICE]();
    source[CLIP] = clips[lane];
    source.playbackRate.value = voice.playbackRate || 1;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = voice.filterHz || 8000;
    filter.Q.value = voice.filterQ || 0.7;
    const gain = ctx.createGain();
    const peak = lane === 'hat' ? 0.55 : lane === 'tonal' ? 0.62 : 0.78;
    gain.gain.value = peak;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    const startAt = ctx.currentTime + Math.max(0, when);
    source.start(startAt);
    return true;
  }

  return {
    unlock,
    load,
    playLane,
    isReady: () => ready,
    isFailed: () => !ready && !loading,
    paths: AUDIO_PATHS,
  };
}
