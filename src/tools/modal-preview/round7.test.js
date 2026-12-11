// Round 7: which bells, bowls and blades export up to 14 kHz, and that every
// other object stays at 6 kHz. See DECISION.md in the round 7 folder.
import assert from 'node:assert/strict';
import test from 'node:test';
import { darkerLabel, darkerObject, exportFromSound, exportLimit } from './export-file.js';
import { createGeneratorSession, leftOutText, rollGenerator, snapshotVariation } from './generator.js';
import { OBJECTS } from './objects.js';
import { variationFromLoaded } from './objects-chips.js';
import { loadObject } from './objects-randomize.js';
import { describePrompt, STARTERS } from './recipes.js';

const RAISED_OBJECTS = ['singing-bowl', 'church-bell', 'wine-glass', 'saw-blade', 'hubcap', 'cymbal', 'bowed-cymbal'];
const objectVariation = (object) => variationFromLoaded(object, loadObject(object));
const starter = (name) => STARTERS.find((entry) => entry.name === name);

test('singing bowl, church bell, wine glass, saw blade and hubcap objects export to 14 kHz, like the cymbals', () => {
  for (const id of RAISED_OBJECTS) {
    const object = OBJECTS.find((entry) => entry.id === id);
    assert.ok(object, id);
    assert.equal(exportLimit(objectVariation(object)).limitHz, 14000, id);
  }
});

test('prayer bell, gamelan pot, bowed plate and the wine glass prompt export to 14 kHz', () => {
  for (const name of ['Prayer bell', 'Gamelan pot', 'Bowed plate', 'Soft glass bowl']) assert.equal(exportLimit(starter(name)).limitHz, 14000, name);
  for (const variation of describePrompt('wine glass', null)) assert.equal(exportLimit(variation).limitHz, 14000, variation.name);
});

test('every other object, the bars and the designer presets stay at 6 kHz', () => {
  for (const object of OBJECTS) {
    if (RAISED_OBJECTS.includes(object.id)) continue;
    assert.equal(exportLimit(objectVariation(object)).limitHz, 6000, object.id);
  }
  assert.equal(exportLimit(starter('Rosewood bar')).limitHz, 6000);
  for (const prompt of ['wooden marimba bar', 'kalimba', 'slinky', 'metal plate', 'huge bronze bell, very long', 'a dark rusty plate', 'church bell', 'singing bowl']) {
    for (const variation of describePrompt(prompt, null)) assert.equal(exportLimit(variation).limitHz, 6000, prompt);
  }
  assert.equal(exportLimit({ name: 'Modal profile', objectName: '', controls: {} }).limitHz, 6000);
  assert.equal(exportLimit({ name: 'Wine glass', objectName: 'Wine glass', random: true }).limitHz, 6000);
});

test('rows at or under 6 kHz are byte-identical at 14 kHz, for every raised sound', () => {
  const sounds = [
    ...['singing-bowl', 'church-bell', 'wine-glass', 'saw-blade', 'hubcap'].map((id) => objectVariation(OBJECTS.find((entry) => entry.id === id))),
    ...['Prayer bell', 'Gamelan pot', 'Bowed plate'].map(starter),
    ...describePrompt('wine glass', null),
  ];
  for (const variation of sounds) {
    const snap = snapshotVariation(variation);
    const at = snap.referenceHz > 0 ? snap.referenceHz : 440;
    const low = exportFromSound(snap, { limitHz: 6000 });
    const high = exportFromSound(snap, { limitHz: 14000 });
    assert.equal(high.knob, low.knob, variation.name);
    assert.ok(high.partials.length >= low.partials.length, variation.name);
    const lowLines = low.csv.trimEnd().split('\n');
    const highLines = high.csv.trimEnd().split('\n');
    const keep = low.partials.filter((partial) => partial.ratio * at <= 6000).length;
    assert.deepEqual(highLines.slice(0, keep + 1), lowLines.slice(0, keep + 1), variation.name);
    assert.equal(highLines.length, lowLines.length, variation.name + ' keeps 64 rows');
  }
});

test('the 14 kHz label shows only when something audible is left out, with the real count', () => {
  for (const [name, noun] of [['Prayer bell', 'prayer bell'], ['Gamelan pot', 'gamelan pot'], ['Bowed plate', 'bowed plate']]) {
    const variation = starter(name);
    assert.equal(darkerObject(variation), noun);
    const left = leftOutText(snapshotVariation(variation), variation);
    assert.ok(left.count > 0, name + ' still loses rows above 14 kHz');
    assert.equal(left.label, 'Darker than a real ' + noun + ': this profile stops at 14 kHz, so ' + left.count + ' partials of its bright ring are left out.');
  }
  assert.equal(darkerLabel({ name: 'Prayer bell', objectName: 'Prayer bell' }, 0), '');
  const glass = describePrompt('wine glass', null)[0];
  const left = leftOutText(snapshotVariation(glass), glass);
  assert.equal(left.count, 0);
  assert.equal(left.label, '');
  assert.equal(left.note, '');
});

test('a Randomize roll inside a raised object keeps its 14 kHz cut', () => {
  for (const id of ['singing-bowl', 'church-bell', 'wine-glass', 'saw-blade', 'hubcap']) {
    const object = OBJECTS.find((entry) => entry.id === id);
    for (const wildness of [0.3, 0.7]) {
      for (let seed = 1; seed <= 6; seed += 1) {
        const rolled = rollGenerator(createGeneratorSession(), { wildness, seed, object }).turn;
        const variation = rolled.variations[rolled.selected || 0];
        assert.equal(variation.objectId, id);
        assert.equal(exportLimit(snapshotVariation(variation)).limitHz, 14000, id + ' roll ' + seed);
      }
    }
  }
});
