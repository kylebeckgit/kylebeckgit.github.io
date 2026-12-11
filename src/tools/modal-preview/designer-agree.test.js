// Designer tab uses the same cut as the generator: note, label, hint, Hear, and file.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { audiblePartials, noteFrequency, playedFundamental, previewPartials, zebraExport } from './engine.js';
import { darkerLabel, exportFromSound, exportLimit } from './export-file.js';
import { leftOutText, partialsForHear, snapshotVariation } from './generator.js';
import { describePrompt, STARTERS } from './recipes.js';
import { OBJECTS } from './objects.js';
import { variationFromLoaded } from './objects-chips.js';
import { loadObject } from './objects-randomize.js';
import { capAudible, designerLeftOut, designerNoteList } from './ui.js';

const GOLDEN = JSON.parse(readFileSync(new URL('./export-golden.json', import.meta.url), 'utf8'));
const DATE = new Date('2026-12-03T12:00:00-07:00');

function soundOf(snap) {
  return { name: snap.name, objectName: snap.objectName || snap.name, objectId: snap.objectId || '' };
}

function optionsFor(snap) {
  return {
    fundamental: snap.fundamental,
    sampleRate: 48000,
    referenceHz: snap.referenceHz || undefined,
    limitHz: exportLimit(soundOf(snap)).limitHz,
  };
}

function agree(variation, goldenKey, id) {
  const snap = snapshotVariation(variation);
  const sound = soundOf(snap);
  const options = optionsFor(snap);
  const profile = snap.partials;
  const gen = leftOutText(snap, variation);
  const file = exportFromSound({ ...snap, ...sound }, { date: DATE });
  const noteList = designerNoteList({ profile, source: profile, controls: snap.controls, options });
  const left = designerLeftOut(noteList, options);
  const shown = zebraExport(profile, options);
  const hear = audiblePartials(profile, options);
  const genHear = partialsForHear(snap);
  const golden = GOLDEN[goldenKey];

  assert.equal(file.filename.includes(id), true, file.filename);
  assert.equal(golden.filename.includes(id), true, golden.filename);
  assert.equal(createHash('sha256').update(file.csv).digest('hex'), golden.csv, variation.name);
  assert.equal(file.hint, golden.hint, variation.name);
  assert.equal(shown.hint, file.hint, variation.name);
  assert.equal(shown.csv, file.csv, variation.name);
  assert.equal(left.note, gen.note, variation.name);
  assert.equal(left.count, gen.count, variation.name);
  assert.equal(darkerLabel(sound, left.count), gen.label, variation.name);
  assert.deepEqual(hear.map((partial) => partial.ratio), genHear.map((partial) => partial.ratio), variation.name);
  return { left, file, gen };
}

test('designer gong, cymbal, soft glass bowl, and rosewood match the generator', () => {
  const gong = agree(describePrompt('gong', null)[0], 'prompt:gong:0', '0a3bd3');
  assert.equal(gong.left.note, '');
  assert.equal(gong.gen.label, '');

  const cymbal = agree(describePrompt('cymbal', null)[0], 'prompt:cymbal:0', 'b78acf');
  assert.equal(cymbal.gen.label, '');

  const bowl = agree(STARTERS.find((starter) => starter.name === 'Soft glass bowl'), 'starter:Soft glass bowl', '9ce112');
  assert.match(bowl.left.note, /25 partials above 14 kHz/);
  assert.match(bowl.gen.label, /25 partials/);

  const rosewood = agree(STARTERS.find((starter) => starter.name === 'Rosewood bar'), 'starter:Rosewood bar', 'eea0df');
  assert.equal(rosewood.gen.label, '');
  assert.match(rosewood.left.note, /19 partials above 6 kHz/);
  assert.match(rosewood.file.hint, /6 kHz/);
});

test('the left-out note stays when the key or reference is not A4', () => {
  const bowl = STARTERS.find((starter) => starter.name === 'Soft glass bowl');
  const snap = snapshotVariation(bowl);
  const profile = snap.partials;
  const base = optionsFor(snap);
  const higher = { ...base, fundamental: noteFrequency('C7'), cutFundamental: playedFundamental(snap.controls.pitchScale) };
  const higherNote = designerLeftOut(designerNoteList({
    profile, source: profile, controls: snap.controls, options: higher,
  }), higher);
  assert.match(higherNote.note, /25 partials above 14 kHz/);
  // A lower reference still leaves bright rows out of the full body. The
  // already capped profile has none of them, so counting that list goes blank.
  const referenced = { ...higher, referenceHz: 400 };
  const noteList = designerNoteList({ profile, source: profile, controls: snap.controls, options: referenced });
  const left = designerLeftOut(noteList, referenced);
  const capped = designerLeftOut(profile, referenced);
  assert.equal(capped.count, 0);
  assert.match(left.note, /partials above 14 kHz/);
  assert.ok(left.count > 0, left.note);
});

test('capAudible keeps 14 kHz rows for a raised metal and 6 kHz rows otherwise', () => {
  const bowl = STARTERS.find((starter) => starter.name === 'Soft glass bowl');
  const snap = snapshotVariation(bowl);
  const full = previewPartials(snap.controls);
  const at14 = capAudible(full, exportLimit(soundOf(snap)).limitHz);
  const at6 = capAudible(full, 6000);
  assert.ok(at14.some((partial) => partial.ratio * 440 > 6000));
  assert.ok(at14.every((partial) => partial.ratio * 440 <= 14000 + 1e-6));
  assert.ok(at6.every((partial) => partial.ratio * 440 <= 6000 + 1e-6));
  assert.ok(at14.length > at6.length);
});

// Round 7: the designer and the generator agree on the new 14 kHz sounds too.
test('designer prayer bell, gamelan pot, bowed plate, wine glass and singing bowl match the generator', () => {
  const prayer = agree(STARTERS.find((starter) => starter.name === 'Prayer bell'), 'starter:Prayer bell', 'b32333');
  assert.match(prayer.left.note, /12 partials above 14 kHz/);
  assert.match(prayer.gen.label, /Darker than a real prayer bell: this profile stops at 14 kHz, so 12 partials/);
  const pot = agree(STARTERS.find((starter) => starter.name === 'Gamelan pot'), 'starter:Gamelan pot', '1804f1');
  assert.match(pot.gen.label, /Darker than a real gamelan pot/);
  const plate = agree(STARTERS.find((starter) => starter.name === 'Bowed plate'), 'starter:Bowed plate', '2dfbc0');
  assert.match(plate.gen.label, /Darker than a real bowed plate/);
  const glass = agree(describePrompt('wine glass', null)[0], 'prompt:wine glass:0', '963492');
  assert.equal(glass.gen.label, '');
  assert.equal(glass.left.note, '');
  const object = OBJECTS.find((entry) => entry.id === 'singing-bowl');
  const bowl = agree(variationFromLoaded(object, loadObject(object)), 'object:singing-bowl', '3760d1');
  assert.equal(bowl.gen.label, '');
  assert.equal(bowl.left.note, '');
  assert.match(bowl.file.hint, /14 kHz/);
});
