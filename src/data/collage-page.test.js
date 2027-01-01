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
