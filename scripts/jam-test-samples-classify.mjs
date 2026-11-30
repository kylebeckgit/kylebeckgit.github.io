// Optional fixture: run freely licensed test clips through the client's
// moderation-free upload pipeline (prepare, pitch, voice-vs-instrument
// expected type, beat/onset slices). Speech vs instrument is normally a
// server-side Whisper flag; this fixture uses the manifest type plus an
// optional speechHint, the same way the upload panel can hint.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cloneState, DEFAULT_STATE } from '../workers/jam-room/src/logic.js';
import { decodeWav16 } from '../src/tools/jam-room/upload/wav16.js';
import { processSamples } from '../src/tools/jam-room/upload/process.js';
import { analyzePitchYin } from '../src/tools/jam-room/upload/dsp.js';
import { samplesForApprovedClip } from '../src/tools/jam-room/upload/player.js';

const SAMPLES_ROOT = process.env.JAM_TEST_SAMPLES || '/workspace/jam-test-samples';
const OUT = process.argv[2] || join(SAMPLES_ROOT, 'classification.json');

const SPEECH_SUBTYPES = new Set(['singing', 'humming', 'whistling', 'talking', 'laughing']);
// kettle: the test clip is boil noise with only weak (about 10 dB) hum partials
// at 441 and 1050 Hz, so it should read as unpitched.
const EXPECT_PITCHED = new Set(['singing', 'humming', 'whistling', 'guitar', 'piano', 'bike_bell']);
const EXPECT_UNPITCHED = new Set(['clapping', 'door', 'kitchen', 'rain', 'kettle']);
// dogs: barks often carry a clear pitch; either is acceptable.
// birds often have a clear pitch but may be noisy; either is acceptable.

function midiName(midi) {
  if (!Number.isFinite(midi)) return null;
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const n = Math.round(midi);
  return `${names[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;
}

function expectedKind(clip) {
  if (EXPECT_PITCHED.has(clip.subtype)) return 'pitched';
  if (EXPECT_UNPITCHED.has(clip.subtype)) return 'unpitched';
  return 'either';
}

function main() {
  const manifest = JSON.parse(readFileSync(join(SAMPLES_ROOT, 'manifest.json'), 'utf8'));
  const room = cloneState({
    ...DEFAULT_STATE,
    keyRoot: 'D',
    mood: 'calm',
    bpm: 84,
  });
  const results = [];

  for (const clip of manifest.clips) {
    const path = join(SAMPLES_ROOT, clip.file);
    const decoded = decodeWav16(readFileSync(path));
    const speechHint = clip.type === 'human' && SPEECH_SUBTYPES.has(clip.subtype);
    const yin = analyzePitchYin(decoded.samples, decoded.sampleRate);
    const processed = processSamples(decoded.samples, decoded.sampleRate, room, {
      speech: speechHint,
    });
    const expect = expectedKind(clip);
    const issues = [];
    let classifiedKind = null;
    let playback = null;

    if (!processed.ok) {
      issues.push(`processSamples rejected: ${processed.reason || 'unknown'}`);
    } else {
      classifiedKind = processed.meta.kind;
      if (expect !== 'either' && classifiedKind !== expect) {
        issues.push(`kind mismatch: expected ${expect}, got ${classifiedKind}`);
      }
      if (speechHint && classifiedKind !== 'pitched' && ['singing', 'humming', 'whistling'].includes(clip.subtype)) {
        issues.push('pitched voice clip classified unpitched (choir will still play, but target midi falls back)');
      }
      if (!speechHint && processed.meta.speech) {
        issues.push('non-speech clip marked speech');
      }
      playback = samplesForApprovedClip(processed.samples, processed.sampleRate, {
        id: clip.id,
        speech: speechHint,
        meta: processed.meta,
      });
    }

    const row = {
      id: clip.id,
      type: clip.type,
      subtype: clip.subtype,
      file: clip.file,
      expectedKind: expect,
      speechHint,
      processOk: Boolean(processed.ok),
      rejectReason: processed.ok ? null : (processed.reason || 'unknown'),
      kind: classifiedKind,
      yinPitched: Boolean(yin.pitched),
      yinF0Hz: yin.f0Hz ?? null,
      yinSource: yin.source || 'yin',
      pitchSource: processed.ok ? (processed.meta.source || null) : null,
      chordRoot: processed.ok && Number.isFinite(processed.meta.chordRootPc) ? ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][processed.meta.chordRootPc] + (processed.meta.chordQuality ? ` ${processed.meta.chordQuality}` : '') : null,
      f0Hz: processed.ok ? (processed.meta.f0Hz ?? null) : null,
      recordedMidi: processed.ok ? (processed.meta.recordedMidi ?? null) : null,
      recordedNote: processed.ok ? midiName(processed.meta.recordedMidi) : null,
      targetMidi: processed.ok ? (processed.meta.targetMidi ?? null) : null,
      targetNote: processed.ok ? midiName(processed.meta.targetMidi) : null,
      centsOffset: processed.ok ? (processed.meta.centsOffset ?? null) : null,
      sliceCount: processed.ok && Array.isArray(processed.meta.slices) ? processed.meta.slices.length : 0,
      durationMs: processed.ok ? processed.meta.durationMs : null,
      usedBestWindow: processed.ok ? Boolean(processed.usedBestWindow) : null,
      playbackPath: speechHint ? 'choir' : 'upload-resonator',
      playbackSpeech: playback ? Boolean(playback.speech) : null,
      issues,
    };
    results.push(row);
    const status = !processed.ok ? 'REJECT' : (issues.length ? 'ISSUE' : 'ok');
    const pitch = row.f0Hz ? `${row.f0Hz.toFixed(1)} Hz (${row.pitchSource}${row.chordRoot ? ` ${row.chordRoot}` : ''}) → ${row.targetNote || '?'}` : (row.yinF0Hz ? `yin ${row.yinF0Hz.toFixed(1)} Hz` : 'no f0');
    console.log(`${status.padEnd(6)} ${clip.id.padEnd(32)} ${String(classifiedKind || '—').padEnd(10)} ${pitch}  ${issues.join('; ')}`);
  }

  const summary = {
    count: results.length,
    rejected: results.filter((r) => !r.processOk).map((r) => r.id),
    issues: results.filter((r) => r.issues.length).map((r) => ({ id: r.id, issues: r.issues })),
    kindCounts: results.reduce((acc, r) => {
      const key = r.processOk ? r.kind : 'rejected';
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {}),
  };
  const payload = {
    title: 'Jam test sample classification',
    room: { keyRoot: room.keyRoot, mood: room.mood, bpm: room.bpm },
    note: 'Client pipeline only (prepare, frame-wise YIN tracker with partial-peak and chord-root fallbacks, onset slices, beat snap). Speech vs instrument is a manifest hint here; production uses server Whisper. No moderation model is run.',
    summary,
    results,
  };
  writeFileSync(OUT, JSON.stringify(payload, null, 2) + '\n');
  console.log(`\nwrote ${OUT}`);
  console.log(`rejected: ${summary.rejected.length ? summary.rejected.join(', ') : 'none'}`);
  console.log(`issues: ${summary.issues.length ? summary.issues.map((i) => i.id).join(', ') : 'none'}`);
}

main();
