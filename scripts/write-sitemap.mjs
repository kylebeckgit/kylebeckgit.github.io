// Build sitemap.xml from the flattened dist, including only pages that are
// reachable from the home page and are not noindex (or 404). Hidden preview
// pages stay out, matching _config.yml. New public pages are included once
// they are linked from a reachable page.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const site = 'https://kyle-beck.com';
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Public pages that stay out of the sitemap on purpose (no noindex added to them).
// Their links are still followed, so pages only reachable through them are kept.
export const EXCLUDED_URLS = new Set([]);
// Public pages that are listed even though no page links to them yet. They
// still have to exist in dist and must not be noindex.
export const EXTRA_URLS = new Set([
  `${site}/about/`,
  `${site}/moments/`,
  `${site}/moments/privacy/`,
]);
const root = path.resolve(process.argv[2] || 'dist');

// Extra source files (data, shared components) whose edits update a route's lastmod.
const ROUTE_EXTRA_SOURCES = {
  '/': ['src/data/tools.js', 'src/data/packs.json', 'src/data/tonverk_presets.json', 'src/data/zebra3-themes-vol1.js', 'src/data/copy.json'],
  '/tools/': ['src/data/tools.js'],
  '/packs/': ['src/data/packs.json'],
  '/packs/zebra3-themes-vol1/': ['src/data/zebra3-themes-vol1.js', 'src/data/packs.json'],
  '/packs/chordspeak-tonverk/': ['src/pages/packs/[slug].astro', 'src/data/packs.json'],
  '/packs/tau-ceti-tonverk/': ['src/pages/packs/[slug].astro', 'src/data/packs.json'],
  '/packs/tonverk-wavetable-bundle/': ['src/pages/packs/[slug].astro', 'src/data/packs.json'],
  '/labs/style-room/': ['public/labs/style-room/index.html'],
  '/tonverk/': ['src/data/tonverk_instruments.json'],
  '/library/tonverk-presets/': ['src/data/tonverk_presets.json'],
  '/about/': ['src/data/copy.json'],
};

function routeSourceFiles(url) {
  const pathname = new URL(url).pathname;
  const trimmed = pathname.replace(/^\/|\/$/g, '');
  const candidates = [];
  if (!trimmed) {
    candidates.push('src/pages/index.astro');
  } else {
    candidates.push(`src/pages/${trimmed}.astro`, `src/pages/${trimmed}/index.astro`);
  }
  if (ROUTE_EXTRA_SOURCES[pathname]) {
    candidates.push(...ROUTE_EXTRA_SOURCES[pathname]);
  }
  return [...new Set(candidates)].filter((rel) => existsSync(path.join(repoRoot, rel)));
}

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

async function resolveLastmod(url, builtFile) {
  const sources = routeSourceFiles(url);
  if (sources.length > 0) {
    let gitDate = '';
    try {
      gitDate = execFileSync('git', ['log', '-1', '--format=%cd', '--date=format-local:%Y-%m-%d', '--', ...sources], {
        cwd: repoRoot,
        env: { ...process.env, TZ: 'UTC' },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      gitDate = '';
    }
    let dirtyDate = '';
    try {
      const status = execFileSync('git', ['status', '--porcelain', '--', ...sources], {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (status) {
        let latestMs = 0;
        for (const rel of sources) {
          const st = await stat(path.join(repoRoot, rel));
          if (st.mtimeMs > latestMs) latestMs = st.mtimeMs;
        }
        if (latestMs > 0) dirtyDate = isoDate(new Date(latestMs));
      }
    } catch {
      dirtyDate = '';
    }
    if (dirtyDate && (!gitDate || dirtyDate > gitDate)) return dirtyDate;
    if (gitDate) return gitDate;
  }
  const st = await stat(builtFile);
  return isoDate(st.mtime);
}

async function walkHtml(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walkHtml(full));
    else if (entry.isFile() && entry.name.endsWith('.html')) out.push(full);
  }
  return out;
}

function fileToUrl(file, destRoot) {
  const rel = path.relative(destRoot, file).split(path.sep).join('/');
  if (rel === 'index.html') return `${site}/`;
  if (rel.endsWith('/index.html')) return `${site}/${rel.slice(0, -'index.html'.length)}`;
  return `${site}/${rel}`;
}

function normalizeHref(href, fromUrl) {
  if (!href) return null;
  if (href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) return null;
  if (href.startsWith('#')) return null;
  try {
    const url = new URL(href, fromUrl);
    if (url.origin !== site) return null;
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

function extractHrefs(html, fromUrl) {
  const hrefs = [];
  const re = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  let match;
  while ((match = re.exec(html))) hrefs.push(normalizeHref(match[1] || match[2], fromUrl));
  return hrefs.filter(Boolean);
}

function isNoIndex(html) {
  return /<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i.test(html)
    || /<meta[^>]+content=["'][^"']*noindex[^"']*["'][^>]+name=["']robots["']/i.test(html);
}

function isNotFound(url) {
  return url === `${site}/404` || url === `${site}/404.html` || url.endsWith('/404.html');
}

export async function writeSitemap(destRoot = root) {
  const files = await walkHtml(destRoot);
  const byUrl = new Map();
  for (const file of files) {
    const url = fileToUrl(file, destRoot);
    const html = await readFile(file, 'utf8');
    byUrl.set(url, { file, html, noindex: isNoIndex(html), notFound: isNotFound(url) });
  }
  const start = `${site}/`;
  if (!byUrl.has(start)) throw new Error('dist is missing the home page');
  const seen = new Set();
  const queue = [start];
  while (queue.length) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    const page = byUrl.get(url);
    if (!page) continue;
    if (page.noindex || page.notFound) continue;
    seen.add(url);
    for (const href of extractHrefs(page.html, url)) {
      if (!seen.has(href)) queue.push(href);
    }
  }
  for (const url of EXTRA_URLS) {
    const page = byUrl.get(url);
    if (page && !page.noindex && !page.notFound) seen.add(url);
  }
  const urls = [...seen].filter((u) => !EXCLUDED_URLS.has(u)).sort((a, b) => a.localeCompare(b));
  const entries = await Promise.all(
    urls.map(async (loc) => {
      const page = byUrl.get(loc);
      const lastmod = await resolveLastmod(loc, page.file);
      return `  <url><loc>${loc.replace(/&/g, '&amp;')}</loc><lastmod>${lastmod}</lastmod></url>`;
    }),
  );
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    '</urlset>',
    '',
  ].join('\n');
  const dest = path.join(destRoot, 'sitemap.xml');
  await writeFile(dest, body);
  console.log(`Wrote ${path.relative(process.cwd(), dest)} with ${urls.length} URLs`);
  return urls;
}

if (path.basename(process.argv[1] || '') === 'write-sitemap.mjs') {
  await writeSitemap();
}
