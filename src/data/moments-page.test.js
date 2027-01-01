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

const visibleCopy = (raw) => raw
  .replace(/<script[\s\S]*?<\/script>/gi, '')
  .replace(/<style[\s\S]*?<\/style>/gi, '');

test('Moments launch source and built page avoid forbidden words and keep support links', async () => {
  const source = new URL('../pages/moments/index.astro', import.meta.url);
  const text = await readFile(source, 'utf8');
  const sourceCopy = visibleCopy(text);
  for (const pattern of FORBIDDEN) {
    assert.doesNotMatch(sourceCopy, pattern, `${source.pathname} matched ${pattern}`);
  }
  assert.doesNotMatch(sourceCopy, /\bsample(s|d)?\b/i, `${source.pathname} uses sample as a capture word`);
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
  assert.match(text, /const showAppTour = false;/);
  assert.match(text, /showAppTour &&/);
  assert.doesNotMatch(text, /What's inside/);
  assert.doesNotMatch(text, /id="inside"/);
  assert.doesNotMatch(text, /room audio/i);
  assert.doesNotMatch(text, /room recording/i);
  assert.match(text, /live audio/);
  assert.match(text, /sounds around you/);
  assert.match(text, /const BPM = 108/);
  assert.match(text, /LOOKAHEAD_SEC/);
  assert.match(text, /createDynamicsCompressor/);
  assert.match(text, /createConvolver/);
  assert.match(text, /playbackRate/);
  assert.doesNotMatch(text, /WAV loops and stems/);
  assert.doesNotMatch(text, /100% on-device privacy/);
  assert.doesNotMatch(text, /\$4\.99 launch sale/);
  assert.doesNotMatch(text, /const details = /);
  assert.doesNotMatch(text, /\.m-inside/);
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
  assert.match(text, /AudioContext/);
  assert.match(text, /decodeAudioData/);
  assert.match(text, /createBufferSource/);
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
    const htmlCopy = visibleCopy(html);
    for (const pattern of FORBIDDEN) {
      assert.doesNotMatch(htmlCopy, pattern, `${built.pathname} matched ${pattern}`);
    }
    assert.doesNotMatch(html, /What's inside/);
    assert.doesNotMatch(html, /id="inside"/);
    assert.doesNotMatch(html, /id="screens"/);
    assert.doesNotMatch(html, />The app</);
    assert.doesNotMatch(htmlCopy, /room audio/i);
    assert.doesNotMatch(htmlCopy, /room recording/i);
    assert.match(html, /live audio/);
    assert.match(html, /kyle@kyle-beck\.com/);
    assert.match(html, /\/moments\/privacy\//);
    assert.match(html, /moments-icon\.png/);
    assert.match(html, /id="concepts"/);
    assert.doesNotMatch(html, /id="walkthrough"/);
    assert.doesNotMatch(html, /interactive walkthrough/i);
    assert.doesNotMatch(html, /name=["']robots["'][^>]*noindex/i);
    assert.doesNotMatch(html, /data-hotspot/);
    assert.match(html, /Replay with sound/);
    assert.match(html, /data-hero-handoff/);
    const scriptSrc = html.match(/src="(\/astro\/[^"]+)"/);
    let bundle = html;
    if (scriptSrc) {
      const jsFile = new URL(`../../dist${scriptSrc[1]}`, import.meta.url);
      if (existsSync(jsFile)) bundle += await readFile(jsFile, 'utf8');
    }
    assert.match(bundle, /\/moments\/audio\/kick\.mp3/);
    assert.match(bundle, /\/moments\/audio\/snare\.mp3/);
    assert.match(bundle, /\/moments\/audio\/hat\.mp3/);
    assert.match(bundle, /\/moments\/audio\/tonal\.mp3/);
    assert.match(bundle, /decodeAudioData/);
    assert.match(bundle, /createBufferSource/);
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

const PRIVACY_BANNED = [
  /\bbuffers?\b/i,
  /pre-roll/i,
  /preroll/i,
  /Sampled/,
  /room recording/i,
  /room audio/i,
];

const INTRO =
  'Moments is designed to work privately and entirely on your devices. We do not collect, track, sell, or share your recordings or personal data. The only information we receive directly is what you choose to email us.';

const assertPrivacyCopy = (label, raw) => {
  const copy = visibleCopy(raw);
  for (const pattern of PRIVACY_BANNED) {
    assert.doesNotMatch(copy, pattern, `${label} matched ${pattern}`);
  }
  assert.doesNotMatch(raw, /—/, `${label} contains an em dash`);
  assert.match(raw, /Effective date: January 1, 2027/);
  assert.match(raw, /4\. Purchases/);
  assert.match(raw, /Moments Pro/);
  assert.match(raw, /Moments: Field Sampler/);
  assert.match(raw, /https:\/\/kyle-beck.com\/moments\/privacy\//);
  assert.doesNotMatch(raw, /kyle-beck\.com\/privacy/);
  assert.match(raw, /mailto:kyle@kyle-beck\.com|mailto:\$\{contactEmail\}/);
  assert.match(raw, /1\. Microphone &amp; Audio Data|1\. Microphone & Audio Data/);
  assert.match(raw, /9\. Contact/);
  assert.match(raw, /Settings → iCloud Drive Sync/);
  assert.match(raw, /iOS Settings → Privacy &amp; Security → Microphone|iOS Settings → Privacy & Security → Microphone/);
  assert.match(copy, new RegExp(INTRO.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
};

test('Moments privacy policy page uses the revised copy and avoids banned words', async () => {
  const source = new URL('../pages/moments/privacy.astro', import.meta.url);
  const text = await readFile(source, 'utf8');
  assertPrivacyCopy(source.pathname, text);
  assert.match(text, /title="Privacy Policy for Moments: Field Sampler"/);
  assert.match(text, /path="\/moments\/privacy\/"/);
  assert.match(text, /<h1>Privacy Policy for Moments: Field Sampler<\/h1>/);
  assert.doesNotMatch(text, /December 31, 2026/);
  assert.doesNotMatch(text, /December 26, 2026/);
  assert.doesNotMatch(text, /<hr\b/i);
  assert.doesNotMatch(text, /Developer:/);
  assert.doesNotMatch(text, /\*\*App:\*\*/);

  const built = new URL('../../dist/moments/privacy/index.html', import.meta.url);
  if (existsSync(built)) {
    const html = await readFile(built, 'utf8');
    assertPrivacyCopy(built.pathname, html);
    assert.match(html, /<title>Privacy Policy for Moments: Field Sampler \| Kyle Beck<\/title>/);
    assert.match(html, new RegExp(`<meta name="description" content="${INTRO.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">`));
    assert.doesNotMatch(html, /name=["']robots["'][^>]*noindex/i);
  }

  const published = new URL('../../moments/privacy/index.html', import.meta.url);
  if (existsSync(published)) {
    const html = await readFile(published, 'utf8');
    assertPrivacyCopy(published.pathname, html);
  }
});
