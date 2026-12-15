// The generator keeps its own variations. The designer is a separate body
// until Open in designer copies the chosen partials across.

import { SILENT_MODE_HINT, beginAudio, installGestureUnlock, playSilentUnlock, prepareAudioSession, resumeInGesture, audioContextClass } from './audio-session.js';
import { A4_HZ, ZEBRA_PARTIAL_LIMIT_HZ, audiblePartials, defaultControls, playedFundamental, previewPartials, sanitizeControls } from './engine.js';
import { combHeights, defaultCamera, hitPartial, paintModalView, sliceFromPartial, spaceByLog } from './modal-view.js';
import { bodySignature, hitObjectMode, objectCaption, paintObject } from './object-view.js';
import { applyShapeSound, SHAPE_SOUND } from './mode-solve.js';
import { cachedModes, flatSpec, patternNote, solveMs, trackFlatModes } from './mode-client.js';
import { describePrompt } from './recipes.js';
import { presentShare, shareUrl } from './share.js';
import { renderRing } from './hear-render.js';
import { bindVolume, levelForHear, masterOut, ringSeconds } from './hear-level.js';
import { mountStudio } from './studio.js';
import { pageExportLimit, allowProfileExport, showExportLimitMessage, hideExportLimitMessage } from './export-limit.js';
import { STARTERS } from './recipes.js';
import { readLinkState, writeLinkState } from './link-state.js';
import { midiToHz } from './play-input.js';
import { objectById, searchObjects, sourceLine } from './objects.js';
import { loadObject, rollObject } from './objects-randomize.js';
import { chosenObjectState, objectFromSearchEnter, resolveObject, variationFromLoaded } from './objects-chips.js';
import { assessQuality, createRollHistory, defaultLocks, identityKnobs, pushRoll, redoRoll, rollSound, undoRoll } from './randomize.js';
import { darkerLabel, decayBadgeText, downloadExport, exportFromSound, exportLimit, countExport, countEvent, countPayload, debounceCount, throttleCount, exportMovesRow, leftOutNote, partialsLeftOut, showExportInstructions } from './export-file.js';

const EVERYDAY = [
  'wood block', 'glass bowl', 'gong', 'marimba', 'ceramic bowl', 'prayer bell', 'cowbell',
  'string', 'plate', 'chime', 'wind chime', 'stone', 'bamboo', 'log drum', 'crystal',
  'cymbal', 'flute', 'kalimba', 'handpan', 'wine glass', 'music box', 'anvil', 'cajon',
  'temple block', 'clave', 'vibraphone', 'didgeridoo', 'clarinet', 'typewriter', 'trash can',
  'cardboard box', 'plastic bottle', 'church bell', 'singing bowl', 'thumb piano',
];
const MATERIALS = ['glass', 'wood', 'ice', 'stone', 'metal', 'skin', 'clay', 'water'];
const ADJECTIVES = ['tiny', 'huge', 'broken', 'frozen', 'rusty', 'hollow', 'distant', 'alien', 'underwater'];
const STATES = ['melting', 'burning', 'underwater', 'inside out', 'frozen', 'hollow'];
const ABSTRACTS = [
  'the color of rust',
  'a memory of rain',
  'a memory of thunder',
  'a memory of a bell',
  'distant rain',
  'alien thunder',
];

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

const CLASHES = [
  ['frozen', 'melting'],
  ['frozen', 'burning'],
  ['burning', 'underwater'],
  ['burning', 'ice'],
  ['burning', 'water'],
];

function clashes(left, right) {
  return CLASHES.some(([a, b]) => (left === a && right === b) || (left === b && right === a));
}

function statesFor(adjective, material) {
  const states = STATES.filter((state) => state !== adjective && !clashes(adjective, state) && !clashes(material, state));
  return states.length ? states : ['inside out'];
}

export function highWildPrompts() {
  const prompts = [];
  for (const noun of EVERYDAY) {
    for (const material of MATERIALS) prompts.push(`${noun} made of ${material}`);
    prompts.push(`planet-sized ${noun}`, `a ${noun} the size of a grain of sand`, `${noun} in a cathedral at the bottom of the sea`);
    for (const state of STATES) prompts.push(`${state} ${noun}`);
  }
  prompts.push(...ABSTRACTS);
  for (const adjective of ADJECTIVES) {
    for (const noun of EVERYDAY) {
      for (const material of MATERIALS) {
        for (const state of statesFor(adjective, material)) {
          prompts.push(`${adjective} ${noun} made of ${material}, ${state}`);
        }
      }
    }
  }
  return prompts;
}

export function promptSpaceSize() {
  const everyday = EVERYDAY.length;
  const mid = ADJECTIVES.length * EVERYDAY.length + MATERIALS.length * EVERYDAY.length;
  const high = highWildPrompts().length;
  return { everyday, mid, high, total: everyday + mid + high };
}

export const HIGH_WILDNESS = 0.7;

export function promptForRoll(seed, wildness = 0.3) {
  const rng = mulberry32(Number(seed) || 1);
  const wild = Math.min(1, Math.max(0, Number(wildness) || 0));
  const object = () => pick(rng, EVERYDAY);
  const material = () => pick(rng, MATERIALS);
  const adjective = () => pick(rng, ADJECTIVES);
  const state = () => pick(rng, STATES);
  if (wild < 0.34) return object();
  if (wild < HIGH_WILDNESS) {
    return rng() < 0.55 ? `${adjective()} ${object()}` : `${material()} ${object()}`;
  }
  const roll = rng();
  const noun = object();
  if (roll < 0.07) return `${noun} made of ${material()}`;
  if (roll < 0.13) return `planet-sized ${noun}`;
  if (roll < 0.19) return `a ${noun} the size of a grain of sand`;
  if (roll < 0.26) return `${state()} ${noun}`;
  if (roll < 0.33) return `${noun} in a cathedral at the bottom of the sea`;
  if (roll < 0.38) return pick(rng, ABSTRACTS);
  const adj = adjective();
  const mat = material();
  return `${adj} ${noun} made of ${mat}, ${pick(rng, statesFor(adj, mat))}`;
}

const WILD_BODIES = [
  { name: 'Kelp harp', material: 'water', shape: 'string', preset: 'string', voice: '', size: 'large' },
  { name: 'Glass lung', material: 'glass', shape: 'shell', preset: 'bell', voice: 'glass', size: 'medium' },
  { name: 'Salt drum', material: 'stone', shape: 'membrane', preset: 'membrane', voice: '', size: 'small' },
  { name: 'Rust choir', material: 'metal', shape: 'plate', preset: 'plate', voice: '', size: 'large' },
  { name: 'Paper hive', material: 'cardboard', shape: 'box', preset: 'bar', voice: '', size: 'tiny' },
  { name: 'Bone flute', material: 'stone', shape: 'tube', preset: 'open-pipe', voice: '', size: 'small' },
  { name: 'Amber string', material: 'wood', shape: 'string', preset: 'string', voice: '', size: 'medium' },
  { name: 'Ice harp', material: 'ice', shape: 'string', preset: 'string', voice: '', size: 'large' },
  { name: 'Coral drum', material: 'ceramic', shape: 'membrane', preset: 'membrane', voice: '', size: 'medium' },
  { name: 'Tin forest', material: 'metal', shape: 'bar', preset: 'bar', voice: '', size: 'huge' },
  { name: 'Wax tongue', material: 'plastic', shape: 'bar', preset: 'bar', voice: '', size: 'small' },
  { name: 'Slate wing', material: 'stone', shape: 'plate', preset: 'plate', voice: '', size: 'large' },
  { name: 'Fog horn', material: 'air', shape: 'tube', preset: 'closed-pipe', voice: '', size: 'huge' },
  { name: 'Cork skull', material: 'wood', shape: 'box', preset: 'bar', voice: '', size: 'medium' },
  { name: 'Lead petal', material: 'metal', shape: 'plate', preset: 'plate', voice: '', size: 'tiny' },
  { name: 'Silk membrane', material: 'skin', shape: 'membrane', preset: 'membrane', voice: '', size: 'large' },
  { name: 'Charcoal block', material: 'wood', shape: 'bar', preset: 'bar', voice: '', size: 'small' },
  { name: 'Mercury drop', material: 'metal', shape: 'shell', preset: 'bell', voice: '', size: 'tiny' },
  { name: 'Linen drum', material: 'skin', shape: 'membrane', preset: 'membrane', voice: '', size: 'medium' },
  { name: 'Quartz thorn', material: 'glass', shape: 'bar', preset: 'bar', voice: 'crystal', size: 'small' },
  { name: 'Ash cradle', material: 'ceramic', shape: 'shell', preset: 'bell', voice: '', size: 'medium' },
  { name: 'Rubber moon', material: 'rubber', shape: 'shell', preset: 'bell', voice: '', size: 'large' },
  { name: 'Helium jar', material: 'air', shape: 'box', preset: 'bar', voice: '', size: 'small' },
  { name: 'Obsidian cup', material: 'stone', shape: 'shell', preset: 'bell', voice: '', size: 'small' },
  { name: 'Driftwood harp', material: 'wood', shape: 'string', preset: 'string', voice: '', size: 'large' },
  { name: 'Boiler heart', material: 'metal', shape: 'box', preset: 'bar', voice: '', size: 'huge' },
  { name: 'Velvet anvil', material: 'skin', shape: 'bar', preset: 'bar', voice: '', size: 'medium' },
  { name: 'Thunder nail', material: 'metal', shape: 'bar', preset: 'bar', voice: '', size: 'tiny' },
  { name: 'Spider wire', material: 'string', shape: 'string', preset: 'string', voice: '', size: 'tiny' },
  { name: 'Marble lung', material: 'stone', shape: 'shell', preset: 'bell', voice: '', size: 'large' },
  { name: 'Radio ghost', material: 'void', shape: 'plate', preset: 'plate', voice: '', size: 'medium' },
  { name: 'Kiln door', material: 'ceramic', shape: 'plate', preset: 'plate', voice: '', size: 'large' },
  { name: 'Moth wing', material: 'plastic', shape: 'membrane', preset: 'membrane', voice: '', size: 'tiny' },
  { name: 'Subway brake', material: 'metal', shape: 'plate', preset: 'plate', voice: '', size: 'huge' },
  { name: 'Clock lung', material: 'metal', shape: 'box', preset: 'bar', voice: '', size: 'small' },
  { name: 'Sand organ', material: 'stone', shape: 'tube', preset: 'open-pipe', voice: '', size: 'large' },
];

const WILD_TEMPLATES = [
  [1, 1.09, 1.2, 1.34, 7.2, 16],
  [1, 6.2, 16, 34],
  [1, 2.02, 2.98, 4.05, 5.1, 6.4],
  [1, 1.35, 2.4, 9.5, 11.2, 30],
  [1, 1.5, 2.3, 3.6, 5.8, 9.4],
  [1, 3.2, 5.5, 9.1, 14.4],
  [1, 4.4, 11, 26],
  [1, 1.7, 3.1, 6.4, 13, 27],
];

const BLEND_VOICES = [
  { preset: 'bar', voice: '', count: 6 },
  { preset: 'bell', voice: '', count: 7 },
  { preset: 'plate', voice: '', count: 7 },
  { preset: 'membrane', voice: '', count: 6 },
  { preset: 'string', voice: '', count: 7 },
  { preset: 'plate', voice: 'glass', count: 6 },
  { preset: 'plate', voice: 'crystal', count: 7 },
];

function copyPartial(partial) {
  return { ratio: partial.ratio, gainDb: partial.gainDb, decay: partial.decay };
}

function spacePartials(partials) {
  const sorted = partials.filter((partial) => partial.ratio > 0).sort((a, b) => a.ratio - b.ratio);
  const kept = [];
  for (const partial of sorted) {
    const prev = kept[kept.length - 1];
    if (prev && Math.abs(1200 * Math.log2(partial.ratio / prev.ratio)) < 40) continue;
    kept.push(partial);
    if (kept.length === 10) break;
  }
  return kept;
}

function logPitch(rng) {
  const t = rng();
  return 0.25 * 16 ** t;
}

function shapeWild(base, rng, familyIndex = null) {
  const lists = [base];
  const extras = rng() > 0.42 ? 2 : 1;
  for (let i = 0; i < extras; i++) {
    const spec = pick(rng, BLEND_VOICES);
    lists.push(previewPartials(sanitizeControls({
      preset: spec.preset,
      voice: spec.voice,
      count: spec.count,
      stiffness: 0.05 + rng() * 0.9,
      brightness: rng() * 1.6 - 0.8,
      damping: 0.05 + rng() * 0.85,
      seed: 1 + Math.floor(rng() * 9000),
    })));
  }
  let donors = spacePartials(lists.flat().map(copyPartial));
  if (donors.length < 5) return null;
  const count = 6 + Math.floor(rng() * 3);
  const family = donors.slice(0, count);
  while (family.length < count) family.push(donors[family.length % donors.length]);
  const template = WILD_TEMPLATES[(familyIndex == null ? Math.floor(rng() * WILD_TEMPLATES.length) : familyIndex) % WILD_TEMPLATES.length];
  const root = 0.55 + rng() * 1.1;
  let partials = family.slice(0, template.length).map((partial, index) => ({
    ...partial,
    ratio: root * template[index] * (0.97 + rng() * 0.06),
  }));
  partials = spacePartials(partials.sort((a, b) => a.ratio - b.ratio));
  if (partials.length < 4) return null;
  const decayMode = rng();
  const floorRatio = partials[0].ratio;
  partials = partials.map((partial, index) => {
    const high = partial.ratio > floorRatio * 6;
    let decay;
    if (high || decayMode < 0.3) decay = 0.05 + rng() * 0.12;
    else if (decayMode < 0.7) decay = index % 2 === 0 ? 0.05 + rng() * 0.12 : 18 + rng() * 12;
    else decay = 0.4 + rng() * 4;
    return { ...partial, decay: Math.min(30, Math.max(0.05, decay)) };
  });
  const loud = rng() < 0.6 ? partials.length - 1 : Math.floor(rng() * Math.min(3, partials.length));
  partials = partials.map((partial, index) => ({
    ...partial,
    gainDb: index === loud ? 0 : (partial.ratio > floorRatio * 6 ? -14 - rng() * 10 : -5 - rng() * 12),
  }));
  return partials;
}

function applyWildPlan(partials, controls) {
  const tilt = Number(controls?.variationTilt) || 0;
  const decayMul = Number(controls?.variationDecay) || 1;
  const lift = Number(controls?.variationLift) || 0;
  const floor = Math.min(...partials.map((partial) => partial.ratio));
  const longest = Math.max(...partials.map((partial) => partial.decay));
  let next = partials.map((partial) => {
    const octaves = Math.log2(Math.max(partial.ratio, 1e-9) / floor);
    let decay = Math.min(30, Math.max(0.05, partial.decay * decayMul));
    if (lift && partial.decay < longest * 0.92) decay = Math.min(30, Math.max(decay, longest * lift));
    const high = partial.ratio > floor * 6;
    if (high && decay > 1.6 && tilt > 0) decay = 0.4;
    return { ...partial, gainDb: partial.gainDb + tilt * octaves, decay };
  });
  const peak = Math.max(...next.map((partial) => partial.gainDb));
  next = next.map((partial) => ({ ...partial, gainDb: partial.gainDb - peak }));
  const loudest = next.reduce((best, partial) => (partial.gainDb > best.gainDb ? partial : best), next[0]);
  return next.map((partial) => (
    partial === loudest
      ? { ...partial, gainDb: 0 }
      : { ...partial, gainDb: Math.min(partial.gainDb, -3.2) }
  ));
}

export function wildenVariation(variation, seed, wildness, familyIndex = null) {
  const rng = mulberry32((Number(seed) || 1) ^ 0x9e3779b9);
  const controls = sanitizeControls(variation.controls || {});
  const base = previewPartials(controls);
  let partials = null;
  let detune = 0;
  let position = variation.position ?? 0.18;
  for (let attempt = 0; attempt < 28 && !partials; attempt++) {
    const candidate = shapeWild(base, rng, familyIndex);
    if (!candidate) continue;
    detune = (rng() * 1.1 - 0.55) * Math.min(1, wildness);
    position = 0.04 + rng() * 0.78;
    const knobs = { detune, density: candidate.length, position, absorb: 0, decay: 0 };
    const quality = assessQuality(candidate, knobs);
    if (quality.ok) partials = candidate;
  }
  if (!partials) partials = spacePartials(base.map(copyPartial)).slice(0, 8);
  const pitch = logPitch(rng);
  return {
    ...variation,
    position,
    detune,
    partials: partials.map(copyPartial),
    controls: sanitizeControls({ ...controls, pitchScale: pitch, decayScale: 0.25 + rng() * 3.5 }),
  };
}

export function nudgeVariation(variation, seed, wildness) {
  const rng = mulberry32((Number(seed) || 1) ^ 0x51f1);
  const controls = sanitizeControls(variation.controls || {});
  const built = previewPartials(controls).map(copyPartial);
  const fund = built[0]?.ratio || 1;
  const stretch = 1 + (rng() * 2 - 1) * 0.22 * (wildness / 0.7);
  const decayGain = 0.3 + rng() * 2.5;
  let partials = spacePartials(built.map((partial) => ({
    ...partial,
    ratio: fund * (partial.ratio / fund) ** stretch,
    decay: Math.min(30, Math.max(0.05, partial.decay * decayGain)),
  })));
  const pitch = (controls.pitchScale || 1) * (0.62 + rng() * 0.9);
  const next = {
    ...variation,
    partials,
    controls: sanitizeControls({ ...controls, pitchScale: pitch }),
  };
  const quality = assessQuality(partials, { detune: 0, density: partials.length, position: next.position || 0.18 });
  if (!quality.ok) {
    return {
      ...variation,
      controls: sanitizeControls({ ...controls, pitchScale: pitch, decayScale: (controls.decayScale || 1) * decayGain }),
    };
  }
  return next;
}

function shiftWildPartials(partials, delta) {
  const floor = Math.min(...partials.map((partial) => partial.ratio));
  const longest = Math.max(...partials.map((partial) => partial.decay));
  let next = partials.map((partial) => {
    const octaves = Math.log2(Math.max(partial.ratio, 1e-9) / floor);
    let decay = Math.min(30, Math.max(0.05, partial.decay * delta.decay));
    if (delta.lift && partial.decay < longest * 0.92) {
      decay = Math.min(30, Math.max(decay, partial.decay + (longest - partial.decay) * delta.lift));
    }
    return { ...partial, gainDb: partial.gainDb + delta.tilt * octaves, decay };
  });
  const peak = Math.max(...next.map((partial) => partial.gainDb));
  next = next.map((partial) => ({ ...partial, gainDb: partial.gainDb - peak }));
  const loudest = next.reduce((best, partial) => (partial.gainDb > best.gainDb ? partial : best), next[0]);
  next = next.map((partial) => (
    partial === loudest
      ? { ...partial, gainDb: 0 }
      : { ...partial, gainDb: Math.min(partial.gainDb, -3.2) }
  ));
  // A long high partial only fails the gate when it is also loud. Quiet highs keep their tail.
  return next.map((partial) => (
    partial.ratio > floor * 6 && partial.decay > 2 && partial.gainDb > -8
      ? { ...partial, decay: 1.5 }
      : partial
  ));
}

function keepWildBody(source, card) {
  const from = source.controls || {};
  const to = card.controls || {};
  const delta = {
    tilt: (to.variationTilt || 0) - (from.variationTilt || 0),
    decay: (to.variationDecay || 1) / (from.variationDecay || 1),
    lift: (to.variationLift || 0) - (from.variationLift || 0),
  };
  const knobs = { detune: source.detune || 0, density: source.partials.length, position: source.position || 0.18 };
  let partials = shiftWildPartials(source.partials, delta);
  if (!assessQuality(partials, knobs).ok) {
    partials = shiftWildPartials(source.partials, {
      tilt: delta.tilt * 0.45,
      decay: 1 + (delta.decay - 1) * 0.45,
      lift: delta.lift * 0.45,
    });
  }
  if (!assessQuality(partials, knobs).ok) partials = source.partials.map(copyPartial);
  return {
    ...card,
    partials: partials.map(copyPartial),
    position: source.position,
    detune: source.detune || 0,
    controls: sanitizeControls({ ...to, pitchScale: to.pitchScale || from.pitchScale || 1 }),
  };
}

export function dressVariations(variations, seed, wildness, source = null, familyIndex = null) {
  if (source?.partials?.length) return variations.map((card) => keepWildBody(source, card));
  const amount = Math.min(1, Math.max(0, Number(wildness) || 0));
  if (amount >= HIGH_WILDNESS) {
    const base = wildenVariation(variations[0], seed, amount, familyIndex);
    return variations.map((card, index) => {
      const partials = index === 0 ? base.partials : applyWildPlan(base.partials, card.controls);
      const knobs = { detune: base.detune || 0, density: partials.length, position: base.position || 0.18 };
      const quality = assessQuality(partials, knobs);
      return {
        ...card,
        partials: quality.ok ? partials.map(copyPartial) : base.partials.map(copyPartial),
        position: base.position,
        detune: base.detune || 0,
        controls: sanitizeControls({ ...card.controls, pitchScale: base.controls.pitchScale }),
      };
    });
  }
  if (amount >= 0.34) {
    return variations.map((variation, index) => nudgeVariation(variation, seed + index * 17, amount));
  }
  return variations;
}

export function snapshotVariation(variation) {
  const controls = sanitizeControls(variation?.controls || variation || {});
  const explicit = Number(variation?.fundamental);
  const fundamental = explicit > 0 ? explicit : playedFundamental(controls.pitchScale);
  const built = variation?.partials?.length
    ? variation.partials
    : audiblePartials(previewPartials(controls), { fundamental, sampleRate: 48000, limitHz: exportLimit(variation).limitHz });
  const partials = built.map((partial) => ({
    ratio: partial.ratio,
    gainDb: partial.gainDb,
    decay: partial.decay,
  }));
  return {
    name: variation?.name || 'Modal profile',
    controls,
    partials,
    fundamental,
    exciter: variation?.exciter || 'mallet',
    hardness: variation?.hardness ?? 0.5,
    position: variation?.position ?? 0.18,
    detune: variation?.detune || 0,
    velocity: variation?.velocity ?? 0.8,
    material: variation?.material || '',
    shape: variation?.shape || '',
    size: variation?.size || '',
    voice: controls.voice || '',
    preset: controls.preset,
    objectName: variation?.objectName || variation?.name || '',
    objectId: variation?.objectId || '',
    referenceHz: Number(variation?.referenceHz || variation?.refHz) > 0
      ? Number(variation.referenceHz || variation.refHz)
      : 0,
  };
}

function restingSnap() {
  const controls = { ...defaultControls(), preset: 'bar', voice: '' };
  return {
    name: 'Bar',
    objectName: 'Bar',
    preset: 'bar',
    shape: 'bar',
    material: 'metal',
    size: 'medium',
    voice: '',
    controls,
    partials: previewPartials(controls).slice(0, 8).map((partial) => ({
      ratio: partial.ratio,
      gainDb: partial.gainDb,
      decay: partial.decay,
    })),
  };
}

// The list the export reads for this sound: the snapshot's rows, which carry
// any shape-solved ratios. A described body's snapshot is already cut at
// 6 kHz, so for those the export input is the full body it was cut from.
function exportInput(snap, variation) {
  return variation?.partials?.length ? snap.partials : previewPartials(snap.controls);
}

function leftOutOptions(snap) {
  return { fundamental: snap.fundamental, sampleRate: 48000, referenceHz: snap.referenceHz || undefined, limitHz: exportLimit(snap).limitHz };
}

// Audible rows of that list the 6 kHz limit keeps out of the file.
export function leftOutForSnap(snap, variation) {
  return partialsLeftOut(exportInput(snap, variation), leftOutOptions(snap));
}

export function leftOutText(snap, variation) {
  const count = leftOutForSnap(snap, variation);
  const moved = exportMovesRow(exportInput(snap, variation), leftOutOptions(snap));
  return { count, moved, note: leftOutNote(count, { moved, limitHz: leftOutOptions(snap).limitHz }), label: darkerLabel(variation || snap, count) };
}

export function createGeneratorSession() {
  return { past: [], future: [], turn: null, seed: 1 };
}

export function loadGeneratorTurn(session, prompt) {
  if (session.turn) {
    session.past.push(session.turn);
    if (session.past.length > 12) session.past.shift();
  }
  session.future = [];
  const variations = describePrompt(prompt);
  session.turn = { prompt, variations, selected: 0 };
  return session.turn;
}

export function selectGenerator(session, index) {
  if (!session.turn) return null;
  const count = session.turn.variations.length;
  session.turn.selected = Math.max(0, Math.min(count - 1, index));
  return session.turn.variations[session.turn.selected];
}

export function undoGenerator(session) {
  if (!session.past.length) return null;
  if (session.turn) session.future.push(session.turn);
  session.turn = session.past.pop();
  return session.turn;
}

export function redoGenerator(session) {
  if (!session.future.length) return null;
  if (session.turn) session.past.push(session.turn);
  session.turn = session.future.pop();
  return session.turn;
}

function nextFamily(session, seed) {
  const count = WILD_TEMPLATES.length;
  if (session.familyCursor == null) session.familyCursor = Math.abs(Number(seed) || 1) % count;
  else session.familyCursor = (session.familyCursor + 1) % count;
  return session.familyCursor;
}

function nextWildBody(session, seed) {
  const rng = mulberry32((Number(seed) || 1) ^ 0x51ed);
  const recent = new Set(session.recentWild || []);
  const pool = WILD_BODIES.filter((body) => !recent.has(body.name));
  const body = pick(rng, pool.length ? pool : WILD_BODIES);
  session.recentWild = [...(session.recentWild || []), body.name].slice(-24);
  return body;
}

function stampWild(variations, body) {
  const noun = body.name;
  return variations.map((card, index) => ({
    ...card,
    name: index === 0 ? noun
      : index === 1 ? `Bright ${noun.toLowerCase()}`
      : index === 2 ? `Dark ${noun.toLowerCase()}`
      : index === 3 ? `Long ${noun.toLowerCase()}`
      : card.name,
    objectName: noun,
    material: body.material,
    shape: body.shape,
    size: body.size,
    reading: `${noun}: a ${body.size} ${body.material} ${body.shape}.`,
    line: card.line || `A ${body.size} ${body.material} ${body.shape}.`,
    controls: sanitizeControls({ ...card.controls, preset: body.preset, voice: body.voice || '' }),
  }));
}

export function makeWildCard(session, seed) {
  const body = nextWildBody(session, seed);
  const family = nextFamily(session, seed);
  const base = {
    name: body.name,
    objectName: body.name,
    material: body.material,
    shape: body.shape,
    size: body.size,
    controls: sanitizeControls({
      preset: body.preset,
      voice: body.voice || '',
      stiffness: 0.35,
      brightness: 0,
      damping: 0.3,
      oddEven: 0,
      seed: Math.abs(Number(seed) || 1) % 9000,
    }),
    exciter: 'mallet',
    hardness: 0.42,
    position: 0.2,
    velocity: 0.8,
  };
  return stampWild([wildenVariation(base, seed, 1, family)], body)[0];
}

export function rollGenerator(session, { wildness = 0.3, seed, object } = {}) {
  const nextSeed = Number.isFinite(seed) ? seed : (session.seed = (session.seed + 1) >>> 0);
  const chosen = resolveObject(object);
  if (chosen) {
    const rolled = rollObject({
      object: chosen,
      current: session.objectKnobs,
      amount: 1,
      wildness,
      seed: nextSeed,
    });
    session.objectId = chosen.id;
    session.objectKnobs = rolled.knobs;
    const variation = variationFromLoaded(chosen, rolled);
    if (session.turn) {
      session.past.push(session.turn);
      if (session.past.length > 12) session.past.shift();
    }
    session.future = [];
    session.turn = { prompt: chosen.name, variations: [variation], selected: 0 };
    return { prompt: chosen.name, turn: session.turn };
  }
  const amount = Math.min(1, Math.max(0, Number(wildness) || 0));
  if (amount >= HIGH_WILDNESS) {
    const body = nextWildBody(session, nextSeed);
    const family = nextFamily(session, nextSeed);
    const prompt = body.name;
    const seedVar = {
      name: body.name,
      objectName: body.name,
      material: body.material,
      shape: body.shape,
      size: body.size,
      line: `A ${body.size} ${body.material} ${body.shape}.`,
      controls: sanitizeControls({
        preset: body.preset,
        voice: body.voice || '',
        stiffness: 0.35,
        brightness: 0,
        damping: 0.3,
        oddEven: 0,
        seed: Math.abs(nextSeed) % 9000,
      }),
      exciter: 'mallet',
      hardness: 0.42,
      position: 0.2,
      velocity: 0.8,
    };
    const wild = wildenVariation(seedVar, nextSeed, amount, family);
    const plans = [
      {},
      { variation: 'bright', variationTilt: 14, variationDecay: 1, variationLift: 0 },
      { variation: 'dark', variationTilt: -12, variationDecay: 0.65, variationLift: 0 },
      { variation: 'long', variationTilt: 0, variationDecay: 1.6, variationLift: 0.4 },
    ];
    const cards = plans.map((plan) => {
      const controls = sanitizeControls({ ...wild.controls, ...plan });
      const partials = plan.variation ? applyWildPlan(wild.partials, controls) : wild.partials;
      const knobs = { detune: wild.detune || 0, density: partials.length, position: wild.position || 0.18 };
      const quality = assessQuality(partials, knobs);
      return {
        ...wild,
        partials: (quality.ok ? partials : wild.partials).map(copyPartial),
        controls,
      };
    });
    const variations = stampWild(cards, body);
    if (session.turn) {
      session.past.push(session.turn);
      if (session.past.length > 12) session.past.shift();
    }
    session.future = [];
    session.turn = { prompt, variations, selected: 0 };
    return { prompt, turn: session.turn };
  }
  const prompt = promptForRoll(nextSeed, amount);
  const turn = loadGeneratorTurn(session, prompt);
  if (amount >= 0.34) {
    turn.variations = dressVariations(turn.variations, nextSeed, amount);
    session.turn = turn;
  }
  return { prompt, turn };
}

export function currentSnapshot(session) {
  const variation = session.turn?.variations?.[session.turn.selected];
  return variation ? snapshotVariation(variation) : null;
}

export function createDesignerSession() {
  const controls = defaultControls();
  return {
    partials: previewPartials(controls).map((partial) => ({ ...partial })),
    knobs: identityKnobs(),
    history: createRollHistory(),
  };
}

export function randomizeDesigner(session, seed, { material = 'any', wildness = 0.3, amount = 1 } = {}) {
  const current = {
    partials: session.partials.map((partial) => ({ ...partial })),
    knobs: { ...session.knobs },
  };
  pushRoll(session.history, current);
  const rolled = rollSound({
    base: session.partials,
    current: session.knobs,
    material,
    amount,
    wildness,
    locks: defaultLocks(),
    seed,
  });
  session.knobs = { ...rolled.knobs };
  session.partials = rolled.partials.map((partial) => ({ ...partial }));
  return rolled;
}

export function undoDesigner(session) {
  const restored = undoRoll(session.history, {
    partials: session.partials.map((partial) => ({ ...partial })),
    knobs: { ...session.knobs },
  });
  if (!restored) return null;
  session.partials = restored.partials.map((partial) => ({ ...partial }));
  session.knobs = { ...restored.knobs };
  return restored;
}

export function redoDesigner(session) {
  const restored = redoRoll(session.history, {
    partials: session.partials.map((partial) => ({ ...partial })),
    knobs: { ...session.knobs },
  });
  if (!restored) return null;
  session.partials = restored.partials.map((partial) => ({ ...partial }));
  session.knobs = { ...restored.knobs };
  return restored;
}

export function handoffPayload(session) {
  const snap = currentSnapshot(session);
  if (!snap) return null;
  return {
    name: snap.name,
    controls: { ...snap.controls },
    partials: snap.partials.map((partial) => ({ ...partial })),
    exciter: snap.exciter,
    hardness: snap.hardness,
    position: snap.position,
    detune: snap.detune || 0,
    velocity: snap.velocity,
    fundamental: snap.fundamental,
    referenceHz: snap.referenceHz || 0,
    objectId: snap.objectId || '',
  };
}

function paintObjectCanvas(canvas, snap, { selected = -1, age = null, solvedModes = null } = {}) {
  if (!canvas || canvas.hidden) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = canvas.clientWidth || 420;
  const height = canvas.clientHeight || 280;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const style = getComputedStyle(document.documentElement);
  const read = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
  const body = snap || restingSnap();
  paintObject(ctx, {
    width,
    height,
    body,
    partials: body.partials || [],
    selected,
    age,
    now: performance.now(),
    solvedModes,
    colors: {
      card: read('--card', '#fbf8f2'),
      accent: read('--accent', '#d4421c'),
      ink: read('--fg', '#1f1d1a'),
    },
  });
}

// The 3D preview spaces partials in equal steps. A click has to use that
// same spacing, not the log of the ratio.
export function previewHitSlices(partials, position = 0.18) {
  const slices = (partials || []).map((partial) => sliceFromPartial(partial, 1));
  spaceByLog(slices);
  return combHeights(slices, position);
}

// Canvases inside a hidden tab are not painted. The latest paint waits
// here and runs when the tab is shown.
const pendingPreviews = new Map();

function previewOffScreen(canvas) {
  return typeof canvas.getClientRects === 'function' && canvas.getClientRects().length === 0;
}

function repaintPendingPreviews() {
  for (const [canvas, paint] of pendingPreviews) {
    if (previewOffScreen(canvas)) continue;
    pendingPreviews.delete(canvas);
    paint();
  }
}

function paintPreview(canvas, partials, options = {}) {
  if (!canvas) return;
  if (previewOffScreen(canvas)) {
    pendingPreviews.set(canvas, () => paintPreview(canvas, partials, options));
    return;
  }
  pendingPreviews.delete(canvas);
  const { detune = 0, position = 0.18, selected = -1 } = options;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = canvas.clientWidth || 420;
  const height = canvas.clientHeight || 280;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const style = getComputedStyle(document.documentElement);
  const read = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
  paintModalView(ctx, partials, {
    width,
    height,
    camera: defaultCamera(),
    style: 'fast',
    colors: {
      card: read('--card', '#fbf8f2'),
      bg: read('--bg', '#f2ede3'),
      line: read('--line', '#d8d0c1'),
      accent: read('--accent', '#d4421c'),
      muted: read('--muted', '#6a655c'),
      ink: read('--fg', '#1f1d1a'),
      font: getComputedStyle(document.body).fontFamily,
    },
    invertPanel: true,
    selected,
    detune,
    position,
    now: performance.now(),
  });
}

// Rows Hear plays. Frequency only: 6 kHz at the reference pitch, else A4,
// plus Nyquist, the same cut the file uses. Decays stay as they are on the
// snapshot. ringSeconds still caps playback at 32 s. No substitute row.
export function partialsForHear(snap, sampleRate = 48000) {
  const rate = sampleRate > 0 ? sampleRate : 48000;
  const nyquist = rate / 2;
  const note = snap?.fundamental > 0 ? snap.fundamental : A4_HZ;
  const capAt = snap?.referenceHz > 0 ? snap.referenceHz : A4_HZ;
  // Same cut as the file: 14 kHz for the bright metals, 6 kHz otherwise.
  const limit = exportLimit(snap).limitHz;
  const kept = [];
  for (const partial of snap?.partials || []) {
    if (!(partial.ratio > 0)) continue;
    if (partial.ratio * capAt > limit) continue;
    if (partial.ratio * note > nyquist) continue;
    kept.push({ ...partial });
  }
  kept.sort((a, b) => a.ratio - b.ratio);
  return kept;
}

// Samples Hear would play, or null when the frequency cut leaves no rows.
// Null means stay quiet: do not render or level a silent buffer.
export function bufferForHear(snap, sampleRate = 48000) {
  const partials = partialsForHear(snap, sampleRate);
  if (!partials.length) return null;
  const seconds = ringSeconds(partials, { fundamental: snap?.fundamental, sampleRate });
  return levelForHear(renderRing(partials, {
    fundamental: snap?.fundamental,
    sampleRate,
    seconds,
  }), sampleRate, { seconds });
}

// Stop the ring that is already playing. A quiet Hear (no rows left under
// the frequency cut) has to do this too, or that ring continues.
// A ring with its own level node fades to zero over about 4 ms first, so a
// retrigger does not leave a step in the output; without one it stops at once.
export const RETRIGGER_FADE_S = 0.004;
export function stopPreviousHear(audioState, samples) {
  const { source, level, ctx } = audioState || {};
  try {
    if (source && level?.gain && typeof level.gain.linearRampToValueAtTime === 'function' && Number.isFinite(ctx?.currentTime)) {
      const now = ctx.currentTime;
      level.gain.cancelScheduledValues(now);
      level.gain.setValueAtTime(level.gain.value, now);
      level.gain.linearRampToValueAtTime(0, now + RETRIGGER_FADE_S);
      source.stop(now + RETRIGGER_FADE_S + 0.002);
    } else source?.stop();
  } catch { /* already stopped */ }
  if (samples) return true;
  if (audioState) {
    audioState.source = null;
    audioState.level = null;
  }
  return false;
}

// A key played far above the sound's own pitch pushes rows into the 16 to 21
// kHz range, where they are mostly inaudible but still count toward Hear's
// level. The key path drops rows above KEY_TOP_HZ at the played pitch and always
// keeps the lowest row. Hear and exports never use this.
export const KEY_TOP_HZ = 16000;
export function trimKeyRows(partials, playedHz, topHz = KEY_TOP_HZ) {
  const rows = Array.isArray(partials) ? partials : [];
  if (!(playedHz > 0) || !rows.length) return rows;
  const kept = rows.filter((row) => row.ratio * playedHz <= topHz);
  if (kept.length) return kept.length === rows.length ? rows : kept;
  const lowest = rows.reduce((a, b) => (b.ratio < a.ratio ? b : a));
  return [lowest];
}

// gain scales a played note (MIDI velocity); Hear itself passes 1.
function playSnapshot(audioState, snap, gain = 1) {
  const AudioCtx = audioContextClass();
  if (!AudioCtx || !snap?.partials?.length) return;
  prepareAudioSession();
  if (!audioState.ctx) audioState.ctx = new AudioCtx();
  const ctx = audioState.ctx;
  const resumed = resumeInGesture(ctx);
  playSilentUnlock(ctx);
  Promise.resolve(resumed).then(() => {
    const hint = audioState.hint;
    if (!hint) return;
    hint.textContent = (ctx.state === 'suspended' || ctx.state === 'interrupted') ? SILENT_MODE_HINT : '';
  }).catch(() => {
    if (audioState.hint) audioState.hint.textContent = SILENT_MODE_HINT;
  });
  // Ring to the -60 dB point (32 s at most), at preview loudness, faded at the end.
  // No rows under the frequency cut: stop the previous ring, then stay quiet.
  const samples = bufferForHear(snap, ctx.sampleRate);
  if (!stopPreviousHear(audioState, samples)) return;
  const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
  if (buffer.copyToChannel) buffer.copyToChannel(samples, 0);
  else buffer.getChannelData(0).set(samples);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const out = masterOut(ctx) || ctx.destination;
  // Every ring gets its own level node: MIDI velocity sets it, and the next
  // Hear fades it out (stopPreviousHear) instead of cutting the ring.
  const level = ctx.createGain();
  level.gain.value = gain > 0 && gain < 1 ? gain : 1;
  level.connect(out);
  source.connect(level);
  source.start();
  audioState.source = source;
  audioState.level = level;
}

export function mountGenerator(root, { openInDesigner } = {}) {
  pageExportLimit(); // starts the members check at page load
  const flatTrack = trackFlatModes(() => paintCurrent(null));
  if (!root || typeof document === 'undefined') return null;
  const canvas = root.querySelector('[data-gen-view]');
  const objectCanvas = root.querySelector('[data-gen-object]');
  const audioState = { ctx: null, source: null, hint: root.querySelector('[data-gen-audio]'), snap: null, selected: -1, hover: -1, strike: 0, frame: 0 };
  let seed = 1;

  function hotIndex() {
    return audioState.hover >= 0 ? audioState.hover : audioState.selected;
  }

  function paintCurrent(age = null) {
    const snap = audioState.snap;
    if (SHAPE_SOUND && snap) {
      const modes = cachedModes(snap);
      const shaped = applyShapeSound(snap.partials, modes);
      if (shaped !== snap.partials) {
        snap.partials = shaped;
        const variation = controller?.current?.();
        if (variation?.partials) {
          variation.partials = shaped.map((partial) => ({
            ratio: partial.ratio,
            gainDb: partial.gainDb,
            decay: partial.decay,
          }));
        }
        // The export now reads the solved rows, so the badge and note follow.
        showExportInfo(snap, variation);
      }
    }
    const hot = hotIndex();
    if (snap && !canvas?.hidden) paintPreview(canvas, snap.partials, { ...snap, selected: hot });
    const shown = snap || restingSnap();
    const sig = bodySignature(shown, shown.partials);
    if (audioState.shown && audioState.shown.sig !== sig) {
      audioState.fade = { from: audioState.shown, t0: performance.now() };
    }
    const blend = audioState.fade ? Math.min(1, (performance.now() - audioState.fade.t0) / 250) : 1;
    const solvedModes = flatTrack(shown);
    if (objectCanvas) {
      objectCanvas.dataset.pattern = !flatSpec(shown) ? 'stylized' : solvedModes ? 'solved' : 'solving';
      const ms = solveMs(shown);
      if (ms != null) objectCanvas.dataset.solveMs = String(Math.round(ms));
    }
    paintObjectCanvas(objectCanvas, blend < 1 ? audioState.fade.from.body : shown, { selected: hot, age, solvedModes: blend < 1 ? null : solvedModes });
    if (blend < 1 && objectCanvas && !objectCanvas.hidden) {
      if (!audioState.fadeCanvas) audioState.fadeCanvas = document.createElement('canvas');
      audioState.fadeCanvas.width = objectCanvas.width;
      audioState.fadeCanvas.height = objectCanvas.height;
      const fadeCtx = audioState.fadeCanvas.getContext('2d');
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      fadeCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paintObject(fadeCtx, {
        width: objectCanvas.clientWidth || 420,
        height: objectCanvas.clientHeight || 280,
        body: shown,
        partials: shown.partials || [],
        selected: hot,
        age,
        now: performance.now(),
        solvedModes,
        colors: {
          card: '#fbf8f2',
          accent: '#d4421c',
          ink: '#1f1d1a',
        },
      });
      const ctx = objectCanvas.getContext('2d');
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = blend < 0.5 ? 2 * blend * blend : 1 - ((-2 * blend + 2) ** 2) / 2;
      ctx.drawImage(audioState.fadeCanvas, 0, 0);
      ctx.restore();
    } else audioState.fade = null;
    audioState.shown = { sig, body: shown, partials: shown.partials };
    const caption = root.querySelector('[data-gen-caption]');
    if (caption) {
      caption.hidden = !objectCanvas || objectCanvas.hidden;
      const base = objectCaption(shown, { selected: hot, count: (shown.partials || []).length });
      const note = patternNote(flatSpec(shown), cachedModes(shown) ? 'ready' : 'pending');
      caption.textContent = [base, note].filter(Boolean).join(' ');
    }
    if (blend < 1) requestAnimationFrame(() => paintCurrent(age));
  }

  function kickGenObject() {
    if (!objectCanvas || objectCanvas.hidden || audioState.frame) return;
    const frame = () => {
      const age = audioState.strike ? (performance.now() - audioState.strike) / 1000 : null;
      paintCurrent(audioState.strike ? age : null);
      const alive = audioState.strike && (audioState.snap?.partials || []).some((partial) => age < Math.max(0.4, partial.decay || 0.2) * 1.2);
      if (alive) audioState.frame = requestAnimationFrame(frame);
      else {
        audioState.frame = 0;
        if (audioState.strike) {
          audioState.strike = 0;
          paintCurrent(null);
        }
        ensureGenIdle();
      }
    };
    audioState.frame = requestAnimationFrame(frame);
  }

  function objectOnScreen() {
    return Boolean(objectCanvas && !objectCanvas.hidden && !root.hidden);
  }

  function ensureGenIdle() {
    if (audioState.idle || audioState.frame || !objectOnScreen()) return;
    const frame = () => {
      if (!objectOnScreen() || audioState.frame) {
        audioState.idle = 0;
        return;
      }
      paintCurrent(null);
      audioState.idle = requestAnimationFrame(frame);
    };
    audioState.idle = requestAnimationFrame(frame);
  }
  new MutationObserver(() => {
    if (!root.hidden) repaintPendingPreviews();
    if (!objectOnScreen()) {
      if (audioState.idle) cancelAnimationFrame(audioState.idle);
      audioState.idle = 0;
      return;
    }
    ensureGenIdle();
  }).observe(root, { attributes: true, attributeFilter: ['hidden'] });

  const hearButton = root.querySelector('[data-gen-hear]');
  const exportHint = root.querySelector('[data-gen-export-hint]');
  const exportWhere = root.querySelector('[data-gen-export-where]');
  const decayBadge = root.querySelector('[data-gen-decay-badge]');
  const cutoff = root.querySelector('[data-gen-cutoff-note]');
  const darker = root.querySelector('[data-gen-darker]');

  // The Decay knob, the hint and the 6 kHz note follow the sound on screen,
  // before any export.
  function showExportInfo(snap, variation = controller?.current?.()) {
    const exported = exportFromSound(snap);
    if (decayBadge) {
      decayBadge.textContent = decayBadgeText(exported);
      decayBadge.hidden = false;
    }
    if (exportHint) {
      exportHint.textContent = exported.hint;
      exportHint.hidden = false;
    }
    const left = leftOutText(snap, variation);
    if (cutoff) {
      cutoff.textContent = left.note;
      cutoff.hidden = !left.note;
    }
    if (darker) {
      darker.textContent = left.label;
      darker.hidden = !left.label;
    }
    if (exportWhere) exportWhere.hidden = true;
  }

  // Hear shows a small "Starting audio" cue while the AudioContext starts, and
  // clears it once the context runs (or after a few seconds, when the silent
  // mode hint takes over).
  function cueStarting() {
    const ctx = audioState.ctx;
    if (!hearButton || !ctx || ctx.state === 'running') return;
    hearButton.dataset.starting = '';
    hearButton.setAttribute('aria-busy', 'true');
    let timer = 0;
    const clear = () => {
      delete hearButton.dataset.starting;
      hearButton.removeAttribute('aria-busy');
      ctx.removeEventListener?.('statechange', check);
      clearTimeout(timer);
    };
    const check = () => { if (ctx.state === 'running') clear(); };
    ctx.addEventListener?.('statechange', check);
    timer = setTimeout(clear, 4000);
    check();
  }

  function showSnap(variation, { hear = false, fundamental = 0, gain = 1 } = {}) {
    const snap = snapshotVariation(variation);
    audioState.snap = snap;
    if (hearButton) hearButton.disabled = false;
    showExportInfo(snap, variation);
    if (audioState.frame) cancelAnimationFrame(audioState.frame);
    audioState.frame = 0;
    if (!hear) audioState.strike = 0;
    paintCurrent(null);
    if (hear) {
      audioState.strike = performance.now();
      playSnapshot(audioState, fundamental > 0 ? { ...snap, fundamental, partials: trimKeyRows(snap.partials, fundamental) } : snap, gain);
      cueStarting();
      kickGenObject();
    }
  }

  let controller = null;
  controller = mountStudio(root, {
    applyRecipe(variation, { hear = false } = {}) {
      showSnap(variation, { hear });
      adoptShownObject(variation);
    },
    onChange() { scheduleLink(); },
    setName() {},
    profileFromState() { return null; },
    decorateVariations(variations, current, record = {}) {
      // A link replays the seed and wildness this refine used.
      seed = Number.isInteger(record.seed) ? record.seed >>> 0 : (seed + 1) >>> 0;
      const wildness = Number.isFinite(record.wild) ? record.wild : Number(wild?.value || 0);
      record.seed = seed;
      record.wild = wildness;
      return dressVariations(variations, seed, wildness, current);
    },
    openInDesigner(variation) {
      if (!openInDesigner) return;
      openInDesigner(snapshotVariation(variation));
    },
    moreWild(record = {}) {
      session.seed = (session.seed + 1) >>> 0;
      const next = Number.isInteger(record.seed) ? record.seed >>> 0 : (Date.now() ^ session.seed) >>> 0;
      record.seed = next;
      const card = makeWildCard(session, next);
      return card ? [card] : [];
    },
  });
  const wild = root.querySelector('[data-gen-wild]');
  const wildOut = root.querySelector('[data-gen-wild-out]');
  wild?.addEventListener('input', () => {
    if (wildOut) wildOut.textContent = Number(wild.value).toFixed(2);
    scheduleLink();
  });
  const countHear = throttleCount((object) => countEvent('hear', object, 'generator'));
  const countSelect = debounceCount((object) => countEvent('select', object, 'generator'));
  let replaying = false;
  hearButton?.addEventListener('click', () => {
    const variation = controller?.current();
    if (!variation) {
      if (audioState.hint) audioState.hint.textContent = 'Pick a sound first.';
      return;
    }
    showSnap(variation, { hear: true });
    try { countHear(countPayload(exportFromSound(audioState.snap), 'generator').object); } catch { /* counting never matters */ }
  });
  bindVolume(root.querySelector('[data-gen-volume]'), root.querySelector('[data-gen-volume-out]'));
  root.querySelector('[data-gen-export]')?.addEventListener('click', async () => {
    const variation = controller?.current();
    if (!variation) return;
    const exported = exportFromSound(snapshotVariation(variation));
    const allowed = allowProfileExport(exported);
    if (allowed !== true && !(await allowed)) { showExportLimitMessage(exportWhere); return; }
    hideExportLimitMessage(exportWhere);
    downloadExport(exported);
    countExport(exported, 'generator');
    if (exportHint) exportHint.hidden = true;
    showExportInstructions(exportWhere, exported);
  });
  root.querySelector('[data-gen-share]')?.addEventListener('click', async () => {
    const variation = controller?.current();
    const status = root.querySelector('[data-gen-share-status]');
    if (!variation) {
      if (status) status.textContent = 'Describe a sound first.';
      return;
    }
    // The address already holds the steps behind this sound. Copy it.
    const link = writeLink();
    if (link.soundOk) {
      await presentShare(location.href, {
        status,
        field: root.querySelector('[data-gen-share-fallback]'),
        message: 'Link copied',
      });
      return;
    }
    // Steps that cannot be rebuilt (a very long history): fall back to the
    // full-sound link, which opens in the designer.
    const snap = snapshotVariation(variation);
    const profile = {
      name: snap.name,
      description: variation.line || variation.reading || snap.name,
      objectName: snap.objectName,
      material: snap.material,
      shape: snap.shape,
      size: snap.size,
      controls: snap.controls,
      partials: snap.partials,
      exciter: snap.exciter,
      hardness: snap.hardness,
      position: snap.position,
      detune: snap.detune,
      velocity: snap.velocity,
      fundamental: snap.fundamental,
      referenceHz: snap.referenceHz,
    };
    const shared = shareUrl(profile, location.href);
    history.replaceState(null, '', shared.url.slice(shared.url.indexOf('#')));
    await presentShare(shared.url, {
      status,
      field: root.querySelector('[data-gen-share-fallback]'),
      message: shared.shortened ? 'Link shortened: some quiet partials were dropped' : 'Link copied',
    });
  });
  for (const button of root.querySelectorAll('.gen-preview [data-view-mode]')) {
    button.addEventListener('click', () => {
      const object = button.dataset.viewMode === 'object';
      if (canvas) canvas.hidden = object;
      if (objectCanvas) objectCanvas.hidden = !object;
      for (const peer of root.querySelectorAll('.gen-preview [data-view-mode]')) {
        peer.setAttribute('aria-pressed', String(peer === button));
      }
      const age = audioState.strike ? (performance.now() - audioState.strike) / 1000 : null;
      paintCurrent(audioState.strike ? age : null);
      scheduleLink();
      if (object && audioState.strike) kickGenObject();
      else if (object) ensureGenIdle();
      else if (audioState.idle) {
        cancelAnimationFrame(audioState.idle);
        audioState.idle = 0;
      }
    });
  }
  const pickBar = (event, stick) => {
    const snap = audioState.snap;
    if (!snap?.partials?.length || canvas.hidden) return;
    const rect = canvas.getBoundingClientRect();
    const slices = previewHitSlices(snap.partials, snap.position);
    const hit = hitPartial(slices, defaultCamera(), canvas.clientWidth, canvas.clientHeight, event.clientX - rect.left, event.clientY - rect.top, snap.detune || 0);
    if (stick) audioState.selected = hit;
    audioState.hover = hit;
    const age = audioState.strike ? (performance.now() - audioState.strike) / 1000 : null;
    paintCurrent(audioState.strike ? age : null);
  };
  canvas?.addEventListener('pointermove', (event) => pickBar(event, false));
  canvas?.addEventListener('pointerup', (event) => pickBar(event, true));
  canvas?.addEventListener('pointerleave', () => {
    audioState.hover = -1;
    paintCurrent(audioState.strike ? (performance.now() - audioState.strike) / 1000 : null);
  });
  const pickLine = (event, stick) => {
    const snap = audioState.snap;
    if (!snap || !objectCanvas || objectCanvas.hidden) return;
    const rect = objectCanvas.getBoundingClientRect();
    const hit = hitObjectMode({
      width: objectCanvas.clientWidth,
      height: objectCanvas.clientHeight,
      body: snap,
      partials: snap.partials,
      solvedModes: cachedModes(snap),
      selected: hotIndex(),
    }, event.clientX - rect.left, event.clientY - rect.top);
    if (stick) audioState.selected = hit;
    audioState.hover = hit;
    const age = audioState.strike ? (performance.now() - audioState.strike) / 1000 : null;
    paintCurrent(audioState.strike ? age : null);
  };
  objectCanvas?.addEventListener('pointermove', (event) => pickLine(event, false));
  objectCanvas?.addEventListener('pointerup', (event) => pickLine(event, true));
  objectCanvas?.addEventListener('pointerleave', () => {
    audioState.hover = -1;
    paintCurrent(audioState.strike ? (performance.now() - audioState.strike) / 1000 : null);
  });
  const session = createGeneratorSession();

  function adoptShownObject(variation) {
    const chosen = chosenObjectState(variation);
    session.objectId = chosen.objectId;
    session.objectKnobs = chosen.knobs;
    session.objectPitch = chosen.fundamental;
    session.objectRefHz = chosen.refHz;
    const object = chosen.objectId ? objectById(chosen.objectId) : null;
    if (object) {
      const featured = root.querySelector(`[data-gen-object-id="${object.id}"]`)?.closest('[data-gen-object-rest]');
      if (featured) showMoreObjects(true);
    }
    markObjectChip(chosen.objectId || '');
    writeSource(object);
    const query = root.querySelector('[data-gen-object-q]');
    if (query) query.value = object ? object.name : '';
  }

  function writeSource(object) {
    const note = root.querySelector('[data-gen-source]');
    if (!note) return;
    note.hidden = !object;
    note.textContent = object ? sourceLine(object) : '';
  }

  function markObjectChip(id) {
    for (const button of root.querySelectorAll('[data-gen-object-id]')) {
      button.setAttribute('aria-pressed', String(button.dataset.genObjectId === id));
    }
  }

  function showMoreObjects(open) {
    const rest = root.querySelector('[data-gen-object-rest]');
    const toggle = root.querySelector('[data-gen-object-more]');
    if (rest) rest.hidden = !open;
    if (toggle) toggle.setAttribute('aria-expanded', String(Boolean(open)));
  }

  function closeObjectSearch() {
    const list = root.querySelector('[data-gen-object-list]');
    const query = root.querySelector('[data-gen-object-q]');
    if (!list) return;
    list.hidden = true;
    list.replaceChildren();
    query?.setAttribute('aria-expanded', 'false');
  }

  function clearChosenObject() {
    session.objectId = null;
    session.objectKnobs = null;
    markObjectChip('');
    writeSource(null);
    const query = root.querySelector('[data-gen-object-q]');
    if (query) query.value = '';
    closeObjectSearch();
  }

  function applyChosenObject(object, { hear = true } = {}) {
    if (!object) return false;
    const loaded = loadObject(object);
    const variation = variationFromLoaded(object, loaded);
    if (!variation) return false;
    session.objectId = object.id;
    session.objectKnobs = loaded.knobs;
    const featured = root.querySelector(`[data-gen-object-id="${object.id}"]`)?.closest('[data-gen-object-rest]');
    if (featured) showMoreObjects(true);
    markObjectChip(object.id);
    writeSource(object);
    const query = root.querySelector('[data-gen-object-q]');
    if (query) query.value = object.name;
    closeObjectSearch();
    controller?.showTurn(object.name, [variation], hear, ['o', object.id]);
    if (!replaying) countSelect(object.id);
    return true;
  }

  function showObjectMatches() {
    const list = root.querySelector('[data-gen-object-list]');
    const query = root.querySelector('[data-gen-object-q]');
    if (!list || !query) return;
    const text = query.value.trim();
    const hits = searchObjects(text, 6);
    list.replaceChildren();
    if (!text || !hits.length) {
      closeObjectSearch();
      return;
    }
    for (const hit of hits) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'option');
      button.textContent = hit.object.name;
      if (hit.phrase && hit.phrase !== hit.object.name.toLowerCase()) {
        const small = document.createElement('small');
        small.textContent = hit.phrase;
        button.append(small);
      }
      button.addEventListener('click', () => applyChosenObject(hit.object));
      item.append(button);
      list.append(item);
    }
    list.hidden = false;
    query.setAttribute('aria-expanded', 'true');
  }

  root.querySelector('[data-gen-objects]')?.addEventListener('click', (event) => {
    const more = event.target.closest('[data-gen-object-more]');
    if (more) {
      const rest = root.querySelector('[data-gen-object-rest]');
      showMoreObjects(Boolean(rest?.hidden));
      return;
    }
    const chip = event.target.closest('[data-gen-object-id]');
    if (!chip) return;
    const object = objectById(chip.dataset.genObjectId);
    if (!object) return;
    if (session.objectId === object.id) {
      const query = root.querySelector('[data-gen-object-q]');
      if (query) query.value = '';
      clearChosenObject();
      return;
    }
    applyChosenObject(object);
  });

  const objectQuery = root.querySelector('[data-gen-object-q]');
  objectQuery?.addEventListener('input', () => {
    if (!objectQuery.value.trim()) {
      closeObjectSearch();
      return;
    }
    showObjectMatches();
  });
  objectQuery?.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeObjectSearch();
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const object = objectFromSearchEnter(objectQuery.value);
    if (object) applyChosenObject(object);
  });

  root.querySelector('[data-examples]')?.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-example]');
    if (!chip) return;
    clearChosenObject();
    countSelect(chip.dataset.example);
  });
  root.querySelector('[data-ask-btn]')?.addEventListener('click', () => clearChosenObject());
  root.querySelector('[data-starters]')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-starter]');
    if (!button) return;
    clearChosenObject();
    const recipe = STARTERS[Number(button.dataset.starter)];
    if (recipe) countSelect(recipe.name);
  });

  // A roll keeps its seed, wildness and object, so a link can replay it.
  function rollWith(step, hear) {
    seed = (seed + 1) >>> 0;
    const [, rollSeed, wildness, objectId] = step;
    const object = objectId ? objectById(objectId) : null;
    if (objectId && !object) return false;
    const rolled = rollGenerator(session, { wildness, seed: rollSeed, object });
    writeSource(object);
    controller?.showTurn(rolled.prompt, rolled.turn.variations, hear, step);
    return true;
  }
  root.querySelector('[data-gen-roll]')?.addEventListener('click', () => {
    const wildness = Number(wild?.value || 0);
    const rollSeed = (Date.now() ^ ((seed + 1) >>> 0)) >>> 0;
    rollWith(['r', rollSeed, wildness, session.objectId && objectById(session.objectId) ? session.objectId : ''], true);
  });

  // The page address follows the generator: tab, view, wildness and the steps
  // behind the sound. replaceState only, so Back still leaves the page.
  let linkTimer = 0;
  function currentTool() {
    return document.querySelector('[data-tool-tab][aria-selected="true"]')?.dataset.toolTab === 'designer' ? 'designer' : 'generator';
  }
  function writeLink() {
    clearTimeout(linkTimer);
    linkTimer = 0;
    const view = root.querySelector('.gen-preview [data-view-mode="object"]')?.getAttribute('aria-pressed') === 'true' ? 'object' : 'partials';
    const link = writeLinkState(location.search, {
      tool: currentTool(),
      view,
      wild: Number(wild?.value ?? 0.3),
      steps: controller?.steps?.() || null,
    });
    const next = location.pathname + link.query + location.hash;
    if (next !== location.pathname + location.search + location.hash) {
      try { history.replaceState(history.state, '', next); } catch { /* sandboxed */ }
    }
    return link;
  }
  function scheduleLink() {
    if (replaying) return;
    clearTimeout(linkTimer);
    linkTimer = setTimeout(writeLink, 250);
  }
  document.getElementById('modal-app')?.addEventListener('toolchange', scheduleLink);
  installGestureUnlock(root, () => {
    const ctx = beginAudio(audioState.ctx);
    if (ctx) audioState.ctx = ctx;
    return audioState.ctx;
  });
  window.addEventListener('resize', () => {
    if (!audioState.snap) return;
    const age = audioState.strike ? (performance.now() - audioState.strike) / 1000 : null;
    paintCurrent(audioState.strike ? age : null);
  });
  // First load: start on a church bell, shown but not played, so the
  // visualizer, Hear and Export all have a sound.
  if (!controller?.current()) controller?.showFresh('church bell', false);
  restoreLink();
  // Redraw when the canvas gets its size, such as when the tab is first shown.
  if (typeof ResizeObserver === 'function' && canvas) {
    new ResizeObserver(() => paintCurrent(null)).observe(canvas);
  }
  requestAnimationFrame(() => paintCurrent(null));
  if (controller) {
    // A key or MIDI note: Hear at that pitch. The sound and its export do not change.
    controller.playNote = (midi, velocity = 0.8) => {
      const variation = controller.current();
      if (!variation) return false;
      showSnap(variation, { hear: true, fundamental: midiToHz(midi), gain: Math.max(0.05, Math.min(1, velocity / 0.8)) });
      return true;
    };
    // The plugin panel's undo, A/B and saved presets keep the steps behind the
    // sound, the same steps a copied link holds, so a restored sound and its
    // export are identical to the original.
    controller.snapshotState = () => ({ steps: controller.steps?.() || null, wild: Number(wild?.value ?? 0.3) });
    controller.currentName = () => controller.current()?.name || '';
    controller.restoreState = (snap) => {
      if (!Array.isArray(snap?.steps) || !snap.steps.length) return false;
      const previous = controller.snapshotState();
      const applySteps = (source) => {
        if (wild && Number.isFinite(Number(source.wild))) {
          wild.value = String(source.wild);
          if (wildOut) wildOut.textContent = Number(source.wild).toFixed(2);
        }
        controller.reset();
        clearChosenObject();
        return controller.replay(source.steps, {
          applyObject: (id) => applyChosenObject(objectById(id), { hear: false }),
          roll: (step) => rollWith(step, false),
        });
      };
      replaying = true;
      let ok = false;
      try {
        ok = applySteps(snap);
      } catch {
        ok = false;
      }
      // A step list that cannot be replayed must leave the sound that was
      // already on screen. Replacing it with a fresh church bell would make
      // Undo and preset stepping look like they did nothing.
      if (!ok) {
        let rolled = false;
        try {
          if (Array.isArray(previous?.steps) && previous.steps.length) rolled = applySteps(previous) !== false;
        } catch {
          rolled = false;
        }
        if (!rolled) {
          controller.reset();
          clearChosenObject();
          controller.showFresh('church bell', false);
        }
      }
      replaying = false;
      writeLink();
      return ok;
    };
  }
  return controller;

  function restoreLink() {
    const state = readLinkState(location.search, {
      starterCount: STARTERS.length,
      hasObject: (id) => Boolean(objectById(id)),
    });
    if (wild) {
      wild.value = String(state.wild);
      if (wildOut) wildOut.textContent = state.wild.toFixed(2);
    }
    if (state.view === 'object') root.querySelector('.gen-preview [data-view-mode="object"]')?.click();
    const status = root.querySelector('[data-studio-status]');
    if (state.steps && controller?.replay) {
      replaying = true;
      let ok = false;
      try {
        ok = controller.replay(state.steps, {
          applyObject: (id) => applyChosenObject(objectById(id), { hear: false }),
          roll: (step) => rollWith(step, false),
        });
      } catch {
        ok = false;
      }
      if (!ok) {
        controller.reset();
        clearChosenObject();
        controller.showFresh('church bell', false);
        if (status) status.textContent = 'This link could not be opened, so the default sound is shown.';
      }
      replaying = false;
    } else if (state.invalidSound && status) {
      status.textContent = 'This link could not be opened, so the default sound is shown.';
    }
    // Drop a sound key that did not open, so a copied link is not broken too.
    if (state.invalidSound || (state.steps && status?.textContent.startsWith('This link could not'))) writeLink();
  }
}

export function applyHandoff(designer, payload) {
  designer.name = payload.name;
  designer.controls = { ...payload.controls };
  designer.partials = payload.partials.map((partial) => ({
    ratio: partial.ratio,
    gainDb: partial.gainDb,
    decay: partial.decay,
  }));
  designer.custom = true;
  designer.exciter = payload.exciter;
  designer.hardness = payload.hardness;
  designer.position = payload.position;
  designer.detune = payload.detune || 0;
  if (designer.knobs) designer.knobs.detune = payload.detune || 0;
  designer.velocity = payload.velocity;
  if (Number(payload.fundamental) > 0) designer.fundamental = Number(payload.fundamental);
  if (Number(payload.referenceHz) > 0) designer.referenceHz = Number(payload.referenceHz);
  return designer;
}
