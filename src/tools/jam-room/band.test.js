import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chordAt, chordsPerPhrase, planBandPhrase, PROGRESSIONS, renderBandEvent, voiceChord } from './band.js';
import { scaleForMood, KEY_PC } from '../../../workers/jam-room/src/logic.js';

const base = { keyRoot: 'D', mood: 'calm', bpm: 84, beatsPerBar: 4, barsPerPhrase: 8, density: 2, seed: 7, phraseIndex: 0, pending: { drop: false } };

describe('band plan', () => {
  it('is the same for the same seed and phrase on every client', () => {
    assert.deepEqual(planBandPhrase(base), planBandPhrase({ ...base }));
    assert.notDeepEqual(planBandPhrase(base).events, planBandPhrase({ ...base, phraseIndex: 1 }).events);
  });

  it('changes chords every two bars and repeats the progression', () => {
    assert.equal(chordsPerPhrase(base), 4);
    assert.equal(chordAt(base, 0).rootPc, KEY_PC.D);
    assert.notEqual(chordAt(base, 8).rootPc, chordAt(base, 0).rootPc);
    assert.deepEqual(chordAt({ ...base, phraseIndex: 1 }, 8).pcs, chordAt(base, 8).pcs);
  });

  it('keeps chord roots inside the mood scale (calm uses its major parent)', () => {
    for (const mood of Object.keys(PROGRESSIONS)) {
      const scale = mood === 'calm' ? [0, 2, 4, 5, 7, 9, 11] : scaleForMood(mood);
      for (const prog of PROGRESSIONS[mood]) {
        for (const [offset] of prog) assert.ok(scale.includes(offset), `${mood} root ${offset}`);
      }
    }
  });

  it('plays a kick on every downbeat outside a drop, and none in the drop', () => {
    const plan = planBandPhrase(base);
    for (let bar = 0; bar < 8; bar++) {
      assert.ok(plan.events.some((e) => e.inst === 'kick' && Math.abs(e.beat - bar * 4) < 0.05), `bar ${bar}`);
    }
    const drop = planBandPhrase({ ...base, pending: { drop: true } });
    assert.ok(!drop.events.some((e) => e.inst === 'kick' && e.beat < 8));
    assert.ok(drop.events.some((e) => e.inst === 'pad' && e.beat === 0), 'pads keep playing in a drop');
  });

  it('thins out with density', () => {
    const count = (d) => planBandPhrase({ ...base, density: d }).events.length;
    assert.ok(count(0) < count(1));
    assert.ok(count(1) < count(2));
    assert.ok(count(2) <= count(4));
    assert.ok(planBandPhrase({ ...base, density: 0 }).events.every((e) => e.inst === 'pad'));
  });

  it('voice-leads pads by small steps', () => {
    const a = voiceChord(chordAt(base, 0));
    const b = voiceChord(chordAt(base, 8), a);
    const move = b.reduce((s, n) => s + Math.min(...a.map((p) => Math.abs(p - n))), 0) / b.length;
    assert.ok(move <= 3, `average move ${move}`);
  });

  it('renders every instrument to finite audio', () => {
    const cache = new Map();
    for (const ev of planBandPhrase({ ...base, density: 4 }).events.slice(0, 60)) {
      const r = renderBandEvent(ev, 22050, 60 / 84, cache);
      assert.ok(r && r.samples.length > 0, ev.inst);
      assert.ok(r.samples.every(Number.isFinite), ev.inst);
    }
  });
});
