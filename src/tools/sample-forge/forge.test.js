import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildElmultiToml,
  buildIndividualHitsZip,
  buildMultisampleZip,
  buildSampleChainWav,
  buildSfzText,
  buildStereoWavBytes,
  detectTransientSlices,
  extractMultisampleZones,
  hzToMidi,
  midiToNoteName,
  processImpulseResponse,
} from './forge.js';
import { FLOW_SOURCE_POOL, synthesizePoolSource } from '../audio-source/pool.js';
import { listZip } from '../zebra-theme/zip.js';

test('Flow Source Pool synthesizes all 7 curated 48 kHz textures cleanly', () => {
  assert.equal(FLOW_SOURCE_POOL.length, 7);
  for (const item of FLOW_SOURCE_POOL) {
    const out = synthesizePoolSource(item.id);
    assert.equal(out.sampleRate, 48000, item.id);
    assert.ok(out.samples.length >= 48000 * 3, `${item.id} duration`);
    let peak = 0;
    for (let i = 0; i < out.samples.length; i += 8) peak = Math.max(peak, Math.abs(out.samples[i]));
    assert.ok(peak > 0.5 && peak <= 1.0, `${item.id} peak ${peak}`);
  }
});

test('detectTransientSlices + buildSampleChainWav slices 16 hits into uniform equal-grid 48 kHz WAV', () => {
  const kit = synthesizePoolSource('ceramic-metal-kit');
  const slices = detectTransientSlices(kit.samples, kit.sampleRate, {
    maxSlices: 16,
    sensitivity: 0.6,
    minGapMs: 140,
  });
  assert.equal(slices.length, 16, `expected 16 detected hits, got ${slices.length}`);
  assert.ok(slices.every((s) => s.durationMs >= 60 && s.samples.length > 0));

  const chain16 = buildSampleChainWav(slices, { sampleRate: 48000, slotCount: 16, bitDepth: 16 });
  assert.equal(chain16.slotCount, 16);
  assert.equal(chain16.activeHits, 16);
  assert.equal(chain16.sampleRate, 48000);
  assert.equal(chain16.wavBytes.length, 44 + 16 * chain16.slotSamples * 2);

  const view = new DataView(chain16.wavBytes.buffer);
  assert.equal(String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)), 'RIFF');
  assert.equal(view.getUint16(20, true), 1, 'PCM 16-bit');
  assert.equal(view.getUint32(24, true), 48000, '48 kHz');

  const chain32 = buildSampleChainWav(slices, { sampleRate: 48000, slotCount: 16, bitDepth: 32 });
  assert.equal(chain32.wavBytes.length, 56 + 16 * chain32.slotSamples * 4);
});

test('extractMultisampleZones detects all 6 notes and packages authentic Tonverk .elmulti + .sfz + WAVs zip', async () => {
  assert.equal(midiToNoteName(36), 'C2');
  assert.equal(midiToNoteName(60), 'C4');
  assert.equal(hzToMidi(440).midi, 69);

  const harp = synthesizePoolSource('prepared-piano-harp');
  const zones = extractMultisampleZones(harp.samples, harp.sampleRate, {
    maxZones: 12,
    instrumentName: 'Prepared Piano Harp',
  });
  assert.equal(zones.length, 6, `expected 6 distinct notes, got ${zones.map((z) => z.noteName).join(', ')}`);
  assert.deepEqual(zones.map((z) => z.midi), [36, 43, 48, 52, 55, 60]);
  assert.ok(zones.every((z) => z.sampleRate === 48000 && z.loopable && z.loopEnd > z.loopStart));

  const toml = buildElmultiToml('Prepared Piano Harp', zones);
  assert.match(toml, /# ELEKTRON MULTI-SAMPLE MAPPING FORMAT/);
  assert.match(toml, /version = 0/);
  assert.match(toml, /name = 'Prepared Piano Harp'/);
  assert.match(toml, /\[\[key-zones\]\]/);
  assert.match(toml, /pitch = 36/);
  assert.match(toml, /key-center = 36\.0/);
  assert.match(toml, /sample = 'Prepared_Piano_Harp_C2\.wav'/);
  assert.match(toml, /loop-mode = 'Forward'/);

  const sfz = buildSfzText('Prepared Piano Harp', zones);
  assert.match(sfz, /pitch_keycenter=36/);
  assert.match(sfz, /loop_mode=loop_continuous/);

  const zip = await buildMultisampleZip('Prepared Piano Harp', zones);
  const names = listZip(zip.zipBytes).map((e) => e.name);
  assert.ok(names.includes('prepared-piano-harp/prepared-piano-harp.elmulti'));
  assert.ok(names.includes('prepared-piano-harp/prepared-piano-harp.sfz'));
  assert.ok(names.includes('prepared-piano-harp/Prepared_Piano_Harp_C2.wav'));
  assert.equal(names.length, 8);

  const kit = synthesizePoolSource('ceramic-metal-kit');
  const slices = detectTransientSlices(kit.samples, kit.sampleRate, { maxSlices: 8 });
  const hitsZip = await buildIndividualHitsZip('Ceramic Kit', slices);
  assert.equal(listZip(hitsZip.zipBytes).length, 8);
});

test('processImpulseResponse + buildStereoWavBytes produces 48 kHz decorrelated stereo IR WAV', () => {
  const irSource = synthesizePoolSource('cathedral-ice-ir');
  const ir = processImpulseResponse(irSource.samples, irSource.sampleRate, {
    maxDurationSec: 3.0,
    fadeOutMs: 120,
    stereoWidth: 0.7,
    normalize: true,
    targetSampleRate: 48000,
  });
  assert.equal(ir.sampleRate, 48000);
  assert.ok(ir.durationSec > 2.5 && ir.durationSec <= 3.01);
  assert.equal(ir.left.length, ir.right.length);
  // Stereo decorrelation means L and R should differ
  let diffSum = 0;
  for (let i = 0; i < Math.min(2000, ir.left.length); i += 1) diffSum += Math.abs(ir.left[i] - ir.right[i]);
  assert.ok(diffSum > 1.0, 'expected decorrelated stereo IR channels');

  const wav32 = buildStereoWavBytes(ir.left, ir.right, 48000, { bitDepth: 32 });
  const view = new DataView(wav32.buffer);
  assert.equal(String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)), 'RIFF');
  assert.equal(view.getUint16(20, true), 3, 'IEEE float');
  assert.equal(view.getUint16(22, true), 2, 'stereo');
  assert.equal(view.getUint32(24, true), 48000, '48 kHz');

  const wav16 = buildStereoWavBytes(ir.left, ir.right, 48000, { bitDepth: 16 });
  assert.equal(new DataView(wav16.buffer).getUint16(20, true), 1, 'PCM 16-bit');
});
