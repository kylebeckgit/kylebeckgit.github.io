import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeWavetableWav, SURGE_SRGE_VERSION as DSP_SRGE_VERSION } from '../uhm-generator/dsp.js';
import { encodeWavForTarget } from '../uhm-generator/sculpt.js';
import { encodeBitwigWt, parseWavToFrames } from '../spline-studio/uhm-bridge.js';
import {
  encodeSurgeWavetableWav, isSurgeFrameSize, prepareSurgeFrames, SURGE_SRGE_VERSION,
} from './surge-wav.js';

function sineFrames(frameCount, frameSize) {
  const frames = [];
  for (let f = 0; f < frameCount; f += 1) {
    const frame = new Float32Array(frameSize);
    const harmonic = 1 + (f % 7);
    for (let i = 0; i < frameSize; i += 1) {
      frame[i] = Math.sin((2 * Math.PI * harmonic * i) / frameSize) * 0.8;
    }
    frames.push(frame);
  }
  return frames;
}

function parseRiffWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const four = (off) => String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
  assert.equal(four(0), 'RIFF');
  assert.equal(four(8), 'WAVE');
  const riffSize = view.getUint32(4, true);
  assert.equal(riffSize, bytes.byteLength - 8);

  const chunks = [];
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const id = four(offset);
    const size = view.getUint32(offset + 4, true);
    const dataOffset = offset + 8;
    chunks.push({ id, size, dataOffset });
    offset = dataOffset + size + (size & 1);
  }
  return { view, chunks, four };
}

function chunkById(parsed, id) {
  return parsed.chunks.find((c) => c.id === id);
}

test('Surge frame sizes are the power-of-two lengths Surge XT accepts', () => {
  for (const size of [2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096]) {
    assert.equal(isSurgeFrameSize(size), true, String(size));
  }
  for (const size of [0, 1, 3, 100, 2047, 4097, 8192]) {
    assert.equal(isSurgeFrameSize(size), false, String(size));
  }
});

test('encodeSurgeWavetableWav writes a parseable srge WAV for several frame counts and lengths', () => {
  const cases = [
    { frames: 1, size: 64 },
    { frames: 8, size: 256 },
    { frames: 32, size: 512 },
    { frames: 32, size: 2048 },
    { frames: 64, size: 1024 },
    { frames: 101, size: 2048 },
    { frames: 16, size: 4096 },
  ];

  for (const { frames: frameCount, size: frameSize } of cases) {
    const src = sineFrames(frameCount, frameSize);
    const encoded = encodeSurgeWavetableWav(src, 48000);
    assert.equal(encoded.frameCount, frameCount, `${frameCount}f x ${frameSize}`);
    assert.equal(encoded.frameSize, frameSize);

    const parsed = parseRiffWav(encoded.bytes);
    const fmt = chunkById(parsed, 'fmt ');
    const srge = chunkById(parsed, 'srge');
    const data = chunkById(parsed, 'data');
    assert.ok(fmt, 'fmt chunk');
    assert.ok(srge, 'srge chunk');
    assert.ok(data, 'data chunk');
    assert.equal(fmt.size, 16);
    assert.equal(parsed.view.getUint16(fmt.dataOffset, true), 3, 'IEEE float');
    assert.equal(parsed.view.getUint16(fmt.dataOffset + 2, true), 1, 'mono');
    assert.equal(parsed.view.getUint32(fmt.dataOffset + 4, true), 48000);
    assert.equal(parsed.view.getUint16(fmt.dataOffset + 14, true), 32);

    assert.equal(srge.size, 8);
    assert.equal(parsed.view.getInt32(srge.dataOffset, true), SURGE_SRGE_VERSION);
    assert.equal(parsed.view.getInt32(srge.dataOffset + 4, true), frameSize);

    const expectedDataBytes = frameCount * frameSize * 4;
    assert.equal(data.size, expectedDataBytes);
    assert.equal(encoded.bytes.byteLength, 44 + 16 + expectedDataBytes);

    const first = parsed.view.getFloat32(data.dataOffset, true);
    const mid = parsed.view.getFloat32(data.dataOffset + Math.floor(frameSize / 4) * 4, true);
    assert.ok(Math.abs(first - src[0][0]) < 1e-6);
    assert.ok(Math.abs(mid - src[0][Math.floor(frameSize / 4)]) < 1e-6);

    const lastFrameOff = data.dataOffset + (frameCount - 1) * frameSize * 4;
    const last = parsed.view.getFloat32(lastFrameOff, true);
    assert.ok(Math.abs(last - src[frameCount - 1][0]) < 1e-6);
  }
});

test('Surge WAV export keeps the tool frame count and does not force 256 frames', () => {
  const src = sineFrames(32, 2048);
  const viaTarget = encodeWavForTarget(src, 'surge');
  assert.equal(viaTarget.frameCount, 32);
  const parsed = parseRiffWav(viaTarget.bytes);
  const data = chunkById(parsed, 'data');
  assert.equal(data.size, 32 * 2048 * 4);
  assert.notEqual(data.size, 256 * 2048 * 4);
});

test('encodeWavetableWav srge option matches the shared Surge encoder payload', () => {
  const src = sineFrames(4, 256);
  const shared = encodeSurgeWavetableWav(src, 48000);
  const direct = encodeWavetableWav(src, 48000, { srgeFrameSize: 256 });
  assert.equal(shared.bytes.byteLength, direct.byteLength);
  assert.deepEqual(Array.from(shared.bytes), Array.from(direct));
});

test('prepareSurgeFrames snaps a non power-of-two length to a Surge frame size', () => {
  const src = sineFrames(3, 2000);
  const prepared = prepareSurgeFrames(src);
  assert.equal(prepared.frameCount, 3);
  assert.equal(prepared.frameSize, 2048);
  assert.equal(prepared.frames[0].length, 2048);
});

test('prepareSurgeFrames resamples tables longer than 512 frames instead of dropping the tail', () => {
  const src = sineFrames(600, 64);
  const prepared = prepareSurgeFrames(src);
  assert.equal(prepared.frameCount, 512);
  assert.equal(prepared.frames.length, 512);
  assert.ok(Math.abs(prepared.frames[0][8] - src[0][8]) < 1e-6, 'keeps the first frame');
  assert.ok(Math.abs(prepared.frames[511][8] - src[599][8]) < 1e-6, 'keeps the last frame');
  const slicedTail = src[511][8];
  assert.ok(Math.abs(prepared.frames[511][8] - slicedTail) > 1e-4, 'does not keep the sliced 512th source frame as the end');
});

test('parseWavToFrames reads Surge srge frame size for 256 and 512 sample frames', () => {
  for (const frameSize of [256, 512]) {
    const src = sineFrames(8, frameSize);
    const encoded = encodeSurgeWavetableWav(src, 48000);
    const parsed = parseWavToFrames(encoded.bytes);
    assert.equal(parsed.frameSize, frameSize, `${frameSize}-sample srge frame size`);
    assert.equal(parsed.numFrames, 8);
    assert.equal(parsed.frames.length, 8);
    assert.equal(parsed.frames[0].length, 2048);
  }
});

test('srge version constant is shared between dsp.js and the Surge encoder', () => {
  assert.equal(SURGE_SRGE_VERSION, DSP_SRGE_VERSION);
  const encoded = encodeSurgeWavetableWav(sineFrames(2, 64), 48000);
  const parsed = parseRiffWav(encoded.bytes);
  const srge = chunkById(parsed, 'srge');
  assert.equal(parsed.view.getInt32(srge.dataOffset, true), DSP_SRGE_VERSION);
});

test('encodeWavetableWav pads odd-length RIFF chunks to an even boundary', () => {
  const src = sineFrames(2, 64);
  const bytes = encodeWavetableWav(src, 48000, {
    extraChunk: { id: 'JUNK', bytes: [1, 2, 3] },
  });
  const parsed = parseRiffWav(bytes);
  const junk = chunkById(parsed, 'JUNK');
  const data = chunkById(parsed, 'data');
  assert.ok(junk, 'odd JUNK chunk');
  assert.equal(junk.size, 3);
  assert.equal(data.dataOffset - 8, junk.dataOffset + 3 + 1, 'one pad byte follows the odd chunk');
  assert.equal(bytes[junk.dataOffset + 3], 0, 'pad byte is zero');
  assert.equal(bytes.byteLength, 44 + 12 + 2 * 64 * 4, 'RIFF size includes the pad byte');
});

test('Bitwig .wt output is unchanged for a fixed wavetable', () => {
  const frames = sineFrames(32, 2048);
  const wt = encodeBitwigWt(frames);
  assert.equal(wt.length, 12 + 32 * 2048 * 4);
  assert.equal(String.fromCharCode(wt[0], wt[1], wt[2], wt[3]), 'vawt');
  const view = new DataView(wt.buffer, wt.byteOffset, wt.byteLength);
  assert.equal(view.getUint32(4, true), 2048);
  assert.equal(view.getUint16(8, true), 32);
  assert.equal(view.getUint16(10, true), 0);
  assert.ok(Math.abs(view.getFloat32(12, true) - frames[0][0]) < 1e-6);
  assert.ok(Math.abs(view.getFloat32(12 + 31 * 2048 * 4, true) - frames[31][0]) < 1e-6);

  const again = encodeBitwigWt(frames);
  assert.deepEqual(Array.from(wt), Array.from(again));
});
