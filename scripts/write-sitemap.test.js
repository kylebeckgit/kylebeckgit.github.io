import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { EXCLUDED_URLS, EXTRA_URLS, writeSitemap } from './write-sitemap.mjs';

function page({ title = 'X', robots, links = [] }) {
  const robot = robots ? `<meta name="robots" content="${robots}">` : '';
  const hrefs = links.map((h) => `<a href="${h}">l</a>`).join('');
  return `<!doctype html><html><head><title>${title}</title>${robot}</head><body>${hrefs}</body></html>`;
}

test('sitemap includes reachable public pages and skips noindex, 404, and unlinked pages', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'sitemap-'));
  try {
    await writeFile(path.join(root, 'index.html'), page({ links: ['/packs/', '/secret-preview.html'] }));
    await mkdir(path.join(root, 'packs'), { recursive: true });
    await writeFile(path.join(root, 'packs', 'index.html'), page({ links: ['/packs/zebra3-themes-vol1/'] }));
    await mkdir(path.join(root, 'packs', 'zebra3-themes-vol1'), { recursive: true });
    await writeFile(path.join(root, 'packs', 'zebra3-themes-vol1', 'index.html'), page({ links: ['/'] }));
    await writeFile(path.join(root, 'secret-preview.html'), page({ robots: 'noindex, nofollow', links: ['/'] }));
    await writeFile(path.join(root, '404.html'), page({ title: 'Not found' }));
    await mkdir(path.join(root, 'making-lovesac-stealthtech-smart'), { recursive: true });
    await writeFile(path.join(root, 'making-lovesac-stealthtech-smart', 'index.html'), page({ robots: 'noindex' }));
    await mkdir(path.join(root, 'hidden-unlinked'), { recursive: true });
    await writeFile(path.join(root, 'hidden-unlinked', 'index.html'), page({}));

    const urls = await writeSitemap(root);
    assert.deepEqual(urls, [
      'https://kyle-beck.com/',
      'https://kyle-beck.com/packs/',
      'https://kyle-beck.com/packs/zebra3-themes-vol1/',
    ]);
    const xml = await (await import('node:fs/promises')).readFile(path.join(root, 'sitemap.xml'), 'utf8');
    assert.doesNotMatch(xml, /VSCO|lovesac|secret-preview|404/i);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('sitemap leaves out /labs/style-room/ but keeps the other public pages and pages only it links to', async () => {
  assert.equal(EXCLUDED_URLS.has('https://kyle-beck.com/labs/style-room/'), false);
  const root = await mkdtemp(path.join(tmpdir(), 'sitemap-'));
  try {
    await writeFile(path.join(root, 'index.html'), page({ links: ['/labs/'] }));
    await mkdir(path.join(root, 'labs', 'style-room'), { recursive: true });
    await mkdir(path.join(root, 'labs', 'modal-generator'), { recursive: true });
    await mkdir(path.join(root, 'only-from-style-room'), { recursive: true });
    await writeFile(path.join(root, 'labs', 'index.html'), page({ links: ['/labs/style-room/', '/labs/modal-generator/'] }));
    await writeFile(path.join(root, 'labs', 'modal-generator', 'index.html'), page({ links: ['/'] }));
    await writeFile(path.join(root, 'labs', 'style-room', 'index.html'), page({ links: ['/only-from-style-room/'] }));
    await writeFile(path.join(root, 'only-from-style-room', 'index.html'), page({}));

    const urls = await writeSitemap(root);
    assert.deepEqual(urls, [
      'https://kyle-beck.com/',
      'https://kyle-beck.com/labs/',
      'https://kyle-beck.com/labs/modal-generator/',
      'https://kyle-beck.com/labs/style-room/',
      'https://kyle-beck.com/only-from-style-room/',
    ]);
    const xml = await (await import('node:fs/promises')).readFile(path.join(root, 'sitemap.xml'), 'utf8');
    assert.match(xml, /\/labs\/style-room\//);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('built sitemap.xml includes /labs/style-room/, keeps the expected pages, and includes ISO lastmod dates', async () => {
  const { readFile } = await import('node:fs/promises');
  const xml = await readFile(new URL('../sitemap.xml', import.meta.url), 'utf8');
  assert.match(xml, /\/labs\/style-room\//);
  for (const p of ['/', '/packs/', '/packs/zebra3-themes-vol1/', '/packs/chordspeak-tonverk/', '/labs/', '/tools/modal-resonator-suite/', '/tools/', '/library/', '/tonverk/', '/contact/', '/moments/', '/moments/privacy/']) {
    assert.match(xml, new RegExp(`<url><loc>https://kyle-beck\\.com${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</loc><lastmod>\\d{4}-\\d{2}-\\d{2}</lastmod></url>`), p);
  }
});

test('sitemap lists /about/ when it exists and is indexable, even though nothing links to it', async () => {
  assert.ok(EXTRA_URLS.has('https://kyle-beck.com/about/'));
  const root = await mkdtemp(path.join(tmpdir(), 'sitemap-about-'));
  try {
    await mkdir(path.join(root, 'about'), { recursive: true });
    await writeFile(path.join(root, 'index.html'), page({}));
    await writeFile(path.join(root, 'about', 'index.html'), page({}));
    assert.deepEqual(await writeSitemap(root), ['https://kyle-beck.com/', 'https://kyle-beck.com/about/']);
    await writeFile(path.join(root, 'about', 'index.html'), page({ robots: 'noindex' }));
    assert.deepEqual(await writeSitemap(root), ['https://kyle-beck.com/']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('sitemap lists unlisted Moments App Store pages when they exist and are indexable', async () => {
  assert.ok(EXTRA_URLS.has('https://kyle-beck.com/moments/'));
  assert.ok(EXTRA_URLS.has('https://kyle-beck.com/moments/privacy/'));
  const root = await mkdtemp(path.join(tmpdir(), 'sitemap-moments-'));
  try {
    await mkdir(path.join(root, 'moments', 'privacy'), { recursive: true });
    await writeFile(path.join(root, 'index.html'), page({}));
    await writeFile(path.join(root, 'moments', 'index.html'), page({ links: ['/moments/privacy/'] }));
    await writeFile(path.join(root, 'moments', 'privacy', 'index.html'), page({ links: ['/moments/'] }));
    assert.deepEqual(await writeSitemap(root), [
      'https://kyle-beck.com/',
      'https://kyle-beck.com/moments/',
      'https://kyle-beck.com/moments/privacy/',
    ]);
    await writeFile(path.join(root, 'moments', 'index.html'), page({ robots: 'noindex', links: ['/moments/privacy/'] }));
    await writeFile(path.join(root, 'moments', 'privacy', 'index.html'), page({ robots: 'noindex', links: ['/moments/'] }));
    assert.deepEqual(await writeSitemap(root), ['https://kyle-beck.com/']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
