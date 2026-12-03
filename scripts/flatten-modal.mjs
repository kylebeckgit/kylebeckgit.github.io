// Astro emits these tools as directories. The public URLs are single HTML files.
import { cp, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';

const pages = ['z3-webgpu', 'z3-describe-preview', 'modal-stream-preview', 'jam-room-preview', 'jam-room-admin'];

for (const name of pages) {
  const dir = path.resolve(`dist/${name}`);
  const index = path.join(dir, 'index.html');
  const target = path.resolve(`dist/${name}.html`);
  try {
    await stat(index);
  } catch {
    console.error(`dist/${name}/index.html is missing`);
    process.exit(1);
  }
  await cp(index, target);
  await rm(dir, { recursive: true, force: true });
  console.log(`Wrote dist/${name}.html`);
}

// The published modal generator stays byte-for-byte. A layout rebuild would
// replace z3-webgpu.html and the stylesheet that file links.
const frozen = path.resolve('z3-webgpu.html');
try {
  await stat(frozen);
  await cp(frozen, path.resolve('dist/z3-webgpu.html'));
  const html = await readFile(frozen, 'utf8');
  for (const match of html.matchAll(/href="\/(astro\/[^"]+\.css)"/g)) {
    const rel = match[1];
    const src = path.resolve(rel);
    try {
      await stat(src);
    } catch {
      continue;
    }
    await cp(src, path.resolve('dist', rel));
  }
  console.log('Kept published z3-webgpu.html');
} catch {
  // No published file yet; the generated page stands.
}
