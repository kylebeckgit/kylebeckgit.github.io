// Round 3: the metallic label, the live 6 kHz note, the designer key peaks,
// starters first, and tap targets.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { audiblePartials, zebraExport } from './engine.js';
import { darkerLabel, darkerObject, exportFromSound, leftOutNote, partialsLeftOut } from './export-file.js';
import { leftOutForSnap, leftOutText, snapshotVariation } from './generator.js';
import { LIVE_PEAK_DRIVE, gainToDb, liveDrive } from './hear-level.js';
import { liveVoiceStats } from './hear-live.js';
import { renderKeys } from './hear-render.js';
import { OBJECTS } from './objects.js';
import { variationFromLoaded } from './objects-chips.js';
import { loadObject } from './objects-randomize.js';
import { describePrompt, STARTERS } from './recipes.js';
import { shapePartials } from './shape.js';
import { designerLeftOut } from './ui.js';

const PAGE = readFileSync(new URL('../../pages/labs/modal-generator/index.astro', import.meta.url), 'utf8');
const NOTE = /^(\d+) partials? above 6 kHz (are|is) left out, so this will sound darker than the real object\.$/;

function objectVariation(id) {
  const object = OBJECTS.find((entry) => entry.id === id);
  return variationFromLoaded(object, loadObject(object));
}

const METALLIC = {
  cymbal: describePrompt('cymbal', null)[0],
  gong: describePrompt('gong', null)[0],
  'saw blade': objectVariation('saw-blade'),
  'glass bowl': STARTERS.find((starter) => starter.name === 'Soft glass bowl'),
};
const FINE = {
  'wine glass': describePrompt('wine glass', null)[0],
  'wine glass object': objectVariation('wine-glass'),
  marimba: describePrompt('wooden marimba bar', null)[0],
  'singing bowl': describePrompt('singing bowl', null)[0],
  'singing bowl object': objectVariation('singing-bowl'),
  plate: describePrompt('metal plate', null)[0],
  'church bell': describePrompt('church bell', null)[0],
};

test('cymbal, gong, saw blade and soft glass bowl get a darker-than-real label with the real count', () => {
  for (const [noun, variation] of Object.entries(METALLIC)) {
    const snap = snapshotVariation(variation);
    const left = leftOutText(snap, variation);
    assert.equal(darkerObject(variation), noun);
    assert.equal(left.count, leftOutForSnap(snap, variation));
    // The saw blade object is published only up to 6 kHz, so it drops none.
    if (noun === 'saw blade') {
      assert.equal(left.count, 0);
      assert.equal(left.label, 'Darker than a real saw blade: Zebra profiles stop at 6 kHz, so none of its ring above that is in this profile.');
      continue;
    }
    assert.ok(left.count > 1, `${noun} drops rows above 6 kHz`);
    assert.equal(left.label, `Darker than a real ${noun}: Zebra profiles stop at 6 kHz, so ${left.count} partials of its bright ring are left out.`);
  }
  assert.equal(darkerLabel({ name: 'Circular saw blade', objectName: 'Circular saw blade' }, 3),
    'Darker than a real saw blade: Zebra profiles stop at 6 kHz, so 3 partials of its bright ring are left out.');
  for (const variation of describePrompt('crash cymbal', null)) assert.equal(darkerObject(variation), 'cymbal');
  assert.equal(darkerObject(objectVariation('bowed-cymbal')), 'cymbal');
});

test('wine glass, marimba, singing bowl and plate get no label', () => {
  for (const [name, variation] of Object.entries(FINE)) {
    assert.equal(darkerObject(variation), '', name);
    assert.equal(leftOutText(snapshotVariation(variation), variation).label, '', name);
  }
  assert.equal(darkerObject({ name: 'Random body', objectName: 'Random body', random: true }), '');
});

test('the bold note says exactly how many partials the file leaves out', () => {
  assert.equal(leftOutNote(0), '');
  assert.equal(leftOutNote(1), '1 partial above 6 kHz is left out, so this will sound darker than the real object.');
  assert.equal(leftOutNote(6), '6 partials above 6 kHz are left out, so this will sound darker than the real object.');
  const sounds = [
    ...Object.values(METALLIC), ...Object.values(FINE), ...STARTERS,
    ...OBJECTS.map((object) => objectVariation(object.id)).filter(Boolean),
  ];
  for (const variation of sounds) {
    const snap = snapshotVariation(variation);
    const count = leftOutForSnap(snap, variation);
    const note = leftOutText(snap, variation).note;
    if (count) assert.match(note, NOTE, variation.name);
    else assert.equal(note, '', variation.name);
    // Rows in the file plus the count = every row only the 6 kHz limit drops.
    const full = variation.partials?.length ? variation.partials : null;
    if (full) {
      const exported = exportFromSound(snap);
      const uncapped = audiblePartials(full, { fundamental: snap.fundamental, sampleRate: 48000, referenceHz: 1e-9 });
      if (uncapped.length <= 64 && uncapped.length > count) {
        assert.equal(exported.partials.length + count, uncapped.length, variation.name);
      }
    }
  }
});

test('the designer count moves with Tune and matches the designer export', () => {
  const snap = snapshotVariation(describePrompt('church bell', null)[0]);
  const options = { fundamental: snap.fundamental, sampleRate: 48000 };
  const counts = [];
  for (const tune of [0, 12, 24, 48]) {
    const shaped = shapePartials(snap.partials, { absorb: 0, disperse: 0, decay: 0, decayKf: 0, normalize: 0, tune, density: snap.partials.length });
    const left = designerLeftOut(shaped, options);
    const exported = zebraExport(shaped, options);
    // High Tune also pushes rows past Nyquist, which the count leaves alone.
    const uncapped = audiblePartials(shaped, { ...options, referenceHz: 1e-9 });
    assert.equal(exported.partials.length + left.count, uncapped.length, `tune ${tune}`);
    assert.equal(left.count, partialsLeftOut(shaped, options));
    if (left.count) assert.match(left.note, NOTE);
    else assert.equal(left.note, '');
    counts.push(left.count);
  }
  assert.equal(counts[0], 0, 'nothing is cut at Tune 0, so the note hides');
  assert.ok(counts[1] > 0 && counts[2] > counts[1], `count rises with Tune: ${counts}`);
  assert.ok(counts[3] > 0, 'Tune +48 still leaves rows out');
});

test('the note sits directly under the Decay badge on both tabs, in bold', () => {
  assert.match(PAGE, /data-gen-decay-badge[^>]*><\/span>\s*<\/div>\s*<p class="cutoff-note leftout-note" data-gen-cutoff-note/);
  assert.match(PAGE, /data-decay-badge[^>]*>Decay will be 50<\/span>\s*<p class="cutoff-note leftout-note" data-cutoff-note/);
  assert.match(PAGE, /\.leftout-note \{ font-weight: 700;/);
});

test('short designer sounds peak at about -2.9 dBFS on the keys, not -0.7', () => {
  assert.equal(LIVE_PEAK_DRIVE, 0.9);
  const one = [{ ratio: 1, gainDb: 0, decay: 1 }];
  const bell = snapshotVariation(describePrompt('church bell', null)[0]).partials;
  let worst = -Infinity;
  for (const decay of [0.09, 0.005]) {
    for (const base of [one, bell]) {
      for (const exciter of ['click', 'mallet', 'burst']) {
        for (const fundamental of [220, 880]) {
          const partials = base.map((partial) => ({ ...partial, decay }));
          const options = { fundamental, velocity: 0.5, position: 0.18, exciter, hardness: exciter === 'mallet' ? 1 : 0, sampleRate: 48000, seconds: 0.6, releaseAt: 0.3 };
          const out = renderKeys(partials, options, liveDrive(liveVoiceStats(partials, options)));
          let peak = 0;
          for (const value of out) peak = Math.max(peak, Math.abs(value));
          worst = Math.max(worst, gainToDb(peak));
        }
      }
    }
  }
  assert.ok(worst <= -2.5, `worst short peak ${worst.toFixed(2)} dBFS`);
  assert.ok(worst >= -3.5, `still near the ceiling: ${worst.toFixed(2)} dBFS`);
  const quiet = { peak: 0.01, rms: 0.004 };
  assert.equal(liveDrive(quiet), Math.min(10 ** (-24 / 20) / quiet.rms, 0.9 / quiet.peak, 40));
});

test('starters come right after Describe and the example chips, before Hear', () => {
  const at = (needle) => {
    const index = PAGE.indexOf(needle);
    assert.ok(index > 0, needle);
    return index;
  };
  const ask = at('data-ask-btn');
  const examples = at('data-examples');
  const starters = at('data-starters');
  const hear = at('data-gen-hear');
  const objects = at('data-gen-objects');
  assert.ok(ask < examples && examples < starters && starters < objects && starters < hear);
  assert.equal(PAGE.includes('starters-block'), false, 'the old Starters block below the roll is gone');
  assert.match(PAGE, /\.gen-preview > \.gen-actions \{ order: 6;/);
  assert.match(PAGE, /\.gen-preview > \.stage-view \{ order: 7;/);
  assert.match(PAGE, /\.describe > \.starters-inline \{ order: 4; \}/);
  assert.ok(PAGE.includes('data-starter={index}'), 'starters are in the HTML, so the first screen does not shift');
});

test('tap targets are at least 44 px (2.75rem)', () => {
  assert.match(PAGE, /\.view-switch \.btn \{ min-height: 2\.75rem; min-width: 2\.75rem; \}/);
  assert.match(PAGE, /\.object-search input \{\s*width: 100%;\s*min-height: 2\.75rem;/);
  assert.match(PAGE, /:global\(table\.partials input\) \{[^}]*min-height: 2\.75rem;/);
  assert.match(PAGE, /:global\(button\.partial-index\) \{[^}]*min-height: 2\.75rem; min-width: 2\.75rem;/);
  assert.doesNotMatch(PAGE, /min-height: 2\.4rem/);
});
