// Shared Zebra profile export for the generator and the designer.
// The CSV, filename, and hint come from zebraExport so both tabs
// write the same file for the same sound.

import { A4_HZ, ZEBRA_PARTIAL_LIMIT_HZ, zebraExport } from './engine.js';

export function exportDescription(sound) {
  return String(sound?.description || sound?.name || sound?.profileName || 'Modal profile');
}

// The Decay knob the file asks for, shown before any export.
export function decayBadgeText(exported) {
  return `Decay will be ${exported.knob}`;
}

// Profiles stop at 6 kHz at A4 (ZEBRA_PARTIAL_LIMIT_HZ). Say how many of
// this body's partials that leaves out. The export itself is unchanged.
// both: the generator's Hear is cut at 6 kHz too, so say that plainly.
export function cutoffNote(partials, { referenceHz, both = false } = {}) {
  const capAt = referenceHz > 0 ? referenceHz : A4_HZ;
  const above = (partials || []).filter((partial) => partial.ratio > 0
    && partial.ratio * capAt > ZEBRA_PARTIAL_LIMIT_HZ
    && Number.isFinite(partial.gainDb) && partial.gainDb > -90).length;
  if (!above) return '';
  const one = above === 1;
  const rows = one ? '1 partial' : `${above} partials`;
  const them = one ? 'it' : 'them';
  return both
    ? `This body has ${rows} above 6 kHz. Hear and the file both leave ${them} out, so it is darker than the real object.`
    : `This sound has ${rows} above 6 kHz. The file leaves ${them} out, so it will sound darker in Zebra than on the keys here.`;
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
