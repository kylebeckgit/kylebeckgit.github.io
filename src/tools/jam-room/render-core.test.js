import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRenderCore, transferList, voiceSummary } from './render-core.js';
import { createInlineRenderer, createWorkerRenderer } from './render-client.js';
import { chordAt, renderBandEvent, renderPad } from './band.js';
import { perceptualOnset, planResponse, prepareVoiceClip, renderCallTake, renderChoirPart, renderResponse, renderVoiceChop } from './upload/choir-voices.js';

const SR = 22050;
const room = { keyRoot: 'D', mood: 'calm', bpm: 84, beatsPerBar: 4, barsPerPhrase: 8, seed: 3, phraseIndex: 0 };

function sung(notes, lead = 0.1) {
  const total = lead + notes.reduce((s, n) => s + n[1], 0);
  const out = new Float32Array(Math.floor(total * SR));
  let ph = 0;
  let i = Math.floor(lead * SR);
  for (const [hz, sec] of notes) {
    const end = i + Math.floor(sec * SR);
    for (; i < end; i++) {
      ph += (2 * Math.PI * hz) / SR;
      let s = 0;
      for (let h = 1; h <= 10; h++) s += Math.sin(ph * h) * Math.exp(-(((hz * h) - 650) ** 2) / (2 * 300 ** 2)) / h + Math.sin(ph * h) * 0.05;
      out[i] = s * 0.25;
    }
  }
  return out;
}

function same(a, b, label) {
  assert.equal(a.length, b.length, `${label} length`);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) assert.fail(`${label} differs at ${i}: ${a[i]} vs ${b[i]}`);
}

// A stand-in Worker: structured-clones each message both ways and runs the
// worker's core, like the real render.worker.js.
function fakeWorker({ failOn } = {}) {
  const core = createRenderCore();
  const w = {
    posted: 0,
    onmessage: null,
    onerror: null,
    terminated: false,
    postMessage(msg) {
      w.posted += 1;
      const data = structuredClone(msg);
      setTimeout(() => {
        if (failOn && data.op === failOn) { w.onerror?.({ preventDefault() {} }); return; }
        let reply;
        try { reply = { id: data.id, ok: true, value: core.run(data.op, data.args) }; }
        catch (err) { reply = { id: data.id, ok: false, error: err.message, code: err.code || '' }; }
        w.onmessage?.({ data: structuredClone(reply) });
      }, 0);
    },
    terminate() { w.terminated = true; },
  };
  return w;
}

describe('jam render core (worker side)', () => {
  const clip = sung([[220, 0.5], [247, 0.5], [262, 0.6]], 0.15);
  const prep = prepareVoiceClip(clip, SR);
  const beatSec = 60 / 84;

  it('renders band parts and pads exactly like the band module', () => {
    const core = createRenderCore();
    same(core.run('pad', { rate: 22050, midis: [50, 57, 62, 65], seconds: 2, seed: 2 }), renderPad(22050, [50, 57, 62, 65], 2, 1, 2), 'pad');
    for (const event of [{ inst: 'kick', vel: 0.9 }, { inst: 'bass', midi: 38, dur: 1 }, { inst: 'keys', midis: [62, 65, 69], dur: 0.5 }]) {
      const got = core.run('band', { event, sampleRate: 48000, beatSec });
      const want = renderBandEvent(event, 48000, beatSec, null);
      same(got.samples, want.samples, event.inst);
      assert.equal(got.gain, want.gain);
      assert.equal(got.pan, want.pan);
    }
  });

  it('renders calls, answers, chops and choir parts exactly like choir-voices', () => {
    const core = createRenderCore();
    core.run('putClip', { clipId: 'c1', samples: clip, sampleRate: SR });
    const summary = core.run('prepVoice', { clipId: 'c1' });
    assert.deepEqual(summary, voiceSummary(prep));
    assert.equal(summary.mode, 'sung');

    const take = core.run('call', { clipId: 'c1', room });
    const wantTake = renderCallTake(prep, room);
    same(take.samples, wantTake.samples, 'call');
    assert.deepEqual(take.notes, wantTake.notes);
    assert.equal(take.onset, wantTake.onset);

    const resp = core.run('response', { clipId: 'c1', notes: take.notes, beatSec, room, cellBeat: 16, cellBeats: 16, maxStart: 8, seconds: take.seconds, onset: take.onset });
    const plan = planResponse(wantTake.notes, prep, beatSec, { cellBeats: 16, maxStart: 8 });
    const wantResp = renderResponse(prep, plan, (b) => chordAt(room, b), beatSec, { clipId: 'c1', cellStartBeat: 16 });
    same(resp.left, wantResp.left, 'response L');
    same(resp.right, wantResp.right, 'response R');
    assert.equal(resp.startBeat, plan.startBeat);
    assert.equal(resp.onset, perceptualOnset(wantResp.left, SR));

    const opts = { clipId: 'c1', slot: 2, pan: -0.24, takes: 2, rms: 0.034 };
    const part = core.run('choirPart', { clipId: 'c1', target: 57, seconds: 2.5, options: opts });
    const wantPart = renderChoirPart(prep, 57, 2.5, opts);
    same(part.left, wantPart.left, 'choir L');
    same(part.right, wantPart.right, 'choir R');

    same(core.run('chop', { clipId: 'c1', beatSec, pattern: [0, 1.5, 2.5] }), renderVoiceChop(prep.samples, SR, beatSec, { pattern: [0, 1.5, 2.5] }), 'chop');
  });

  it('reports a clip it does not hold, and evicts the oldest past its limit', () => {
    const core = createRenderCore({ clipLimit: 2 });
    assert.throws(() => core.run('call', { clipId: 'nope', room }), (err) => err.code === 'noclip');
    for (const id of ['a', 'b', 'c']) core.run('putClip', { clipId: id, samples: new Float32Array(10), sampleRate: SR });
    assert.equal(core.run('hasClip', { clipId: 'a' }), false);
    assert.equal(core.run('hasClip', { clipId: 'c' }), true);
    assert.equal(core.clipCount, 2);
  });

  it('lists only whole owned buffers for transfer', () => {
    const owned = new Float32Array(8);
    const view = new Float32Array(new ArrayBuffer(64), 0, 4);
    const list = transferList({ left: owned, right: view, samples: owned });
    assert.deepEqual(list, [owned.buffer]);
  });
});

describe('jam render client (main-thread side)', () => {
  it('gives the same samples through a worker as inline', async () => {
    const clip = sung([[196, 0.9]], 0.1);
    const viaWorker = createWorkerRenderer(() => fakeWorker());
    const inline = createInlineRenderer();
    for (const r of [viaWorker, inline]) await r.call('putClip', { clipId: 'v', samples: clip, sampleRate: SR });
    const a = await viaWorker.call('choirPart', { clipId: 'v', target: 55, seconds: 1.5, options: { clipId: 'v', slot: 0, takes: 2 } });
    const b = await inline.call('choirPart', { clipId: 'v', target: 55, seconds: 1.5, options: { clipId: 'v', slot: 0, takes: 2 } });
    same(a.left, b.left, 'L');
    same(a.right, b.right, 'R');
    assert.equal(viaWorker.inline, false);
  });

  it('passes the noclip code back so the page can resend the clip', async () => {
    const r = createWorkerRenderer(() => fakeWorker());
    await assert.rejects(r.call('prepVoice', { clipId: 'gone' }), (err) => err.code === 'noclip');
  });

  it('falls back to inline rendering if the worker fails', async () => {
    let worker;
    const r = createWorkerRenderer(() => { worker = fakeWorker({ failOn: 'pad' }); return worker; });
    const got = await r.call('pad', { rate: 22050, midis: [50, 57], seconds: 0.5, seed: 1 });
    same(got, renderPad(22050, [50, 57], 0.5, 1, 1), 'pad after failover');
    assert.equal(worker.terminated, true);
    const again = await r.call('pad', { rate: 22050, midis: [50], seconds: 0.2, seed: 1 });
    assert.equal(again.length, renderPad(22050, [50], 0.2, 1, 1).length);
  });

  it('renders inline when no worker can be made', async () => {
    const r = createWorkerRenderer(() => { throw new Error('no workers'); });
    assert.equal(r.inline, true);
    const got = await r.call('impulse', { sampleRate: 8000, seconds: 0.1 });
    assert.equal(got.length, 800);
  });
});
