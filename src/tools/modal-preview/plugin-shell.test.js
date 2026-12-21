import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHistory, createAB, switchAB, copyAB, morphSnapshots, stepIndex, presetList, readPresets, savePreset, dragRaw, snapToStep, knobFraction, renamePreset, deletePreset, keyVelocity, touchIntent, PRESET_KEY } from './plugin-shell.js';

const PAGE = readFileSync(new URL('../../pages/tools/modal-resonator-suite/index.astro', import.meta.url), 'utf8');

function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), data };
}

test('undo and redo walk the history and a new change drops redo', () => {
  const h = createHistory({ n: 0 });
  assert.equal(h.canUndo(), false);
  assert.equal(h.commit({ n: 1 }), true);
  assert.equal(h.commit({ n: 1 }), false, 'the same state is not a change');
  h.commit({ n: 2 });
  assert.deepEqual(h.undo(), { n: 1 });
  assert.deepEqual(h.undo(), { n: 0 });
  assert.equal(h.undo(), null);
  assert.deepEqual(h.redo(), { n: 1 });
  assert.equal(h.canRedo(), true);
  h.commit({ n: 5 });
  assert.equal(h.canRedo(), false);
  assert.deepEqual(h.present, { n: 5 });
  h.settle({ n: 6 });
  assert.deepEqual(h.undo(), { n: 1 }, 'settle replaces the present without an entry');
});

test('settle drops a past or redo copy of the state just loaded', () => {
  const h = createHistory({ n: 0 });
  h.commit({ n: 1 });
  h.commit({ n: 2 });
  h.settle({ n: 1 });
  assert.deepEqual(h.present, { n: 1 });
  assert.deepEqual(h.undo(), { n: 0 }, 'undo skips the copy of the loaded state');
  assert.equal(h.undo(), null);
  const redo = createHistory({ n: 0 });
  redo.commit({ n: 1 });
  redo.undo();
  redo.settle({ n: 1 });
  assert.equal(redo.canRedo(), false, 'redo is not a copy of the loaded state');
  assert.deepEqual(redo.present, { n: 1 });
});

test('history keeps at most the limit', () => {
  const h = createHistory(0, 3);
  for (let i = 1; i <= 10; i++) h.commit(i);
  let count = 0;
  while (h.undo() != null) count += 1;
  assert.equal(count, 3);
  assert.equal(h.present, 7);
});

test('A/B starts B as a copy of A and keeps each side', () => {
  let ab = createAB();
  let r = switchAB(ab, 'sound A', 'b');
  assert.equal(r.load, 'sound A');
  assert.equal(r.ab.active, 'b');
  ab = r.ab;
  r = switchAB(ab, 'sound B edited', 'a');
  assert.equal(r.load, 'sound A');
  assert.equal(r.ab.b, 'sound B edited');
  r = switchAB(r.ab, 'sound A2');
  assert.equal(r.load, 'sound B edited');
  assert.equal(r.ab.a, 'sound A2');
  const same = switchAB(r.ab, 'x', 'b');
  assert.equal(same.load, null, 'choosing the side you are on loads nothing');
  const copied = copyAB(same.ab, 'y');
  assert.equal(copied.a, 'y');
  assert.equal(copied.b, 'y');
});

test('preset stepping wraps and starts from either end', () => {
  assert.equal(stepIndex(-1, 1, 6), 0);
  assert.equal(stepIndex(-1, -1, 6), 5);
  assert.equal(stepIndex(5, 1, 6), 0);
  assert.equal(stepIndex(0, -1, 6), 5);
  assert.equal(stepIndex(2, 1, 6), 3);
  assert.equal(stepIndex(0, 1, 0), -1);
});

test('saved presets go after the factory starters, per tool, and replace by name', () => {
  const storage = memoryStorage();
  assert.deepEqual(readPresets(storage), []);
  savePreset(storage, { tool: 'generator', name: ' Bright bell ', state: { steps: [['s', 1]] }, now: 1 });
  savePreset(storage, { tool: 'designer', name: 'Plate', state: { k: 1 }, now: 2 });
  savePreset(storage, { tool: 'generator', name: 'Bright bell', state: { steps: [['s', 2]] }, now: 3 });
  const list = presetList(['A', 'B'], readPresets(storage), 'generator');
  assert.deepEqual(list.map((p) => p.name), ['A', 'B', 'Bright bell']);
  assert.deepEqual(list[2].state, { steps: [['s', 2]] });
  storage.setItem(PRESET_KEY, 'not json');
  assert.deepEqual(readPresets(storage), []);
});

test('knob drag: full range per 150 px, shift is ten times finer, clamped', () => {
  const r = { min: -100, max: 100, step: 1 };
  assert.equal(dragRaw(0, 75, r), 100);
  assert.equal(dragRaw(0, 75, r, true), 10);
  assert.equal(dragRaw(90, 75, r), 100);
  assert.equal(dragRaw(0, -1000, r), -100);
  assert.equal(snapToStep(10.4, r), 10);
  assert.equal(snapToStep(0.333, { min: 0, max: 1, step: 0.01 }), 0.33);
  assert.equal(snapToStep(0.2, { min: 0.02, max: 0.98, step: 0.01 }), 0.2);
  assert.equal(knobFraction(0, r), 0.5);
  assert.equal(knobFraction(500, r), 1);
});

test('rename keeps the state, refuses an empty or taken name, and delete removes only that preset', () => {
  const storage = memoryStorage();
  savePreset(storage, { tool: 'generator', name: 'One', state: { a: 1 }, now: 1 });
  savePreset(storage, { tool: 'generator', name: 'Two', state: { a: 2 }, now: 2 });
  savePreset(storage, { tool: 'designer', name: 'One', state: { a: 3 }, now: 3 });
  assert.deepEqual(renamePreset(storage, { tool: 'generator', from: 'One', to: '  Bright  ' }), { ok: true, name: 'Bright' });
  assert.deepEqual(renamePreset(storage, { tool: 'generator', from: 'Bright', to: 'Two' }), { ok: false, reason: 'taken' });
  assert.deepEqual(renamePreset(storage, { tool: 'generator', from: 'Bright', to: '   ' }), { ok: false, reason: 'empty' });
  assert.deepEqual(renamePreset(storage, { tool: 'generator', from: 'Nope', to: 'X' }), { ok: false, reason: 'missing' });
  assert.deepEqual(renamePreset(storage, { tool: 'designer', from: 'One', to: 'Two' }), { ok: true, name: 'Two' }, 'names are per tool');
  const gen = presetList([], readPresets(storage), 'generator');
  assert.deepEqual(gen.map((p) => [p.name, p.state.a]), [['Bright', 1], ['Two', 2]]);
  assert.equal(deletePreset(storage, { tool: 'generator', name: 'Bright' }), true);
  assert.equal(deletePreset(storage, { tool: 'generator', name: 'Bright' }), false);
  assert.deepEqual(presetList([], readPresets(storage), 'generator').map((p) => p.name), ['Two']);
  assert.equal(readPresets(storage).length, 2, 'the designer preset is untouched');
});

test('the page keeps one plugin panel with the preset bar, A/B and the key strip', () => {
  for (const needle of ['data-plug-prev', 'data-plug-next', 'data-plug-name', 'data-plug-save', 'data-plug-copy', 'data-plug-undo', 'data-plug-redo', 'data-plug-ab="a"', 'data-plug-ab="b"', 'data-plug-random', 'data-plug-keys', 'data-plug-rename', 'data-plug-delete', 'data-plug-name-edit']) {
    assert.ok(PAGE.includes(needle), needle);
  }
  assert.doesNotMatch(PAGE, /text-transform:\s*uppercase/);
  assert.doesNotMatch(PAGE, /Inter|Geist|Space Grotesk|Poppins|DM Sans|Manrope|Plus Jakarta|JetBrains Mono|system-ui/);
});

test('key velocity rises toward the bottom of the key and is clamped', () => {
  assert.equal(keyVelocity(0), 0.25);
  assert.equal(keyVelocity(1), 0.8);
  assert.ok(keyVelocity(0.5) > 0.25 && keyVelocity(0.5) < 0.8);
  assert.equal(keyVelocity(-3), 0.25);
  assert.equal(keyVelocity(9), 0.8);
  assert.equal(keyVelocity(NaN), 0.8);
});

test('a touch that travels past the slop is a pan, a still one is a press', () => {
  assert.equal(touchIntent(0, 0), 'press');
  assert.equal(touchIntent(3, 4), 'press');
  assert.equal(touchIntent(9, 0), 'pan');
  assert.equal(touchIntent(0, -20), 'pan');
});

test('the panel is sized to the viewport; help, duplicates and the old pitch buttons are tucked away', () => {
  assert.match(PAGE, /\.plug-body \{ height: clamp\([^;]*100dvh/);
  assert.match(PAGE, /\.plug-body:has\(> #tool-designer:not\(\[hidden\]\)\) \{[^}]*display: flex;[^}]*flex-direction: column;/);
  assert.match(PAGE, /#tool-designer:not\(\[hidden\]\) \{[^}]*min-height: 0;/);
  assert.match(PAGE, /\.plugin:not\(\.show-help\) :is\(/);
  assert.ok(PAGE.includes('data-plug-help'), 'Help toggle');
  assert.match(PAGE, /\.plug-keys \{\s*position: sticky;/, 'the key strip stays reachable in short windows');
  assert.match(PAGE, /#tool-designer \[data-keys\],\s*#modal-app\.plugin #tool-designer \[data-undo\]|#tool-designer \[data-keys\]/);
  assert.ok(PAGE.includes('<h1>Modal Resonator Suite</h1>'), 'the title words are the ones Kyle chose');
  assert.ok(PAGE.includes('A set of tools to build modal profiles for Zebra 3.'), 'the intro words are the ones Kyle chose');
  assert.doesNotMatch(PAGE, /#modal-app\.plugin\s*\{[^}]*width:\s*min\(1200px/, 'the panel does not break out wider than the site column');
  assert.doesNotMatch(PAGE, /#modal-app\.plugin\s*\{[^}]*margin-left:\s*-/, 'the panel is not pulled outside the column');
});

test('morphSnapshots blends partial ratios/decays geometrically, gains linearly, and interpolates knobs', () => {
  const snapA = {
    profile: { name: 'Bell', partials: [{ ratio: 1, gainDb: 0, decay: 1 }, { ratio: 2, gainDb: -6, decay: 0.5 }] },
    knobs: { tune: '0', absorb: '-20', position: '0.20', density: '16', exciter: 'mallet' },
  };
  const snapB = {
    profile: { name: 'Glass', partials: [{ ratio: 1, gainDb: 0, decay: 4 }, { ratio: 4, gainDb: -12, decay: 2 }, { ratio: 6, gainDb: -10, decay: 1 }] },
    knobs: { tune: '12', absorb: '20', position: '0.80', density: '64', exciter: 'bow' },
  };
  assert.equal(morphSnapshots(snapA, snapB, 0), snapA);
  assert.equal(morphSnapshots(snapA, snapB, 1), snapB);
  const mid = morphSnapshots(snapA, snapB, 0.5);
  assert.equal(mid.profile.name, 'Bell × Glass');
  assert.equal(mid.profile.partials.length, 3);
  // Geometric mean of 2 and 4 is sqrt(8) ~= 2.82843; decay 1 and 4 -> 2
  assert.ok(Math.abs(mid.profile.partials[0].decay - 2) < 0.01);
  assert.ok(Math.abs(mid.profile.partials[1].ratio - Math.SQRT2 * 2) < 0.01);
  assert.equal(mid.profile.partials[1].gainDb, -9);
  // Extra 3rd partial fades in from -90 dB to -10 dB -> -50 dB at midpoint
  assert.equal(mid.profile.partials[2].gainDb, -50);
  assert.equal(mid.knobs.tune, '6');
  assert.equal(mid.knobs.absorb, '0');
  assert.equal(mid.knobs.position, '0.50');
  assert.equal(mid.knobs.density, '32');
  assert.equal(mid.knobs.exciter, 'bow');
});

test('modal suite includes the From recording tab and A/B morph control', () => {
  assert.ok(PAGE.includes('data-tool-tab="recording"'));
  assert.ok(PAGE.includes('id="tool-recording"'));
  assert.ok(PAGE.includes('data-rec-mic-start'));
  assert.ok(PAGE.includes('data-rec-hear-original'));
  assert.ok(PAGE.includes('data-rec-hear-modal'));
  assert.ok(PAGE.includes('data-plug-ab-morph'));
});
