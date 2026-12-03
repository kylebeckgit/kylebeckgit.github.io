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

// Profiles stop at 6 kHz at A4 (ZEBRA_PARTIAL_LIMIT_HZ). Count the rows of
// this list that the 6 kHz limit leaves out of the file. This runs the same
// filter the export runs (audiblePartials), once as is and once with the
// 6 kHz limit moved out of reach, so rows dropped for other reasons (above
// Nyquist, or too short to ring) are never counted. The export is unchanged.
export function partialsLeftOut(partials, { fundamental, sampleRate = 48000, referenceHz } = {}) {
  const list = partials || [];
  if (!list.length) return 0;
  const options = { fundamental, sampleRate };
  const kept = audiblePartials(list, { ...options, referenceHz: referenceHz > 0 ? referenceHz : undefined });
  const uncapped = audiblePartials(list, { ...options, referenceHz: NO_LIMIT_REFERENCE_HZ });
  return Math.max(0, uncapped.length - kept.length);
}

// A reference this low puts every row under 6 kHz, which turns the limit off.
const NO_LIMIT_REFERENCE_HZ = 1e-9;

// Bold note under the Decay badge. Empty when nothing is left out.
export function leftOutNote(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (!n) return '';
  return n === 1
    ? '1 partial above 6 kHz is left out, so this will sound darker than the real object.'
    : `${n} partials above 6 kHz are left out, so this will sound darker than the real object.`;
}

// Kept for older callers: the same note, counted with the shared filter.
export function cutoffNote(partials, options = {}) {
  return leftOutNote(partialsLeftOut(partials, options));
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
  const rows = n === 1 ? '1 partial' : `${n} partials`;
  return n
    ? `Darker than a real ${noun}: Zebra profiles stop at 6 kHz, so ${rows} of its bright ring are left out.`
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
