// Round 3: the metallic label, the live 6 kHz note, the designer key peaks,
// starters first, and tap targets.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { previewPartials, zebraExport } from './engine.js';
import { darkerLabel, darkerObject, exportFromSound, exportMovesRow, leftOutNote, partialsLeftOut, exportLimit } from './export-file.js';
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

const PAGE = readFileSync(new URL('../../pages/tools/modal-resonator-suite/index.astro', import.meta.url), 'utf8');
const NOTE = /^(\d+) partials? above 6 kHz that (?:are|is) louder than -90 dB (are|is) left out, so this will sound darker than the real object\.$/;
const MOVED = 'Nothing here is under 6 kHz, so the file keeps only the lowest partial, moved down to 6 kHz.';

// Audible rows above 6 kHz in a list, counted by hand: long enough to ring,
// louder than -90 dB, over 6 kHz at the reference, Nyquist or not.
function audibleAbove(list, referenceHz) {
  const at = referenceHz > 0 ? referenceHz : 440;
  return list.filter((partial) => partial.ratio > 0 && partial.decay >= 0.005 && !(partial.gainDb < -90) && partial.ratio * at > 6000).length;
}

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
// Round 7: wine glass, singing bowl object, prayer bell, gamelan pot and bowed
// plate moved to 14 kHz; see round7.test.js. FINE keeps the 6 kHz bodies.
const FINE = {
  marimba: describePrompt('wooden marimba bar', null)[0],
  'singing bowl': describePrompt('singing bowl', null)[0],
  plate: describePrompt('metal plate', null)[0],
  'church bell': describePrompt('church bell', null)[0],
};

test('cymbal, gong, saw blade and soft glass bowl get a darker-than-real label with the real count', () => {
  for (const [noun, variation] of Object.entries(METALLIC)) {
    const snap = snapshotVariation(variation);
    const left = leftOutText(snap, variation);
    assert.equal(darkerObject(variation), noun);
    assert.equal(left.count, leftOutForSnap(snap, variation));
    // Round 6: the label shows only when something audible is left out.
    // Gong and cymbal export to 14 kHz and keep every row; the saw blade
    // object now also exports to 14 kHz (round 7). The glass bowl still drops
    // rows above 14 kHz.
    if (noun !== 'glass bowl') {
      assert.equal(left.count, 0, noun);
      assert.equal(left.label, '', noun);
      continue;
    }
    assert.ok(left.count > 1, noun + ' drops rows above 14 kHz');
    assert.equal(left.label, 'Darker than a real glass bowl: this profile stops at 14 kHz, so ' + left.count + ' partials of its bright ring are left out.');
  }
  assert.equal(darkerLabel({ name: 'Circular saw blade', objectName: 'Circular saw blade' }, 3),
    'Darker than a real saw blade: this profile stops at 14 kHz, so 3 partials of its bright ring are left out.');
  assert.equal(darkerLabel({ name: 'Gong', objectName: 'Gong' }, 1),
    'Darker than a real gong: this profile stops at 14 kHz, so 1 partial of its bright ring is left out.');
  assert.equal(darkerLabel({ name: 'Gong', objectName: 'Gong' }, 0), '');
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

test('the bold note counts every audible partial above 6 kHz in the exported list', () => {
  assert.equal(leftOutNote(0), '');
  assert.equal(leftOutNote(1), '1 partial above 6 kHz that is louder than -90 dB is left out, so this will sound darker than the real object.');
  assert.equal(leftOutNote(6), '6 partials above 6 kHz that are louder than -90 dB are left out, so this will sound darker than the real object.');
  assert.equal(leftOutNote(0, { moved: true }), MOVED);
  assert.equal(leftOutNote(3, { moved: true }), `${MOVED} 3 partials above 6 kHz that are louder than -90 dB are left out, so this will sound darker than the real object.`);
  const sounds = [
    ...Object.values(METALLIC), ...Object.values(FINE), ...STARTERS,
    ...OBJECTS.map((object) => objectVariation(object.id)).filter(Boolean),
  ];
  for (const variation of sounds) {
    const snap = snapshotVariation(variation);
    // Raised-cut metals (14 kHz) are covered in first-tap/round6 notes and round3 label test.
    if (exportLimit(snap).limitHz !== 6000) continue;
    const left = leftOutText(snap, variation);
    // The list the export reads: the snapshot rows, or the full body a
    // described snapshot was cut from.
    const input = variation.partials?.length ? snap.partials : previewPartials(snap.controls);
    const exported = exportFromSound(snap);
    assert.equal(left.moved, false, variation.name);
    assert.equal(left.count, audibleAbove(input, snap.referenceHz), variation.name);
    if (left.count) assert.match(left.note, NOTE, variation.name);
    else assert.equal(left.note, '', variation.name);
    // Nothing the note counts is in the file.
    const at = snap.referenceHz > 0 ? snap.referenceHz : 440;
    assert.ok(exported.partials.every((partial) => partial.ratio * at <= 6000 + 1e-6), variation.name);
  }
  // Rosewood bar: 5 rows in the file and 59 rows above 6 kHz, 54 of them
  // above Nyquist (the round 3 count skipped those, so it said 5). 40 of the
  // 59 are below -90 dB (35 of those are -96 dB padding-silent), so 19 are audible.
  const rosewood = STARTERS.find((starter) => starter.name === 'Rosewood bar');
  const snap = snapshotVariation(rosewood);
  const full = previewPartials(snap.controls);
  assert.equal(exportFromSound(snap).partials.length, 5);
  assert.equal(full.filter((partial) => partial.ratio * 440 > 6000).length, 59);
  assert.equal(full.filter((partial) => partial.ratio * 440 > 6000 && partial.gainDb < -90).length, 40);
  assert.equal(leftOutText(snap, rosewood).count, 19);
  assert.equal(leftOutText(snap, rosewood).note, '19 partials above 6 kHz that are louder than -90 dB are left out, so this will sound darker than the real object.');
});

test('the generator count reads the rows the export reads, solved shape included', () => {
  const variation = objectVariation('saw-blade');
  const snap = snapshotVariation(variation);
  // A shape solve rewrites the snapshot rows; the count must follow them.
  // Round 7: the saw blade cut is 14 kHz, so the moved row goes past it.
  snap.partials = snap.partials.map((partial, index) => (index === 3 ? { ...partial, ratio: 40 } : partial));
  assert.equal(leftOutForSnap(snap, variation), 1);
  assert.equal(exportFromSound(snap).partials.length, snap.partials.length - 1);
});

test('the designer count moves with Tune and matches the designer export', () => {
  const snap = snapshotVariation(describePrompt('church bell', null)[0]);
  const options = { fundamental: snap.fundamental, sampleRate: 48000 };
  const counts = [];
  for (const tune of [0, 12, 24, 48]) {
    const shaped = shapePartials(snap.partials, { absorb: 0, disperse: 0, decay: 0, decayKf: 0, normalize: 0, tune, density: snap.partials.length });
    const left = designerLeftOut(shaped, options);
    const exported = zebraExport(shaped, options);
    assert.equal(left.count, partialsLeftOut(shaped, options));
    assert.equal(left.moved, exportMovesRow(shaped, options), `tune ${tune}`);
    if (left.moved) {
      // Zebra needs a row, so the file keeps the lowest partial at 6 kHz; the note says so.
      assert.equal(exported.partials.length, 1);
      assert.ok(Math.abs(exported.partials[0].ratio * 440 - 6000) < 1e-6);
      assert.equal(left.count, audibleAbove(shaped) - 1, `tune ${tune}`);
      assert.ok(left.note.startsWith(MOVED), left.note);
    } else {
      assert.equal(left.count, audibleAbove(shaped), `tune ${tune}`);
      if (left.count) assert.match(left.note, NOTE);
      else assert.equal(left.note, '');
    }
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
