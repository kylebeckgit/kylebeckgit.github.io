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
const reservedIds = ['h-chordspeak', 'h-instruments', 'main'];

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

test('home Get buttons feature 3 curated free picks and link the member vault to /tonverk/', () => {
  assert.match(home, /class="fg-get"/);
  assert.match(home, /aria-label=\{`Get \$\{i\.name\}`\}/);
  assert.match(home, /href=\{i\.getHref\}/);
  assert.match(home, /instrumentPagePath/);
  assert.match(home, /<h2 id="h-free">Tonverk instruments<\/h2>/);
  assert.match(home, /Download 3 free to test on your hardware/);
  assert.match(home, /Become a member/);
  assert.match(tonverk, /instrumentAnchorId\(i\.name\)/);
  assert.match(tonverk, /instrumentAnchorId\(patch\.name\)/);
  // Name links and Get buttons share the on-page Tonverk destination.
  assert.match(home, /i\.getHref \? <a class="tv-card-title" href=\{i\.getHref\}>\{i\.name\}<\/a>/);
  assert.doesNotMatch(home, /href=\{i\.url\}/);
  assert.doesNotMatch(home, /fg-get[^>]*polar\.sh/);
});

test('library catalog points public instruments at Tonverk anchors and leaves the VSCO kit unlinked', () => {
  const items = presets.flatMap((c) => c.subcategories.flatMap((s) => s.items));
  const vsco = items.filter((i) => /VSCO/i.test(i.name));
  const publicItems = items.filter((i) => !/VSCO/i.test(i.name));
  assert.equal(vsco.length, 1);
  assert.equal(vsco[0].url, undefined);
  assert.match(library, /i\.url \? <a href=\{i\.url\}>/);
  assert.match(library, /: <h3>\{clean\(i\.name\)\}<\/h3>/);
  assert.doesNotMatch(library, /opens on /);
  const byName = new Map(instruments.map((item) => [item.name, item]));
  for (const item of publicItems) {
    const name = item.name.replace(/^Tonverk Multisample Instrument:\s*/, '');
    const match = byName.get(name);
    assert.ok(match, name);
    assert.equal(item.url, instrumentPagePath(match.name));
  }
});

test('Labs data lists Style room and Unusual instruments with featured picks', async () => {
  const { labs, featuredInstruments, labsHeading, labsLede } = await import('./labs.js');
  const labsPage = readFileSync(new URL('../pages/labs/index.astro', import.meta.url), 'utf8');
  assert.equal(labsHeading, 'Sound Laboratory');
  assert.match(labsLede, /may break or behave oddly/i);
  const styleRoom = labs.find((item) => item.href === '/labs/style-room/');
  const unusual = labs.find((item) => item.href === 'https://kyle-instruments.kbsound.workers.dev/');
  assert.ok(styleRoom, 'Style room entry missing from src/data/labs.js');
  assert.equal(styleRoom.title, 'Style room');
  assert.ok(unusual, 'Unusual instruments entry missing from src/data/labs.js');
  assert.equal(unusual.title, 'Unusual instruments');
  assert.equal(unusual.external, true);
  assert.ok(featuredInstruments.length >= 6, 'Expected at least 6 featured instruments');
  assert.match(labsPage, /from '\.\.\/\.\.\/data\/labs\.js'/);
  assert.doesNotMatch(labsPage, /modal-generator|Modal generator/);
  assert.doesNotMatch(tonverk, /h-unusual|instrumentsSite|They live on a separate site/);
});

test('home Labs section imports Sound Laboratory data from src/data/labs.js', () => {
  assert.match(home, /from '\.\.\/data\/labs\.js'/);
  assert.match(home, /<section class="block" aria-labelledby="h-fun">/);
  assert.match(home, /<h2 id="h-fun"><a href="\/labs\/">\{labsHeading\}<\/a><\/h2>/);
  assert.match(home, /<p class="note">\{labsNote\}<\/p>/);
  assert.match(home, /labsExperiments\.map\(\(item\) =>/);
  assert.doesNotMatch(home, /Other fun stuff/);
  assert.doesNotMatch(home, /const funStuff/);
  assert.doesNotMatch(home, /title: 'Labs'/);
});
