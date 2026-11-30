// Hidden jam-room preview. Unlock and play through the existing audio
// session helpers. A backing band (drums, bass, pads, keys) replaces the
// modal pulse and bed unless ?band=0; the modal melody and crowd taps stay.
// Instrument clips still use the resonator. Voice clips play dry on first
// hearing with a choir answer from the same voice, then join a choir that
// holds the band's chords.

import { beginAudio, installGestureUnlock, playSilentUnlock, resumeInGesture, SILENT_MODE_HINT } from '../modal-preview/audio-session.js';
import { defaultCamera, paintModalView } from '../modal-preview/modal-view.js';
import { limiterCurve } from '../modal-preview/stream.js';
import {
  barBeatLabel,
  crowdScale,
  midiForDegree,
  msPerBeat,
  noteName,
  hzFromMidi,
  panForUser,
  parseCommand,
  planPhraseEvents,
  shouldPlayRemoteStrike,
  mergeRemoteStrikes,
} from '../../../workers/jam-room/src/logic.js';
import { createJamClient, resolveHttpUrl, resolveWsUrl } from './client.js';
import { delayBeats, LEVEL, modeCap, renderBedBuffer, renderStrike, spaceWet } from './engine.js';
import { createImpulse } from '../modal-preview/stream.js';
import { createRingBuffer, downloadBlob, pushSamples, ringToWav } from './wav.js';
import { mountUploadPanel } from './upload/panel.js';
import { decodeUploadWav, samplesForApprovedClip } from './upload/player.js';
import {
  CALLS_PER_PHRASE,
  CHOIR_MAX_VOICES,
  clipHasSpeech,
  callSchedulePlan,
  duckEnvelope,
  recordClipDebut,
  voicePlayRole,
} from './upload/choir.js';
import { readStreamCapped } from '../../../workers/jam-room/src/body.js';
import { BAND_LEVEL, bandBodyKey, bandEventMix, chordAt, chordBeats, chordsPerPhrase, planBandPhrase } from './band.js';
import { createRenderer } from './render-client.js';
import { CHOIR_BREATH_BEATS, CHOIR_PART_CAP, choirPartTarget } from './upload/choir-voices.js';
import { CALL_CELL_BEATS, CALL_DUCK_GAIN } from './upload/choir.js';

const LOOKAHEAD_BEATS = 8;
// Pads are lowpassed under 2.6 kHz, so they render at a lower rate and the
// AudioBuffer resamples them: about half the main-thread cost.
const PAD_RATE = 22050;
// How far ahead of its chord a choir part is rendered.
const CHOIR_RENDER_AHEAD_SEC = 1.4;

// The band is on unless the page is opened with ?band=0 (A/B against the
// modal pulse and bed).
export function bandEnabledFrom(search = '') {
  try {
    const value = new URLSearchParams(search || '').get('band');
    return !(value === '0' || value === 'off' || value === 'modal');
  } catch {
    return true;
  }
}

export function bandEventKey(phraseIndex, event) {
  const notes = event.midi ?? (event.midis || []).join('.');
  return `${phraseIndex}:band:${event.inst}:${event.beat.toFixed(3)}:${notes}`;
}

// Small least-recently-used cache for rendered voice parts.
export function createLru(limit = 24) {
  const map = new Map();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key);
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, value) {
      if (map.has(key)) map.delete(key);
      map.set(key, value);
      while (map.size > limit) map.delete(map.keys().next().value);
    },
    delete(key) { return map.delete(key); },
    get size() { return map.size; },
    clear() { map.clear(); },
  };
}

// Audio time of the downbeat of the phrase a plan belongs to.
export function phraseStartTime(when, beatInPhrase, bpm) {
  return when - ((Number(beatInPhrase) || 0) * msPerBeat(bpm)) / 1000;
}

export const CROWD_CAP = 24;
export const USER_VOICES = 3;

export function applyVoiceCaps(voices, options = {}) {
  const cap = options.cap ?? CROWD_CAP;
  const userCap = options.userCap ?? USER_VOICES;
  const userId = options.userId;
  const now = options.now;
  const maxAge = options.maxAge ?? 6;
  const live = [];
  const stop = [];
  for (const voice of voices || []) {
    if (Number.isFinite(now) && Number.isFinite(voice.start) && !voice.pending && voice.start + maxAge <= now) {
      stop.push(voice);
    } else {
      live.push(voice);
    }
  }
  live.sort((a, b) => (a.start || 0) - (b.start || 0));
  while (live.length >= cap) stop.push(live.shift());
  if (userId != null && userId !== '') {
    const mine = live.filter((voice) => voice.userId === userId);
    while (mine.length >= userCap) {
      const victim = mine.shift();
      live.splice(live.indexOf(victim), 1);
      stop.push(victim);
    }
  }
  for (const voice of stop) voice.cancelled = true;
  return { keep: live, stop };
}

export function shouldStartPendingVoice(token) {
  return Boolean(token) && !token.cancelled;
}

export function bumpPlaybackSession(state) {
  state.playbackSession = (Number(state.playbackSession) || 0) + 1;
  return state.playbackSession;
}

export function shouldStartSessionVoice(token, session) {
  if (!shouldStartPendingVoice(token)) return false;
  if (token.session !== session) return false;
  return true;
}

export function cancelPlaybackTokens(state) {
  const tokens = [];
  for (const token of (state.autoplayTokens || new Map()).values()) {
    token.cancelled = true;
    if (token.handle?.source) {
      try { token.handle.source.stop(); } catch { /* already */ }
    }
    if (token.source && token.source !== token.handle?.source) {
      try { token.source.stop(); } catch { /* already */ }
    }
    tokens.push(token);
  }
  state.autoplayTokens?.clear();
  for (const token of state.uploadCrowd || []) {
    token.cancelled = true;
    if (token.source) {
      try { token.source.stop(); } catch { /* already */ }
    }
    if (token.handle?.source && token.handle.source !== token.source) {
      try { token.handle.source.stop(); } catch { /* already */ }
    }
    tokens.push(token);
  }
  return tokens;
}

export function endPlaybackSession(state) {
  const cancelled = cancelPlaybackTokens(state);
  const session = bumpPlaybackSession(state);
  return { cancelled, session };
}

export function canStartAudio(mode, flags = {}) {
  if (flags.unlocking || flags.playing) return false;
  return mode === 'room' || mode === 'solo';
}

export function shouldResyncSchedule(type, prevState, nextState) {
  if (type === 'welcome' || type === 'solo') return true;
  if (type !== 'state') return false;
  if (!prevState || !nextState) return true;
  return prevState.epochMs !== nextState.epochMs || prevState.phraseIndex !== nextState.phraseIndex;
}

export function clockSnapshot(state) {
  return { epochMs: state?.epochMs || 0, phraseIndex: state?.phraseIndex || 0 };
}

export function upcomingAutoplayPhrase(phraseIndex) {
  return (Number(phraseIndex) || 0) + 1;
}

export function uploadClipBeat(index, state = {}) {
  const phraseBeats = (state.beatsPerBar || 4) * (state.barsPerPhrase || 8) || 32;
  let beat = (index % 8) * 2 + (index % 2) * 0.5;
  if (beat >= phraseBeats) beat = Math.max(0, phraseBeats - 0.25);
  return beat;
}

export function uploadSchedulePlan(clipId, index, state = {}, targetPhrase = 0) {
  const phraseBeats = (state.beatsPerBar || 4) * (state.barsPerPhrase || 8) || 32;
  const beatInPhrase = uploadClipBeat(index, state);
  const current = Number(state.phraseIndex) || 0;
  const phrase = Number(targetPhrase) || 0;
  return {
    key: `${phrase}:${beatInPhrase}:upload:${clipId}`,
    beat: beatInPhrase + (phrase - current) * phraseBeats,
    targetPhrase: phrase,
    beatInPhrase,
    clipId,
  };
}

export function pruneUploadScheduleKeys(scheduled, phraseIndex) {
  const floor = Number(phraseIndex) || 0;
  for (const key of [...scheduled]) {
    const phrase = Number(String(key).split(':')[0]);
    if (Number.isFinite(phrase) && phrase < floor) scheduled.delete(key);
  }
  return scheduled;
}

export function autoplayClipIdFromKey(key) {
  const text = String(key);
  const at = text.indexOf(':upload:');
  return at < 0 ? '' : text.slice(at + ':upload:'.length);
}

export function dropUnselectedAutoplayKeys(scheduled, targetPhrase, selectedIds) {
  const ids = selectedIds instanceof Set ? selectedIds : new Set(selectedIds || []);
  const dropped = [];
  for (const key of [...scheduled]) {
    const phrase = Number(String(key).split(':')[0]);
    if (phrase !== targetPhrase) continue;
    const clipId = autoplayClipIdFromKey(key);
    if (ids.has(clipId)) continue;
    scheduled.delete(key);
    dropped.push(key);
  }
  return dropped;
}

export function planUpcomingAutoplay(clips, state = {}, limit = AUTOPLAY_PER_PHRASE, debutedIds) {
  const targetPhrase = upcomingAutoplayPhrase(state.phraseIndex);
  if (debutedIds == null) {
    const chosen = selectAutoplayClips(clips, targetPhrase, state, limit);
    return {
      targetPhrase,
      clips: chosen,
      plans: chosen.map((clip, index) => uploadSchedulePlan(clip.id, index, state, targetPhrase)),
    };
  }
  const debuted = debutedIds instanceof Set ? debutedIds : new Set(debutedIds || []);
  const pool = [...(clips || [])].filter((clip) => clip && clip.id != null);
  const pendingCalls = pool.filter((clip) => clipHasSpeech(clip) && !debuted.has(clip.id)).sort(compareAutoplayClips);
  const calls = pendingCalls.slice(0, CALLS_PER_PHRASE);
  const callIds = new Set(calls.map((clip) => clip.id));
  const choir = pool
    .filter((clip) => clipHasSpeech(clip) && debuted.has(clip.id))
    .sort(compareAutoplayClips)
    .slice(-CHOIR_MAX_VOICES);
  const used = new Set([...callIds, ...choir.map((clip) => clip.id)]);
  const instLimit = Math.max(0, limit - calls.length);
  const instruments = selectAutoplayClips(
    pool.filter((clip) => !used.has(clip.id) && !clipHasSpeech(clip)),
    targetPhrase,
    state,
    instLimit,
  );
  const chosen = calls.concat(choir, instruments);
  const plans = [
    ...calls.map((clip, index) => callSchedulePlan(clip.id, state, targetPhrase, index)),
    ...choir.map((clip) => {
      const plan = uploadSchedulePlan(clip.id, 0, state, targetPhrase);
      return { ...plan, role: 'choir', choirCount: choir.length };
    }),
    ...instruments.map((clip, index) => ({ ...uploadSchedulePlan(clip.id, index + choir.length, state, targetPhrase), role: 'instrument' })),
  ];
  return { targetPhrase, clips: chosen, plans };
}

export const AUTOPLAY_PER_PHRASE = 4;

export function clipApprovedAt(clip) {
  const n = Number(clip?.approvedAt ?? clip?.meta?.approvedAt ?? clip?.createdAt);
  return Number.isFinite(n) ? n : 0;
}

export function firstFullPhraseIndex(approvedAt, state = {}) {
  const phraseBeats = (state.beatsPerBar || 4) * (state.barsPerPhrase || 8);
  const phraseMs = msPerBeat(state.bpm) * phraseBeats;
  const epochMs = state.epochMs || 0;
  const phraseIndex = Number(state.phraseIndex) || 0;
  const approved = Number(approvedAt);
  if (!Number.isFinite(approved) || !(phraseMs > 0)) return phraseIndex + 1;
  return phraseIndex + Math.ceil((approved - epochMs) / phraseMs - 1e-9);
}

function compareAutoplayClips(a, b) {
  const delta = clipApprovedAt(a) - clipApprovedAt(b);
  if (delta !== 0) return delta;
  return String(a.id || '').localeCompare(String(b.id || ''));
}

export function selectAutoplayClips(clips, phraseIndex, state = {}, limit = AUTOPLAY_PER_PHRASE) {
  const pool = [...(clips || [])].filter((clip) => clip && clip.id != null).sort(compareAutoplayClips);
  if (pool.length <= limit) return pool;
  const debut = [];
  const rest = [];
  const phrase = Number(phraseIndex) || 0;
  for (const clip of pool) {
    if (firstFullPhraseIndex(clipApprovedAt(clip), state) === phrase) debut.push(clip);
    else rest.push(clip);
  }
  const chosen = debut.length > limit ? debut.slice(-limit) : debut.slice();
  const need = limit - chosen.length;
  if (need <= 0 || rest.length === 0) return chosen;
  if (rest.length <= need) return chosen.concat(rest);
  const start = ((phrase % rest.length) + rest.length) % rest.length;
  for (let i = 0; i < need; i++) chosen.push(rest[(start + i) % rest.length]);
  return chosen;
}

export function uploadPlayDestinations(buses, meta = {}) {
  const dests = [];
  if (buses?.uploadRoom) dests.push(buses.uploadRoom);
  else if (buses?.mix) dests.push(buses.mix);
  if (meta?.keepOptIn === true && buses?.uploadKeep) dests.push(buses.uploadKeep);
  return dests;
}

// Where each part of a voice clip plays. The room buses always; the keep
// buses (and so the "Keep this jam" recording) only when the uploader ticked
// "Include this sound if someone keeps the jam" (meta.keepOptIn === true).
export function voicePartDestinations(buses, part, meta = {}) {
  if (!buses) return [];
  const keep = meta?.keepOptIn === true;
  let room = [];
  let keepBus = null;
  if (part === 'call' || part === 'tap') { room = [buses.callBus]; keepBus = buses.callKeep; }
  else if (part === 'response' || part === 'chop') { room = [buses.responseBus]; keepBus = buses.responseKeep; }
  else if (part === 'choir') { room = [buses.choirDry, buses.choirSend]; keepBus = buses.uploadKeep; }
  else return [];
  return [...room, ...(keep && keepBus ? [keepBus] : [])].filter(Boolean);
}

// Destinations for a whole rendered clip (instrument and fallback voice
// paths), with the same opt-in rule.
export function clipVoiceDestinations(buses, role, meta = {}) {
  const dests = [];
  if (role === 'call') {
    if (buses?.callBus) dests.push(buses.callBus);
  } else if (role === 'choir') {
    if (buses?.choirDry) dests.push(buses.choirDry);
    if (buses?.choirSend) dests.push(buses.choirSend);
  } else {
    dests.push(...uploadPlayDestinations(buses, meta));
    return dests;
  }
  if (meta?.keepOptIn === true) {
    if (role === 'call' && buses?.callKeep) dests.push(buses.callKeep);
    else if (buses?.uploadKeep) dests.push(buses.uploadKeep);
  }
  if (!dests.length) dests.push(...uploadPlayDestinations(buses, meta));
  return dests;
}

export function beatAudioTime(state, beatTime, nowMs, audioNow) {
  const whenMs = (state?.epochMs || 0) + beatTime * msPerBeat(state?.bpm);
  return audioNow + (whenMs - nowMs) / 1000;
}

export function audioBufferOptions(samples, contextRate, sourceRate) {
  const sampleRate = sourceRate || contextRate;
  return { length: samples.length, sampleRate };
}

export function dropClipVoices(map, clipId) {
  const ids = clipId == null ? [...map.keys()] : [clipId];
  const stopped = [];
  for (const id of ids) {
    for (const handle of map.get(id) || []) {
      try { handle.source.stop(); } catch { /* already */ }
      stopped.push(handle);
    }
    map.delete(id);
  }
  return stopped;
}

export function canPlayApprovedClip(playing, muted, uploads, clipId) {
  if (!playing || !clipId) return false;
  if (muted && typeof muted.has === 'function' && muted.has(clipId)) return false;
  return (uploads || []).some((clip) => clip && clip.id === clipId);
}

export function retireMissingUploads(cache, voices, uploads) {
  const keep = new Set((uploads || []).map((clip) => clip && clip.id).filter(Boolean));
  const dropped = new Set();
  for (const id of [...(cache || new Map()).keys()]) {
    if (!keep.has(id)) {
      cache.delete(id);
      dropped.add(id);
    }
  }
  for (const id of [...(voices || new Map()).keys()]) {
    if (!keep.has(id)) dropped.add(id);
  }
  for (const id of dropped) dropClipVoices(voices, id);
  return [...dropped];
}

// Choir seats are one machine.
// `slots` and `prev` are the phrase that is sounding. Staging the next plan
// replaces `pending` and `reserved` and does not touch them. The boundary
// copies `reserved` onto `slots` and drops voice leading for anyone who left
// the plan. A clip that leaves the room is removed from both immediately.
// Unpitched clips never receive a seat. There are at most CHOIR_PART_CAP seats.
export function createChoirSeats() {
  return {
    phrase: null,
    active: new Set(),
    pendingPhrase: null,
    pending: new Set(),
    slots: new Map(),
    reserved: new Map(),
    prev: new Map(),
    pitch: new Map(),
  };
}

function normalizeChoirMembers(members) {
  const list = [];
  const seen = new Set();
  for (const member of members || []) {
    const id = member && typeof member === 'object' ? member.id : member;
    if (id == null || id === '' || seen.has(id)) continue;
    seen.add(id);
    let sung = null;
    if (member && typeof member === 'object' && 'sung' in member) sung = member.sung === true;
    else if (typeof member !== 'object') sung = true;
    list.push({ id, sung });
  }
  return list;
}

function lowestFreeChoirSlot(used) {
  for (let slot = 0; slot < CHOIR_PART_CAP; slot += 1) {
    if (!used.has(slot)) return slot;
  }
  return null;
}

export function choirSeatPlays(slot) {
  return Number.isInteger(slot) && slot >= 0 && slot < CHOIR_PART_CAP;
}

// Gain for the phrase that is sounding. Pending reservations do not change it.
export function choirGainCount(seats) {
  return Math.min(CHOIR_PART_CAP, Math.max(1, seats?.slots?.size || 0));
}

function assignReservedSeats(seats) {
  const previous = seats.reserved;
  const reserved = new Map();
  const used = new Set();
  const sungIds = [];
  for (const id of seats.pending) {
    if (seats.pitch.get(id) === 'sung') sungIds.push(id);
  }
  for (const id of sungIds) {
    const prefer = previous.get(id);
    const sounding = seats.slots.get(id);
    const slot = choirSeatPlays(prefer) && !used.has(prefer)
      ? prefer
      : choirSeatPlays(sounding) && !used.has(sounding)
        ? sounding
        : null;
    if (slot == null) continue;
    reserved.set(id, slot);
    used.add(slot);
  }
  const startRender = [];
  for (const id of sungIds) {
    if (reserved.has(id)) {
      if (!previous.has(id) && !seats.slots.has(id)) startRender.push({ id, slot: reserved.get(id) });
      continue;
    }
    const slot = lowestFreeChoirSlot(used);
    if (slot == null) continue;
    reserved.set(id, slot);
    used.add(slot);
    if (!seats.slots.has(id)) startRender.push({ id, slot });
  }
  seats.reserved = reserved;
  return {
    pending: [...seats.pending],
    reserved: [...reserved].map(([id, slot]) => ({ id, slot })),
    startRender,
  };
}

// Replace the pending plan. Ids that are muted, rotated out, or absent are
// dropped from the pending set immediately. Their sounding seat, if they
// still hold one, waits for the next boundary.
export function stageChoirPlan(seats, { phrase, members } = {}) {
  const list = normalizeChoirMembers(members);
  seats.pendingPhrase = Number(phrase) || 0;
  seats.pending = new Set(list.map((member) => member.id));
  for (const member of list) {
    if (member.sung == null) continue;
    seats.pitch.set(member.id, member.sung ? 'sung' : 'chop');
  }
  for (const id of [...seats.pitch.keys()]) {
    if (!seats.pending.has(id)) seats.pitch.delete(id);
  }
  return assignReservedSeats(seats);
}

// Pitch is known after the plan is staged. A sung voice reserves a seat then,
// still ahead of the boundary. An unpitched voice never takes one.
export function noteChoirVoice(seats, id, { sung = false } = {}) {
  if (!seats || id == null || id === '' || !seats.pending.has(id)) {
    return { slot: null, startRender: false };
  }
  const before = seats.reserved.get(id);
  seats.pitch.set(id, sung ? 'sung' : 'chop');
  assignReservedSeats(seats);
  const slot = seats.reserved.get(id) ?? null;
  return { slot, startRender: sung && slot != null && before !== slot && !seats.slots.has(id) };
}

export function leaveChoirRoom(seats, id) {
  if (!seats || id == null || id === '') return false;
  const held = seats.slots.has(id) || seats.reserved.has(id) || seats.pending.has(id) || seats.active.has(id) || seats.prev.has(id);
  seats.pending.delete(id);
  seats.reserved.delete(id);
  seats.slots.delete(id);
  seats.prev.delete(id);
  seats.active.delete(id);
  seats.pitch.delete(id);
  return held;
}

export function releaseDepartedChoirSeats(seats, uploads) {
  if (!seats) return [];
  const keep = new Set();
  for (const clip of uploads || []) {
    if (clip && clip.id != null && clip.id !== '') keep.add(clip.id);
  }
  const ids = new Set([
    ...seats.slots.keys(),
    ...seats.reserved.keys(),
    ...seats.prev.keys(),
    ...seats.pitch.keys(),
    ...seats.pending,
    ...seats.active,
  ]);
  const released = [];
  for (const id of ids) {
    if (keep.has(id)) continue;
    leaveChoirRoom(seats, id);
    released.push(id);
  }
  return released;
}

// Install the pending plan. This does not consult lastChordPhrase: the phrase
// index reaching the pending phrase is the boundary.
export function applyChoirBoundary(seats, phraseNow) {
  const now = Number(phraseNow) || 0;
  if (!seats || seats.pendingPhrase !== now) return { applied: false, released: [] };
  const released = [];
  for (const id of [...seats.slots.keys()]) {
    if (seats.reserved.has(id)) continue;
    seats.slots.delete(id);
    released.push(id);
  }
  for (const id of [...seats.prev.keys()]) {
    if (seats.pending.has(id)) continue;
    seats.prev.delete(id);
  }
  seats.slots = new Map(seats.reserved);
  seats.phrase = now;
  seats.active = new Set(seats.pending);
  return { applied: true, released };
}

// A missing or late buffer skips that chord. The singer stays in the phrase.
export function choirChordStep({ hasBuffer = false, late = false } = {}) {
  if (!hasBuffer || late) return 'next-chord';
  return 'play';
}

export function choirSeatErrors(seats) {
  const errors = [];
  if (!seats) return ['missing'];
  if (seats.slots.size > CHOIR_PART_CAP) errors.push('too many sounding seats');
  if (seats.reserved.size > CHOIR_PART_CAP) errors.push('too many reserved seats');
  if (new Set(seats.slots.values()).size !== seats.slots.size) errors.push('duplicate sounding slots');
  if (new Set(seats.reserved.values()).size !== seats.reserved.size) errors.push('duplicate reserved slots');
  for (const [id, slot] of seats.slots) {
    if (!choirSeatPlays(slot)) errors.push(`bad sounding slot ${id}`);
    if (seats.pitch.get(id) === 'chop') errors.push(`unpitched sounding ${id}`);
  }
  for (const [id, slot] of seats.reserved) {
    if (!choirSeatPlays(slot)) errors.push(`bad reserved slot ${id}`);
    if (!seats.pending.has(id)) errors.push(`reserved outside pending ${id}`);
    if (seats.pitch.get(id) !== 'sung') errors.push(`unpitched reserved ${id}`);
  }
  return errors;
}

function unpitchedChoirOffset(clipId) {
  const text = String(clipId ?? '');
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (Math.imul(hash, 33) + text.charCodeAt(i)) >>> 0;
  return hash % 4;
}

// The page's audio graph. Room buses feed the speakers; a separate keep mix
// feeds the "Keep this jam" recorder (`record`). Voice reaches the keep mix
// only through callKeep, responseKeep and uploadKeep, which the page uses
// only for clips whose uploader opted in; the choir and answer buses never
// connect to it.
export function createJamBuses(ctx, { space = 1, delaySec = 0.001, reverb = null } = {}) {
  // reverb(nodes, seconds) lets the page make the noise impulse off the main
  // thread and set each ConvolverNode buffer (which builds FFT kernels on the
  // calling thread) as its own short task after Start. Without it, the
  // impulses are made and set here.
  const loadReverb = (nodes, seconds) => {
    if (typeof reverb === 'function') { reverb(nodes, seconds); return; }
    const impulse = createImpulse(ctx.sampleRate, seconds, Math.random);
    const buffer = ctx.createBuffer(1, impulse.length, ctx.sampleRate);
    if (buffer.copyToChannel) buffer.copyToChannel(impulse, 0);
    else buffer.getChannelData(0).set(impulse);
    for (const node of nodes) node.buffer = buffer;
  };
  const melody = ctx.createGain();
  const pulse = ctx.createGain();
  const crowd = ctx.createGain();
  const bed = ctx.createGain();
  const duck = ctx.createGain();
  duck.gain.value = 1;
  crowd.connect(duck);
  const bandDuck = ctx.createGain();
  const keepDuck = ctx.createGain();
  bandDuck.gain.value = 1;
  keepDuck.gain.value = 1;
  const mix = ctx.createGain();
  melody.connect(bandDuck);
  pulse.connect(bandDuck);
  duck.connect(bandDuck);
  bed.connect(bandDuck);
  bandDuck.connect(mix);
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  const delayWet = ctx.createGain();
  dry.gain.value = 0.86;
  wet.gain.value = spaceWet(space);
  delayWet.gain.value = space > 0 ? 0.18 : 0;
  const delay = ctx.createDelay(2);
  const delayFb = ctx.createGain();
  delayFb.gain.value = space >= 2 ? 0.28 : space > 0 ? 0.16 : 0;
  delay.delayTime.value = delaySec;
  const conv = ctx.createConvolver();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.knee.value = 10;
  comp.ratio.value = 3;
  comp.attack.value = 0.008;
  comp.release.value = 0.16;
  const limiter = ctx.createWaveShaper();
  limiter.curve = limiterCurve();
  limiter.oversample = '2x';
  const out = ctx.createGain();
  out.gain.value = 0.89;
  mix.connect(dry);
  mix.connect(conv);
  mix.connect(delay);
  delay.connect(delayFb);
  delayFb.connect(delay);
  delay.connect(delayWet);
  conv.connect(wet);
  dry.connect(comp);
  wet.connect(comp);
  delayWet.connect(comp);
  comp.connect(limiter);
  const record = ctx.createGain();
  const uploadRoom = ctx.createGain();
  const uploadKeep = ctx.createGain();
  uploadRoom.gain.value = 0.7;
  uploadKeep.gain.value = 0.7;
  const callBus = ctx.createGain();
  const callKeep = ctx.createGain();
  const choirDry = ctx.createGain();
  const choirSend = ctx.createGain();
  const choirWet = ctx.createGain();
  callBus.gain.value = 0.95;
  callKeep.gain.value = 0.95;
  choirDry.gain.value = 0.78;
  choirSend.gain.value = 0.4;
  choirWet.gain.value = 0.34;
  const choirConv = ctx.createConvolver();
  loadReverb([choirConv], 2.1);
  choirSend.connect(choirConv);
  choirConv.connect(choirWet);
  uploadRoom.connect(bandDuck);
  // Choir and answers sit beside the call, not under the band duck, so a
  // held choir chord does not dip every time a new voice calls.
  choirDry.connect(mix);
  choirWet.connect(mix);
  callBus.connect(mix);
  const keepMix = ctx.createGain();
  melody.connect(keepDuck);
  pulse.connect(keepDuck);
  duck.connect(keepDuck);
  bed.connect(keepDuck);
  keepDuck.connect(keepMix);
  uploadKeep.connect(keepMix);
  callKeep.connect(keepMix);
  // No choir bus into the keep mix: a voice reaches a kept recording only
  // through its own keep destination, which needs the uploader's opt-in.
  const keepDry = ctx.createGain();
  const keepWet = ctx.createGain();
  const keepDelayWet = ctx.createGain();
  keepDry.gain.value = 0.86;
  keepWet.gain.value = spaceWet(space);
  keepDelayWet.gain.value = space > 0 ? 0.18 : 0;
  const keepDelay = ctx.createDelay(2);
  const keepDelayFb = ctx.createGain();
  keepDelayFb.gain.value = space >= 2 ? 0.28 : space > 0 ? 0.16 : 0;
  keepDelay.delayTime.value = delaySec;
  const keepConv = ctx.createConvolver();
  // The room and the keep mix share one 1.5 s impulse.
  loadReverb([conv, keepConv], 1.5);
  const keepComp = ctx.createDynamicsCompressor();
  keepComp.threshold.value = -14;
  keepComp.knee.value = 10;
  keepComp.ratio.value = 3;
  keepComp.attack.value = 0.008;
  keepComp.release.value = 0.16;
  const keepLimiter = ctx.createWaveShaper();
  keepLimiter.curve = limiterCurve();
  keepLimiter.oversample = '2x';
  keepMix.connect(keepDry);
  keepMix.connect(keepConv);
  keepMix.connect(keepDelay);
  keepDelay.connect(keepDelayFb);
  keepDelayFb.connect(keepDelay);
  keepDelay.connect(keepDelayWet);
  keepConv.connect(keepWet);
  keepDry.connect(keepComp);
  keepWet.connect(keepComp);
  keepDelayWet.connect(keepComp);
  keepComp.connect(keepLimiter);
  keepLimiter.connect(record);
  // Band: its own dry path into the compressor (no slapback delay on the
  // drums), a small reverb send, a duck under calls, and a kick pump on
  // pads and keys.
  const groove = ctx.createGain();
  const padPump = ctx.createGain();
  const grooveDuck = ctx.createGain();
  const grooveSend = ctx.createGain();
  const keepGrooveDuck = ctx.createGain();
  const keepGrooveSend = ctx.createGain();
  groove.gain.value = 0.42;
  padPump.gain.value = 1;
  grooveDuck.gain.value = 1;
  keepGrooveDuck.gain.value = 1;
  grooveSend.gain.value = 0.16;
  keepGrooveSend.gain.value = 0.16;
  padPump.connect(groove);
  groove.connect(grooveDuck);
  grooveDuck.connect(comp);
  grooveDuck.connect(grooveSend);
  grooveSend.connect(conv);
  groove.connect(keepGrooveDuck);
  keepGrooveDuck.connect(keepComp);
  keepGrooveDuck.connect(keepGrooveSend);
  keepGrooveSend.connect(keepConv);
  // Choir answers: their own bus into the choir reverb.
  const responseBus = ctx.createGain();
  const responseKeep = ctx.createGain();
  responseBus.gain.value = 1.1;
  responseKeep.gain.value = 1.1;
  responseBus.connect(choirDry);
  responseBus.connect(choirSend);
  responseKeep.connect(keepMix);
  limiter.connect(out);
  out.connect(ctx.destination);
  return {
    melody, pulse, crowd, bed, duck, bandDuck, keepDuck, mix, dry, wet, delay, delayFb, delayWet, out, record,
    uploadRoom, uploadKeep, keepMix, keepWet, keepDelay, keepDelayFb, keepDelayWet, keepLimiter,
    callBus, callKeep, choirDry, choirSend, choirWet, choirConv,
    groove, padPump, grooveDuck, keepGrooveDuck, responseBus, responseKeep,
  };
}

function canvasColors() {
  const style = getComputedStyle(document.documentElement);
  const read = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
  return {
    card: read('--card', '#fbf8f2'),
    bg: read('--bg', '#f2ede3'),
    line: read('--line', '#d8d0c1'),
    accent: read('--accent', '#d4421c'),
    muted: read('--muted', '#6a655c'),
    ink: read('--fg', '#1f1d1a'),
    font: getComputedStyle(document.body).fontFamily,
  };
}

function setText(el, text) {
  if (el) el.textContent = text || '';
}

function mobileCap() {
  return modeCap(typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || ''));
}

export function mountJamRoom(root) {
  if (!root) return null;
  const startBtn = root.querySelector('[data-start]');
  const stopBtn = root.querySelector('[data-stop]');
  const keepBtn = root.querySelector('[data-keep]');
  const nowEl = root.querySelector('[data-now]');
  const statusEl = root.querySelector('[data-status]');
  const roomEl = root.querySelector('[data-room]');
  const tallyEl = root.querySelector('[data-tally]');
  const errorEl = root.querySelector('[data-play-error]');
  const canvas = root.querySelector('[data-view]');
  const form = root.querySelector('[data-command-form]');
  const input = root.querySelector('[data-command]');
  const client = createJamClient({ url: resolveWsUrl(root), apiUrl: resolveHttpUrl(root) });

  const state = {
    audio: null,
    buses: null,
    playing: false,
    unlocking: false,
    current: null,
    timer: 0,
    raf: 0,
    camera: defaultCamera(),
    sources: [],
    crowd: [],
    scheduled: new Set(),
    clock: clockSnapshot(client.state),
    remotes: [],
    strikers: new Map(),
    lastPartials: [],
    bed: null,
    ring: null,
    recorder: null,
    uploadCache: new Map(),
    uploadScheduled: new Set(),
    playbackSession: 0,
    autoplayPlan: { phrase: -1, ids: new Set() },
    autoplayTokens: new Map(),
    uploadVoices: new Map(),
    uploadCrowd: [],
    debutedClips: new Set(),
    choir: createChoirSeats(),
    band: bandEnabledFrom(globalThis.location?.search),
    // Rendered band bodies as AudioBuffers (promises while rendering).
    bandCache: createLru(160),
    // Voice summaries from the render worker, by clip id (promises).
    voicePrep: createLru(48),
    // Clip ids whose samples the voice worker holds.
    voiceClips: new Set(),
    partCache: createLru(24),
    // Two render lanes: the band (small, time-critical) and voices (pitch
    // analysis, PSOLA). Each is a Web Worker, or inline if workers fail.
    lanes: null,
    stats: { bandRendered: 0, bandLate: 0, bandDropped: 0, padOffsetStarts: 0, callLate: 0, choirParts: 0, choirMissed: 0, responses: 0, renderErrors: 0 },
  };

  function lanes() {
    if (!state.lanes) {
      state.lanes = { band: createRenderer(), voice: createRenderer() };
      const slow = /[?&]jamdebug=1\b/.test(globalThis.location?.search || '') && /[?&]workerslow=(\d+(?:\.\d+)?)/.exec(globalThis.location?.search || '');
      if (slow && !state.lanes.band.inline) {
        for (const lane of [state.lanes.band, state.lanes.voice]) lane.call('__slow', { factor: Number(slow[1]) }).catch(() => {});
      }
    }
    return state.lanes;
  }
  if (/[?&]jamdebug=1\b/.test(globalThis.location?.search || '')) globalThis.__jamStats = state.stats;

  function setPlaying(on) {
    state.playing = on;
    if (startBtn) startBtn.disabled = !canStartAudio(client.mode, { unlocking: state.unlocking, playing: on });
    if (stopBtn) stopBtn.disabled = !on;
    if (keepBtn) keepBtn.disabled = !on && !(state.ring && state.ring.filled);
  }

  function roomLabel() {
    if (client.mode === 'room') return 'Connected to the room.';
    if (client.mode === 'solo') return 'The room is offline. This is a solo jam.';
    return 'Connecting to the room.';
  }

  function formatTally() {
    const s = client.state;
    const label = barBeatLabel(s, client.nowMs());
    const lines = [`${label.bar}:${label.beat}  next phrase in ${label.bars - label.bar + 1} bars`];
    const families = client.tally?.families || {};
    const names = Object.keys(families);
    if (!names.length) lines.push('No votes this phrase.');
    for (const family of names) {
      const parts = Object.entries(families[family]).map(([k, n]) => `${k} ${n}`).join(', ');
      lines.push(`${family}: ${parts}`);
    }
    lines.push(`${s.keyRoot} ${s.mood}, ${s.bpm} bpm, density ${s.density}`);
    return lines.join('\n');
  }

  function refreshMeta() {
    setText(roomEl, roomLabel());
    setText(tallyEl, formatTally());
  }

  // The gesture-bound part of starting audio: create or resume the context
  // and play the silent unlock. Kept small, since it runs inside the tap.
  function unlockAudio() {
    const ctx = beginAudio(state.audio);
    if (!ctx) throw new Error('This browser cannot play audio.');
    state.audio = ctx;
    resumeInGesture(ctx);
    playSilentUnlock(ctx);
    return ctx;
  }

  function ensureGraph() {
    const ctx = unlockAudio();
    if (state.buses) return ctx;
    let reverbs = 0;
    const reverb = (nodes, seconds) => {
      void lanes().band.call('impulse', { sampleRate: ctx.sampleRate, seconds }).then((impulse) => {
        const buffer = makeAudioBuffer(impulse, ctx.sampleRate);
        for (const node of nodes) {
          reverbs += 1;
          window.setTimeout(() => { node.buffer = buffer; }, 40 * reverbs);
        }
      }).catch(() => { state.stats.renderErrors += 1; });
    };
    state.buses = createJamBuses(ctx, { space: client.state.space, delaySec: delaySeconds(), reverb });
    attachRecorder(ctx, state.buses.record);
    // Level checks in headless tests only.
    if (/[?&]jamdebug=1\b/.test(globalThis.location?.search || '')) globalThis.__jamBuses = state.buses;
    return ctx;
  }

  function delaySeconds() {
    const beats = delayBeats(client.state.space);
    if (!beats) return 0.001;
    return (beats * msPerBeat(client.state.bpm)) / 1000;
  }

  function applySpace() {
    if (!state.buses) return;
    const wet = spaceWet(client.state.space);
    const delayW = client.state.space > 0 ? 0.18 : 0;
    const fb = client.state.space >= 2 ? 0.28 : client.state.space > 0 ? 0.16 : 0;
    const time = delaySeconds();
    state.buses.wet.gain.value = wet;
    state.buses.delayWet.gain.value = delayW;
    state.buses.delayFb.gain.value = fb;
    state.buses.delay.delayTime.value = time;
    if (state.buses.keepWet) {
      state.buses.keepWet.gain.value = wet;
      state.buses.keepDelayWet.gain.value = delayW;
      state.buses.keepDelayFb.gain.value = fb;
      state.buses.keepDelay.delayTime.value = time;
    }
  }

  function attachRecorder(ctx, node) {
    state.ring = createRingBuffer(ctx.sampleRate, 30);
    const rec = ctx.createScriptProcessor(4096, 1, 1);
    rec.onaudioprocess = (event) => {
      if (!state.playing) return;
      pushSamples(state.ring, event.inputBuffer.getChannelData(0));
    };
    const silent = ctx.createGain();
    silent.gain.value = 0;
    node.connect(rec);
    rec.connect(silent);
    silent.connect(ctx.destination);
    state.recorder = rec;
  }

  function audioTimeForBeat(beatTime) {
    return beatAudioTime(client.state, beatTime, client.nowMs(), state.audio.currentTime);
  }

  function makeAudioBuffer(samples, sampleRate, right = null) {
    const ctx = state.audio;
    const rate = audioBufferOptions(samples, ctx.sampleRate, sampleRate).sampleRate;
    const buffer = ctx.createBuffer(right ? 2 : 1, samples.length, rate);
    if (buffer.copyToChannel) {
      buffer.copyToChannel(samples, 0);
      if (right) buffer.copyToChannel(right, 1);
    } else {
      buffer.getChannelData(0).set(samples);
      if (right) buffer.getChannelData(1).set(right);
    }
    return buffer;
  }

  function playBuffer(samples, when, dest, pan = 0, sampleRate, gainValue = 1, right = null) {
    return playAudioBuffer(makeAudioBuffer(samples, sampleRate, right), when, dest, pan, gainValue);
  }

  // offset: seconds into the buffer to start from (a late band part joins
  // in time instead of starting behind the beat).
  function playAudioBuffer(buffer, when, dest, pan = 0, gainValue = 1, offset = 0) {
    const ctx = state.audio;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    let node = source;
    if (gainValue !== 1 && ctx.createGain) {
      const g = ctx.createGain();
      g.gain.value = gainValue;
      node.connect(g);
      node = g;
    }
    if (pan && ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      node.connect(panner);
      node = panner;
    }
    const outputs = Array.isArray(dest) ? dest : [dest];
    for (const output of outputs) {
      if (output) node.connect(output);
    }
    const startAt = Math.max(when, ctx.currentTime + 0.01);
    const skip = Math.max(0, Math.min(offset, buffer.duration));
    source.start(startAt, skip);
    source.stop(startAt + buffer.duration - skip);
    const handle = { source, start: startAt, dest };
    source.onended = () => {
      state.sources = state.sources.filter((item) => item !== handle);
    };
    state.sources.push(handle);
    return handle;
  }

  // Modal melody and pulse notes render in the band worker.
  function scheduleEvent(event, dest, phraseIndex) {
    const key = `${phraseIndex}:${event.layer}:${event.beat}:${event.midi}:${event.ghost ? 'g' : 'x'}`;
    if (state.scheduled.has(key)) return;
    const ctx = state.audio;
    const when = audioTimeForBeat(event.beat);
    if (when + 0.05 < ctx.currentTime) return;
    if (when > ctx.currentTime + (LOOKAHEAD_BEATS * msPerBeat(client.state.bpm)) / 1000 + 0.2) return;
    state.scheduled.add(key);
    const session = state.playbackSession;
    void lanes().band.call('strike', { event, sampleRate: ctx.sampleRate, maxModes: mobileCap() }).then((body) => {
      if (!body || !state.playing || state.audio !== ctx || state.playbackSession !== session || !state.scheduled.has(key)) return;
      if (when + 0.05 < ctx.currentTime) { state.stats.bandDropped += 1; return; }
      const handle = playBuffer(body.samples, when, dest);
      handle.partials = body.partials;
      handle.layer = event.layer;
      handle.label = `${event.layer}, ${event.note}`;
      handle.event = event;
    }).catch(() => { state.stats.renderErrors += 1; });
  }

  function schedulePhrase() {
    if (!state.playing || !state.audio) return;
    if (client.mode !== 'room' && client.mode !== 'solo') return;
    const plan = planPhraseEvents(client.state);
    const idx = client.state.phraseIndex;
    for (const event of plan.melody) scheduleEvent(event, state.buses.melody, idx);
    if (state.band) {
      const band = planBandPhrase(client.state);
      for (const event of band.events) scheduleBandEvent(event, idx);
    } else {
      for (const event of plan.pulse) scheduleEvent(event, state.buses.pulse, idx);
    }
    settleChoirMembership();
    scheduleUploads();
  }

  // The pending choir becomes the sounding choir when the phrase index
  // reaches it. No other flag has to be set first.
  function settleChoirMembership() {
    applyChoirBoundary(state.choir, Number(client.state.phraseIndex) || 0);
  }

  // A band body as an AudioBuffer, rendered once in the band worker and
  // reused for every later hit with the same key.
  function bandBuffer(key, render, rate) {
    let pending = state.bandCache.get(key);
    if (!pending) {
      pending = render()
        .then((samples) => {
          if (!samples || !state.audio) return null;
          state.stats.bandRendered += 1;
          return makeAudioBuffer(samples, rate);
        })
        .catch(() => { state.stats.renderErrors += 1; return null; });
      state.bandCache.set(key, pending);
      void pending.then((buffer) => { if (!buffer && state.bandCache.get(key) === pending) state.bandCache.delete(key); });
    }
    return pending;
  }

  // Start a rendered band part. Pads, bass and keys that arrive late join
  // from the right point in the buffer; a late drum hit is dropped rather
  // than played off the beat.
  function startBandPart(buffer, when, dest, pan, gain, inst) {
    const ctx = state.audio;
    const late = ctx.currentTime + 0.01 - when;
    let offset = 0;
    if (late > 0) {
      const drum = inst !== 'pad' && inst !== 'bass' && inst !== 'keys';
      if (drum ? late > 0.04 : late > buffer.duration - 0.25) {
        state.stats.bandDropped += 1;
        return null;
      }
      state.stats.bandLate += 1;
      if (!drum) { offset = late; state.stats.padOffsetStarts += 1; }
    }
    const h = playAudioBuffer(buffer, when + offset, dest, pan, gain, offset);
    if (h) h.layer = 'band';
    return h;
  }

  function scheduleBandEvent(event, phraseIndex) {
    const key = bandEventKey(phraseIndex, event);
    if (state.scheduled.has(key)) return;
    const ctx = state.audio;
    const when = audioTimeForBeat(event.beat);
    if (when + 0.03 < ctx.currentTime) return;
    if (when > ctx.currentTime + (LOOKAHEAD_BEATS * msPerBeat(client.state.bpm)) / 1000 + 0.2) return;
    const beatSec = msPerBeat(client.state.bpm) / 1000;
    state.scheduled.add(key);
    const session = state.playbackSession;
    const live = () => state.playing && state.audio === ctx && state.playbackSession === session && state.scheduled.has(key);
    const band = lanes().band;
    if (event.inst === 'pad') {
      for (const [seed, pan] of [[1, -0.55], [2, 0.55]]) {
        const cacheKey = `pad:${event.midis.join('.')}:${event.dur}:${beatSec.toFixed(4)}:${seed}`;
        const seconds = event.dur * beatSec;
        void bandBuffer(cacheKey, () => band.call('pad', { rate: PAD_RATE, midis: event.midis, seconds, seed }), PAD_RATE).then((buffer) => {
          if (!buffer || !live()) return;
          startBandPart(buffer, when, state.buses.padPump, pan, BAND_LEVEL.pad * (event.vel ?? 1), 'pad');
        });
      }
      return;
    }
    const sampleRate = ctx.sampleRate;
    const cacheKey = `ev:${bandBodyKey(event, beatSec)}:${sampleRate}`;
    const mix = bandEventMix(event);
    void bandBuffer(cacheKey, () => band.call('band', { event, sampleRate, beatSec }).then((r) => r?.samples || null), sampleRate).then((buffer) => {
      if (!buffer || !live()) return;
      const dest = event.inst === 'keys' ? state.buses.padPump : state.buses.groove;
      const h = startBandPart(buffer, when, dest, mix.pan, mix.gain, event.inst);
      if (h && event.inst === 'kick') pumpPads(when);
    });
  }

  function pumpPads(at) {
    const gain = state.buses?.padPump?.gain;
    if (!gain || !gain.setTargetAtTime) return;
    gain.setTargetAtTime(0.7, at, 0.004);
    gain.setTargetAtTime(1, at + 0.03, 0.11);
  }

  function clipAudioUrl(clip) {
    const path = clip.audioUrl || `/uploads/${clip.id}/audio`;
    if (/^https?:/i.test(path)) return path;
    return `${String(client.apiUrl || '').replace(/\/$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
  }

  async function bufferForClip(clip) {
    if (state.uploadCache.has(clip.id)) return state.uploadCache.get(clip.id);
    const pending = (async () => {
      let res;
      try {
        res = await fetch(clipAudioUrl(clip));
      } catch {
        throw new Error('clip missing');
      }
      if (!res.ok) throw new Error('clip missing');
      const packed = await readStreamCapped(res.body, 1024 * 1024);
      if (packed.tooLarge || !packed.bytes?.byteLength) throw new Error('clip missing');
      const decoded = decodeUploadWav(packed.bytes);
      // Pitch analysis runs in the voice worker as soon as a voice clip loads.
      if (clipHasSpeech(clip)) void voicePrepFor(clip, decoded);
      return decoded;
    })();
    state.uploadCache.set(clip.id, pending);
    try {
      return await pending;
    } catch (err) {
      state.uploadCache.delete(clip.id);
      throw err;
    }
  }

  function scheduleUploads() {
    if (!state.buses) return;
    const clips = (client.uploads || []).filter((clip) => !client.muted.has(clip.id));
    const current = client.state.phraseIndex;
    if (!clips.length) {
      stageChoirPlan(state.choir, { phrase: upcomingAutoplayPhrase(current), members: [] });
      return;
    }
    pruneUploadScheduleKeys(state.uploadScheduled, current);
    const planned = planUpcomingAutoplay(clips, client.state, AUTOPLAY_PER_PHRASE, state.debutedClips);
    const selectedIds = new Set(planned.clips.map((clip) => clip.id));
    const members = [];
    for (const plan of planned.plans) {
      if (plan.role === 'choir' && plan.clipId != null) members.push({ id: plan.clipId });
    }
    state.autoplayPlan = { phrase: planned.targetPhrase, ids: selectedIds };
    stageChoirPlan(state.choir, { phrase: planned.targetPhrase, members });
    const dropped = dropUnselectedAutoplayKeys(state.uploadScheduled, planned.targetPhrase, selectedIds);
    for (const key of dropped) cancelAutoplayToken(key);
    planned.clips.forEach((clip, index) => {
      const plan = planned.plans[index];
      if (state.uploadScheduled.has(plan.key)) return;
      const when = audioTimeForBeat(plan.beat);
      if (when + 0.05 < state.audio.currentTime) return;
      const token = {
        autoplayPhrase: planned.targetPhrase,
        clipId: clip.id,
        cancelled: false,
        handle: null,
        session: state.playbackSession,
        role: plan.role || voicePlayRole(clip, state.debutedClips),
        beatInPhrase: plan.beatInPhrase,
        choirCount: plan.choirCount,
      };
      state.uploadScheduled.add(plan.key);
      state.autoplayTokens.set(plan.key, token);
      void playApprovedClip(clip, when, index, token).then((handle) => {
        token.handle = handle || null;
        if (!handle || token.cancelled) {
          if (handle?.source) {
            try { handle.source.stop(); } catch { /* already */ }
          }
          state.autoplayTokens.delete(plan.key);
        }
      });
    });
  }

  function cancelAutoplayToken(key) {
    const token = state.autoplayTokens.get(key);
    if (token) {
      token.cancelled = true;
      if (token.handle?.source) {
        try { token.handle.source.stop(); } catch { /* already */ }
      }
    }
    state.autoplayTokens.delete(key);
  }

  function clipStillPlayable(clipId) {
    return Boolean(state.audio && state.buses && canPlayApprovedClip(state.playing, client.muted, client.uploads, clipId));
  }

  function voiceDestinations(role, meta) {
    return clipVoiceDestinations(state.buses, role, meta);
  }

  function scheduleBandDuck(startAt, seconds) {
    if (!state.audio || !state.buses) return;
    const now = state.audio.currentTime;
    const targets = [
      [state.buses.bandDuck, duckEnvelope(startAt, seconds)],
      [state.buses.keepDuck, duckEnvelope(startAt, seconds)],
      [state.buses.grooveDuck, duckEnvelope(startAt, seconds, { floor: CALL_DUCK_GAIN })],
      [state.buses.keepGrooveDuck, duckEnvelope(startAt, seconds, { floor: CALL_DUCK_GAIN })],
    ];
    for (const [node, env] of targets) {
      const gain = node?.gain;
      if (!gain) continue;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(gain.value, now);
      for (const point of env.points) {
        const at = Math.max(now + 0.005, point.at);
        gain.linearRampToValueAtTime(point.gain, at);
      }
    }
  }

  function sleepUntilAudio(at) {
    return new Promise((resolve) => {
      const check = () => {
        if (!state.audio || state.audio.currentTime >= at) return resolve();
        window.setTimeout(check, Math.min(250, Math.max(20, (at - state.audio.currentTime) * 1000)));
      };
      check();
    });
  }

  // Hand a clip's samples to the voice worker once (a copy; the page keeps
  // its own for the resonator path).
  function ensureVoiceClip(clip, decoded) {
    if (state.voiceClips.has(clip.id)) return;
    state.voiceClips.add(clip.id);
    lanes().voice.call('putClip', { clipId: clip.id, samples: decoded.samples, sampleRate: decoded.sampleRate })
      .catch(() => state.voiceClips.delete(clip.id));
  }

  // Run a voice op in the worker. If the worker no longer holds the clip
  // (evicted, or restarted inline), send it again and retry once.
  async function voiceRun(clip, decoded, op, args = {}) {
    ensureVoiceClip(clip, decoded);
    try {
      return await lanes().voice.call(op, { clipId: clip.id, ...args });
    } catch (err) {
      if (err?.code !== 'noclip') { state.stats.renderErrors += 1; throw err; }
      state.voiceClips.delete(clip.id);
      ensureVoiceClip(clip, decoded);
      return lanes().voice.call(op, { clipId: clip.id, ...args });
    }
  }

  // Voice summary (mode, natural pitch, onset) from the worker's analysis.
  function voicePrepFor(clip, decoded) {
    let pending = state.voicePrep.get(clip.id);
    if (!pending) {
      pending = voiceRun(clip, decoded, 'prepVoice').catch(() => null);
      state.voicePrep.set(clip.id, pending);
    }
    return pending;
  }

  function forgetVoiceClip(clipId) {
    state.voicePrep.delete(clipId);
    if (state.voiceClips.delete(clipId) && state.lanes) state.lanes.voice.call('dropClip', { clipId }).catch(() => {});
  }

  // Plain copy of the room state for the worker.
  function roomForWorker(room) {
    try { return JSON.parse(JSON.stringify(room)); } catch { return { ...room }; }
  }

  function scaleKey(room) {
    return `${room?.keyRoot}|${room?.mood}`;
  }

  // Render as late as safely possible, so a key or mood change that lands
  // on the phrase boundary is already in client.state.
  function waitForPhrase(targetPhrase, when) {
    return new Promise((resolve) => {
      const check = () => {
        if (!state.audio) return resolve();
        const ready = targetPhrase == null || (Number(client.state.phraseIndex) || 0) >= targetPhrase;
        if (ready || state.audio.currentTime >= when - 0.35) return resolve();
        window.setTimeout(check, 60);
      };
      check();
    });
  }

  function roomStateFor(targetPhrase) {
    const s = client.state;
    if (targetPhrase == null || (Number(s.phraseIndex) || 0) >= targetPhrase) return s;
    return { ...s, phraseIndex: targetPhrase, pending: { ...(s.pending || {}), drop: false } };
  }

  // One handle for several sources (a call take, a choir part per chord).
  // onended fires once, after every part has ended and no more are coming.
  function groupHandle(handles, start, live = false) {
    const list = [];
    let ended = null;
    let open = live;
    let fired = false;
    const maybeEnd = () => {
      if (fired || open || list.some((h) => !h.done)) return;
      fired = true;
      if (typeof ended === 'function') ended();
    };
    const add = (h) => {
      if (!h) return;
      list.push(h);
      const prev = h.source.onended;
      h.source.onended = () => {
        if (typeof prev === 'function') prev();
        h.done = true;
        maybeEnd();
      };
    };
    for (const h of handles) add(h);
    if (!list.length && !live) return null;
    return {
      start,
      add,
      close() { open = false; maybeEnd(); },
      source: {
        stop() { open = false; for (const h of list) { try { h.source.stop(); } catch { /* already */ } } },
        set onended(fn) { ended = fn; },
        get onended() { return ended; },
      },
      parts: list,
    };
  }

  async function playVoice(clip, decoded, prepared, when, token, role) {
    const prep = await voicePrepFor(clip, decoded);
    if (!prep) return null;
    const stillOn = () => state.playing && clipStillPlayable(clip.id) && (!token || (!token.cancelled && shouldStartSessionVoice(token, state.playbackSession)));
    if (!stillOn()) return null;
    const sr = decoded.sampleRate;
    const handles = [];
    if (role === 'call' || role === 'tap') {
      // Render the call now in the worker with the room as it will be at the
      // phrase; re-render only if the key or mood changes at the boundary.
      const predicted = roomForWorker(roomStateFor(token?.autoplayPhrase));
      let takeP = voiceRun(clip, decoded, 'call', { room: predicted });
      await waitForPhrase(token?.autoplayPhrase, when);
      if (!stillOn()) return null;
      const room = roomStateFor(token?.autoplayPhrase);
      if (scaleKey(room) !== scaleKey(predicted)) takeP = voiceRun(clip, decoded, 'call', { room: roomForWorker(room) });
      const take = await takeP;
      if (!take || !stillOn()) return null;
      const beatSec = msPerBeat(room.bpm) / 1000;
      const now = state.audio.currentTime;
      const wanted = when - take.onset;
      const startAt = Math.max(wanted, now + 0.02);
      if (role === 'call' && startAt - wanted > 0.03) state.stats.callLate += 1;
      if (role === 'call') {
        recordClipDebut(state.debutedClips, clip.id);
        scheduleBandDuck(startAt + take.onset, Math.max(0.6, take.seconds - take.onset));
      }
      const dests = voicePartDestinations(state.buses, 'call', prepared.meta);
      const h = playBuffer(take.samples, startAt, dests, 0, sr, role === 'tap' ? 0.6 : 1);
      if (h) { h.role = role; trackUploadVoice(clip.id, h); handles.push(h); }
      if (role === 'call') {
        // The answer renders in the worker while the call plays.
        const cellBeat = token?.beatInPhrase ?? 0;
        void voiceRun(clip, decoded, 'response', {
          room: roomForWorker(room), notes: take.notes, beatSec, cellBeat, cellBeats: CALL_CELL_BEATS, maxStart: 8, seconds: take.seconds, onset: take.onset,
        }).then((resp) => {
          if (!resp) return;
          if (token && (token.cancelled || !shouldStartSessionVoice(token, state.playbackSession))) return;
          if (!state.playing || !clipStillPlayable(clip.id)) return;
          const rDests = voicePartDestinations(state.buses, 'response', prepared.meta);
          let rh = null;
          if (resp.left) {
            const at = when + resp.startBeat * beatSec - resp.onset;
            rh = playBuffer(resp.left, Math.max(at, state.audio.currentTime + 0.02), rDests, 0, sr, 1, resp.right);
          } else if (resp.chop) {
            rh = playBuffer(resp.chop, when + resp.startBeat * beatSec, rDests, 0, sr, 0.55);
          }
          if (rh) { rh.role = 'response'; trackUploadVoice(clip.id, rh); state.stats.responses += 1; }
        }).catch(() => { /* the call still plays */ });
      }
      return groupHandle(handles, startAt);
    }
    // choir: hold chord tones across the phrase, breathing between chords.
    // Only a pitched voice takes a sung slot. A chop never occupies one.
    // The seat is reserved when this plan is staged, and the first chord
    // starts rendering then, ahead of the boundary.
    const sung = prep.mode === 'sung';
    const noted = noteChoirVoice(state.choir, clip.id, { sung });
    if (sung && !choirSeatPlays(noted.slot)) return null;
    const takes = mobileCap() <= 5 ? 2 : 3;
    let slot = noted.slot;
    let pan = sung ? ((slot % 6) / 5 - 0.5) * 1.2 : 0;
    // A choir part as an AudioBuffer, rendered once per clip, note, length
    // and slot in the voice worker.
    const partFor = (target, holdSec) => {
      const key = `${clip.id}:${target}:${holdSec.toFixed(3)}:${slot}`;
      let part = state.partCache.get(key);
      if (!part) {
        part = voiceRun(clip, decoded, 'choirPart', { target, seconds: holdSec, options: { clipId: clip.id, slot, pan, takes, rms: 0.034 } })
          .then((r) => (r ? makeAudioBuffer(r.left, sr, r.right) : null))
          .catch(() => null);
        state.partCache.set(key, part);
        void part.then((b) => { if (!b && state.partCache.get(key) === part) state.partCache.delete(key); });
      }
      return part;
    };
    // The first chord starts on the phrase boundary, when the phrase state
    // arrives, so render its part now from the predicted room; it is reused
    // if the key, mood and tempo hold.
    if (sung && choirSeatPlays(slot)) {
      const guess = roomStateFor(token?.autoplayPhrase);
      const gPer = chordBeats(guess);
      const gHold = (gPer - CHOIR_BREATH_BEATS) * (msPerBeat(guess.bpm) / 1000);
      void partFor(choirPartTarget(slot, chordAt(guess, 0), prep.naturalMidi, state.choir.prev.get(clip.id)), gHold);
    }
    await waitForPhrase(token?.autoplayPhrase, when);
    if (!stillOn()) return null;
    applyChoirBoundary(state.choir, token?.autoplayPhrase);
    if (sung) {
      slot = state.choir.slots.get(clip.id) ?? null;
      if (!choirSeatPlays(slot)) return null;
      pan = ((slot % 6) / 5 - 0.5) * 1.2;
    }
    const room = roomStateFor(token?.autoplayPhrase);
    const beatSec = msPerBeat(room.bpm) / 1000;
    if (!sung) {
      const chop = await voiceRun(clip, decoded, 'chop', { beatSec, pattern: [0, 1.5, 2.5] });
      if (!chop || !stillOn()) return null;
      const now = state.audio.currentTime;
      const h = playBuffer(chop, Math.max(when + 2 * beatSec * unpitchedChoirOffset(clip.id), now + 0.02), voicePartDestinations(state.buses, 'response', prepared.meta), 0, sr, 0.4);
      if (h) { h.role = 'choir'; trackUploadVoice(clip.id, h); }
      return groupHandle([h], when);
    }
    const phraseStart = phraseStartTime(when, token?.beatInPhrase ?? 0, room.bpm);
    const per = chordBeats(room);
    const singers = choirGainCount(state.choir);
    const gain = 1 / Math.sqrt(Math.max(1, singers / 2));
    const dests = voicePartDestinations(state.buses, 'choir', prepared.meta);
    const holdSec = (per - CHOIR_BREATH_BEATS) * beatSec;
    const group = groupHandle([], phraseStart, true);
    void (async () => {
      const chordCount = chordsPerPhrase(room);
      for (let c = 0; c < chordCount; c++) {
        const at = phraseStart + c * per * beatSec;
        if (at + holdSec < state.audio.currentTime) continue;
        // Each chord's part renders in the worker just ahead of its chord.
        await sleepUntilAudio(at - CHOIR_RENDER_AHEAD_SEC);
        if (!stillOn()) return;
        const chord = chordAt(room, c * per);
        const target = choirPartTarget(slot, chord, prep.naturalMidi, state.choir.prev.get(clip.id));
        state.choir.prev.set(clip.id, target);
        const buffer = await partFor(target, holdSec);
        if (!stillOn()) return;
        // A late or missing part skips this chord. The singer stays for the rest.
        const late = state.audio.currentTime > at + 0.15;
        if (choirChordStep({ hasBuffer: !!buffer, late }) === 'next-chord') {
          if (buffer && late) state.stats.choirMissed += 1;
          continue;
        }
        const h = playAudioBuffer(buffer, Math.max(at, state.audio.currentTime + 0.02), dests, 0, gain);
        if (h) {
          state.stats.choirParts += 1;
          h.role = 'choir';
          trackUploadVoice(clip.id, h);
          group.add(h);
        }
      }
    })().finally(() => group.close());
    return group;
  }

  async function playApprovedClip(clip, when, index, token) {
    if (token && !shouldStartSessionVoice(token, state.playbackSession)) return;
    if (!clipStillPlayable(clip.id)) return;
    let decoded;
    try { decoded = await bufferForClip(clip); }
    catch { return; }
    if (token && !shouldStartSessionVoice(token, state.playbackSession)) return;
    if (!clipStillPlayable(clip.id)) return;
    const prepared = samplesForApprovedClip(decoded.samples, decoded.sampleRate, clip, index);
    const role = token?.role || voicePlayRole(clip, state.debutedClips);
    if (prepared.speech && (role === 'call' || role === 'choir' || role === 'tap')) {
      if (token?.autoplayPhrase != null) {
        const plan = state.autoplayPlan;
        if (!plan || plan.phrase !== token.autoplayPhrase || !plan.ids.has(clip.id)) return;
      }
      try {
        return await playVoice(clip, decoded, prepared, when, token, role);
      } catch {
        return;
      }
    }
    let body;
    let pan = 0;
    try {
      // Not a pitched choir part, so this path does not take a sung slot.
      body = await voiceRun(clip, decoded, 'clipBody', { clip: roomForWorker(clip), index, room: roomForWorker(client.state), role });
      if (!body) return;
      pan = body.pan || 0;
    } catch {
      return;
    }
    if (token && !shouldStartSessionVoice(token, state.playbackSession)) return;
    if (!clipStillPlayable(clip.id)) return;
    if (token && !shouldStartSessionVoice(token, state.playbackSession)) return;
    if (!state.playing) return;
    if (token?.autoplayPhrase != null) {
      const plan = state.autoplayPlan;
      if (!plan || plan.phrase !== token.autoplayPhrase || !plan.ids.has(clip.id)) return;
    }
    const dests = voiceDestinations(role, prepared.meta);
    const startAt = Math.max(when || state.audio.currentTime + 0.05, state.audio.currentTime + 0.02);
    if (role === 'call') {
      recordClipDebut(state.debutedClips, clip.id);
      scheduleBandDuck(startAt, body.samples.length / decoded.sampleRate);
    }
    const handle = playBuffer(body.samples, startAt, dests, pan, decoded.sampleRate);
    if (handle) handle.role = role;
    trackUploadVoice(clip.id, handle);
    return handle;
  }

  function trackUploadVoice(clipId, handle) {
    if (!handle || !clipId) return;
    handle.clipId = clipId;
    const list = state.uploadVoices.get(clipId) || [];
    list.push(handle);
    state.uploadVoices.set(clipId, list);
    const previous = handle.source.onended;
    handle.source.onended = () => {
      if (typeof previous === 'function') previous();
      const cur = (state.uploadVoices.get(clipId) || []).filter((item) => item !== handle);
      if (cur.length) state.uploadVoices.set(clipId, cur);
      else state.uploadVoices.delete(clipId);
    };
  }

  function stopUploadVoices(clipId) {
    dropClipVoices(state.uploadVoices, clipId);
    if (clipId == null) {
      for (const key of [...state.autoplayTokens.keys()]) cancelAutoplayToken(key);
      state.uploadScheduled.clear();
      return;
    }
    const needle = `:upload:${clipId}`;
    for (const key of [...state.uploadScheduled]) {
      if (key.endsWith(needle)) {
        cancelAutoplayToken(key);
        state.uploadScheduled.delete(key);
      }
    }
  }

  function stopCrowdVoice(voice) {
    if (!voice) return;
    if (voice.source) {
      try { voice.source.stop(); } catch { /* already */ }
    }
    if (voice.handle?.source && voice.handle.source !== voice.source) {
      try { voice.handle.source.stop(); } catch { /* already */ }
    }
  }

  function playUploadCrowd(strike, local) {
    const clips = (client.uploads || []).filter((clip) => !client.muted.has(clip.id));
    if (!clips.length) return false;
    const clip = clips[Math.abs(Math.floor(strike.degree || 0)) % clips.length];
    const when = audioTimeForBeat(strike.beatTime);
    if (when + 0.08 < state.audio.currentTime && !local) return true;
    const userId = strike.userId || 'local';
    const capped = applyVoiceCaps(state.uploadCrowd, {
      cap: CROWD_CAP,
      userCap: USER_VOICES,
      userId,
      now: state.audio.currentTime,
    });
    for (const voice of capped.stop) stopCrowdVoice(voice);
    state.uploadCrowd = capped.keep;
    const token = { userId, start: Math.max(when, state.audio.currentTime + 0.01), pending: true, clipId: clip.id, session: state.playbackSession, role: clipHasSpeech(clip) ? 'tap' : 'instrument' };
    state.uploadCrowd.push(token);
    void playApprovedClip(clip, token.start, Math.floor(strike.degree || 0), token).then((handle) => {
      if (!handle || !shouldStartSessionVoice(token, state.playbackSession)) {
        if (handle?.source) {
          try { handle.source.stop(); } catch { /* already */ }
        }
        state.uploadCrowd = state.uploadCrowd.filter((item) => item !== token);
        return;
      }
      token.handle = handle;
      token.source = handle.source;
      token.start = handle.start;
      token.pending = false;
      handle.userId = userId;
      const previous = handle.source.onended;
      handle.source.onended = () => {
        if (typeof previous === 'function') previous();
        state.uploadCrowd = state.uploadCrowd.filter((item) => item !== token);
      };
    });
    return true;
  }

  function restartBed() {
    if (!state.playing || !state.audio) return;
    if (state.band) {
      if (state.bed) {
        try { state.bed.source.stop(state.audio.currentTime + 0.05); } catch { /* already */ }
        state.bed = null;
      }
      return;
    }
    const seconds = Math.max(1.5, (2 * (client.state.beatsPerBar || 4) * msPerBeat(client.state.bpm)) / 1000);
    let samples;
    try {
      samples = renderBedBuffer(client.state, state.audio.sampleRate, seconds);
    } catch {
      return;
    }
    if (state.bed) {
      try { state.bed.source.stop(state.audio.currentTime + 0.05); } catch { /* already */ }
    }
    const ctx = state.audio;
    const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
    if (buffer.copyToChannel) buffer.copyToChannel(samples, 0);
    else buffer.getChannelData(0).set(samples);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain);
    gain.connect(state.buses.bed);
    source.start();
    gain.gain.linearRampToValueAtTime(1, ctx.currentTime + 0.06);
    state.bed = { source, gain };
  }

  function playCrowd(strike, local) {
    if (!state.playing || !state.audio) return;
    if (client.state.materials?.crowd === 'upload') {
      if (playUploadCrowd(strike, local)) return;
    }
    const scale = crowdScale(client.state.mood);
    const midi = midiForDegree(client.state.keyRoot, strike.degree, scale, 1);
    const when = audioTimeForBeat(strike.beatTime);
    if (when + 0.08 < state.audio.currentTime && !local) return;
    const event = {
      beat: strike.beatTime,
      midi,
      hz: hzFromMidi(midi),
      note: noteName(midi),
      degree: strike.degree,
      velocity: strike.velocity,
      position: strike.position,
      layer: 'crowd',
      material: client.state.materials.crowd,
      peak: local ? LEVEL.crowd * 1.35 : LEVEL.crowd,
    };
    let body;
    try {
      body = renderStrike(event, state.audio.sampleRate, { maxModes: mobileCap() });
    } catch {
      return;
    }
    if (!body) return;
    pruneCrowd();
    if (state.crowd.length >= CROWD_CAP) stealCrowd();
    const userVoices = state.crowd.filter((v) => v.userId === strike.userId);
    if (userVoices.length >= USER_VOICES) {
      userVoices.sort((a, b) => a.start - b.start)[0]?.source.stop();
    }
    const handle = playBuffer(body.samples, Math.max(when, state.audio.currentTime + 0.01), state.buses.crowd, local ? 0 : panForUser(strike.userId));
    handle.userId = strike.userId || 'local';
    handle.partials = body.partials;
    handle.layer = 'crowd';
    handle.label = local ? `you, ${event.note}` : `${event.note}`;
    handle.event = event;
    state.crowd.push(handle);
    state.lastPartials = body.partials;
    state.current = handle;
    setText(nowEl, handle.label);
  }

  function pruneCrowd() {
    const now = state.audio?.currentTime || 0;
    state.crowd = state.crowd.filter((v) => v.start + 6 > now);
  }

  function stealCrowd() {
    const sorted = state.crowd.slice().sort((a, b) => a.start - b.start);
    const victim = sorted[0];
    if (!victim) return;
    try { victim.source.stop(); } catch { /* already */ }
    state.crowd = state.crowd.filter((v) => v !== victim);
  }

  function duckCheck() {
    if (!state.buses) return;
    const now = state.audio.currentTime;
    const melodyOn = state.sources.some((s) => s.layer === 'melody' && s.start <= now && s.start + 1.2 > now);
    const target = melodyOn ? LEVEL.duck : 1;
    state.buses.duck.gain.setTargetAtTime(target, now, 0.04);
  }

  function activeStrikers() {
    const cutoff = Date.now() - msPerBeat(client.state.bpm) * (client.state.beatsPerBar || 4);
    for (const [id, at] of state.strikers) {
      if (at < cutoff) state.strikers.delete(id);
    }
    return state.strikers.size;
  }

  function onRemoteStrike(msg) {
    if (msg.userId && msg.userId === client.userId) return;
    if (msg.userId) state.strikers.set(msg.userId, Date.now());
    state.remotes.push(msg);
    const users = activeStrikers();
    const merged = mergeRemoteStrikes(state.remotes.splice(0, state.remotes.length), users);
    for (const strike of merged) {
      if (!shouldPlayRemoteStrike(users)) continue;
      playCrowd(strike, false);
    }
  }

  function localStrike(degree, velocity, position) {
    if (!state.playing) return;
    const beatTime = client.beatTime();
    const payload = { degree, velocity, position, beatTime, userId: client.userId || 'local' };
    playCrowd(payload, true);
    client.strike(payload);
  }

  function pointerToStrike(event) {
    const box = canvas.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    const scale = crowdScale(client.state.mood);
    const span = scale.length * 2;
    const degree = Math.max(0, Math.min(span - 1, Math.floor(x * span)));
    const velocity = Math.max(0.15, Math.min(1, 1 - y));
    const cx = 0.5;
    const cy = 0.55;
    const dist = Math.min(1, Math.hypot(x - cx, y - cy) * 1.6);
    return { degree, velocity, position: dist };
  }

  function stopSources() {
    cancelPlaybackTokens(state);
    for (const handle of state.sources) {
      try { handle.source.stop(); } catch { /* already */ }
    }
    state.sources = [];
    state.crowd = [];
    state.scheduled.clear();
    state.uploadScheduled.clear();
    dropClipVoices(state.uploadVoices, null);
    state.uploadCrowd = [];
    if (state.bed) {
      try { state.bed.source.stop(); } catch { /* already */ }
      state.bed = null;
    }
  }

  function tick() {
    if (!state.playing) return;
    schedulePhrase();
    duckCheck();
    refreshMeta();
    const current = [...state.sources, ...state.crowd]
      .filter((s) => s.start <= state.audio.currentTime && s.partials)
      .sort((a, b) => b.start - a.start)[0];
    if (current && current !== state.current) {
      state.current = current;
      state.lastPartials = current.partials || [];
      setText(nowEl, current.label || '');
    }
    state.timer = window.setTimeout(tick, 120);
  }

  function paint() {
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const width = canvas.clientWidth || 640;
    const height = canvas.clientHeight || 280;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = canvasColors();
    const partials = state.current?.partials || state.lastPartials || [];
    if (!partials.length) {
      ctx.fillStyle = colors.bg || colors.card;
      ctx.fillRect(0, 0, width, height);
      ctx.strokeStyle = colors.line;
      ctx.beginPath();
      ctx.ellipse(width * 0.5, height * 0.55, width * 0.22, height * 0.16, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      paintModalView(ctx, partials, {
        width,
        height,
        camera: state.camera,
        style: 'eco',
        colors,
        invertPanel: false,
        position: 0.18,
        now: performance.now(),
      });
    }
    if (state.playing) state.raf = window.requestAnimationFrame(paint);
  }

  function resyncSchedule() {
    state.clock = clockSnapshot(client.state);
    applySpace();
    if (!state.playing || !state.audio) return;
    state.scheduled.clear();
    // Keep uploadScheduled: each phrase has one selection, keyed by that
    // phrase, so a resync does not start the upcoming set twice.
    restartBed();
    schedulePhrase();
  }

  async function start() {
    if (!canStartAudio(client.mode, { unlocking: state.unlocking, playing: state.playing })) return;
    setText(errorEl, '');
    const session = bumpPlaybackSession(state);
    state.unlocking = true;
    setPlaying(false);
    try {
      const ctx = unlockAudio();
      stopSources();
      const pending = resumeInGesture(ctx);
      playSilentUnlock(ctx);
      if (pending) await pending;
      // Build the mixer graph in its own task, after the tap has returned.
      if (!state.buses) await new Promise((resolve) => window.setTimeout(resolve, 0));
      if (state.playbackSession !== session) {
        state.unlocking = false;
        return;
      }
      const built = !state.buses;
      ensureGraph();
      applySpace();
      // and the first schedule in the task after that
      if (built) await new Promise((resolve) => window.setTimeout(resolve, 0));
      if (state.playbackSession !== session) {
        state.unlocking = false;
        return;
      }
      if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
        setText(errorEl, SILENT_MODE_HINT);
      }
      state.unlocking = false;
      setPlaying(true);
      restartBed();
      schedulePhrase();
      tick();
      if (state.raf) window.cancelAnimationFrame(state.raf);
      state.raf = window.requestAnimationFrame(paint);
    } catch (err) {
      state.unlocking = false;
      setPlaying(false);
      setText(errorEl, err?.message || 'This browser cannot play audio.');
    }
  }

  function stop() {
    window.clearTimeout(state.timer);
    state.timer = 0;
    if (state.raf) window.cancelAnimationFrame(state.raf);
    state.raf = 0;
    state.unlocking = false;
    endPlaybackSession(state);
    stopSources();
    state.playing = false;
    state.current = null;
    setPlaying(false);
    setText(nowEl, '');
    paint();
  }

  function keepJam() {
    if (!state.ring || !state.ring.filled) return;
    const wav = ringToWav(state.ring);
    if (wav) downloadBlob(wav.blob, wav.name);
  }

  canvas?.addEventListener('pointerdown', (event) => {
    if (!state.playing) return;
    event.preventDefault();
    const hit = pointerToStrike(event);
    localStrike(hit.degree, hit.velocity, hit.position);
  });

  window.addEventListener('keydown', (event) => {
    if (event.repeat) return;
    if (event.target && ['INPUT', 'TEXTAREA'].includes(event.target.tagName)) return;
    const keys = 'ASDFGHJKL';
    const i = keys.indexOf(event.key.toUpperCase());
    if (i < 0) return;
    event.preventDefault();
    localStrike(i, 0.7, 0.45);
  });

  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = input?.value || '';
    const parsed = parseCommand(text);
    if (!parsed) {
      if (input) input.value = '';
      return;
    }
    client.command(text);
    if (input) input.value = '';
  });

  startBtn?.addEventListener('click', () => { start(); });
  stopBtn?.addEventListener('click', () => { stop(); });
  keepBtn?.addEventListener('click', () => { keepJam(); });

  client.on((type, detail) => {
    if (shouldResyncSchedule(type, state.clock, client.state)) resyncSchedule();
    if (type === 'welcome' || type === 'solo') setPlaying(state.playing);
    if (type === 'strike') onRemoteStrike(detail);
    if (type === 'uploads' || type === 'upload-removed' || type === 'uploads-cleared' || type === 'welcome' || type === 'mute') {
      if (type === 'mute' && detail?.muted && detail?.uploadId) stopUploadVoices(detail.uploadId);
      if (type === 'uploads' || type === 'upload-removed' || type === 'uploads-cleared' || type === 'welcome') {
        const dropped = retireMissingUploads(state.uploadCache, state.uploadVoices, client.uploads || []);
        releaseDepartedChoirSeats(state.choir, client.uploads || []);
        for (const id of dropped) {
          forgetVoiceClip(id);
          const needle = `:upload:${id}`;
          for (const key of [...state.uploadScheduled]) {
            if (key.endsWith(needle)) {
              cancelAutoplayToken(key);
              state.uploadScheduled.delete(key);
            }
          }
        }
        if (type === 'uploads-cleared') {
          for (const key of [...state.autoplayTokens.keys()]) cancelAutoplayToken(key);
          state.uploadScheduled.clear();
        }
      }
      panel?.renderList(client.uploads, client.muted);
    }
    refreshMeta();
  });

  const panel = mountUploadPanel(root.querySelector('[data-upload-panel]'), {
    client,
    getAudioContext: () => {
      try { return ensureGraph(); } catch { return state.audio; }
    },
    getRoomState: () => client.state,
    upload: (bytes, meta) => client.postUpload(bytes, meta),
    onMute: (id) => {
      client.toggleMute(id);
      panel?.renderList(client.uploads, client.muted);
    },
    onReport: (id) => {
      client.report(id);
    },
  });
  panel?.renderList(client.uploads, client.muted);

  setPlaying(false);
  refreshMeta();
  installGestureUnlock(root, () => {
    state.audio = beginAudio(state.audio);
    return state.audio;
  });
  client.connect();
  // Start the render workers now so their code is loaded before Start.
  if (state.band || client.uploads?.length !== 0) lanes();
  paint();
  return { start, stop, client, state };
}

