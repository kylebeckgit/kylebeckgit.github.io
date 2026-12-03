// Shared Zebra profile export for the generator and the designer.
// The CSV, filename, and hint come from zebraExport so both tabs
// write the same file for the same sound.

import { audiblePartials, zebraExport } from './engine.js';

export function exportDescription(sound) {
  return String(sound?.description || sound?.name || sound?.profileName || 'Modal profile');
}

// The Decay knob the file asks for, shown before any export.
export function decayBadgeText(exported) {
  return `Decay will be ${exported.knob}`;
}

// Profiles stop at 6 kHz at A4 (ZEBRA_PARTIAL_LIMIT_HZ). Count the audible
// rows of the list the export reads that sit above 6 kHz: every row loud
// enough to hear (-90 dB, where the keys stop playing a row) and long enough
// to ring (0.005 s, the export's own floor) whose pitch at the 6 kHz
// reference is over the limit. Rows above Nyquist are above 6 kHz too, so
// they count; the real object rings there. When nothing is under 6 kHz the
// export keeps the lowest row, moved down to 6 kHz, so that row is not
// counted. The export is unchanged.
export function partialsLeftOut(partials, options = {}) {
  const list = partials || [];
  if (!list.length) return 0;
  const above = list.filter((partial) => audible(partial) && !underLimit(partial, options));
  if (!above.length) return 0;
  if (!exportMovesRow(list, options)) return above.length;
  const lowest = [...list].filter((partial) => partial.ratio > 0).sort((a, b) => a.ratio - b.ratio)[0];
  return above.length - (above.includes(lowest) ? 1 : 0);
}

// Rows shorter than this are dropped by the export for being too short to ring.
const MIN_RING_S = 0.005;
// Rows quieter than this are silent on the keys (createVoice skips them).
const SILENT_BELOW_DB = -90;

function audible(partial) {
  return partial.ratio > 0 && partial.decay >= MIN_RING_S && !(partial.gainDb < SILENT_BELOW_DB);
}

// Under 6 kHz at the reference, asked of the export's own filter with
// Nyquist out of the way. A row over the limit comes back moved down.
function underLimit(partial, { fundamental, referenceHz } = {}) {
  const kept = audiblePartials([partial], { fundamental, sampleRate: Infinity, referenceHz: referenceHz > 0 ? referenceHz : undefined });
  return kept.length === 1 && kept[0].ratio === partial.ratio;
}

// True only when audiblePartials writes one row and that row's ratio is lower
// than the original lowest row: the fallback moved it down to the 6 kHz cap.
// A short row under the cap is written at its own ratio by that same fallback,
// so it is not a move. audiblePartials and zebraExport are unchanged.
export function exportMovesRow(partials, { fundamental, sampleRate = 48000, referenceHz } = {}) {
  const list = partials || [];
  const lowest = list.reduce((best, partial) => (
    partial.ratio > 0 && (!best || partial.ratio < best.ratio) ? partial : best
  ), null);
  if (!lowest) return false;
  const options = { fundamental, sampleRate, referenceHz: referenceHz > 0 ? referenceHz : undefined };
  const written = audiblePartials(list, options);
  return written.length === 1 && written[0].ratio < lowest.ratio;
}

// Bold note under the Decay badge. Empty when nothing is left out.
export function leftOutNote(count, { moved = false } = {}) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  const lead = moved ? 'Nothing here is under 6 kHz, so the file keeps only the lowest partial, moved down to 6 kHz.' : '';
  if (!n) return lead;
  const rest = n === 1
    ? '1 audible partial above 6 kHz is left out, so this will sound darker than the real object.'
    : `${n} audible partials above 6 kHz are left out, so this will sound darker than the real object.`;
  return lead ? `${lead} ${rest}` : rest;
}

// Kept for older callers: the same note, counted with the shared filter.
export function cutoffNote(partials, options = {}) {
  return leftOutNote(partialsLeftOut(partials, options), { moved: exportMovesRow(partials, options) });
}

// Real cymbals, gongs, saw blades, and glass bowls ring far above 6 kHz, so
// even a few dropped rows make these clearly darker than the object. Other
// bodies (wine glass, marimba, singing bowl, plate) sound close enough.
const DARKER_OBJECT_IDS = { 'saw-blade': 'saw blade', cymbal: 'cymbal', 'bowed-cymbal': 'cymbal' };
const DARKER_NAMES = [
  [/\bcymbals?\b|\bhi-?\s?hat\b/, 'cymbal'],
  [/\bgong\b|\btam[\s-]?tam\b/, 'gong'],
  [/\bsaw\s?blade\b|\bcircular saw\b/, 'saw blade'],
  [/^soft glass bowl$/, 'glass bowl'],
];

export function darkerObject(sound) {
  if (!sound) return '';
  if (sound.random) return '';
  const id = String(sound.objectId || '');
  if (DARKER_OBJECT_IDS[id]) return DARKER_OBJECT_IDS[id];
  const names = [sound.objectName, sound.name].map((text) => String(text || '').trim().toLowerCase());
  for (const [pattern, noun] of DARKER_NAMES) {
    if (names.some((name) => pattern.test(name))) return noun;
  }
  return '';
}

// The clear label for those four, with the real count.
export function darkerLabel(sound, count) {
  const noun = darkerObject(sound);
  if (!noun) return '';
  const n = Math.max(0, Math.floor(Number(count) || 0));
  const rows = n === 1 ? '1 audible partial' : `${n} audible partials`;
  return n
    ? `Darker than a real ${noun}: Zebra profiles stop at 6 kHz, so ${rows} of its bright ring ${n === 1 ? 'is' : 'are'} left out.`
    : `Darker than a real ${noun}: Zebra profiles stop at 6 kHz, so none of its ring above that is in this profile.`;
}

export function exportFromSound(sound, extra = {}) {
  const referenceHz = Number(sound?.referenceHz || sound?.refHz || sound?.playReferenceHz);
  const fundamental = Number(sound?.fundamental);
  return zebraExport(sound?.partials || [], {
    fundamental: fundamental > 0 ? fundamental : undefined,
    sampleRate: extra.sampleRate || 48000,
    referenceHz: referenceHz > 0 ? referenceHz : undefined,
    description: exportDescription(sound),
    ...extra,
  });
}

export function canUseAnchorDownload(link) {
  return Boolean(link && 'download' in link);
}

export function downloadExport(exported, doc = globalThis.document, win = globalThis.window) {
  const blob = new Blob([exported.csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const link = doc.createElement('a');
  const supported = canUseAnchorDownload(link);
  link.href = url;
  if (supported) link.download = exported.filename;
  link.rel = 'noopener';
  doc.body.appendChild(link);
  if (supported) {
    link.click();
  } else if (typeof win?.open === 'function') {
    const opened = win.open(url, '_blank');
    if (!opened && win.location) win.location.assign(url);
  } else if (win?.location) {
    win.location.assign(url);
  }
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return exported;
}

// Where the file goes, and how to pick it. Only what is confirmed:
// the Mac folder (u-he forum and Kyle's install), and the Profile A / B
// selectors from the Zebra 3 user guide (3.0.1).
export const MAC_PROFILE_FOLDER = '/Library/Application Support/u-he/Zebra3/Modal Profiles/User/';

export function exportInstructions(exported) {
  return {
    saved: `Saved ${exported.filename}.`,
    decay: exported.hint,
    folder: `On a Mac, put it in ${MAC_PROFILE_FOLDER} (the Library folder at the top of your drive, not the one in your home folder). On other systems, use the User folder inside Zebra 3's Modal Profiles folder.`,
    select: 'In the Modal Resonator, click Profile A or B and choose the file from the menu, or use the upper arrows to step to the User folder and the lower arrows to step to the profile. If it is not listed, reopen Zebra 3.',
  };
}

export function showExportInstructions(box, exported) {
  if (!box) return;
  const doc = box.ownerDocument;
  const text = exportInstructions(exported);
  box.replaceChildren(...['saved', 'decay', 'folder', 'select'].map((key) => {
    const line = doc.createElement('p');
    line.className = `export-${key}`;
    line.textContent = text[key];
    return line;
  }));
  box.hidden = false;
}
