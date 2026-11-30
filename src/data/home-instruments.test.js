import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const presets = JSON.parse(readFileSync(new URL('./tonverk_presets.json', import.meta.url)));
const home = readFileSync(new URL('../pages/index.astro', import.meta.url), 'utf8');
const library = readFileSync(new URL('../pages/library/tonverk-presets.astro', import.meta.url), 'utf8');

const catalog = presets.flatMap((c) =>
  c.subcategories.flatMap((s) => s.items.map((i) => i.name.replace(/^Tonverk Multisample Instrument:\s*/, ''))),
);
const homeList = catalog.filter((name) => !/VSCO/i.test(name));

test('home omits the VSCO kit and leaves the library catalog unchanged', () => {
  assert.equal(catalog.filter((name) => /VSCO/i.test(name)).length, 1);
  assert.equal(homeList.length, 9);
  assert.ok(!homeList.some((name) => /VSCO/i.test(name)));
  assert.match(home, /\.filter\(\(i\) => !\/VSCO\/i\.test\(i\.name\)\)/);
  assert.doesNotMatch(library, /filter.*VSCO/);
});
