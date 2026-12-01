import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import { isPolarCheckoutUrl } from '../lib/polar.js';
import {
  POLAR_CHECKOUT_TAU_CETI_HULL,
  POLAR_CHECKOUT_ZEBRALETTISH,
  POLAR_CHECKOUT_HOLLOW_WING,
  POLAR_CHECKOUT_MOSS,
  POLAR_CHECKOUT_MOSS_BRASS,
  POLAR_CHECKOUT_BURGUNDY_TEAL,
  POLAR_CHECKOUT_BURGUNDY_IVORY,
  POLAR_CHECKOUT_GRAPHITE,
  POLAR_CHECKOUT_GRAPHITE_EMBER,
  POLAR_CHECKOUT_TERRACOTTA,
  POLAR_CHECKOUT_TERRACOTTA_SAGE,
  POLAR_CHECKOUT_MIDNIGHT_PLUM,
  POLAR_CHECKOUT_MIDNIGHT_LILAC,
  POLAR_CHECKOUT_BUNDLE,
  themes,
  bundle,
  hull,
  checkoutLive,
  reopenWindowNote,
} from './zebra3-themes-vol1.js';

const CONSTANTS = {
  POLAR_CHECKOUT_TAU_CETI_HULL,
  POLAR_CHECKOUT_ZEBRALETTISH,
  POLAR_CHECKOUT_HOLLOW_WING,
  POLAR_CHECKOUT_MOSS,
  POLAR_CHECKOUT_MOSS_BRASS,
  POLAR_CHECKOUT_BURGUNDY_TEAL,
  POLAR_CHECKOUT_BURGUNDY_IVORY,
  POLAR_CHECKOUT_GRAPHITE,
  POLAR_CHECKOUT_GRAPHITE_EMBER,
  POLAR_CHECKOUT_TERRACOTTA,
  POLAR_CHECKOUT_TERRACOTTA_SAGE,
  POLAR_CHECKOUT_MIDNIGHT_PLUM,
  POLAR_CHECKOUT_MIDNIGHT_LILAC,
  POLAR_CHECKOUT_BUNDLE,
};

test('Vol 1 has 13 themes, Hull free, the rest $1, and a $7 bundle', () => {
  assert.equal(themes.length, 13);
  assert.equal(hull.name, 'Tau Ceti Hull');
  assert.equal(hull.price, 0);
  assert.equal(themes.filter((t) => t.price === 1).length, 12);
  assert.equal(bundle.name, 'Zebra 3 Themes Vol 1 (all 13)');
  assert.equal(bundle.price, 7);
  assert.match(reopenWindowNote, /close the Zebra window/i);
});

test('each theme and the bundle has a live Polar checkout URL on its named constant', () => {
  for (const item of [...themes, bundle]) {
    assert.equal(item.polarCheckoutUrl, CONSTANTS[item.polarCheckoutConstant]);
    assert.equal(isPolarCheckoutUrl(item.polarCheckoutUrl), true, item.name);
    assert.match(item.polarCheckoutUrl, /^https:\/\/buy\.polar\.sh\/polar_cl_/);
    assert.equal(item.checkoutLive, true);
  }
  assert.equal(checkoutLive, true);
  assert.equal(Object.keys(CONSTANTS).length, 14);
});

test('preview assets exist in public/ and no theme zips are in the repo', () => {
  for (const t of themes) {
    assert.ok(existsSync(new URL(`../../public${t.previewMp4}`, import.meta.url)), t.previewMp4);
    assert.ok(existsSync(new URL(`../../public${t.previewStill}`, import.meta.url)), t.previewStill);
  }
  assert.ok(existsSync(new URL('../../public/packs/zebra3-themes-vol1/cover.jpg', import.meta.url)));
  assert.ok(existsSync(new URL('../../public/packs/zebra3-themes-vol1/cover-square.jpg', import.meta.url)));
  const source = readFileSync(new URL('./zebra3-themes-vol1.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /KyleBeck-Zebra3-Themes-Vol1\.zip|Zebra3-Theme-/);
  assert.equal(existsSync(new URL('../../public/packs/zebra3-themes-vol1/KyleBeck-Zebra3-Themes-Vol1.zip', import.meta.url)), false);
});
