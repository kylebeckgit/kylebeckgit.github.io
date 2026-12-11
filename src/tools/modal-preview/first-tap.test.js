// Round 6: the first key down that waits on a late resume (or addModule)
// must never post over a newer press.
import test from 'node:test';
import assert from 'node:assert/strict';
import { strike } from './ui.js';

function waitingPage(sent) {
  let settle;
  const gate = new Promise((resolve) => { settle = resolve; });
  const audio = { state: 'suspended', sampleRate: 48000, destination: {}, resume: () => gate };
  const state = {
    partials: [{ ratio: 1, gainDb: 0, decay: 1 }],
    note: 'A4', hearFundamental: 440, velocity: 0.8, position: 0.18, exciter: 'click', hardness: 0.5,
    workletReady: true, workletFailed: false, holdingNote: false, userHolding: false, fallback: [],
    audio,
    node: { port: { postMessage: (message) => sent.push(message.type) } },
  };
  return { state, settle };
}

async function withWindow(fn) {
  const previous = globalThis.window;
  globalThis.window = { AudioContext: class AudioContext {} };
  try { await fn(); } finally { globalThis.window = previous; }
}

test('two quick taps before resume settles post one strike, not two', () => withWindow(async () => {
  const sent = [];
  const { state, settle } = waitingPage(sent);
  const calls = [strike(state, true), strike(state, false), strike(state, true), strike(state, false)];
  assert.deepEqual(sent, []);
  settle();
  await Promise.all(calls);
  assert.equal(sent.filter((t) => t === 'down').length, 1, 'only the newest tap may strike: ' + sent.join(','));
  assert.equal(sent[0], 'down');
}));

test('an older tap does not cut off a newer held press', () => withWindow(async () => {
  const sent = [];
  const { state, settle } = waitingPage(sent);
  const calls = [strike(state, true), strike(state, false), strike(state, true)];
  settle();
  await Promise.all(calls);
  assert.deepEqual(sent, ['down'], 'the held press posts one down and nothing after it: ' + sent.join(','));
}));

test('a single tap before resume still posts down then up', () => withWindow(async () => {
  const sent = [];
  const { state, settle } = waitingPage(sent);
  const calls = [strike(state, true), strike(state, false)];
  settle();
  await Promise.all(calls);
  assert.equal(sent.filter((t) => t === 'down').length, 1);
  assert.equal(sent[0], 'down');
  assert.ok(sent.includes('up'));
}));
