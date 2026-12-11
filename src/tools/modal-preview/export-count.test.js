import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { countExport, countPayload } from './export-file.js';

const PAGE = readFileSync(new URL('../../pages/labs/modal-generator/index.astro', import.meta.url), 'utf8');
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
