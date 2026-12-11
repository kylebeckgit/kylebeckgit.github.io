// Last-note priority, and note-up routing after a tab switch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeldNotes } from './ui.js';
import { createNoteRouter } from './note-owners.js';

test('releasing the newest key moves the voice to the note still held, at that note\'s velocity', () => {
  const log = [];
  const notes = createHeldNotes({
    onPlay: (midi, velocity) => log.push(['play', midi, velocity]),
    onRelease: () => log.push(['release']),
  });
  notes.down(60, 0.4);
  notes.down(64, 1);
  notes.down(67, 0.25);
  log.length = 0;
  notes.up(67);
  assert.deepEqual(log, [['play', 64, 1]]);
  log.length = 0;
  notes.up(60);
  assert.deepEqual(log, []);
  notes.up(64);
  assert.deepEqual(log, [['release']]);
});

test('releasing a note that is not sounding changes nothing audible', () => {
  const log = [];
  const notes = createHeldNotes({
    onPlay: (midi, velocity) => log.push(['play', midi, velocity]),
    onRelease: () => log.push(['release']),
  });
  notes.down(60, 0.5);
  notes.down(64, 0.9);
  log.length = 0;
  notes.up(60);
  notes.up(60);
  assert.deepEqual(log, []);
  notes.up(64);
  assert.deepEqual(log, [['release']]);
});

test('the last held note releases, and a repeat press keeps its new velocity', () => {
  const log = [];
  const notes = createHeldNotes({
    onPlay: (midi, velocity) => log.push(['play', midi, velocity]),
    onRelease: () => log.push(['release']),
  });
  notes.down(60);
  notes.up(60);
  assert.deepEqual(log, [['play', 60, 0.8], ['release']]);
  log.length = 0;
  notes.down(60, 0.3);
  notes.down(64, 0.7);
  notes.down(60, 0.2);
  log.length = 0;
  notes.up(64);
  assert.deepEqual(log, []);
  notes.up(60);
  assert.deepEqual(log, [['release']]);
});

test('a pointer note stays sounding when a computer key is released', () => {
  const log = [];
  const notes = createHeldNotes({
    onPlay: (midi, velocity) => log.push(['play', midi, velocity]),
    onRelease: () => log.push(['release']),
  });
  notes.down(60, 0.5);
  notes.down(64, 0.9);
  notes.pointerDown();
  log.length = 0;
  notes.up(64);
  notes.up(60);
  assert.deepEqual(log, []);
});

test('a key that takes over after the pointer keeps sounding when the pointer lifts', () => {
  const log = [];
  const notes = createHeldNotes({
    onPlay: (midi, velocity) => log.push(['play', midi, velocity]),
    onRelease: () => log.push(['release']),
  });
  notes.pointerDown();
  notes.down(60, 0.4);
  notes.down(64, 1);
  log.length = 0;
  notes.pointerUp();
  assert.deepEqual(log, []);
  notes.up(64);
  assert.deepEqual(log, [['play', 60, 0.4]]);
  notes.up(60);
  assert.deepEqual(log, [['play', 60, 0.4], ['release']]);
});

test('a pointer lift with no pointer press leaves held keys unchanged', () => {
  const log = [];
  const notes = createHeldNotes({
    onPlay: (midi, velocity) => log.push(['play', midi, velocity]),
    onRelease: () => log.push(['release']),
  });
  notes.pointerUp();
  notes.down(60, 0.5);
  notes.down(64, 0.9);
  log.length = 0;
  notes.pointerUp();
  assert.deepEqual(log, []);
  notes.up(64);
  assert.deepEqual(log, [['play', 60, 0.5]]);
});

test('after the pointer releases, a key release does not restart an older note', () => {
  const log = [];
  const notes = createHeldNotes({
    onPlay: (midi, velocity) => log.push(['play', midi, velocity]),
    onRelease: () => log.push(['release']),
  });
  notes.down(60, 0.4);
  notes.down(64, 1);
  notes.pointerDown();
  log.length = 0;
  notes.pointerUp();
  notes.up(64);
  notes.up(60);
  assert.deepEqual(log, [['release']]);
});

test('releaseAll stops the voice once and a later up is ignored', () => {
  const log = [];
  const notes = createHeldNotes({
    onPlay: (midi, velocity) => log.push(['play', midi, velocity]),
    onRelease: () => log.push(['release']),
  });
  notes.releaseAll();
  notes.down(60, 0.4);
  notes.down(62, 0.9);
  log.length = 0;
  notes.releaseAll();
  notes.up(62);
  notes.up(60);
  assert.deepEqual(log, [['release']]);
});

test('noteUp returns to the panel that received noteDown', () => {
  const log = [];
  const router = createNoteRouter({
    designer: {
      down: (midi, velocity) => log.push(['down', 'designer', midi, velocity]),
      up: (midi) => log.push(['up', 'designer', midi]),
    },
    generator: {
      down: (midi, velocity) => log.push(['down', 'generator', midi, velocity]),
      up: (midi) => log.push(['up', 'generator', midi]),
    },
  });
  router.down('designer', 60, 0.8);
  router.down('generator', 64, 0.5);
  router.up(60);
  router.up(64);
  router.up(60);
  assert.deepEqual(log, [
    ['down', 'designer', 60, 0.8],
    ['down', 'generator', 64, 0.5],
    ['up', 'designer', 60],
    ['up', 'generator', 64],
  ]);
});

test('leaving a panel releases every note it holds, and not the other panel', () => {
  const log = [];
  const router = createNoteRouter({
    designer: {
      down: (midi) => log.push(['down', midi]),
      up: (midi) => log.push(['up', midi]),
      releaseAll: (midis) => log.push(['release', midis]),
    },
    generator: {
      down: (midi) => log.push(['gdown', midi]),
      up: (midi) => log.push(['gup', midi]),
    },
  });
  router.down('designer', 60, 0.8);
  router.down('designer', 62, 0.7);
  router.down('generator', 64, 0.6);
  log.length = 0;
  router.leave('designer');
  router.up(60);
  router.up(62);
  router.leave('designer');
  router.up(64);
  assert.deepEqual(log, [['release', [60, 62]], ['gup', 64]]);
});

test('a note taken by the other panel is released from the panel that had it', () => {
  const log = [];
  const router = createNoteRouter({
    designer: {
      down: (midi, velocity) => log.push(['dd', midi, velocity]),
      up: (midi) => log.push(['du', midi]),
    },
    generator: {
      down: (midi, velocity) => log.push(['gd', midi, velocity]),
      up: (midi) => log.push(['gu', midi]),
    },
  });
  router.down('designer', 60, 0.8);
  router.down('generator', 60, 0.4);
  router.up(60);
  assert.deepEqual(log, [
    ['dd', 60, 0.8],
    ['du', 60],
    ['gd', 60, 0.4],
    ['gu', 60],
  ]);
});
