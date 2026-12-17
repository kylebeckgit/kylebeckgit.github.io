// Round 4: the Tune +48 fallback note, the key-down message order, and
// designer tap targets.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { defaultControls, previewPartials, sanitizeControls, zebraExport } from './engine.js';
import { cutoffNote, exportMovesRow, leftOutNote, partialsLeftOut } from './export-file.js';
import { shapePartials } from './shape.js';
import { designerLeftOut } from './ui.js';

const PAGE = readFileSync(new URL('../../pages/tools/modal-resonator-suite/index.astro', import.meta.url), 'utf8');
const UI = readFileSync(new URL('./ui.js', import.meta.url), 'utf8');

test('String at Tune +48: the note says the file keeps one row moved down to 6 kHz', () => {
  const base = previewPartials(sanitizeControls({ ...defaultControls(), preset: 'string' }));
  const options = { fundamental: 440, sampleRate: 48000 };
  const tuned = shapePartials(base, { absorb: 0, disperse: 0, decay: 0, decayKf: 0, normalize: 0, tune: 48, density: base.length });
  const exported = zebraExport(tuned, options);
  assert.equal(exported.partials.length, 1);
  assert.equal(exported.partials[0].ratio.toFixed(4), '13.6364');
  assert.equal(exportMovesRow(tuned, options), true);
  const left = designerLeftOut(tuned, options);
  assert.equal(left.note, `Nothing here is under 6 kHz, so the file keeps only the lowest partial, moved down to 6 kHz. ${left.count} partials above 6 kHz that are louder than -90 dB are left out, so this will sound darker than the real object.`);
  // One step lower, a row is really under 6 kHz, so there is no move and no lead.
  const lower = shapePartials(base, { absorb: 0, disperse: 0, decay: 0, decayKf: 0, normalize: 0, tune: 44, density: base.length });
  assert.equal(designerLeftOut(lower, options).moved, false);
});

test('a short under-6 kHz row stays at its own ratio and the note does not say it was moved', () => {
  const partials = [
    { ratio: 2, gainDb: 0, decay: 0.004 },
    { ratio: 20, gainDb: -6, decay: 1 },
    { ratio: 30, gainDb: -12, decay: 1 },
  ];
  const options = { fundamental: 440, sampleRate: 48000 };
  const exported = zebraExport(partials, options);
  assert.equal(exported.partials.length, 1);
  assert.equal(exported.partials[0].ratio, 2);
  assert.equal(exported.csv.split('\n')[1].startsWith('2.0000;'), true);
  const moved = exportMovesRow(partials, options);
  assert.equal(moved, false);
  const note = leftOutNote(partialsLeftOut(partials, options), { moved });
  assert.equal(cutoffNote(partials, options), note);
  assert.equal(note.includes('moved down to 6 kHz'), false);
  assert.match(note, /2 partials above 6 kHz that are louder than -90 dB are left out/);
});

test('a key down sends no configure before its fresh down', () => {
  const handler = UI.slice(UI.indexOf("keys.addEventListener('pointerdown'"), UI.indexOf('const release = () =>'));
  assert.ok(handler.includes('strike(state, true)'));
  assert.equal(handler.includes('pushModes()'), false);
});

test('designer seed Randomize and text fields are at least 44 px (2.75rem)', () => {
  assert.match(PAGE, /\.seed-row \.btn \{ min-height: 2\.75rem; \}/);
  assert.match(PAGE, /\.refine input, \.save input, \.seed-row input, \.analyze-grid input \{ min-height: 2\.75rem; \}/);
});
