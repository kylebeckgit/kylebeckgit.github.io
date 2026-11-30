import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
const data = JSON.parse(readFileSync(new URL('./tonverk_instruments.json', import.meta.url)));
const page = readFileSync(new URL('../pages/tonverk/index.astro', import.meta.url), 'utf8');
import { isLiveUrl } from '../lib/links.js';
import { isPolarCheckoutUrl } from '../lib/polar.js';

test('lists nine public Polar instruments and omits the VSCO kit', () => {
  assert.equal(data.instruments.length, 9);
  const names = data.instruments.map((i) => i.name);
  assert.deepEqual(names, [
    'Chip Pulse Bass',
    'Sine Bass Stab',
    'Pulse Pluck Delay at 120 BPM',
    'Studio Grand Piano',
    'Vintage Upright Piano',
    'Glocken 1',
    'Glocken 2',
    'Glocken Inharmonic',
    'Glocken Metallic',
  ]);
  for (const item of data.instruments) {
    assert.match(item.polarProductId, /^[0-9a-f-]{36}$/);
    assert.equal(item.minimumAmount, 0);
    assert.equal(item.presetAmount, 200);
    assert.equal(isLiveUrl(item.gumroadUrl), true);
    assert.match(item.gumroadUrl, /gumroad\.com/);
    assert.equal(isPolarCheckoutUrl(item.polarCheckoutUrl), true, item.name);
    assert.match(item.polarCheckoutUrl, /^https:\/\/buy\.polar\.sh\/polar_cl_/);
    assert.doesNotMatch(item.name + item.polarName + item.description, /VSCO|Hail Mary/i);
  }
  assert.equal(isPolarCheckoutUrl(data.demo.polarCheckoutUrl), false);
  assert.equal(data.instrumentsSite.url, 'https://kyle-instruments.kbsound.workers.dev/');
});

test('public Tonverk page hides Polar and demo UI until a checkout link exists', () => {
  const forbidden = [
    'Polar checkout pending',
    'Still needed',
    'storefront',
    'Gumroad listings were not changed',
    'Demo not ready',
    'This is a placeholder',
    'Nothing has been created',
    'checkout links were not',
  ];
  for (const phrase of forbidden) {
    assert.doesNotMatch(page, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(page, /demoReady &&/);
  assert.match(page, /Get on Gumroad/);
  assert.match(page, /Get on Polar/);
  assert.match(page, /Also on Gumroad/);
});
