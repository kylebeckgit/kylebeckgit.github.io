import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { applyPalette, readColours } from './apply.js';
import { checkTheme } from './contrast.js';
import { recolorSvg } from './graphics.js';
import { buildPalette } from './palette.js';
import { classifyPixel } from './preview.js';
import { buildThemeZip } from './build-theme.js';
import { listZip } from './zip.js';
import base from './base-colours.json' with { type: 'json' };

const exec = promisify(execFile);
const scriptPath = new URL('../../../workers/zebra-theme/base/Scripts/Zebra3.txt', import.meta.url);

function hue(hex) {
  const n = parseInt(hex.slice(0, 6), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

function sat(hex) {
  const n = parseInt(hex.slice(0, 6), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const l = (max + min) / 2;
  const d = max - min;
  return l > 0.5 ? d / (2 - max - min) : d / (max + min);
}

test('Tau Ceti colors pass the same check as zt_check.py', async () => {
  const js = checkTheme(base);
  assert.equal(js.ok, true, JSON.stringify(js.low));
  const script = await readFile(scriptPath, 'utf8');
  const fromFile = readColours(script);
  assert.equal(Object.keys(fromFile).length, 171);
  assert.deepEqual(fromFile, base);
  const { stdout } = await exec('python3', [
    new URL('../../../workers/zebra-theme/tools/zt_check.py', import.meta.url).pathname,
    scriptPath.pathname,
  ]);
  assert.match(stdout, /Contrast: 18\/18 pass/);
});

test('three descriptions make readable, different themes', () => {
  const charcoal = buildPalette('cool charcoal with a copper grid in the editor');
  const terra = buildPalette('warm terracotta');
  const purple = buildPalette('dark purple');
  assert.equal(charcoal.theme_name, 'Charcoal Copper');
  assert.equal(terra.theme_name, 'Warm Terracotta');
  assert.equal(purple.theme_name, 'Dark Purple');
  assert.ok(sat(charcoal.colors['Module Panel']) < 0.16);
  assert.ok(hue(charcoal.colors['Editor Grid']) > 8 && hue(charcoal.colors['Editor Grid']) < 45);
  assert.ok(sat(charcoal.colors['Editor Grid']) > 0.3);
  assert.ok(hue(terra.colors['Module Panel']) < 45);
  assert.ok(sat(terra.colors['Module Panel']) > 0.2);
  assert.ok(hue(purple.colors['Module Panel']) > 250 && hue(purple.colors['Module Panel']) < 310);
  for (const palette of [charcoal, terra, purple]) assert.equal(palette.report.ok, true);
});

test('short changes move the palette and stay readable', () => {
  const start = buildPalette('cool charcoal with a copper grid in the editor');
  const warmer = buildPalette('warmer', { previous: start.intent });
  const redder = buildPalette('more red', { previous: warmer.intent });
  const purple = buildPalette('dark purple instead', { previous: redder.intent });
  assert.ok(sat(warmer.colors['Module Panel']) > sat(start.colors['Module Panel']));
  assert.ok(hue(warmer.colors['Module Panel']) < 50);
  assert.ok(hue(redder.colors['Module Panel']) < hue(warmer.colors['Module Panel']));
  assert.equal(purple.theme_name, 'Dark Purple');
  assert.ok(hue(purple.colors['Module Panel']) > 250);
  assert.equal(warmer.report.ok, true);
  assert.equal(redder.report.ok, true);
  assert.equal(purple.report.ok, true);
});

test('apply changes color values only', async () => {
  const palette = buildPalette('warm terracotta');
  const script = await readFile(scriptPath, 'utf8');
  const applied = applyPalette(script, palette);
  assert.ok(applied.changes.length > 20);
  assert.equal(applied.text.split('\n').length, script.split('\n').length);
  const strip = (text) => text.replace(/^(COLOUR name='[^']*' rgba=')[^']*(')/gm, '$1$2');
  assert.equal(strip(applied.text), strip(script));
  const dir = await mkdtemp(path.join(tmpdir(), 'zebra-theme-'));
  const out = path.join(dir, 'Zebra3.txt');
  await writeFile(out, applied.text);
  const { stdout } = await exec('python3', [
    new URL('../../../workers/zebra-theme/tools/zt_check.py', import.meta.url).pathname,
    out,
  ]);
  assert.match(stdout, /Contrast: 18\/18 pass/);
  await rm(dir, { recursive: true, force: true });
});

test('svg recolor keeps invisible fills', () => {
  const palette = buildPalette('dark purple');
  const svg = '<svg><path style="fill:#e59a4f"/><rect style="fill:none"/></svg>';
  const next = recolorSvg('Images/Animations/responses/001-Linear_LP_6dB.svg', svg, palette.colors);
  assert.match(next, /fill:none/);
  assert.doesNotMatch(next, /#e59a4f/i);
  assert.match(next, new RegExp(palette.colors['Grp-Filters-100'].slice(0, 6), 'i'));
});

test('a generated zip unpacks as a Zebra theme folder', async () => {
  const palette = buildPalette('cool charcoal with a copper grid in the editor');
  const script = Object.entries(base).map(([name, hex]) => `COLOUR name='${name}' rgba='${hex}'`).join('\n') + '\n';
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><path style="fill:#e59a4f"/><rect style="fill:none"/></svg>';
  const built = await buildThemeZip([
    { path: 'Scripts/Zebra3.txt', data: new TextEncoder().encode(script) },
    { path: 'Images/Animations/responses/001-Linear_LP_6dB.svg', data: new TextEncoder().encode(svg) },
  ], palette);
  const names = listZip(built.zip).map((entry) => entry.name);
  assert.ok(names.some((name) => name.endsWith('/Themes/Charcoal Copper/Scripts/Zebra3.txt')));
  assert.ok(names.some((name) => name.endsWith('/Images/Animations/responses/001-Linear_LP_6dB.svg')));
  assert.ok(names.some((name) => name.endsWith('/Install for Mac.command')));
  assert.ok(names.some((name) => name.endsWith('/Install for Windows.bat')));
  assert.ok(names.some((name) => name.endsWith('/README.txt')));
});

test('preview classes the editor grid apart from the panels', () => {
  assert.equal(classifyPixel(20, 24, 28), 'back');
  assert.equal(classifyPixel(39, 51, 60), 'panel');
  assert.equal(classifyPixel(106, 158, 176), 'grid');
  assert.equal(classifyPixel(154, 212, 224), 'line');
});
