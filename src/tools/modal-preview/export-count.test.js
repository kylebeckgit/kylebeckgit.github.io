import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { countExport, countPayload } from './export-file.js';

const PAGE = readFileSync(new URL('../../pages/tools/modal-resonator-suite/index.astro', import.meta.url), 'utf8');
const COUNT_URL = 'https://modal-count.kbsound.workers.dev/count';

const exported = { filename: 'gong-decay88-20261210-0a3bd3.csv', limitHz: 14000, csv: 'x' };
const docWith = (url) => ({ getElementById: () => ({ dataset: { countUrl: url } }) });

test('the page beacons to the deployed counter', () => {
  assert.ok(PAGE.includes(`id="modal-app" data-count-url="${COUNT_URL}"`));
  assert.equal(PAGE.includes('data-count-url=""'), false);
});

test('no count URL means no request', () => {
  let sent = 0;
  assert.equal(countExport(exported, 'generator', docWith(''), { sendBeacon: () => { sent++; return true; } }), false);
  assert.equal(sent, 0);
});

test('payload carries only object, mode and cut', () => {
  assert.deepEqual(countPayload(exported, 'generator'), { object: 'gong', mode: 'generator', limit: 14000 });
  assert.deepEqual(countPayload({ filename: 'zebra3_ai_profile.csv' }, 'designer'), { object: 'custom', mode: 'designer', limit: 6000 });
});

test('with a URL it beacons once and never throws', () => {
  const calls = [];
  assert.equal(countExport(exported, 'designer', docWith('https://modal-count.example/'), { sendBeacon: (u, b) => { calls.push(u); return true; } }), true);
  assert.equal(calls.length, 1);
  assert.equal(countExport(exported, 'designer', docWith('https://x/'), { sendBeacon: () => { throw new Error('x'); } }), false);
});

import { countEvent, eventPayload, debounceCount, throttleCount } from './export-file.js';

test('use events carry only the event, the object slug and the tab', () => {
  assert.deepEqual(eventPayload('hear', 'gong'), { event: 'hear', object: 'gong', tool: 'generator' });
  assert.deepEqual(eventPayload('select', 'Church bell', 'designer'), { event: 'select', object: 'church-bell', tool: 'designer' });
  assert.deepEqual(eventPayload('select', ''), { event: 'select', object: 'custom', tool: 'generator' });
  assert.equal(eventPayload('pageview', 'gong'), null);
  // No mode key: the pre-round-7 worker drops these instead of counting an export.
  assert.equal('mode' in eventPayload('hear', 'gong'), false);
});

test('use events beacon only with a count URL', () => {
  const sent = [];
  const nav = { sendBeacon: (u, b) => { sent.push(u); return true; } };
  assert.equal(countEvent('hear', 'gong', 'generator', docWith(''), nav), false);
  assert.equal(countEvent('hear', 'gong', 'generator', docWith('https://x/'), nav), true);
  assert.equal(countEvent('bogus', 'gong', 'generator', docWith('https://x/'), nav), false);
  assert.equal(sent.length, 1);
});

test('object picks are debounced and Hear presses throttled', () => {
  let pending = null;
  const timers = { setTimeout: (f) => { pending = f; return 1; }, clearTimeout: () => { pending = null; } };
  const sent = [];
  const pick = debounceCount((o) => sent.push(o), 1500, timers);
  pick('gong'); pick('cymbal'); pick('saw-blade');
  pending();
  assert.deepEqual(sent, ['saw-blade']);
  let now = 0;
  const hear = throttleCount((o) => sent.push('h:' + o), 750, () => now);
  hear('gong'); now = 100; hear('gong'); now = 900; hear('gong');
  assert.deepEqual(sent, ['saw-blade', 'h:gong', 'h:gong']);
});
