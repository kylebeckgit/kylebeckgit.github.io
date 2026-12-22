import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
const data = JSON.parse(readFileSync(new URL('./tonverk_instruments.json', import.meta.url)));
const page = readFileSync(new URL('../pages/tonverk/index.astro', import.meta.url), 'utf8');
import { isPolarCheckoutUrl } from '../lib/polar.js';
import { instrumentAnchorId } from '../lib/tonverk-anchors.js';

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
  assert.equal(data.instruments.filter((i) => i.tier === 'free').length, 3);
  assert.equal(data.instruments.filter((i) => i.tier === 'member').length, 6);
  for (const item of data.instruments) {
    assert.match(item.polarProductId, /^[0-9a-f-]{36}$/);
    assert.equal(item.minimumAmount, 0);
    assert.equal(item.presetAmount, 200);
    assert.equal(('gum' + 'roadUrl') in item, false);
    if (item.tier === 'free') {
      assert.equal(isPolarCheckoutUrl(item.polarCheckoutUrl), true, item.name);
      assert.match(item.polarCheckoutUrl, /^https:\/\/buy\.polar\.sh\/polar_cl_/);
    } else {
      assert.equal('polarCheckoutUrl' in item, false, `vault item ${item.name} must not expose polarCheckoutUrl`);
    }
    assert.doesNotMatch(item.name + item.polarName + item.description, /VSCO|Hail Mary/i);
  }
  assert.equal(isPolarCheckoutUrl(data.demo.polarCheckoutUrl), false);
  assert.equal('instrumentsSite' in data, false);
});

test('public Tonverk page hides unfinished UI and uses Polar only', () => {
  const forbidden = [
    'Polar checkout pending',
    'Still needed',
    'storefront',
    'Demo not ready',
    'This is a placeholder',
    'Nothing has been created',
    'checkout links were not',
  ];
  for (const phrase of forbidden) {
    assert.doesNotMatch(page, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(page, /demoReady &&/);
  assert.match(page, /Get on Polar/);
  assert.equal(data.pricingNote, 'Multi-sampled instruments for your Tonverk.');
  assert.match(page, /\{data\.pricingNote\}/);
  assert.doesNotMatch(page, /Each one is a multisample instrument for the Tonverk/);
  assert.doesNotMatch(page, /Pay what you want, \$0 minimum, \$2 suggested/);
});

test('each public instrument heading or patch row has a stable in-page id', () => {
  assert.match(page, /const id = instrumentAnchorId\(i\.name\);/);
  assert.match(page, /const pid = instrumentAnchorId\(patch\.name\);/);
  assert.match(page, /id=\{id\}/);
  assert.match(page, /id=\{pid\}/);
  const ids = instrumentsDataIds();
  assert.equal(ids.length, 9);
  assert.deepEqual(ids, [
    'chip-pulse-bass',
    'sine-bass-stab',
    'pulse-pluck-delay-at-120-bpm',
    'studio-grand-piano',
    'vintage-upright-piano',
    'glocken-1',
    'glocken-2',
    'glocken-inharmonic',
    'glocken-metallic',
  ]);
});

function instrumentsDataIds() {
  return data.instruments.map((item) => instrumentAnchorId(item.name));
}

test('member vault on /tonverk/ exposes no Polar checkout links and points members to /members/#h-account', () => {
  assert.doesNotMatch(page, /Download any instrument in the vault below directly via Polar/);
  assert.match(page, /Members can download the vault instruments from the <a href="\/members\/#h-account">members page<\/a>/);
  assert.match(page, /data-member-unlocked hidden href="\/members\/#h-account"/);
});
