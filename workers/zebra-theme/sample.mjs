/** Write the three sample theme zips used to check this version. */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildThemeZip } from '../../src/tools/zebra-theme/build-theme.js';
import { buildPalette } from '../../src/tools/zebra-theme/palette.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const baseDir = path.join(root, 'base');
const outDir = path.join(root, 'samples');

async function walk(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(full));
    else if (entry.isFile() && entry.name !== 'manifest.json') {
      files.push({
        path: path.relative(baseDir, full).split(path.sep).join('/'),
        data: new Uint8Array(await readFile(full)),
      });
    }
  }
  return files;
}

const prompts = [
  ['charcoal-copper', 'cool charcoal with a copper grid in the editor'],
  ['warm-terracotta', 'warm terracotta'],
  ['dark-purple', 'dark purple'],
];

const base = await walk(baseDir);
await mkdir(outDir, { recursive: true });
for (const [slug, description] of prompts) {
  const palette = buildPalette(description);
  const built = await buildThemeZip(base, palette);
  const file = path.join(outDir, built.filename);
  await writeFile(file, built.zip);
  console.log(slug, built.filename, built.zip.length, 'changes', built.changes, palette.theme_name);
}
