import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { knobArc } from './plugin-shell.js';

const PAGE = readFileSync(new URL('../../pages/tools/modal-resonator-suite/index.astro', import.meta.url), 'utf8');
const UI = readFileSync(new URL('./plugin-ui.js', import.meta.url), 'utf8');

test('knob arc: a two-way knob at 0 draws nothing and fills outward from the middle', () => {
  const r = { min: -100, max: 100 };
  assert.equal(knobArc(0, r).len, 0);
  assert.equal(knobArc(100, r).start, 37.5);
  assert.equal(knobArc(100, r).len, 37.5);
  assert.equal(knobArc(-100, r).start, 0);
  assert.equal(knobArc(-100, r).len, 37.5);
  const quarter = knobArc(-50, r);
  assert.equal(quarter.start, 18.75);
  assert.equal(quarter.len, 18.75);
});

test('knob arc: a one-way knob rests at its minimum and fills to the value', () => {
  assert.equal(knobArc(0, { min: 0, max: 1 }).len, 0);
  assert.equal(knobArc(1, { min: 0, max: 1 }).len, 75);
  assert.equal(knobArc(0.5, { min: 0, max: 1 }).len, 37.5);
  assert.equal(knobArc(0.5, { min: 0, max: 1 }).start, 0);
  assert.equal(knobArc(0.02, { min: 0.02, max: 0.98 }).len, 0);
});

test('knob arc: a bad range draws nothing', () => {
  assert.equal(knobArc(5, { min: 0, max: 0 }).len, 0);
});

test('dial paint hides the arc at rest and the track is neutral gray', () => {
  assert.match(UI, /visibility = span\.len > 0\.05 \? 'visible' : 'hidden'/);
  assert.match(PAGE, /\.dial \.dial-track \{ stroke: var\(--dial-track\)/);
  assert.match(PAGE, /--dial-track: color-mix\(in srgb, var\(--fg\) 16%, var\(--card\)\)/);
  assert.match(PAGE, /\.dial \.dial-arc \{ stroke: var\(--accent\)/);
});

test('lock buttons are small icon buttons with the same label and pressed state', () => {
  const locks = [...PAGE.matchAll(/<button type="button" class="lock"[^>]*>[\s\S]*?<\/button>/g)].map((m) => m[0]);
  assert.equal(locks.length, 9);
  for (const html of locks) {
    assert.match(html, /data-lock="\w+"/);
    assert.match(html, /aria-pressed="(true|false)"/);
    assert.match(html, /aria-label="Lock [^"]+"/);
    assert.match(html, /<svg class="lock-icon"[^>]*aria-hidden="true"/);
    assert.equal(/>\s*Lock\s*</.test(html), false, 'no text label inside the button');
  }
  assert.equal(locks.filter((h) => h.includes('aria-pressed="true"')).length, 1, 'only Tune starts locked');
  assert.match(PAGE, /\.lock\[aria-pressed="true"\]:hover \{ color: var\(--accent-ink\)/);
  assert.match(PAGE, /pointer: coarse\) \{ #modal-app\.plugin \.knob\.has-dial > \.lock::after \{[^}]*top: 0;/);
  assert.equal(PAGE.includes('inset: -.7rem'), false, 'the coarse lock target must not cover the dial');
});

test('only Export is solid in the designer panel, and the preset bar is light', () => {
  const designer = PAGE.slice(PAGE.indexOf('id="tool-designer"'), PAGE.indexOf('id="tool-generator"'));
  const solids = [...designer.matchAll(/<button[^>]*class="btn solid"[^>]*>([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual(solids, ['Randomize', 'Export profile'], 'the roll Randomize is hidden in the plugin panel by CSS');
  assert.match(PAGE, /\[data-roll\], #modal-app\.plugin \[data-gen-roll\] \{ display: none; \}/);
  assert.match(PAGE, /\.plug-bar button\.btn\.solid \{ background: var\(--bg\)/);
  assert.equal(PAGE.includes('--lcd-bg'), false, 'the dark preset display is gone');
});

test('the decay hint is quiet gray text in the designer', () => {
  assert.match(PAGE, /#modal-app\.plugin :is\(\.save, \.gen-bar\) \.decay-badge \{[^}]*border: 0;[^}]*color: var\(--muted\)/);
});

test('no banned fonts or monospace were added to the panel', () => {
  const css = PAGE.slice(PAGE.indexOf('/* Plugin panel.'));
  assert.equal(/Inter|Geist|Space Grotesk|Poppins|DM Sans|Manrope|Plus Jakarta|JetBrains|system-ui|monospace|ui-monospace/.test(css), false);
});

test('the generator has one solid action, Export profile, and Describe and Open in designer are plain', () => {
  assert.match(PAGE, /#tool-generator :is\(\[data-ask-btn\], \[data-open-designer\]\) \{ background: var\(--bg\)/);
  assert.match(PAGE, /#tool-generator \[data-gen-export\] \{ background: var\(--accent\)/);
  const gen = PAGE.slice(PAGE.indexOf('id="tool-generator"'));
  assert.match(gen, /<button type="button" class="btn" data-gen-export/);
  assert.match(gen, /data-gen-decay-badge/);
});

