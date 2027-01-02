import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const PAGES = [
  { source: 'src/pages/collage/index.astro', published: 'collage/index.html', dist: 'dist/collage/index.html' },
  { source: 'src/pages/collage/privacy.astro', published: 'collage/privacy/index.html', dist: 'dist/collage/privacy/index.html' },
  { source: 'src/pages/collage/support.astro', published: 'collage/support/index.html', dist: 'dist/collage/support/index.html' },
  { source: 'src/pages/collage/guide.astro', published: 'collage/guide/index.html', dist: 'dist/collage/guide/index.html' },
];

const BANNED = [
  /\bbuffers?\b/i,
  /pre-roll/i,
  /preroll/i,
  /Sampled/,
  /room recording/i,
  /room audio/i,
];

const visibleCopy = (raw) => raw
  .replace(/<script[\s\S]*?<\/script>/gi, '')
  .replace(/<style[\s\S]*?<\/style>/gi, '');

async function walkHtml(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walkHtml(full));
    else if (entry.isFile() && entry.name.endsWith('.html')) out.push(full);
  }
  return out;
}

test('Collage pages exist, stay noindex, and avoid em dashes and banned words', async () => {
  for (const page of PAGES) {
    const sourcePath = path.join(repoRoot, page.source);
    assert.equal(existsSync(sourcePath), true, `${page.source} is missing`);
    const source = await readFile(sourcePath, 'utf8');
    assert.match(source, /robots="noindex"/);
    assert.doesNotMatch(source, /—/, `${page.source} contains an em dash`);
    for (const pattern of BANNED) {
      assert.doesNotMatch(visibleCopy(source), pattern, `${page.source} matched ${pattern}`);
    }

    for (const rel of [page.dist, page.published]) {
      const file = path.join(repoRoot, rel);
      if (!existsSync(file)) continue;
      const html = await readFile(file, 'utf8');
      assert.match(html, /<meta name="robots" content="noindex">/, `${rel} is missing noindex`);
      assert.doesNotMatch(html, /—/, `${rel} contains an em dash`);
      const copy = visibleCopy(html);
      for (const pattern of BANNED) {
        assert.doesNotMatch(copy, pattern, `${rel} matched ${pattern}`);
      }
    }
  }
});

test('Collage copy uses the owner OS line and keeps free-tier fine print off the home page', async () => {
  const home = await readFile(path.join(repoRoot, 'src/pages/collage/index.astro'), 'utf8');
  const guide = await readFile(path.join(repoRoot, 'src/pages/collage/guide.astro'), 'utf8');
  const support = await readFile(path.join(repoRoot, 'src/pages/collage/support.astro'), 'utf8');
  for (const [label, text] of [['home', home], ['guide', guide], ['support', support]]) {
    assert.match(text, /iPhone and iPad, iOS 18 or later/, `${label} is missing the OS line`);
    assert.doesNotMatch(text, /iOS 18\.0/, `${label} still uses the old OS line`);
    assert.doesNotMatch(text, /iPadOS/, `${label} still mentions iPadOS`);
  }
  assert.doesNotMatch(home, /How Collage works/);
  assert.doesNotMatch(home, /free tier/);
  assert.match(guide, /Moments' free tier caps user Moments at 3; collages sent past that limit are saved in Moments and locked behind Moments Pro\./);
  assert.match(guide, /send collages to Moments/);
  assert.doesNotMatch(guide, /directly into Moments/);
  assert.match(guide, /Collage has no account, no cloud sync and no tracking\./);
  assert.match(guide, /To manage your Moments, open Moments\./);
  assert.doesNotMatch(guide, /manage your existing Moments in Moments/);
  assert.doesNotMatch(guide, /no tracking are used/);

  const publishedHome = path.join(repoRoot, 'collage/index.html');
  if (existsSync(publishedHome)) {
    const html = await readFile(publishedHome, 'utf8');
    assert.match(html, /iPhone and iPad, iOS 18 or later/);
    assert.doesNotMatch(html, /How Collage works/);
    assert.doesNotMatch(html, /free tier/);
  }
});

test('no Collage page promises a support response time', async () => {
  const files = [
    ...PAGES.map((page) => page.source),
    ...PAGES.map((page) => page.published),
    ...PAGES.map((page) => page.dist),
  ];
  for (const rel of files) {
    const file = path.join(repoRoot, rel);
    if (!existsSync(file)) continue;
    const text = await readFile(file, 'utf8');
    assert.doesNotMatch(text, /RESPONSE_TIME|response time|Typical response/i, `${rel} promises a support response time`);
  }
});

test('Collage pages use Night Sky terracotta and drop Deep Pine', async () => {
  const files = [
    'src/styles/collage.css',
    'src/components/collage/Theme.astro',
    ...PAGES.map((page) => page.source),
    ...PAGES.map((page) => page.published),
    ...PAGES.map((page) => page.dist),
  ];
  for (const rel of files) {
    const file = path.join(repoRoot, rel);
    if (!existsSync(file)) continue;
    const text = await readFile(file, 'utf8');
    assert.doesNotMatch(text, /1B634E|5AB899|154c3c|7ac9ae|Deep Pine/i, `${rel} still has Deep Pine`);
    assert.doesNotMatch(text, /070b16|10182a|f4f1ea|c9c2b6|2c3650/i, `${rel} still has navy Night Sky values`);
  }
  const css = await readFile(path.join(repoRoot, 'src/styles/collage.css'), 'utf8');
  assert.match(css, /#E0552B/);
  assert.match(css, /#B33D1C/);
  assert.match(css, /#141311/);
  assert.match(css, /#1B1A17/);
  assert.match(css, /#24221E/);
  assert.match(css, /#F2EDE3/);
  assert.match(css, /#9A9388/);
  assert.match(css, /#3A3732/);
  assert.match(css, /data-theme="light"/);
  const theme = await readFile(path.join(repoRoot, 'src/components/collage/Theme.astro'), 'utf8');
  assert.match(theme, /stored !== 'light'/);
  assert.doesNotMatch(theme, /localStorage\.setItem/);
});

test('no Moments page links to Collage', async () => {
  const roots = [
    path.join(repoRoot, 'src/pages/moments'),
    path.join(repoRoot, 'moments'),
    path.join(repoRoot, 'dist/moments'),
  ];
  for (const root of roots) {
    const files = root.endsWith('moments') && !root.includes(`${path.sep}src${path.sep}`)
      ? await walkHtml(root)
      : existsSync(root)
        ? (await readdir(root)).filter((name) => name.endsWith('.astro') || name.endsWith('.html')).map((name) => path.join(root, name))
        : [];
    for (const file of files) {
      const text = await readFile(file, 'utf8');
      assert.doesNotMatch(text, /\/collage\//, `${path.relative(repoRoot, file)} links to /collage/`);
    }
  }
});
