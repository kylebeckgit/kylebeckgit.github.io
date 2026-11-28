// The jam room's heavy audio rendering, kept free of DOM and Web Audio so it
// runs the same in a Web Worker (render.worker.js), inline on the main thread
// (fallback, tests), and in the offline bounce. Every op is a pure function of
// its arguments plus the clips and voice analyses stored here by clip id, so a
// worker render is sample-for-sample the same as an inline one.
//
// Ops (args -> value):
//   pad        { rate, midis, seconds, seed }          -> Float32Array
//   band       { event, sampleRate, beatSec }           -> { samples, gain, pan }
//   impulse    { sampleRate, seconds }                  -> Float32Array (reverb noise)
//   strike     { event, sampleRate, maxModes }          -> { samples, partials } (modal melody)
//   putClip    { clipId, samples, sampleRate }          -> true
//   prepVoice  { clipId }                               -> voice summary (small)
//   call       { clipId, room }                         -> { samples, notes, onset, seconds, mode }
//   response   { clipId, notes, beatSec, room, cellBeat, cellBeats, maxStart }
//                                                       -> { left, right, startBeat, onset } | { chop, startBeat }
//   chop       { clipId, beatSec, pattern }             -> Float32Array
//   choirPart  { clipId, target, seconds, options }     -> { left, right }
//   clipBody   { clipId, clip, index, room, role, options } -> { samples, pan }
// A clip id the store no longer holds throws an Error with code 'noclip';
// the caller sends putClip again and retries.

import { chordAt, renderBandEvent, renderPad } from './band.js';
import { renderStrike } from './engine.js';
import { createImpulse } from '../modal-preview/stream.js';
import {
  perceptualOnset,
  planResponse,
  prepareVoiceClip,
  renderCallTake,
  renderChoirPart,
  renderResponse,
  renderVoiceChop,
  voiceMode,
} from './upload/choir-voices.js';
import { renderVoiceClip } from './upload/choir.js';
import { resonateClip, samplesForApprovedClip } from './upload/player.js';

export const RENDER_CLIP_LIMIT = 48;

function noClip(clipId) {
  const err = new Error(`clip ${clipId} is not loaded`);
  err.code = 'noclip';
  return err;
}

// Buffers the value owns outright, so a worker can transfer instead of copy.
export function transferList(value, out = []) {
  if (!value) return out;
  if (ArrayBuffer.isView(value)) {
    if (value.buffer && !out.includes(value.buffer) && value.byteLength === value.buffer.byteLength) out.push(value.buffer);
    return out;
  }
  if (Array.isArray(value)) {
    for (const v of value) if (v && typeof v === 'object' && ArrayBuffer.isView(v)) transferList(v, out);
    return out;
  }
  if (typeof value === 'object') {
    for (const key of ['samples', 'left', 'right', 'chop']) if (value[key]) transferList(value[key], out);
  }
  return out;
}

// Short summary of a voice analysis: what the main thread needs to plan
// calls and choir parts, without shipping the analysis itself.
export function voiceSummary(prep) {
  if (!prep) return null;
  return {
    mode: voiceMode(prep),
    naturalMidi: prep.naturalMidi ?? null,
    onset: prep.onset ?? 0,
    seconds: prep.seconds ?? 0,
    sampleRate: prep.sampleRate,
    pitched: Boolean(prep.summary?.pitched),
    suitable: Boolean(prep.suitability?.ok),
  };
}

export function createRenderCore(options = {}) {
  const limit = options.clipLimit ?? RENDER_CLIP_LIMIT;
  const clips = new Map(); // clipId -> { samples, sampleRate, prep }

  function touch(clipId) {
    const entry = clips.get(clipId);
    if (!entry) throw noClip(clipId);
    clips.delete(clipId);
    clips.set(clipId, entry);
    return entry;
  }

  function prepFor(clipId) {
    const entry = touch(clipId);
    if (entry.prep === undefined) {
      try { entry.prep = prepareVoiceClip(entry.samples, entry.sampleRate); }
      catch { entry.prep = null; }
    }
    return entry.prep;
  }

  const ops = {
    pad({ rate, midis, seconds, seed }) {
      return renderPad(rate, midis, seconds, 1, seed);
    },
    band({ event, sampleRate, beatSec }) {
      const r = renderBandEvent(event, sampleRate, beatSec, null);
      return r ? { samples: r.samples, gain: r.gain, pan: r.pan } : null;
    },
    impulse({ sampleRate, seconds }) {
      return createImpulse(sampleRate, seconds, Math.random);
    },
    strike({ event, sampleRate, maxModes }) {
      const body = renderStrike(event, sampleRate, { maxModes });
      return body ? { samples: body.samples, partials: body.partials } : null;
    },
    putClip({ clipId, samples, sampleRate }) {
      const had = clips.get(clipId);
      clips.delete(clipId);
      clips.set(clipId, { samples, sampleRate, prep: had && had.samples.length === samples.length ? had.prep : undefined });
      while (clips.size > limit) clips.delete(clips.keys().next().value);
      return true;
    },
    hasClip({ clipId }) {
      return clips.has(clipId);
    },
    dropClip({ clipId }) {
      return clips.delete(clipId);
    },
    prepVoice({ clipId }) {
      return voiceSummary(prepFor(clipId));
    },
    call({ clipId, room }) {
      const prep = prepFor(clipId);
      if (!prep) return null;
      const take = renderCallTake(prep, room);
      return { samples: take.samples, notes: take.notes, onset: take.onset, seconds: take.seconds, mode: take.mode };
    },
    response({ clipId, notes, beatSec, room, cellBeat = 0, cellBeats, maxStart, seconds, onset }) {
      const prep = prepFor(clipId);
      if (!prep) return null;
      if (voiceMode(prep) === 'sung') {
        const plan = planResponse(notes || [], prep, beatSec, { cellBeats, maxStart });
        const resp = renderResponse(prep, plan, (b) => chordAt(room, b), beatSec, { clipId, cellStartBeat: cellBeat });
        return { left: resp.left, right: resp.right, startBeat: plan.startBeat, onset: perceptualOnset(resp.left, prep.sampleRate) };
      }
      const startBeat = Math.min(8, Math.max(2, Math.ceil(((seconds - onset) / beatSec + 0.25) / 2) * 2));
      const chop = renderVoiceChop(prep.samples, prep.sampleRate, beatSec, { pattern: [0, 0.75, 1.5, 2.5, 3, 3.5] });
      return { chop, startBeat };
    },
    chop({ clipId, beatSec, pattern }) {
      const prep = prepFor(clipId);
      const entry = touch(clipId);
      const samples = prep?.samples || entry.samples;
      return renderVoiceChop(samples, prep?.sampleRate || entry.sampleRate, beatSec, { pattern });
    },
    choirPart({ clipId, target, seconds, options: partOptions }) {
      const prep = prepFor(clipId);
      if (!prep) return null;
      return renderChoirPart(prep, target, seconds, partOptions);
    },
    clipBody({ clipId, clip, index = 0, room, role, options: bodyOptions = {} }) {
      const entry = touch(clipId);
      const prepared = samplesForApprovedClip(entry.samples, entry.sampleRate, clip, index);
      if (role === 'call' || role === 'choir') {
        const body = renderVoiceClip(prepared.samples, entry.sampleRate, prepared.meta, room, { ...bodyOptions, role, clipId, degree: index });
        return body ? { samples: body.samples, pan: body.pan || 0 } : null;
      }
      const body = resonateClip(prepared.samples, entry.sampleRate, prepared.meta, room, { degree: index, peak: 0.18, ...bodyOptions });
      return body ? { samples: body.samples, pan: 0 } : null;
    },
  };

  return {
    run(op, args = {}) {
      const fn = ops[op];
      if (!fn) throw new Error(`unknown render op ${op}`);
      return fn(args);
    },
    get clipCount() { return clips.size; },
  };
}
