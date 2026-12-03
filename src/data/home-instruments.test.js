import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { instrumentAnchorId, instrumentPagePath } from '../lib/tonverk-anchors.js';

const presets = JSON.parse(readFileSync(new URL('./tonverk_presets.json', import.meta.url)));
const instruments = JSON.parse(readFileSync(new URL('./tonverk_instruments.json', import.meta.url))).instruments;
const home = readFileSync(new URL('../pages/index.astro', import.meta.url), 'utf8');
const library = readFileSync(new URL('../pages/library/tonverk-presets.astro', import.meta.url), 'utf8');
const tonverk = readFileSync(new URL('../pages/tonverk/index.astro', import.meta.url), 'utf8');

const catalog = presets.flatMap((c) =>
  c.subcategories.flatMap((s) => s.items.map((i) => i.name.replace(/^Tonverk Multisample Instrument:\s*/, ''))),
);
const homeList = catalog.filter((name) => !/VSCO/i.test(name));
const reservedIds = ['h-chordspeak', 'h-instruments', 'h-unusual', 'main'];

test('home omits the VSCO kit and leaves the library catalog unchanged', () => {
  assert.equal(catalog.filter((name) => /VSCO/i.test(name)).length, 1);
  assert.equal(homeList.length, 9);
  assert.ok(!homeList.some((name) => /VSCO/i.test(name)));
  assert.match(home, /\.filter\(\(i\) => !\/VSCO\/i\.test\(i\.name\)\)/);
  assert.doesNotMatch(library, /filter.*VSCO/);
});

test('every home instrument has a matching Tonverk page destination', () => {
  const byName = new Map(instruments.map((item) => [item.name, item]));
  const ids = new Set();
  for (const name of homeList) {
    const match = byName.get(name);
    assert.ok(match, `no Tonverk page instrument named ${name}`);
    const id = instrumentAnchorId(match.name);
    assert.ok(id, name);
    assert.doesNotMatch(id, /[^a-z0-9-]/);
    assert.equal(ids.has(id), false, `duplicate anchor ${id}`);
    ids.add(id);
    assert.equal(reservedIds.includes(id), false, `anchor collides with ${id}`);
    assert.equal(instrumentPagePath(match.name), `/tonverk/#${id}`);
  }
  assert.equal(homeList.length, instruments.length);
});

test('home Get buttons use Tonverk page anchors and keep the Free wording', () => {
  assert.match(home, /class="fg-get"/);
  assert.match(home, /aria-label=\{`Get \$\{i\.name\}`\}/);
  assert.match(home, /href=\{i\.getHref\}/);
  assert.match(home, /instrumentPagePath/);
  assert.match(home, /<h2 id="h-free">Free Tonverk instruments<\/h2>/);
  assert.match(home, /Free, or pay what you want/);
  assert.match(tonverk, /id=\{instrumentAnchorId\(i\.name\)\}/);
  // Get goes to the on-page destination, not a new Polar or Gumroad URL.
  assert.doesNotMatch(home, /fg-get[^>]*(polar\.sh|gumroad\.com)/);
});
