import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { applyPalette, readColours } from './apply.js';
import { de2000, rgba } from './color.js';
import { checkTheme } from './contrast.js';
import { recolorSvg } from './graphics.js';
import { buildPalette } from './palette.js';
import { classifyPixel, recolorRgb } from './preview.js';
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

function delta(a, b) {
  return de2000(rgba(a).slice(0, 3), rgba(b).slice(0, 3));
}

test('the whole window follows the description, not the stock accents', () => {
  const pal = buildPalette('cool charcoal with a copper grid in the editor');
  for (const name of ['Grp-Osc-100', 'Grp-Filters-100', 'Grp-TimeFX', 'Knob-Mid', 'Editor Grid']) {
    const h = hue(pal.colors[name]);
    assert.ok(h < 55 || h > 340, `${name} hue ${h}`);
    assert.ok(sat(pal.colors[name]) > 0.2, name);
  }
  assert.notEqual(pal.colors.ModColour_Envelope.slice(0, 6), '2ab0e9');
  assert.notEqual(pal.colors.ModColour_LFO.slice(0, 6), '9bd538');
  const green = recolorRgb(0x74, 0xca, 0x92, pal.preview);
  const cyan = recolorRgb(0x4c, 0x83, 0x95, pal.preview);
  const env = recolorRgb(0x20, 0xad, 0xef, pal.preview);
  for (const rgb of [green, cyan]) {
    const [r, g, b] = rgb;
    assert.ok(r > g && r > b, `expected copper, got ${r},${g},${b}`);
  }
  assert.ok(Math.abs(env[2] - 0xef) > 30 || Math.abs(env[0] - 0x20) > 30);
});

test('short changes nudge the current theme', () => {
  const start = buildPalette('cool charcoal with a copper grid in the editor');
  const warmer = buildPalette('warmer', { previous: start.intent });
  const redder = buildPalette('more red', { previous: warmer.intent });
  const purple = buildPalette('dark purple instead', { previous: redder.intent });
  assert.equal(warmer.theme_name, 'Charcoal Copper');
  assert.equal(redder.theme_name, 'Charcoal Copper');
  const warmStep = delta(start.colors['Module Panel'], warmer.colors['Module Panel']);
  const redStep = delta(warmer.colors['Module Panel'], redder.colors['Module Panel']);
  const gridStep = delta(start.colors['Editor Grid'], warmer.colors['Editor Grid']);
  assert.ok(warmStep > 1.5 && warmStep < 16, `warm step ${warmStep}`);
  assert.ok(redStep > 1.5 && redStep < 16, `red step ${redStep}`);
  assert.ok(gridStep > 1 && gridStep < 20, `grid step ${gridStep}`);
  assert.equal(purple.theme_name, 'Dark Purple');
  assert.ok(delta(start.colors['Module Panel'], purple.colors['Module Panel']) > 14);
  assert.equal(warmer.report.ok, true);
  assert.equal(redder.report.ok, true);
  assert.equal(purple.report.ok, true);
});

test('a dropped picture sets the palette', () => {
  const pal = buildPalette('colors from this picture', {
    imageFirst: true,
    imageColors: ['#2a241c', '#c45a28', '#e8d7c4'],
  });
  assert.ok(hue(pal.colors['Module Panel']) < 50 || hue(pal.colors['Module Panel']) > 330);
  assert.ok(sat(pal.colors['Editor Grid']) > 0.3);
  assert.equal(pal.report.ok, true);
});

test('the zip check uses the colors written into the script', () => {
  const text = [
    "COLOUR name='Module Panel' rgba='27333cff'",
    "COLOUR name='ModColour_LFO' rgba='9bd538ff'",
    '',
  ].join('\n');
  const applied = applyPalette(text, {
    colors: { 'Module Panel': '332041' },
    mod_families: { LFO: 'd5d038' },
  });
  const written = readColours(applied.text);
  assert.equal(written['Module Panel'], '332041ff');
  assert.equal(written['ModColour_LFO'], 'd5d038ff');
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

test('preview classes stock accents so they can be repainted', () => {
  assert.equal(classifyPixel(0x74, 0xca, 0x92), 'osc');
  assert.equal(classifyPixel(0x4c, 0x83, 0x95), 'grid');
  assert.equal(classifyPixel(0x20, 0xad, 0xef), 'env');
  assert.equal(classifyPixel(0xdc, 0x5a, 0x00), 'filter');
  assert.equal(classifyPixel(39, 51, 60), 'panel');
});
