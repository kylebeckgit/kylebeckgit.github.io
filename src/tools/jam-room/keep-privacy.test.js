// "Keep this jam" privacy: a voice clip may reach the kept recording only if
// its uploader ticked "Include this sound if someone keeps the jam"
// (meta.keepOptIn). The choir, answers and calls made from a voice must never
// reach it otherwise. Regression test for the leak fixed in 87118f7, where
// the choir bus fed the keep mix directly.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { clipVoiceDestinations, createJamBuses, uploadPlayDestinations, voicePartDestinations } from './ui.js';

function mockContext() {
  const edges = new Map();
  let n = 0;
  const param = (value = 0) => ({ value, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
  const node = (kind, extra = {}) => {
    const self = {
      kind,
      id: `${kind}#${n++}`,
      connect(dest) { if (!edges.has(self)) edges.set(self, new Set()); edges.get(self).add(dest); return dest; },
      disconnect() { edges.delete(self); },
      ...extra,
    };
    return self;
  };
  const ctx = {
    sampleRate: 8000,
    currentTime: 0,
    destination: node('destination'),
    createGain: () => node('gain', { gain: param(1) }),
    createDelay: () => node('delay', { delayTime: param(0) }),
    createConvolver: () => node('convolver', { buffer: null }),
    createDynamicsCompressor: () => node('compressor', { threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }),
    createWaveShaper: () => node('shaper', { curve: null, oversample: 'none' }),
    createBuffer: (ch, length, rate) => ({ length, sampleRate: rate, numberOfChannels: ch, copyToChannel() {}, getChannelData: () => new Float32Array(length) }),
  };
  return { ctx, edges };
}

function reaches(edges, from, to) {
  const seen = new Set([from]);
  const queue = [from];
  while (queue.length) {
    const cur = queue.shift();
    if (cur === to) return true;
    for (const next of edges.get(cur) || []) if (!seen.has(next)) { seen.add(next); queue.push(next); }
  }
  return false;
}

describe('keep this jam: uploader opt-in', () => {
  for (const space of [0, 1, 2]) {
    it(`no voice room bus reaches the keep recording (space ${space})`, () => {
      const { ctx, edges } = mockContext();
      const b = createJamBuses(ctx, { space, delaySec: 0.3 });
      for (const name of ['callBus', 'responseBus', 'choirDry', 'choirSend', 'choirWet', 'choirConv', 'uploadRoom']) {
        assert.ok(b[name], name);
        assert.equal(reaches(edges, b[name], b.record), false, `${name} must not reach the keep recording`);
        assert.equal(reaches(edges, b[name], ctx.destination), true, `${name} still plays in the room`);
      }
      for (const name of ['callKeep', 'responseKeep', 'uploadKeep']) {
        assert.equal(reaches(edges, b[name], b.record), true, `${name} feeds the keep recording`);
        assert.equal(reaches(edges, b[name], ctx.destination), false, `${name} is not heard twice in the room`);
      }
      // the band and modal parts are the room's own sound and are kept
      assert.equal(reaches(edges, b.groove, b.record), true);
      assert.equal(reaches(edges, b.melody, b.record), true);
    });
  }

  it('the deferred reverb path builds the same graph', () => {
    const plain = mockContext();
    const deferred = mockContext();
    const loads = [];
    const a = createJamBuses(plain.ctx, { space: 1, delaySec: 0.3 });
    const b = createJamBuses(deferred.ctx, { space: 1, delaySec: 0.3, reverb: (nodes, seconds) => loads.push([nodes.length, seconds]) });
    assert.deepEqual(loads.sort(), [[1, 2.1], [2, 1.5]]);
    for (const name of Object.keys(a)) assert.equal(reaches(deferred.edges, b[name], b.record), reaches(plain.edges, a[name], a.record), name);
    assert.ok(a.choirConv.buffer, 'inline reverb is loaded');
    assert.equal(b.choirConv.buffer, null, 'deferred reverb is left to the page');
  });

  const { ctx } = mockContext();
  const buses = createJamBuses(ctx, { space: 1, delaySec: 0.3 });
  const keepBuses = new Set([buses.callKeep, buses.responseKeep, buses.uploadKeep, buses.keepMix, buses.record]);
  const metas = {
    'no meta': undefined,
    'empty meta': {},
    'opt-in false': { keepOptIn: false, speech: true },
    'opt-in as string': { keepOptIn: 'true', speech: true },
    'opt-in as 1': { keepOptIn: 1, speech: true },
  };

  for (const [label, meta] of Object.entries(metas)) {
    it(`without the uploader's opt-in nothing goes to the keep mix (${label})`, () => {
      for (const part of ['call', 'tap', 'response', 'chop', 'choir']) {
        const dests = voicePartDestinations(buses, part, meta);
        assert.ok(dests.length > 0, `${part} still plays`);
        for (const d of dests) assert.equal(keepBuses.has(d), false, `${part} -> keep`);
        for (const d of dests) assert.equal(reaches(new Map(), d, buses.record), false);
      }
      for (const role of ['call', 'choir', 'upload', 'tap']) {
        for (const d of clipVoiceDestinations(buses, role, meta)) assert.equal(keepBuses.has(d), false, `${role} -> keep`);
      }
    });
  }

  it('with the opt-in, each part adds exactly its own keep bus', () => {
    const meta = { keepOptIn: true, speech: true };
    assert.deepEqual(voicePartDestinations(buses, 'call', meta), [buses.callBus, buses.callKeep]);
    assert.deepEqual(voicePartDestinations(buses, 'tap', meta), [buses.callBus, buses.callKeep]);
    assert.deepEqual(voicePartDestinations(buses, 'response', meta), [buses.responseBus, buses.responseKeep]);
    assert.deepEqual(voicePartDestinations(buses, 'chop', meta), [buses.responseBus, buses.responseKeep]);
    assert.deepEqual(voicePartDestinations(buses, 'choir', meta), [buses.choirDry, buses.choirSend, buses.uploadKeep]);
    assert.deepEqual(clipVoiceDestinations(buses, 'call', meta), [buses.callBus, buses.callKeep]);
    assert.deepEqual(clipVoiceDestinations(buses, 'choir', meta), [buses.choirDry, buses.choirSend, buses.uploadKeep]);
    assert.deepEqual(uploadPlayDestinations(buses, meta), [buses.uploadRoom, buses.uploadKeep]);
  });

  it('an unknown part plays nowhere rather than somewhere unchecked', () => {
    assert.deepEqual(voicePartDestinations(buses, 'mystery', { keepOptIn: true }), []);
    assert.deepEqual(voicePartDestinations(null, 'call', { keepOptIn: true }), []);
  });
});
