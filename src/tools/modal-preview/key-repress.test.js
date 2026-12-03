// A designer key re-press must ring like the first press. The page's own
// strike() drives the real worklet file, loaded offline in a vm.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { previewPartials, defaultControls, sanitizeControls } from './engine.js';
import { objectById } from './objects.js';
import { loadObject } from './objects-randomize.js';
import { strike } from './ui.js';

const RATE = 48000;
const BLOCK = 128;

function loadWorklet() {
  const source = readFileSync(new URL('../../../public/modal-preview-resonator.worklet.js', import.meta.url), 'utf8');
  const sandbox = { sampleRate: RATE, Math, Number, Array, Float32Array, String, registered: null };
  sandbox.AudioWorkletProcessor = class { constructor() { this.port = { onmessage: null, postMessage: (m) => sandbox.replies.push(m) }; } };
  sandbox.registerProcessor = (name, cls) => { sandbox.registered = cls; };
  sandbox.replies = [];
  vm.runInNewContext(source, sandbox);
  const bank = new sandbox.registered();
  return { bank, replies: sandbox.replies };
}

function run(bank, seconds) {
  const out = new Float32Array(BLOCK);
  let peak = 0;
  for (let n = 0; n < Math.ceil((seconds * RATE) / BLOCK); n++) {
    bank.process([], [[out]]);
    for (const v of out) peak = Math.max(peak, Math.abs(v));
  }
  return peak;
}

// A page state with a ready worklet whose resume() never settles, the
// stalled-browser case: nothing may wait on it once audio is running.
function pageState(partials, bank) {
  const sent = [];
  return {
    sent,
    state: {
      partials, note: 'A4', hearFundamental: 440, velocity: 0.8, position: 0.18, exciter: 'click', hardness: 0.5,
      workletReady: true, workletFailed: false, holdingNote: false, userHolding: false, fallback: [],
      audio: { state: 'running', resume: () => new Promise(() => {}) },
      node: { port: { postMessage: (m) => { sent.push(m.type); bank.port.onmessage({ data: structuredClone(m) }); } } },
    },
  };
}

const SOUNDS = {
  String: () => previewPartials(sanitizeControls({ ...defaultControls(), preset: 'string' })),
  'Church bell': () => loadObject(objectById('church-bell')).partials,
  Cymbal: () => loadObject(objectById('cymbal')).partials,
};

for (const [name, make] of Object.entries(SOUNDS)) {
  for (const scale of [1, 0.1, 0.01]) {
    test(`${name} at decay scale ${scale}: re-presses peak like the first press`, () => {
      const partials = make().map((p) => ({ ratio: p.ratio, gainDb: p.gainDb, decay: p.decay * scale }));
      const { bank, replies } = loadWorklet();
      const { state, sent } = pageState(partials, bank);
      const peaks = [];
      const levels = [];
      for (let press = 0; press < 4; press++) {
        sent.length = 0;
        replies.length = 0;
        strike(state, true);
        assert.deepEqual(sent, ['down'], 'key down posts one fresh down at once');
        const held = run(bank, 0.3);
        strike(state, false);
        assert.deepEqual(sent, ['down', 'up']);
        peaks.push(Math.max(held, run(bank, 0.4)));
        levels.push(replies.find((r) => r.type === 'level').peak);
      }
      assert.ok(peaks[0] > 0.05, `first press sounds (${peaks[0]})`);
      for (let i = 1; i < 4; i++) {
        assert.equal(peaks[i], peaks[0], `press ${i + 1} peak ${peaks[i]} vs first ${peaks[0]}`);
        assert.equal(levels[i], levels[0]);
      }
    });
  }
}

test('a configure while a note rings does not change the next press', () => {
  const partials = previewPartials(sanitizeControls({ ...defaultControls(), preset: 'string' })).map((p) => ({ ...p, decay: p.decay * 0.1 }));
  const { bank } = loadWorklet();
  const message = (type) => ({ type, partials, fundamental: 440, velocity: 0.8, position: 0.18, exciter: 'click', hardness: 0.5, drive: 1 });
  bank.port.onmessage({ data: message('down') });
  const first = run(bank, 0.3);
  bank.port.onmessage({ data: { type: 'up' } });
  run(bank, 0.6);
  bank.port.onmessage({ data: message('configure') });
  bank.port.onmessage({ data: message('down') });
  assert.equal(run(bank, 0.3), first);
});

// Audio is not running yet, so strike() waits on resume(). The same promise
// stands in for a resume that settles late.
function waitingPage(sent) {
  let settle;
  const gate = new Promise((resolve) => { settle = resolve; });
  const audio = {
    state: 'suspended',
    sampleRate: RATE,
    destination: {},
    resume: () => gate,
  };
  const state = {
    partials: [{ ratio: 1, gainDb: 0, decay: 1 }],
    note: 'A4', hearFundamental: 440, velocity: 0.8, position: 0.18, exciter: 'click', hardness: 0.5,
    workletReady: true, workletFailed: false, holdingNote: false, userHolding: false, fallback: [],
    audio,
    node: { port: { postMessage: (message) => sent.push(message.type) } },
  };
  return { state, audio, settle };
}

test('a late resume does not replay a down a later live press already sent', async () => {
  const previous = globalThis.window;
  globalThis.window = { AudioContext: class AudioContext {} };
  const sent = [];
  const { state, audio, settle } = waitingPage(sent);
  try {
    const first = strike(state, true);
    assert.deepEqual(sent, [], 'the first down is still waiting on resume()');
    audio.state = 'running';
    strike(state, true);
    strike(state, false);
    assert.deepEqual(sent, ['down', 'up'], 'the later press posts through the live path');
    settle();
    await first;
    assert.deepEqual(sent, ['down', 'up'], 'the first resume must not post another down');
  } finally {
    globalThis.window = previous;
  }
});

test('a tap that lifts before audio is ready still posts down then up', async () => {
  const previous = globalThis.window;
  globalThis.window = { AudioContext: class AudioContext {} };
  const sent = [];
  const { state, settle } = waitingPage(sent);
  try {
    const down = strike(state, true);
    const up = strike(state, false);
    assert.deepEqual(sent, [], 'nothing posts while resume() is still pending');
    settle();
    await down;
    await up;
    assert.equal(sent.filter((type) => type === 'down').length, 1);
    assert.equal(sent[0], 'down');
    assert.ok(sent.includes('up'));
  } finally {
    globalThis.window = previous;
  }
});

test('a quiet level from a voice with no modes does not fail the worklet', () => {
  const { bank, replies } = loadWorklet();
  bank.port.onmessage({ data: { type: 'down', partials: [{ ratio: 200, gainDb: 0, decay: 1 }], fundamental: 440, velocity: 0.8, exciter: 'click' } });
  run(bank, 0.01);
  assert.equal(replies[0].type, 'level');
  assert.equal(replies[0].peak, 0);
  assert.equal(replies[0].modes, 0);
});
