import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { gunzipSync, inflateRawSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { applyPalette, readColours } from './apply.js';
import { de2000, retintHex, rgbToHsl, rgba } from './color.js';
import { checkTheme, isStockAccentHex, isStockSourceHex, survivingStockAccents, unchangedNonNeutrals } from './contrast.js';
import { bindChipGraphics, recolorSvg } from './graphics.js';
import { macInstaller, windowsInstaller } from './pack.js';
import { buildPalette, LIGHT_THEME_MESSAGE, PARSER_GUIDE, UNKNOWN_MESSAGE } from './palette.js';
import { openSlotPack, renderSlotPreview } from './slot-preview.js';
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
  for (const name of ['ModColour_Envelope', 'ModColour_LFO']) {
    const h = hue(pal.colors[name]);
    assert.ok(h < 75 || h > 330, `${name} should sit with the copper palette, hue ${h}`);
  }
  const green = recolorRgb(0x74, 0xca, 0x92, pal.preview);
  const cyan = recolorRgb(0x4c, 0x83, 0x95, pal.preview);
  const env = recolorRgb(0x20, 0xad, 0xef, pal.preview);
  const ring = recolorRgb(75, 181, 239, pal.preview);
  for (const rgb of [green, cyan, env, ring]) {
    const [r, g, b] = rgb;
    assert.ok(r > b && r + 8 > g, `expected a warm accent, got ${r},${g},${b}`);
  }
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
  assert.ok(warmStep > 8 && warmStep < 28, `warm step ${warmStep}`);
  assert.ok(redStep > 3.5 && redStep < 28, `red step ${redStep}`);
  assert.ok(gridStep > 6 && gridStep < 32, `grid step ${gridStep}`);
  const warmHue = hue(warmer.colors['Module Panel']);
  assert.ok(warmHue < 50 || warmHue > 330, `warmer panel hue ${warmHue}`);
  assert.ok(sat(warmer.colors['Module Panel']) > 0.16, 'warmer panel sat');
  assert.ok(hue(warmer.colors['Editor Grid']) > hue(start.colors['Editor Grid']) - 2);
  assert.equal(purple.theme_name, 'Dark Purple');
  assert.ok(delta(start.colors['Module Panel'], purple.colors['Module Panel']) > 14);
  assert.equal(warmer.report.ok, true);
  assert.equal(redder.report.ok, true);
  assert.equal(purple.report.ok, true);
  const greener = buildPalette('more green', { previous: start.intent });
  const lessBlue = buildPalette('less blue', { previous: start.intent });
  assert.ok(hueDist(hue(greener.colors['Module Panel']), 130) < hueDist(hue(start.colors['Module Panel']), 130));
  assert.ok(hueDist(hue(lessBlue.colors['Module Panel']), 210) > hueDist(hue(start.colors['Module Panel']), 210));
  assert.equal(greener.theme_name, 'Charcoal Copper');
  const lettering = recolorRgb(190, 188, 184, start.preview);
  assert.ok(rgbToHsl(...lettering)[1] < 0.25, 'lettering stays soft');
});

function hueDist(a, b) {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
}

test('design colour words name the theme', () => {
  const navy = buildPalette('deep navy with coral');
  assert.equal(navy.theme_name, 'Navy Coral');
  assert.ok(hueDist(hue(navy.colors['Module Panel']), 230) < 18, `navy panel ${hue(navy.colors['Module Panel'])}`);
  assert.ok(sat(navy.colors['Module Panel']) > 0.25);
  assert.notEqual(navy.colors['Module Panel'].slice(0, 6), '2d3034');
  assert.ok(hueDist(hue(navy.colors['Knob-Mid']), 16) < 20, `coral knob ${hue(navy.colors['Knob-Mid'])}`);
  assert.equal(buildPalette('navy').theme_name, 'Navy');
  assert.equal(buildPalette('coral').theme_name, 'Coral');
  assert.equal(buildPalette('navy blue with coral').theme_name, 'Navy Coral');
  const teal = buildPalette('teal and mustard');
  assert.equal(teal.theme_name, 'Teal Mustard');
  assert.ok(hueDist(hue(teal.colors['Module Panel']), 174) < 18);
  assert.ok(hueDist(hue(teal.colors['Knob-Mid']), 48) < 20);
  const burgundy = buildPalette('burgundy with brass');
  assert.equal(burgundy.theme_name, 'Burgundy Brass');
  assert.ok(hueDist(hue(burgundy.colors['Knob-Mid']), 42) < 18);
  const olive = buildPalette('olive with rust');
  assert.equal(olive.theme_name, 'Olive Rust');
  assert.ok(hueDist(hue(olive.colors['Module Panel']), 78) < 18);
  assert.ok(hueDist(hue(olive.colors['Knob-Mid']), 14) < 20);
  const sand = buildPalette('sand');
  const stone = buildPalette('warm stone');
  assert.equal(sand.report.ok, true);
  assert.equal(stone.report.ok, true);
  const sandRgb = rgba(sand.colors['Module Panel']);
  const stoneRgb = rgba(stone.colors['Module Panel']);
  const lum = (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  assert.ok(hueDist(hue(sand.colors['Module Panel']), 34) < 8, `sand hue ${hue(sand.colors['Module Panel'])} ${sand.colors['Module Panel']}`);
  assert.ok(lum(sandRgb) > lum(stoneRgb) + 6, `sand ${sandRgb} stone ${stoneRgb}`);
  assert.ok(sandRgb[0] > sandRgb[2] + 12, 'sand stays tan');
  assert.throws(() => buildPalette('serum'), /I can't read that one yet/);
  assert.throws(() => buildPalette('navy with periwinkle'), /Try colors and materials/);
  for (const text of ['icy blue steel', 'midnight blue with amber', 'deep navy with coral']) {
    assert.equal(buildPalette(text).report.ok, true, text);
  }
  const icy = buildPalette('icy blue steel');
  assert.ok(hueDist(hue(icy.colors['Module Panel']), 210) < 25, `icy panel ${hue(icy.colors['Module Panel'])}`);
  assert.ok(hueDist(hue(icy.colors['Knob-Mid']), 207) < 25, `steel knob ${hue(icy.colors['Knob-Mid'])}`);
  const midnight = buildPalette('midnight blue with amber');
  assert.ok(hueDist(hue(midnight.colors['Knob-Mid']), 36) < 20);
  assert.ok(hueDist(hue(midnight.colors['Module Panel']), 210) < 25);
});

test('grey names stay grey and gallery phrases build', () => {
  for (const name of ['silver', 'darkgray', 'dimgray', 'lightgray', 'gainsboro']) {
    const panel = buildPalette(name).colors['Module Panel'];
    const [r, g, b] = rgba(panel);
    assert.ok(Math.max(r, g, b) - Math.min(r, g, b) < 18, `${name} ${panel} went red`);
  }
  assert.equal(buildPalette('dark purple with lilac highlights').report.ok, true);
  assert.equal(buildPalette('graphite with an ember accent').theme_name, 'Graphite Ember');
  assert.equal(buildPalette('burgundy panels with teal highlights').theme_name, 'Burgundy Teal');
  const grid = buildPalette('navy blue grid');
  assert.ok(hueDist(hue(grid.colors['Editor Grid']), 222) < 18, `grid ${hue(grid.colors['Editor Grid'])}`);
  assert.ok(sat(grid.colors['Module Panel']) < 0.16);
  const dropped = buildPalette('white', { imageFirst: true, imageColors: ['#2a241c', '#c45a28', '#e8d7c4'] });
  assert.equal(dropped.report.ok, true);
  assert.ok(sat(dropped.colors['Module Panel']) > 0.05);
  assert.notEqual(dropped.theme_name, 'White');
  for (const word of ['rose', 'blush', 'mauve', 'plum', 'wine', 'oxblood', 'peach', 'bronze']) {
    assert.equal(buildPalette(word).report.ok, true, word);
  }
  assert.equal(buildPalette('dusty rose').report.ok, true);
  const teal = buildPalette('teal and mustard');
  const gridded = buildPalette('navy blue grid', { previous: teal.intent });
  assert.equal(gridded.theme_name, 'Teal Mustard Navy Grid');
  assert.ok(hueDist(hue(gridded.colors['Module Panel']), hue(teal.colors['Module Panel'])) < 3);
  assert.ok(hueDist(hue(gridded.colors['Knob-Mid']), hue(teal.colors['Knob-Mid'])) < 12);
  assert.ok(hueDist(hue(gridded.colors['Editor Grid']), 222) < 18);
  const olive = buildPalette('olive with rust');
  const oliveGrid = buildPalette('navy blue grid', { previous: olive.intent });
  assert.equal(oliveGrid.theme_name, 'Olive Rust Navy Grid');
  assert.ok(hueDist(hue(oliveGrid.colors['Module Panel']), hue(olive.colors['Module Panel'])) < 3);
  const replaced = buildPalette('purple instead', { previous: teal.intent });
  const afterGrid = buildPalette('navy blue grid', { previous: replaced.intent });
  assert.equal(afterGrid.theme_name, 'Purple Navy');
  assert.ok(!/mustard/i.test(afterGrid.theme_name));
  const warmerKnobs = buildPalette('warmer', { previous: gridded.intent });
  assert.ok(hueDist(hue(warmerKnobs.colors['Knob-Mid']), 34) < hueDist(hue(gridded.colors['Knob-Mid']), 34));
  const pictured = buildPalette('white', { imageFirst: true, imageColors: ['#2a241c', '#c45a28', '#e8d7c4'] });
  const picturedGrid = buildPalette('navy blue grid', { previous: pictured.intent });
  assert.match(picturedGrid.theme_name, /Navy Grid/);
  assert.match(picturedGrid.theme_name, new RegExp(pictured.theme_name));
  assert.ok(hueDist(hue(picturedGrid.colors['Knob-Mid']), hue(pictured.colors['Knob-Mid'])) < 8);
  assert.ok(hueDist(hue(picturedGrid.colors['Editor Grid']), 222) < 18);
  const picturedKnobs = buildPalette('gold knobs', { previous: pictured.intent });
  assert.match(picturedKnobs.theme_name, /Gold/);
  assert.notEqual(picturedKnobs.theme_name, 'White');
  assert.match(picturedKnobs.theme_name, new RegExp(pictured.theme_name.split(' ')[0]));
  assert.ok(hueDist(hue(picturedKnobs.colors['Knob-Mid']), 46) < 18);
  assert.ok(hueDist(hue(picturedKnobs.colors['Module Panel']), hue(pictured.colors['Module Panel'])) < 3);
  const split = buildPalette('teal with mustard and a navy blue grid');
  assert.equal(split.theme_name, 'Teal Mustard Navy Grid');
  assert.ok(hueDist(hue(split.colors['Knob-Mid']), hue(teal.colors['Knob-Mid'])) < 12);
  assert.ok(hueDist(hue(split.colors['Editor Grid']), 222) < 18);
  assert.ok(hueDist(hue(split.colors['Module Panel']), hue(teal.colors['Module Panel'])) < 8);
  const swapped = buildPalette('copper grid instead', { previous: gridded.intent });
  assert.equal(swapped.theme_name, 'Teal Mustard Copper Grid');
  assert.ok(hueDist(hue(swapped.colors['Knob-Mid']), hue(gridded.colors['Knob-Mid'])) < 8);
  assert.ok(hueDist(hue(swapped.colors['Editor Grid']), 22) < 18);
  const goldKnobs = buildPalette('gold knobs', { previous: teal.intent });
  assert.equal(goldKnobs.theme_name, 'Teal Gold Mustard Grid');
  assert.ok(hueDist(hue(goldKnobs.colors['Editor Grid']), 48) < 18);
  assert.ok(hueDist(hue(goldKnobs.colors['Editor Line']), 46) < 18);
  const goldThenGrid = buildPalette('navy blue grid instead', { previous: goldKnobs.intent });
  assert.equal(goldThenGrid.theme_name, 'Teal Gold Navy Grid');
  assert.ok(hueDist(hue(goldThenGrid.colors['Knob-Mid']), 46) < 18);
  assert.ok(hueDist(hue(goldThenGrid.colors['Editor Line']), 46) < 18);
  assert.ok(hueDist(hue(goldThenGrid.colors['LFO Text']), 46) < 20);
  assert.ok(hueDist(hue(goldThenGrid.colors['Editor Grid']), 222) < 18);
  const sandTheme = buildPalette('sand');
  const sandGold = buildPalette('gold knobs', { previous: sandTheme.intent });
  const sandGrid = buildPalette('navy blue grid', { previous: sandGold.intent });
  assert.equal(sandGrid.theme_name, 'Sand Gold Navy Grid');
  assert.ok(hueDist(hue(sandGrid.colors['Editor Line']), 46) < 18);
  assert.ok(hueDist(hue(sandGrid.colors['LFO Text']), 46) < 20);
  assert.ok(hueDist(hue(sandGrid.colors['Editor Grid']), 222) < 18);
  assert.ok(hueDist(hue(sandGrid.colors['Module Panel']), hue(sandTheme.colors['Module Panel'])) < 3);
});

test('paper lettering stays dark, and white knobs stay near-white', () => {
  const paper = buildPalette('charcoal with paper lettering');
  assert.equal(paper.intent.light, false);
  assert.equal(paper.intent.surfaceWord, 'charcoal');
  assert.equal(paper.intent.letterWord, 'paper');
  for (const text of ['paper panels', 'white panels', 'cream panels', 'paper theme', 'cream theme']) {
    assert.throws(() => buildPalette(text), (error) => error.code === 'light', text);
  }
  const knobs = buildPalette('dark grey with white knobs');
  const mid = knobs.colors['Knob-Mid'];
  const n = parseInt(mid.slice(0, 6), 16);
  const channels = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  assert.ok(sat(mid) < 0.08, `white knob sat ${sat(mid)} ${mid}`);
  assert.ok(Math.min(...channels) > 200, `white knob ${mid}`);
  assert.ok(Math.max(...channels) - Math.min(...channels) < 20, `white knob spread ${mid}`);
  const highlight = knobs.colors['Knob-Highlight'];
  assert.ok(sat(highlight) < 0.08, `knob highlight ${highlight}`);
  for (const name of ['Grp-Osc-100', 'Grp-Filters-100', 'Knob-Osc-CM']) {
    assert.ok(hueDist(hue(knobs.colors[name]), 40) > 25, `${name} ${knobs.colors[name]}`);
  }
  const paperKnobs = buildPalette('charcoal with paper knobs');
  assert.ok(sat(paperKnobs.colors['Knob-Mid']) < 0.08, paperKnobs.colors['Knob-Mid']);
  assert.ok(sat(paper.colors['Module-Label White']) < 0.08, paper.colors['Module-Label White']);
});

test('the how it works list is the parser vocabulary', async () => {
  const page = await readFile(new URL('../../pages/design-zebra-theme.astro', import.meta.url), 'utf8');
  assert.equal([...page.matchAll(/data-word="[^"]+"/g)].length, 0);
  assert.match(page, /PARSER_GUIDE\.shownParts\.map/);
  assert.match(page, /PARSER_GUIDE\.colorSample\.map/);
  assert.match(page, /PARSER_GUIDE\.colors\.map/);
  assert.match(page, /PARSER_GUIDE\.lightColors\.map/);
  assert.match(page, /PARSER_GUIDE\.modifiers\.map/);
  assert.match(page, /PARSER_GUIDE\.shownFinishes\.map/);
  assert.doesNotMatch(page, /Materials:/);
  assert.match(page, /PARSER_GUIDE\.nudges\.map/);
  assert.match(page, /PARSER_GUIDE\.examples\.slice/);
  assert.match(page, /PARSER_GUIDE\.parts\.flatMap/);
  assert.doesNotMatch(page, /walnut/i);
  assert.equal(PARSER_GUIDE.nudges.includes('instead'), false);
  assert.equal(PARSER_GUIDE.colorSample.includes('gray'), false);
  assert.equal(PARSER_GUIDE.colorSample.includes('grey'), true);
  assert.equal(PARSER_GUIDE.colors.some((word) => /\bgray\b/.test(word)), false);
  assert.match(UNKNOWN_MESSAGE, /grey/);
  assert.doesNotMatch(UNKNOWN_MESSAGE, /\bgray\b/);
  assert.equal(buildPalette('grey').report.ok, true);
  assert.equal(buildPalette('gray').report.ok, true);
  for (const word of PARSER_GUIDE.colorSample) assert.equal(buildPalette(word).report.ok, true, word);
  assert.equal(PARSER_GUIDE.shownParts.includes('accents'), false);
  assert.deepEqual(PARSER_GUIDE.shownFinishes, ['gloss', 'metal', 'matte', 'chalk', 'flat']);
  for (const word of ['glossy', 'shiny']) {
    assert.equal(buildPalette(`${word} charcoal`).intent.material, 'gloss', word);
  }
  const follows = [...page.matchAll(/data-follow="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(follows, ['more red', 'less blue']);
  const previous = buildPalette('teal').intent;
  for (const word of PARSER_GUIDE.colors) {
    assert.equal(buildPalette(word).report.ok, true, word);
  }
  for (const word of PARSER_GUIDE.lightColors) {
    assert.throws(() => buildPalette(word), (error) => error.code === 'light', word);
    const knobs = buildPalette(`charcoal with ${word} knobs`);
    assert.equal(knobs.intent.light, false, word);
    assert.equal(knobs.intent.knobWord, word, word);
  }
  for (const word of PARSER_GUIDE.modifiers) {
    assert.equal(buildPalette(`${word} charcoal`).report.ok, true, word);
  }
  for (const word of PARSER_GUIDE.finishes) {
    const palette = buildPalette(`${word} charcoal`);
    assert.equal(palette.intent.material, PARSER_GUIDE.finishOf[word], word);
  }
  for (const word of PARSER_GUIDE.parts.flatMap(([, words]) => words)) {
    assert.equal(buildPalette(`charcoal with cyan ${word}`).report.ok, true, word);
  }
  for (const word of PARSER_GUIDE.nudges) {
    assert.equal(buildPalette(word, { previous }).report.ok, true, word);
  }
  for (const phrase of PARSER_GUIDE.examples) {
    assert.equal(buildPalette(phrase).report.ok, true, phrase);
  }
  for (const phrase of follows) {
    assert.equal(buildPalette(phrase, { previous }).report.ok, true, phrase);
  }
});

test('light themes stay off with a plain message', () => {
  for (const text of ['cream paper', 'white', 'ivory', 'light cream']) {
    assert.throws(() => buildPalette(text), (error) => {
      assert.equal(error.message, LIGHT_THEME_MESSAGE);
      assert.equal(error.code, 'light');
      assert.match(error.detail, /dark/);
      return true;
    });
  }
});

test('a nudge after a grid change keeps the panel and the grid', () => {
  const teal = buildPalette('teal and mustard');
  const gridded = buildPalette('navy blue grid', { previous: teal.intent });
  for (const word of ['warmer', 'cooler', 'more red']) {
    const next = buildPalette(word, { previous: gridded.intent });
    assert.equal(next.theme_name, 'Teal Mustard Navy Grid', word);
    assert.ok(hueDist(hue(next.colors['Module Panel']), hue(gridded.colors['Module Panel'])) <= 15, `${word} panel ${hue(next.colors['Module Panel'])}`);
    assert.ok(hueDist(hue(next.colors['Editor Grid']), hue(gridded.colors['Editor Grid'])) <= 15, `${word} grid ${hue(next.colors['Editor Grid'])}`);
    assert.ok(hueDist(hue(next.colors['Editor Grid']), 222) < 18, `${word} navy ${hue(next.colors['Editor Grid'])}`);
  }
  const warmer = buildPalette('warmer', { previous: gridded.intent });
  assert.ok(hueDist(hue(warmer.colors['Knob-Mid']), 34) < hueDist(hue(gridded.colors['Knob-Mid']), 34));
  assert.ok(hueDist(hue(warmer.colors['Knob-Mid']), hue(gridded.colors['Knob-Mid'])) <= 15);
  const cooler = buildPalette('cooler', { previous: gridded.intent });
  assert.ok(hueDist(hue(cooler.colors['Knob-Mid']), hue(gridded.colors['Knob-Mid'])) <= 15);
});

test('a neutral picture keeps the charcoal name', () => {
  for (const colors of [['#6e6e6e', '#8a8a8a', '#4a4a4a'], ['#2c2c2e', '#3a3a3c', '#1c1c1e']]) {
    const theme = buildPalette('white', { imageFirst: true, imageColors: colors });
    assert.equal(theme.theme_name, 'Charcoal');
    const [r, g, b] = rgba(theme.colors['Module Panel']);
    assert.ok(Math.max(r, g, b) - Math.min(r, g, b) < 18, theme.colors['Module Panel']);
  }
  const dark = buildPalette('white', { imageFirst: true, imageColors: ['#062320'] });
  assert.equal(dark.theme_name, 'Teal');
  assert.equal(dark.colors['Module Panel'].slice(0, 6), '1c4541');
  const pale = buildPalette('white', { imageFirst: true, imageColors: ['#ebf9f8'] });
  assert.equal(pale.theme_name, 'Teal');
  assert.equal(pale.colors['Module Panel'].slice(0, 6), '1c4542');
});

test('a dropped picture is named from its colours', () => {
  const teal = buildPalette('white', { imageFirst: true, imageColors: ['#1c1e1f', '#147874', '#2ec4b6'] });
  assert.match(teal.theme_name, /^Teal/);
  assert.doesNotMatch(teal.theme_name, /Charcoal|White/);
  const sand = buildPalette('white', { imageFirst: true, imageColors: ['#785a14', '#a08214', '#c4a574'] });
  assert.match(sand.theme_name, /^Sand/);
  assert.doesNotMatch(sand.theme_name, /Brass|Mustard|White/);
});

test('a replacement keeps the second colour', () => {
  const start = buildPalette('cool charcoal with a copper grid in the editor');
  const next = buildPalette('forest green with gold instead', { previous: start.intent });
  assert.ok(hueDist(hue(next.colors['Module Panel']), 130) < 25, `panel ${hue(next.colors['Module Panel'])}`);
  assert.ok(hueDist(hue(next.colors['Knob-Mid']), 46) < 18, `knob ${hue(next.colors['Knob-Mid'])}`);
});

test('the second named colour is the accent', () => {
  const forest = buildPalette('forest green with gold');
  assert.ok(hueDist(hue(forest.colors['Knob-Mid']), 46) < 18, `knob hue ${hue(forest.colors['Knob-Mid'])}`);
  assert.ok(hueDist(hue(forest.colors['Knob-Highlight']), 46) < 18, `highlight hue ${hue(forest.colors['Knob-Highlight'])}`);
  assert.ok(hueDist(hue(forest.colors['Module Panel']), 130) < 25, `panel hue ${hue(forest.colors['Module Panel'])}`);
  const copper = buildPalette('cool charcoal with a copper grid in the editor');
  assert.ok(hueDist(hue(copper.colors['Knob-Mid']), 22) < 18);
  const purple = buildPalette('dark purple');
  assert.ok(hueDist(hue(purple.colors['Knob-Mid']), hue(purple.colors['Module Panel'])) < 25);
  const terracotta = buildPalette('warm terracotta');
  assert.ok(hueDist(hue(terracotta.colors['Knob-Mid']), 16) < 20);
});

test('installers keep the old theme if the copy fails', () => {
  const mac = macInstaller('Charcoal Copper');
  const win = windowsInstaller('Charcoal Copper');
  assert.ok(mac.indexOf('cp -R') < mac.indexOf('rm -rf "$DEST/'));
  assert.ok(win.indexOf('xcopy') < win.indexOf('rmdir /s /q "%DEST%\\'));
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
  const strip = (text) => text
    .replace(/^(COLOUR name='[^']*' rgba=')[^']*(')/gm, '$1$2')
    .replace(/^(COL_ELEMENT name='[^']*' parent='[^']*' rgba=')[^']*(')/gm, '$1$2');
  assert.equal(strip(applied.text), strip(script));
  const dir = await mkdtemp(path.join(tmpdir(), 'zebra-theme-'));
  const out = path.join(dir, 'Zebra3.txt');
  await writeFile(out, applied.text);
  const { stdout } = await exec('python3', [
    new URL('../../../workers/zebra-theme/tools/zt_check.py', import.meta.url).pathname,
    out,
  ]);
  assert.match(stdout, /Contrast: 18\/18 pass/);
  const accent = hue(palette.colors['Editor Grid']);
  const left = survivingStockAccents(script, applied.text, accent);
  assert.deepEqual(left, [], `stock accents left: ${left.join(' ')}`);
  assert.notEqual(readColours(applied.text)['Knob-Osc-CM'].slice(0, 6), '81c494');
  assert.doesNotMatch(applied.text, /rgba='191c1fff'/);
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

test('a requested stock color is not rewritten', () => {
  const text = "COLOUR name='CC unset' rgba='5eb8d0ff'\n";
  const applied = applyPalette(text, { colors: { 'CC unset': '5eb8d0ff' } });
  assert.match(applied.text, /name='CC unset' rgba='5eb8d0ff'/);
});

test('a light theme keeps highlight stops lighter than the surface', () => {
  const stop = retintHex('27333cff', 'f4efe6ff', '41474990');
  const [, , stopL] = rgbToHsl(...rgba(stop).slice(0, 3));
  const [, , surfaceL] = rgbToHsl(...rgba('f4efe6ff').slice(0, 3));
  assert.ok(stopL > surfaceL - 0.02, `stop ${stopL} surface ${surfaceL}`);
});

test('palette colors stay put when they match a Tau Ceti hex', () => {
  const text = "COLOUR name='Filter Red' rgba='111111ff'\nCOLOUR name='CC unset' rgba='5eb8d0ff'\nCOLOUR name='Knob-Mid' rgba='737c84ff'\n";
  const applied = applyPalette(text, { colors: { 'Filter Red': 'e08830ff', 'Knob-Mid': 'c45a28ff' } });
  assert.match(applied.text, /name='Filter Red' rgba='e08830ff'/);
  assert.doesNotMatch(applied.text, /name='CC unset' rgba='5eb8d0/);
});

test('a brass grid does not leave manglers lime', () => {
  const pal = buildPalette('cool charcoal with a brass grid in the editor');
  assert.equal(isStockAccentHex(pal.colors['Grp-Manglers'], hue(pal.colors['Editor Grid'])), false);
});

test('generated themes keep no Tau Ceti accent', async () => {
  const script = await readFile(scriptPath, 'utf8');
  for (const description of ['cool charcoal with a copper grid in the editor', 'warm terracotta', 'dark purple']) {
    const palette = buildPalette(description);
    const applied = applyPalette(script, palette);
    const left = survivingStockAccents(script, applied.text, hue(palette.colors['Editor Grid']));
    assert.deepEqual(left, [], `${description}: ${left.join(' ')}`);
    const stuck = unchangedNonNeutrals(script, applied.text);
    assert.deepEqual(stuck, [], `${description} unchanged: ${stuck.join(' ')}`);
    const mapper = palette.colors.ModColour_Mapper.slice(0, 6);
    const [mh, ms] = [hue(mapper), sat(mapper)];
    if (hue(palette.colors['Editor Grid']) < 60 || hue(palette.colors['Editor Grid']) > 300) {
      assert.ok(!(ms > 0.28 && mh > 155 && mh < 205), `${description} mapper ${mapper} is teal`);
    }
  }
});

test('the editor grid is clean lines, not speckle', () => {
  const pal = buildPalette('cool charcoal with a copper grid in the editor');
  const cell = recolorRgb(20, 25, 30, pal.preview, 400, 930);
  const line = recolorRgb(106, 125, 130, pal.preview, 400, 910);
  const lineNear = recolorRgb(100, 118, 124, pal.preview, 410, 910);
  const [, cellSat] = rgbToHsl(...cell);
  assert.ok(cellSat < 0.2, `cell sat ${cellSat}`);
  assert.ok(de2000(line, lineNear) < 6, 'neighboring grid pixels should agree');
  const [lr, lg, lb] = line;
  assert.ok(lr > lb, `grid line should be warm, got ${lr},${lg},${lb}`);
});

test('every theme lifts the grid from its background and matches FX chrome to the panel', () => {
  const charcoal = buildPalette('cool charcoal with a copper grid in the editor');
  const written = charcoal.colors['Grid Console Bg'].slice(0, 6);
  assert.ok(Math.abs(parseInt(written.slice(0, 2), 16) - 0x1c) <= 1, written);
  assert.ok(Math.abs(parseInt(written.slice(2, 4), 16) - 0x1d) <= 1, written);
  assert.ok(Math.abs(parseInt(written.slice(4, 6), 16) - 0x1e) <= 1, written);
  assert.equal(charcoal.colors['Bottom Dark Panel'], '2e3133ff');
  for (const prompt of ['cool charcoal with a copper grid in the editor', 'warm terracotta', 'dark purple']) {
    const pal = buildPalette(prompt);
    assert.equal(pal.colors['Bottom Dark Panel'], pal.colors['Module Panel']);
    assert.equal(pal.colors['Bottom Dark Panel'], pal.colors['Bottom Panel']);
    const back = pal.colors['UI-back'];
    const grid = [0, 2, 4].map((i) => Math.min(255, parseInt(back.slice(i, i + 2), 16) + 9).toString(16).padStart(2, '0')).join('');
    assert.equal(pal.colors['Grid Console Bg'].slice(0, 6), grid);
    assert.equal(pal.preview.fx, pal.colors['Bottom Dark Panel'].slice(0, 6));
  }
});

test('the preview paints chips, rings and the curve morph knob from the zip', () => {
  const pal = buildPalette('warm terracotta');
  const accent = pal.colors['Knob-Mid'].slice(0, 6);
  assert.ok(hueDist(hue(pal.colors.ModColour_LFO), hue(accent)) <= 12);
  assert.ok(hueDist(hue(pal.colors.ModColour_Mapper), hue(accent)) <= 12);
  assert.ok(parseInt(pal.colors['Knob-Highlight'].slice(6), 16) >= 0x90);
  const chip = recolorRgb(0x3a, 0x3f, 0x33, pal.preview, 650, 180);
  assert.ok(de2000(chip, rgba(`${pal.preview.chip}ff`).slice(0, 3)) < 12, `chip ${chip} vs ${pal.preview.chip}`);
  const ring = recolorRgb(75, 181, 239, pal.preview, 250, 220);
  const [, ringSat] = rgbToHsl(...ring);
  assert.ok(ringSat > 0.35, `ring sat ${ringSat}`);
  const face = recolorRgb(0x74, 0xca, 0x92, pal.preview, 300, 1070);
  assert.ok(de2000(face, rgba(pal.colors['Knob-Osc-CM']).slice(0, 3)) < 14, `curve morph ${face}`);
  const dash = recolorRgb(0x4c, 0x83, 0x95, pal.preview, 120, 820);
  assert.ok(de2000(dash, rgba(`${pal.preview.panel}ff`).slice(0, 3)) < 10, `dashed outline ${dash}`);
  const gap = recolorRgb(16, 18, 20, pal.preview, 650, 180);
  const fill = recolorRgb(0x3d, 0x39, 0x4d, pal.preview, 670, 160);
  assert.deepEqual(fill, rgba(`${pal.preview.back}ff`).slice(0, 3));
  assert.ok(gap[0] + gap[1] + gap[2] <= fill[0] + fill[1] + fill[2] + 12, `chip gap ${gap} brighter than the fill ${fill}`);
  const cyanLabel = recolorRgb(140, 210, 230, pal.preview, 120, 820);
  assert.ok(de2000(cyanLabel, rgba(`${pal.preview.panel}ff`).slice(0, 3)) > 12, `cyan label sank into the panel ${cyanLabel}`);
  const lane = recolorRgb(140, 180, 70, pal.preview, 1100, 1104);
  assert.ok(hueDist(hue(lane.map((n) => n.toString(16).padStart(2, '0')).join('')), hue(pal.preview.lfo)) <= 20);
  const msegIcon = recolorRgb(220, 120, 40, pal.preview, 1300, 1104);
  assert.ok(hueDist(hue(msegIcon.map((n) => n.toString(16).padStart(2, '0')).join('')), hue(pal.preview.mseg)) <= 20);
  const inkA = recolorRgb(0xc7, 0xce, 0xce, pal.preview, 652, 162);
  const filterLabel = recolorRgb(0x8b, 0x60, 0x28, pal.preview, 640, 210);
  assert.deepEqual(inkA, [0xba, 0xb8, 0xb8]);
  assert.deepEqual(filterLabel, [0xba, 0xb8, 0xb8]);
  const cable = recolorRgb(0x4a, 0x50, 0x55, pal.preview, 578, 200);
  assert.ok(de2000(cable, rgba(`${accent}ff`).slice(0, 3)) > 25, `cable ${cable}`);
  const gridBg = recolorRgb(0x15, 0x1b, 0x1e, pal.preview, 700, 500);
  assert.deepEqual(gridBg, rgba(`${pal.preview.back}ff`).slice(0, 3));
  const fxBody = recolorRgb(0x25, 0x31, 0x3a, pal.preview, 800, 900);
  const buttonBar = recolorRgb(0x25, 0x31, 0x3b, pal.preview, 200, 1088);
  const lowerPlate = recolorRgb(0x27, 0x33, 0x3c, pal.preview, 400, 900);
  assert.deepEqual(fxBody, rgba(`${pal.preview.fx}ff`).slice(0, 3));
  assert.deepEqual(buttonBar, fxBody);
  assert.notDeepEqual(lowerPlate, fxBody);
  const morphRing = recolorRgb(0, 15, 3, pal.preview, 80, 1010);
  const [, morphSat] = rgbToHsl(...morphRing);
  assert.ok(morphSat < 0.12, `curve morph ring sat ${morphSat}`);
  assert.ok(de2000(morphRing, rgba(`${accent}ff`).slice(0, 3)) > 20, `curve morph ring ${morphRing}`);
  assert.deepEqual(morphRing, rgba(`${pal.preview.morph}ff`).slice(0, 3));
});

test('modulator label rows stay readable in every preview', () => {
  const rows = [
    ['env', 0x58, 0xb0, 0xd2, 900, 1105],
    ['lfo', 0xbe, 0xdd, 0x8e, 1100, 1109],
    ['mseg', 0xc6, 0xb5, 0xa0, 1280, 1109],
  ];
  for (const prompt of ['cool charcoal with a copper grid in the editor', 'warm terracotta', 'dark purple']) {
    const pal = buildPalette(prompt);
    for (const [role, gr, gg, gb, x, y] of rows) {
      const chrome = recolorRgb(0x25, 0x31, 0x3b, pal.preview, x, y);
      const glyph = recolorRgb(gr, gg, gb, pal.preview, x + 6, y);
      assert.notDeepEqual(chrome, glyph, `${prompt} ${role} row is one rectangle`);
      assert.ok(glyph[0] + glyph[1] + glyph[2] > chrome[0] + chrome[1] + chrome[2] + 40, `${prompt} ${role} letter ${glyph} sank into ${chrome}`);
    }
    const bar = recolorRgb(0x22, 0x2e, 0x35, pal.preview, 1090, 70);
    const letter = recolorRgb(0x3e, 0xa7, 0xca, pal.preview, 1040, 70);
    assert.deepEqual(letter, rgba(`${pal.preview.env}ff`).slice(0, 3), `${prompt} env title`);
    assert.notDeepEqual(bar, letter, `${prompt} title bar covered the letters`);
  }
});

test('generated previews stay within a tile of the real Zebra captures', async () => {
  const capturePath = new URL('../../../public/design-zebra-theme/capture.webp', import.meta.url);
  const loaded = await exec('python3', ['-c', `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
w, h = im.size
sys.stdout.buffer.write(w.to_bytes(2, 'little') + h.to_bytes(2, 'little') + im.tobytes())
`, capturePath.pathname], { encoding: 'buffer', maxBuffer: 12_000_000 });
  const cap = loaded.stdout;
  const width = cap.readUInt16LE(0);
  const height = cap.readUInt16LE(2);
  const themes = [
    ['cool charcoal with a copper grid in the editor', 'charcoal.png', 65],
    ['warm terracotta', 'terracotta.png', 65],
    ['dark purple', 'purple.png', 65],
    ['warmer', 'charcoal.png', 80],
  ];
  for (const [prompt, fixture, tileLimit] of themes) {
    const preview = buildPalette(prompt).preview;
    const title = recolorRgb(162, 171, 177, preview, 28, 988);
    const dot = recolorRgb(0, 15, 3, preview, 80, 1010);
    const osc = recolorRgb(0x94, 0xb5, 0xae, preview, 642, 148);
    const combA = recolorRgb(0x91, 0x77, 0x50, preview, 630, 244);
    const combB = recolorRgb(0xa0, 0x8c, 0x6c, preview, 650, 244);
    const filter2 = recolorRgb(0x8b, 0x60, 0x28, preview, 634, 308);
    const fill = recolorRgb(0x3d, 0x39, 0x4d, preview, 670, 170);
    assert.deepEqual(title, rgba(`${preview.morphTitle}ff`).slice(0, 3), `${prompt} morph title`);
    assert.deepEqual(dot, rgba(`${preview.morph}ff`).slice(0, 3), `${prompt} morph dot`);
    assert.notDeepEqual(title, dot, `${prompt} title became a dot`);
    assert.deepEqual(combA, combB, `${prompt} comb label speckled ${combA} ${combB}`);
    assert.deepEqual(filter2, combA, `${prompt} filter 2 ${filter2}`);
    assert.notDeepEqual(osc, [0xba, 0xb8, 0xb8], `${prompt} osc label went grey`);
    assert.deepEqual(fill, rgba(`${preview.back}ff`).slice(0, 3), `${prompt} chip fill`);
    const out = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 3;
        const [r, g, b] = recolorRgb(cap[4 + i], cap[4 + i + 1], cap[4 + i + 2], preview, x, y);
        out[i] = r;
        out[i + 1] = g;
        out[i + 2] = b;
      }
    }
    const dir = await mkdtemp(path.join(tmpdir(), 'zebra-preview-'));
    const rgbPath = path.join(dir, 'preview.rgb');
    await writeFile(rgbPath, out);
    const realPath = new URL(`../../../workers/zebra-theme/samples/${fixture}`, import.meta.url);
    const compared = await exec('python3', ['-c', `
import json, sys
from PIL import Image
import numpy as np
real = np.asarray(Image.open(sys.argv[1]).convert('RGB'))
gen = np.frombuffer(open(sys.argv[2], 'rb').read(), dtype=np.uint8).reshape(1120, 1600, 3)
gen = np.asarray(Image.fromarray(gen).resize(real.shape[1::-1], Image.Resampling.BOX))
scale = real.shape[1] / 1600
def box(x0, y0, x1, y1):
    return [int(round(x0 * scale)), int(round(y0 * scale)), int(round(x1 * scale)), int(round(y1 * scale))]
worst = 0
h, w = real.shape[:2]
for y in range(0, h - 15, 16):
    for x in range(0, w - 15, 16):
        err = float(np.abs(real[y:y+16, x:x+16].astype(int) - gen[y:y+16, x:x+16].astype(int)).mean())
        if err > worst: worst = err
named = {
    'morphTitle': box(20, 984, 120, 1000),
    'osc': box(618, 144, 688, 154),
    'comb': box(618, 240, 688, 250),
    'filter2': box(618, 304, 688, 314),
    'chipFill': box(664, 168, 708, 186),
}
regions = {}
for name, (x0, y0, x1, y1) in named.items():
    regions[name] = float(np.abs(real[y0:y1, x0:x1].astype(int) - gen[y0:y1, x0:x1].astype(int)).mean())
print(json.dumps({'tile': worst, 'regions': regions}))
`, realPath.pathname, rgbPath], { encoding: 'utf8', maxBuffer: 1_000_000 });
    await rm(dir, { recursive: true, force: true });
    const report = JSON.parse(compared.stdout);
    assert.ok(report.tile < tileLimit, `${prompt} worst tile ${report.tile.toFixed(1)}`);
    assert.ok(report.regions.chipFill < 12, `${prompt} chip fill ${report.regions.chipFill.toFixed(1)}`);
    for (const name of ['morphTitle', 'osc', 'comb', 'filter2']) {
      assert.ok(report.regions[name] < 40, `${prompt} ${name} ${report.regions[name].toFixed(1)}`);
    }
  }
});

test('slot pack opens whether or not the server already ungzipped it', async () => {
  const gz = await readFile(new URL('../../../public/design-zebra-theme/slotmask/slots.bin.gz', import.meta.url));
  const fromGzip = await openSlotPack(gz);
  const inflated = gunzipSync(gz);
  assert.equal(inflated[0], 0x34);
  const fromRaw = await openSlotPack(inflated);
  assert.equal(fromGzip.width, 1300);
  assert.equal(fromGzip.height, 910);
  assert.equal(fromGzip.slots.length, 52);
  assert.equal(fromRaw.slots.length, fromGzip.slots.length);
  assert.equal(fromRaw.slots[0].key, fromGzip.slots[0].key);
  assert.equal(fromRaw.slots[0].alpha.length, fromGzip.slots[0].alpha.length);
  assert.equal(fromRaw.slots[0].alpha[0], fromGzip.slots[0].alpha[0]);
  assert.equal(fromRaw.slots.at(-1).key, fromGzip.slots.at(-1).key);
});

test('slot composite matches the real Zebra captures', async () => {
  const gz = await readFile(new URL('../../../public/design-zebra-theme/slotmask/slots.bin.gz', import.meta.url));
  const decoded = await openSlotPack(gz);
  const baselineRaw = await exec('python3', ['-c', `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
sys.stdout.buffer.write(im.size[0].to_bytes(2, 'little') + im.size[1].to_bytes(2, 'little') + im.tobytes())
`, new URL('../../../public/design-zebra-theme/slotmask/baseline.png', import.meta.url).pathname], { encoding: 'buffer', maxBuffer: 8_000_000 });
  const baseline = baselineRaw.stdout.subarray(4);
  const charcoal = buildPalette('cool charcoal with a copper grid in the editor');
  const themes = [
    ['warm terracotta', 'terracotta.png', null],
    ['dark purple', 'purple.png', null],
    ['warmer', 'warmer.png', charcoal.intent],
  ];
  for (const [prompt, fixture, previous] of themes) {
    const palette = buildPalette(prompt, previous ? { previous } : {});
    const rendered = renderSlotPreview(baseline, decoded.width, decoded.height, decoded.slots, palette.colors);
    const dir = await mkdtemp(path.join(tmpdir(), 'zebra-slot-'));
    const rgbPath = path.join(dir, 'preview.rgb');
    await writeFile(rgbPath, rendered.bytes);
    const realPath = new URL(`../../../workers/zebra-theme/slotmask/real/${fixture}`, import.meta.url);
    const compared = await exec('python3', ['-c', `
import json, sys
from PIL import Image
import numpy as np
real = np.asarray(Image.open(sys.argv[1]).convert('RGB'))
gen = np.frombuffer(open(sys.argv[2],'rb').read(), dtype=np.uint8).reshape(real.shape)
def worst(x0,y0,x1,y1):
    best = 0
    for y in range(y0, y1-15, 16):
        for x in range(x0, x1-15, 16):
            if not (x+16 < 1120 or x > 1160 or y+16 < 29 or y > 36):
                continue
            err = float(np.abs(real[y:y+16,x:x+16].astype(int) - gen[y:y+16,x:x+16].astype(int)).mean())
            if err > best: best = err
    return best
areas = {
  'window': (0, 0, 1300, 910),
  'knobs': (40, 50, 470, 760),
  'morph': (10, 740, 180, 890),
  'chips': (480, 60, 830, 430),
  'bottom': (0, 840, 1300, 910),
}
print(json.dumps({name: worst(*box) for name, box in areas.items()}))
`, realPath.pathname, rgbPath], { encoding: 'utf8', maxBuffer: 1_000_000 });
    await rm(dir, { recursive: true, force: true });
    const report = JSON.parse(compared.stdout);
    for (const [name, err] of Object.entries(report)) {
      assert.ok(err < 6, `${prompt} ${name} worst tile ${err.toFixed(2)}`);
    }
  }
});

test('modulator sources sit off the stock hues', () => {
  const names = ['ModColour_Envelope', 'ModColour_LFO', 'ModColour_MSEG', 'ModColour_Mapper', 'ModColour_ModMath'];
  for (const description of ['cool charcoal with a copper grid in the editor', 'warm terracotta', 'dark purple']) {
    const pal = buildPalette(description);
    const accent = hue(pal.colors['Knob-Mid']);
    for (const name of names) {
      const hex = pal.colors[name].slice(0, 6);
      assert.equal(isStockSourceHex(hex, accent), false, `${description} ${name} ${hex}`);
      assert.ok(hueDist(hue(hex), accent) <= 12, `${description} ${name} ${hex} is ${hueDist(hue(hex), accent).toFixed(1)}° from the accent`);
    }
  }
});

function zipTexts(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = [];
  let offset = 0;
  while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const method = view.getUint16(offset + 8, true);
    const comp = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extra = view.getUint16(offset + 28, true);
    const start = offset + 30 + nameLen + extra;
    const name = new TextDecoder().decode(bytes.subarray(offset + 30, offset + 30 + nameLen));
    const stored = bytes.subarray(start, start + comp);
    const raw = method === 8 ? inflateRawSync(stored) : stored;
    out.push({ name, text: new TextDecoder().decode(raw) });
    offset = start + comp;
  }
  return out;
}

test('generated images do not keep stock chip or accent colors', async () => {
  const palette = buildPalette('warm terracotta');
  const script = await readFile(scriptPath, 'utf8');
  const files = [{ path: 'Scripts/Zebra3.txt', data: new TextEncoder().encode(script) }];
  const imageRoot = new URL('../../../workers/zebra-theme/base/Images/', import.meta.url);
  async function walk(dir, prefix) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) await walk(new URL(`${entry.name}/`, dir), `${prefix}${entry.name}/`);
      else if (entry.name.endsWith('.svg')) {
        files.push({
          path: `Images/${prefix}${entry.name}`,
          data: new Uint8Array(await readFile(new URL(entry.name, dir))),
        });
      }
    }
  }
  await walk(imageRoot, '');
  const built = await buildThemeZip(files, palette);
  const entries = zipTexts(built.zip);
  const chip = entries.find((entry) => entry.name.endsWith('/Images/Modulators/grd-modu-g1-on.svg'));
  assert.ok(chip, 'chip plate is in the zip');
  assert.match(chip.text, new RegExp(palette.colors['Module Panel'].slice(0, 6), 'i'));
  assert.match(built.zip ? script : '', /grd-modu-g1-on.svg' path='13'/);
  const bound = entries.find((entry) => entry.name.endsWith('/Scripts/Zebra3.txt'));
  assert.match(bound.text, /grd-modu-g1-on.svg' path='10'/);
  assert.match(bound.text, /graphic='grd-modu-g1-on.svg' name='colour' id='1' value='Module Panel'/);
  assert.match(bound.text, /grd-modu-onsel\.svg' path='13'/);
  assert.match(bound.text, /graphic='grd-modu-onsel\.svg' name='colour' id='1' value='Module-Max White'/);
  assert.match(bound.text, /graphic='grd-modu-empty\.svg' name='colour' id='1' value='Black-25'/);
  assert.match(bound.text, /grd-modu-off\.svg' path='10'/);
  assert.match(bound.text, /graphic='grd-modu-off\.svg' name='colour' id='1' value='Module Panel BG'/);
  assert.match(bound.text, /graphic='grdfx-modu-empty\.svg' name='colour' id='1' value='Black-25'/);
  const off = entries.find((entry) => entry.name.endsWith('/Images/Modulators/grd-modu-off.svg'));
  const empty = entries.find((entry) => entry.name.endsWith('/Images/Modulators/grdfx-modu-empty.svg'));
  const fillOf = (entry) => entry.text.match(/fill:#([0-9a-f]{6})/i)[1];
  const onFill = fillOf(chip);
  const offFill = fillOf(off);
  const emptyFill = fillOf(empty);
  assert.notEqual(onFill, offFill);
  assert.notEqual(onFill, emptyFill);
  assert.notEqual(offFill, emptyFill);
  assert.equal(entries.some((entry) => entry.name.endsWith('/grd-modu-onsel.svg')), false);
  assert.match(bound.text, /graphic='grd-console-bg.svg' name='colour' id='3' value='Grid Console Bg'/);
  assert.match(bound.text, /graphic='TFXout-bg.svg' name='colour' id='3' value='Bottom Dark Panel'/);
  const grid = palette.colors['Grid Console Bg'];
  assert.equal(palette.colors['Bottom Dark Panel'], palette.colors['Module Panel']);
  assert.match(bound.text, new RegExp(`COLOUR name='Grid Console Bg' rgba='${grid}'`));
  assert.match(bound.text, new RegExp(`COL_ELEMENT name='Colour 212' parent='Grid Console Bg' rgba='${grid}'`));
  assert.match(bound.text, new RegExp(`COL_ELEMENT name='Colour 213' parent='Grid Console Bg' rgba='${grid}'`));
  assert.match(empty.text, /fill-opacity:0\.25/);
  const banned = ['3a3f33', '333f3e', '3c3a4c', '383c30', '9bd538', '81c494', '33ffd8', '91cc39', '33c1ff', '2eb0e8', 'de680e', 'e59a4f', '5eb8d0', '2ab0e9'];
  for (const entry of entries) {
    if (!entry.name.endsWith('.svg')) continue;
    const body = entry.text.toLowerCase();
    for (const hex of banned) assert.equal(body.includes(hex), false, `${entry.name} still has #${hex}`);
  }
});

test('preview classes stock accents so they can be repainted', () => {
  assert.equal(classifyPixel(0x74, 0xca, 0x92), 'osc');
  assert.equal(classifyPixel(0x4c, 0x83, 0x95), 'grid');
  assert.equal(classifyPixel(0x20, 0xad, 0xef), 'env');
  assert.equal(classifyPixel(0xdc, 0x5a, 0x00), 'filter');
  assert.equal(classifyPixel(39, 51, 60), 'panel');
});
