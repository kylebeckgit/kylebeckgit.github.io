import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EXPORT_LIMITS,
  ZEBRA_DECAY_MAX,
  ZEBRA_DECAY_MIN,
  ZEBRA_EXPORT_ROWS,
  decayKnobFromName,
  defaultControls,
  exportFileName,
  fromCsv,
  previewPartials,
  profileSlug,
  zebraDecayKnob,
  zebraDecayKnobExact,
  zebraDecayKnobInfo,
  zebraDecaySeconds,
  zebraExport,
} from './engine.js';
import { rollSound } from './randomize.js';
import { exportFromSound, exportInstructions, MAC_PROFILE_FOLDER } from './export-file.js';
import { describePrompt } from './recipes.js';
import { snapshotVariation } from './generator.js';

const FILE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*-decay\d{1,3}-\d{8}-[0-9a-f]{6}\.csv$/;

function parse(csv) {
  const lines = csv.split('\n');
  assert.equal(lines.at(-1), '', 'file ends with a newline');
  assert.equal(lines[0], 'Ratio;GainDB;Decay');
  return lines.slice(1, -1).map((line) => {
    const cells = line.split(';');
    assert.equal(cells.length, 3, line);
    return cells.map(Number);
  });
}

function assertValidFile(exported) {
  const rows = parse(exported.csv);
  assert.equal(rows.length, ZEBRA_EXPORT_ROWS);
  assert.equal(Math.max(...rows.map((row) => row[2])), 1);
  for (const [ratio, gainDb, decay] of rows) {
    for (const value of [ratio, gainDb, decay]) assert.ok(Number.isFinite(value), String(value));
    assert.ok(ratio >= EXPORT_LIMITS.ratio[0] && ratio <= EXPORT_LIMITS.ratio[1], `ratio ${ratio}`);
    assert.ok(gainDb >= EXPORT_LIMITS.gainDb[0] && gainDb <= EXPORT_LIMITS.gainDb[1], `gain ${gainDb}`);
    assert.ok(decay > 0 && decay <= 1, `decay ${decay}`);
  }
  assert.match(exported.filename, FILE_NAME);
  assert.ok(exported.knob >= 0 && exported.knob <= 100 && Number.isInteger(exported.knob));
  return rows;
}

test('the knob formula matches the Zebra 3.0.2 validation (knob = 50 + 10 log2 Tmax, Position 0)', () => {
  // Tmax and fitted knob from modal-gen-validation/info.json, 2026-12-03.
  const measured = { A: [2.107, 60.7519], B: [2.512, 63.2884], C: [1.75, 58.0735], D: [2.94, 65.5582], E: [0.56, 41.635], F: [2.559, 63.5558] };
  for (const [name, [tmax, knob]] of Object.entries(measured)) {
    assert.ok(Math.abs(zebraDecayKnobExact(tmax) - knob) < 0.001, name);
    assert.equal(zebraDecayKnob(tmax), Math.round(knob), name);
    // Rounding to a whole knob step is within 2^(0.5/10), about 3.5%.
    assert.ok(Math.abs(zebraDecaySeconds(1, zebraDecayKnob(tmax)) / tmax - 1) <= 2 ** 0.05 - 1, name);
  }
  assert.equal(zebraDecayKnob(1), 50);
  assert.equal(zebraDecayKnob(32), 100);
  assert.ok(Math.abs(ZEBRA_DECAY_MIN - 1 / 32) < 1e-12);
});

test('the knob clamps at 0 and 100 and says so', () => {
  const short = zebraDecayKnobInfo(0.01);
  assert.equal(short.knob, 0);
  assert.equal(short.clamped, 'short');
  assert.equal(zebraDecayKnobInfo(64).knob, 100);
  assert.equal(zebraDecayKnobInfo(64).clamped, 'long');
  assert.equal(zebraDecayKnobInfo(2).clamped, null);

  const tiny = zebraExport([{ ratio: 1, gainDb: 0, decay: 0.01 }, { ratio: 2, gainDb: -6, decay: 0.006 }], { description: 'Tick' });
  assertValidFile(tiny);
  assert.equal(tiny.knob, 0);
  assert.equal(tiny.clamped, 'short');
  assert.match(tiny.hint, /set Decay to 0 and Position to 0/);
  assert.match(tiny.hint, /This sound is shorter than Decay 0 reaches: its longest partial rings 0\.01 s here and about 0\.031 s in Zebra\./);

  const long = zebraExport([{ ratio: 1, gainDb: 0, decay: 90 }, { ratio: 3, gainDb: -6, decay: 12 }], { description: 'Drone plate' });
  assertValidFile(long);
  assert.equal(long.knob, 100);
  assert.equal(long.tmax, ZEBRA_DECAY_MAX);
  assert.match(long.hint, /Partials longer than 32 s were shortened to 32 s/);
});

test('Decay is divided by the longest T60, and the knob restores the times', () => {
  const partials = [
    { ratio: 1, gainDb: 0, decay: 2.107 },
    { ratio: 2, gainDb: -8, decay: 1.219 },
    { ratio: 3, gainDb: -12.68, decay: 0.885 },
  ];
  const exported = zebraExport(partials, { description: 'String default' });
  const rows = assertValidFile(exported);
  assert.equal(exported.knob, 61);
  assert.equal(rows[0][2], 1);
  assert.ok(Math.abs(rows[1][2] - 1.219 / 2.107) < 1e-6);
  assert.ok(Math.abs(rows[2][2] - 0.885 / 2.107) < 1e-6);
  assert.match(exported.hint, /^In Zebra's Modal Resonator, set Decay to 61 and Position to 0 so the ring times match this page\./);
  const back = fromCsv(exported.csv, { filename: exported.filename });
  assert.equal(back.length, 3);
  assert.ok(Math.abs(back[0].decay / 2.107 - 1) <= 2 ** 0.05 - 1);
});

test('bad values are clamped: no NaN, no out-of-range cells, always 64 rows', () => {
  const nasty = [
    { ratio: 1, gainDb: Number.NaN, decay: 3 },
    { ratio: 2, gainDb: 80, decay: 1 },
    { ratio: 3, gainDb: -400, decay: 0.5 },
    { ratio: Number.NaN, gainDb: 0, decay: 1 },
    { ratio: 4, gainDb: -6, decay: Number.POSITIVE_INFINITY },
    { ratio: -1, gainDb: 0, decay: 1 },
  ];
  const exported = zebraExport(nasty, { description: '***' });
  const rows = assertValidFile(exported);
  assert.equal(exported.csv.includes('NaN'), false);
  assert.equal(exported.csv.includes('Infinity'), false);
  assert.equal(rows[0][1], -96);
  assert.equal(rows[1][1], 24);
  assert.equal(rows[2][1], -96);
  assert.match(exported.filename, /^modal-profile-decay/);

  const many = Array.from({ length: 90 }, (_, i) => ({ ratio: 1 + i * 0.1, gainDb: -i / 3, decay: 2 - i / 60 }));
  assertValidFile(zebraExport(many, { description: 'Dense' }));
  assertValidFile(zebraExport([], { description: 'Empty' }));
});

test('every route exports 64 valid rows: material rolls, Describe, recording-style partials', () => {
  for (const material of ['wood', 'bell', 'metal', 'glass', 'wild']) {
    for (let seed = 1; seed <= 6; seed++) {
      const rolled = rollSound({ material, wildness: 0.5, amount: 1, seed });
      assertValidFile(zebraExport(rolled.partials, { description: rolled.description }));
    }
  }
  const described = exportFromSound(snapshotVariation(describePrompt('Glass bowl struck softly, slightly detuned, long shimmer')[0]));
  assertValidFile(described);
  assert.equal(/ai[-_]profile|zebra3_ai/.test(described.filename), false);
  const recording = exportFromSound({ name: 'From recording', partials: previewPartials(defaultControls()) });
  assertValidFile(recording);
  assert.match(recording.filename, /^from-recording-decay/);
});

test('file names are a slug, the knob, the date, and a short id', () => {
  const date = new Date(2026, 11, 3, 10, 55);
  assert.equal(exportFileName('Glass Bowl, struck softly!', 61, undefined, { date, id: 'a1b2c3' }), 'glass-bowl-struck-softly-decay61-20261203-a1b2c3.csv');
  assert.equal(exportFileName('', 50, undefined, { date, id: 'ffffff' }), 'modal-profile-decay50-20261203-ffffff.csv');
  assert.equal(exportFileName('Slinky', 63, 92.5, { date, id: '0a0b0c' }), 'slinky-at-fs2-decay63-20261203-0a0b0c.csv');
  assert.equal(profileSlug('x'.repeat(30) + ' ' + 'y'.repeat(30)).length <= 48, true);
  const one = zebraExport([{ ratio: 1, gainDb: 0, decay: 2 }], { description: 'Bell', date });
  const same = zebraExport([{ ratio: 1, gainDb: 0, decay: 2 }], { description: 'Bell', date });
  const other = zebraExport([{ ratio: 1, gainDb: 0, decay: 3 }], { description: 'Bell', date });
  assert.equal(one.filename, same.filename);
  assert.notEqual(one.filename, other.filename);
  assert.match(one.filename, /^bell-decay60-20261203-[0-9a-f]{6}\.csv$/);
  assert.equal(decayKnobFromName(one.filename), 60);
  assert.equal(decayKnobFromName(one.filename.replace('.csv', ' (1).csv')), 60);
  assert.equal(decayKnobFromName('old-sound_decay79.csv'), 79);
  assert.equal(decayKnobFromName('long-decay-tail.csv'), null);
});

test('export instructions name the knob, the Mac folder, and the Profile A / B selectors', () => {
  const exported = zebraExport([{ ratio: 1, gainDb: 0, decay: 2.107 }], { description: 'String', date: new Date(2026, 11, 3), id: 'abc123' });
  const text = exportInstructions(exported);
  assert.equal(text.saved, 'Saved string-decay61-20261203-abc123.csv.');
  assert.match(text.decay, /set Decay to 61 and Position to 0/);
  assert.equal(MAC_PROFILE_FOLDER, '/Library/Application Support/u-he/Zebra3/Modal Profiles/User/');
  assert.ok(text.folder.includes(MAC_PROFILE_FOLDER));
  assert.match(text.select, /Profile A or B/);
  for (const line of Object.values(text)) assert.equal(/\bAI\b/.test(line), false, line);
});
