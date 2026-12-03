import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
// Split so this file is not itself a hit for a repo-wide search.
const needle = new RegExp('gum' + 'road|gum\\.co', 'i');

const skipDirs = new Set([
  '.git',
  'node_modules',
  'dist',
  '.astro',
  '.jekyll-cache',
  '_site',
]);

// Historical Lemon Squeezy migration draft. It is not part of the built site
// and _config.yml already excludes it from GitHub Pages.
const allowed = new Map([
  [
    'docs-lemonsqueezy-migration.md',
    'Historical unpublished migration draft, already excluded in _config.yml',
  ],
]);

const textExt = new Set([
  '.astro',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.json',
  '.html',
  '.css',
  '.md',
  '.txt',
  '.yml',
  '.yaml',
  '.xml',
  '.svg',
  '.webmanifest',
]);

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (skipDirs.has(name)) continue;
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full));
    else if (st.isFile()) out.push(full);
  }
  return out;
}

test('source pages, data, and published HTML do not mention the retired storefront', () => {
  const hits = [];
  for (const file of walk(root)) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    const ext = path.extname(file).toLowerCase();
    if (ext && !textExt.has(ext) && !['robots.txt', 'CNAME', '_redirects', '_config.yml'].includes(path.basename(file))) {
      continue;
    }
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    if (!needle.test(text)) continue;
    if (allowed.has(rel)) continue;
    hits.push(rel);
  }
  assert.deepEqual(hits, [], hits.join('\n'));
});
