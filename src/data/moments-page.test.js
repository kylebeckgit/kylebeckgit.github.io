import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { test } from 'node:test';

const FORBIDDEN = [
  new RegExp(['buf', 'fer'].join(''), 'i'),
  new RegExp(['pre', 'roll'].join('-'), 'i'),
  new RegExp(['pre', 'roll'].join(''), 'i'),
  new RegExp(['Sam', 'pled'].join('')),
  /Troubleshooting/,
  /Seller: Kyle Beck/,
];

const SHOTS = [
  'iphone-listen.webp',
  'iphone-moment.webp',
  'iphone-sound-map.webp',
  'iphone-library.webp',
  'watch-listen.webp',
  'watch-recent.webp',
  'watch-settings.webp',
];

test('Moments launch source and built page avoid forbidden words and keep support links', async () => {
  const source = new URL('../pages/moments/index.astro', import.meta.url);
  const text = await readFile(source, 'utf8');
  for (const pattern of FORBIDDEN) {
    assert.doesNotMatch(text, pattern, `${source.pathname} matched ${pattern}`);
  }
  assert.doesNotMatch(text, /\bsample(s|d)?\b/i, `${source.pathname} uses sample as a capture word`);
  assert.match(text, /id="concepts"/);
  assert.match(text, /How Moments works/);
  assert.match(text, /href="#concepts"/);
  assert.match(text, /How it works/);
  assert.doesNotMatch(text, /id="walkthrough"/);
  assert.doesNotMatch(text, /interactive walkthrough/i);
  assert.doesNotMatch(text, /moments-walkthrough/);
  assert.match(text, /<figure class="device watch">[\s\S]*<figure class="device phone">/);
  for (const title of ['Listen', 'Slice', 'Groove', 'Sound Map']) {
    assert.match(text, new RegExp(`title: '${title}'`));
  }
  assert.match(text, /13 real-world CC0 kits/);
  assert.match(text, /WAV loops and stems/);
  assert.match(text, /100% on-device privacy/);
  assert.match(text, /\$4\.99 launch sale/);
  assert.match(text, /const facts = \[\s*'iPhone \+ Apple Watch',\s*\];/);
  assert.doesNotMatch(text, /class="eyebrow"/);
  assert.match(text, /grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(text, /Replay with sound/);
  assert.match(text, /data-hero-handoff/);
  assert.match(text, /prefers-reduced-motion: reduce/);
  assert.match(text, /data-watch-wave/);
  assert.match(text, /data-phone-grid/);
  assert.match(text, /audioSession/);
  assert.match(text, /heroRun/);
  assert.match(text, /\/moments\/audio\/kick\.mp3/);
  assert.match(text, /\/moments\/audio\/snare\.mp3/);
  assert.match(text, /\/moments\/audio\/hat\.mp3/);
  assert.match(text, /\/moments\/audio\/tonal\.mp3/);
  assert.match(text, /data-hero-replay-label/);
  assert.doesNotMatch(text, /gap:\s*18%/);
  assert.doesNotMatch(text, /gap:\s*4%/);
  const sourceShots = [...text.matchAll(/src: '\/moments\/screenshots\/([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(sourceShots.slice(-7), SHOTS);
  for (const title of ['Watch Listen', 'Watch Recent', 'Watch Settings']) {
    assert.match(text, new RegExp(`title: '${title}'`));
  }
  assert.match(text, /data-hotspot/);
  assert.match(text, /data-callout/);
  assert.match(text, /aria-pressed/);
  for (const label of [
    'Live recording',
    'Start Listening',
    '4-lane beat',
    'Use in Groove',
    'Built-in kits',
    'Level strip',
    'Recent recordings',
    'After Listen',
    'Check-In Timer',
    'Wrist Flick to Roll',
  ]) {
    assert.match(text, new RegExp(label));
  }
  const sourceFacts = text.match(/<ul class="m-facts">[\s\S]*?<\/ul>/);
  assert.ok(sourceFacts, 'hero facts list is present in source');
  assert.match(sourceFacts[0], /facts\.map/);

  const built = new URL('../../dist/moments/index.html', import.meta.url);
  if (existsSync(built)) {
    const html = await readFile(built, 'utf8');
    for (const pattern of FORBIDDEN) {
      assert.doesNotMatch(html, pattern, `${built.pathname} matched ${pattern}`);
    }
    assert.match(html, /kyle@kyle-beck\.com/);
    assert.match(html, /\/moments\/privacy\//);
    assert.match(html, /moments-icon\.png/);
    assert.match(html, /id="concepts"/);
    assert.doesNotMatch(html, /id="walkthrough"/);
    assert.doesNotMatch(html, /interactive walkthrough/i);
    assert.doesNotMatch(html, /name=["']robots["'][^>]*noindex/i);
    const showcase = html.match(/id="screens"[\s\S]*?<\/section>/);
    assert.ok(showcase, 'screenshots showcase is present');
    const builtShots = [...showcase[0].matchAll(/\/moments\/screenshots\/([^"']+)/g)].map((match) => match[1]);
    assert.deepEqual(builtShots, SHOTS);
    assert.equal((showcase[0].match(/<button[^>]*data-hotspot/g) || []).length, 18);
    assert.equal((showcase[0].match(/class="shot-callout"/g) || []).length, 7);
    assert.match(html, /watch-recent\.webp/);
    assert.match(html, /watch-settings\.webp/);
    assert.match(html, /Replay with sound/);
    assert.match(html, /data-hero-handoff/);
    assert.match(html, /\/moments\/audio\/kick\.mp3/);
    assert.match(html, /\/moments\/audio\/snare\.mp3/);
    assert.match(html, /\/moments\/audio\/hat\.mp3/);
    assert.match(html, /\/moments\/audio\/tonal\.mp3/);
    const facts = html.match(/<ul class="m-facts"[\s\S]*?<\/ul>/);
    assert.ok(facts, 'hero facts list is present');
    assert.match(facts[0], /iPhone \+ Apple Watch/);
    assert.equal((facts[0].match(/<li/g) || []).length, 1);
    assert.doesNotMatch(facts[0], /13 built-in kits/);
    assert.doesNotMatch(facts[0], /100% on-device/);
    assert.doesNotMatch(facts[0], /\$4\.99 launch/);
  }
});

test('Moments stays unlisted from the homepage and main nav, and remains indexable', async () => {
  const home = await readFile(new URL('../pages/index.astro', import.meta.url), 'utf8');
  const layout = await readFile(new URL('../layouts/Base.astro', import.meta.url), 'utf8');
  const page = await readFile(new URL('../pages/moments/index.astro', import.meta.url), 'utf8');
  assert.doesNotMatch(home, /\/moments\//);
  assert.doesNotMatch(layout, /\/moments\//);
  assert.doesNotMatch(page, /robots=/);
  assert.doesNotMatch(page, /noindex/);

  const builtHome = new URL('../../dist/index.html', import.meta.url);
  const builtPage = new URL('../../dist/moments/index.html', import.meta.url);
  if (existsSync(builtHome)) {
    const html = await readFile(builtHome, 'utf8');
    assert.doesNotMatch(html, /href=["']\/moments\//);
  }
  if (existsSync(builtPage)) {
    const html = await readFile(builtPage, 'utf8');
    assert.doesNotMatch(html, /name=["']robots["'][^>]*noindex/i);
  }
});
