// Round 3 must not change any exported file. These digests were written
// from the round 2 code (merge 89f48c0) before any round 3 edit. Each case
// records the CSV sha256, the filename, the Decay knob, and the hint, for
// the generator (prompts, starters, objects, rolls) and the designer
// (Tune and other shape moves). Regenerate only on purpose:
//   GOLDEN_WRITE=1 node --test src/tools/modal-preview/export-golden.test.js
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { zebraExport } from './engine.js';
import { exportFromSound } from './export-file.js';
import { createGeneratorSession, rollGenerator, snapshotVariation } from './generator.js';
import { OBJECTS } from './objects.js';
import { variationFromLoaded } from './objects-chips.js';
import { loadObject } from './objects-randomize.js';
import { describePrompt, STARTERS } from './recipes.js';
import { shapePartials } from './shape.js';

const GOLDEN = new URL('./export-golden.json', import.meta.url);
const DATE = new Date('2026-12-03T12:00:00-07:00');
const PROMPTS = [
  'church bell', 'singing bowl', 'wine glass', 'gong', 'wooden marimba bar', 'cymbal',
  'saw blade', 'glass bowl struck softly, slightly detuned, long shimmer', 'metal plate',
  'tiny glass bead', 'huge bronze bell, very long', 'wood block', 'kalimba', 'slinky',
  'brake drum', 'qwzx blorp', 'a dark rusty plate', 'short bright cowbell',
];

function digest(exported) {
  return {
    csv: createHash('sha256').update(exported.csv).digest('hex'),
    filename: exported.filename,
    knob: exported.knob,
    hint: exported.hint,
  };
}

function snapCase(snap) {
  return digest(exportFromSound(snap, { date: DATE }));
}

function designerCase(partials, options, description) {
  return digest(zebraExport(partials, { ...options, sampleRate: 48000, description, date: DATE }));
}

export function goldenCases() {
  const out = {};
  for (const prompt of PROMPTS) {
    describePrompt(prompt, null).forEach((variation, index) => {
      out[`prompt:${prompt}:${index}`] = snapCase(snapshotVariation(variation));
    });
  }
  for (const starter of STARTERS) out[`starter:${starter.name}`] = snapCase(snapshotVariation(starter));
  for (const object of OBJECTS) {
    const variation = variationFromLoaded(object, loadObject(object));
    if (variation) out[`object:${object.id}`] = snapCase(snapshotVariation(variation));
  }
  for (const seed of [1, 2, 3, 7, 11]) {
    for (const wildness of [0.3, 0.95]) {
      const session = createGeneratorSession();
      const rolled = rollGenerator(session, { wildness, seed });
      out[`roll:${seed}:${wildness}`] = snapCase(snapshotVariation(rolled.turn.variations[rolled.turn.selected || 0]));
    }
  }
  // Designer: the export list is the shaped profile (see exportList in ui.js).
  const bell = snapshotVariation(describePrompt('church bell', null)[0]);
  const saw = OBJECTS.find((object) => object.id === 'saw-blade');
  const sawSnap = snapshotVariation(variationFromLoaded(saw, loadObject(saw)));
  for (const [label, snap] of [['bell', bell], ['saw', sawSnap]]) {
    for (const tune of [-24, 0, 12, 24, 48]) {
      const shaped = shapePartials(snap.partials, { absorb: 0, disperse: 0, decay: 0, decayKf: 0, normalize: 0, tune, density: snap.partials.length });
      out[`designer:${label}:tune${tune}`] = designerCase(shaped, { fundamental: snap.fundamental, referenceHz: snap.referenceHz || undefined }, `designer ${label}`);
    }
  }
  // Raw lists: rows above 6 kHz, long decays, silent rows, more than 64 rows.
  const raw = {
    high: [{ ratio: 1, gainDb: 0, decay: 3 }, { ratio: 9, gainDb: -6, decay: 2 }, { ratio: 20, gainDb: -3, decay: 1 }],
    long: [{ ratio: 1, gainDb: 0, decay: 80 }, { ratio: 2.7, gainDb: -12, decay: 40 }],
    short: [{ ratio: 1, gainDb: 0, decay: 0.09 }, { ratio: 3.1, gainDb: -8, decay: 0.005 }],
    many: Array.from({ length: 80 }, (_, i) => ({ ratio: 1 + i * 0.13, gainDb: -((i * 7) % 40), decay: 0.2 + (i % 9) * 0.4 })),
    allHigh: [{ ratio: 30, gainDb: 0, decay: 1 }],
  };
  for (const [name, list] of Object.entries(raw)) out[`raw:${name}`] = designerCase(list, {}, `raw ${name}`);
  return out;
}

test('exports are byte-identical to round 2 for the same inputs', () => {
  const cases = goldenCases();
  if (process.env.GOLDEN_WRITE === '1') {
    writeFileSync(GOLDEN, JSON.stringify(cases, null, 1) + '\n');
    return;
  }
  const golden = JSON.parse(readFileSync(GOLDEN, 'utf8'));
  assert.deepEqual(Object.keys(cases).sort(), Object.keys(golden).sort(), 'same case list');
  for (const [key, value] of Object.entries(golden)) assert.deepEqual(cases[key], value, key);
  assert.ok(Object.keys(golden).length > 100, 'covers many sounds');
});
