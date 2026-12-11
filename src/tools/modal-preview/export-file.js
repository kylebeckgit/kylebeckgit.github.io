// Shared Zebra profile export for the generator and the designer.
// The CSV, filename, and hint come from zebraExport so both tabs
// write the same file for the same sound.

import { AUDIBLE_FLOOR_DB, ZEBRA_PARTIAL_LIMIT_HZ, audiblePartials, zebraExport } from './engine.js';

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
const SILENT_BELOW_DB = AUDIBLE_FLOOR_DB;

function audible(partial) {
  return partial.ratio > 0 && partial.decay >= MIN_RING_S && !(partial.gainDb < SILENT_BELOW_DB);
}

// Under 6 kHz at the reference, asked of the export's own filter with
// Nyquist out of the way. A row over the limit comes back moved down.
function underLimit(partial, { fundamental, referenceHz, limitHz } = {}) {
  const kept = audiblePartials([partial], { fundamental, sampleRate: Infinity, referenceHz: referenceHz > 0 ? referenceHz : undefined, limitHz });
  return kept.length === 1 && kept[0].ratio === partial.ratio;
}

// True only when audiblePartials writes one row and that row's ratio is lower
// than the original lowest row: the fallback moved it down to the 6 kHz cap.
// A short row under the cap is written at its own ratio by that same fallback,
// so it is not a move. audiblePartials and zebraExport are unchanged.
export function exportMovesRow(partials, { fundamental, sampleRate = 48000, referenceHz, limitHz } = {}) {
  const list = partials || [];
  const lowest = list.reduce((best, partial) => (
    partial.ratio > 0 && (!best || partial.ratio < best.ratio) ? partial : best
  ), null);
  if (!lowest) return false;
  const options = { fundamental, sampleRate, referenceHz: referenceHz > 0 ? referenceHz : undefined, limitHz };
  const written = audiblePartials(list, options);
  return written.length === 1 && written[0].ratio < lowest.ratio;
}

// Bold note under the Decay badge. Empty when nothing is left out.
export function leftOutNote(count, { moved = false, limitHz } = {}) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  const cut = khz(limitHz);
  const lead = moved ? `Nothing here is under ${cut}, so the file keeps only the lowest partial, moved down to ${cut}.` : '';
  if (!n) return lead;
  // "Audible" is one threshold everywhere: louder than AUDIBLE_FLOOR_DB (-90 dB).
  const rest = n === 1
    ? `1 partial above ${cut} that is louder than ${AUDIBLE_FLOOR_DB} dB is left out, so this will sound darker than the real object.`
    : `${n} partials above ${cut} that are louder than ${AUDIBLE_FLOOR_DB} dB are left out, so this will sound darker than the real object.`;
  return lead ? `${lead} ${rest}` : rest;
}

// Kept for older callers: the same note, counted with the shared filter.
export function cutoffNote(partials, options = {}) {
  return leftOutNote(partialsLeftOut(partials, options), { moved: exportMovesRow(partials, options), limitHz: options.limitHz });
}

// Real cymbals, gongs, saw blades, glass bowls and bells ring far above 6 kHz,
// so even a few dropped rows make these clearly darker than the object. Bars,
// marimba and the generic plate sound close enough at 6 kHz.
const DARKER_OBJECT_IDS = {
  'saw-blade': 'saw blade', cymbal: 'cymbal', 'bowed-cymbal': 'cymbal',
  'singing-bowl': 'singing bowl', 'church-bell': 'church bell', 'wine-glass': 'wine glass',
  hubcap: 'hubcap',
};
const DARKER_NAMES = [
  [/\bcymbals?\b|\bhi-?\s?hat\b/, 'cymbal'],
  [/\bgong\b|\btam[\s-]?tam\b/, 'gong'],
  [/\bsaw\s?blade\b|\bcircular saw\b/, 'saw blade'],
  [/^soft glass bowl$/, 'glass bowl'],
  // Round 7: the bells and blades whose bright rings are measured real.
  [/^wine glass$/, 'wine glass'],
  [/^prayer bell$/, 'prayer bell'],
  [/^gamelan pot$/, 'gamelan pot'],
  [/^bowed plate$/, 'bowed plate'],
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
function khz(limitHz) {
  return `${Math.round((limitHz > 0 ? limitHz : ZEBRA_PARTIAL_LIMIT_HZ) / 1000)} kHz`;
}

// Round 6: bright metals export up to 14 kHz at the reference note, with the
// extended Zebra bias (engine.js ZEBRA_HIGH_ROW_BIAS_EXT and g(f)). No level
// makeup: Zebra 3.0.2 normalizes GainDB, so a constant offset changes nothing
// (measured: +1.2 dB on every glass bowl row moved the render 0.02 dB).
//
// Round 7 adds the bells, bowls and blades that passed the same gate (see
// DECISION.md): singing bowl, church bell, wine glass, prayer bell, gamelan
// pot, bowed plate, the saw blade object and (Kyle, Dec 11) the hubcap
// object. Bars, kalimba, daxophone, lithophone, slinky and the generic
// designer presets stay at 6 kHz.
const RAISED_LIMITS = {
  gong: { limitHz: 14000 },
  cymbal: { limitHz: 14000 },
  'glass bowl': { limitHz: 14000 },
  'singing bowl': { limitHz: 14000 },
  'church bell': { limitHz: 14000 },
  'wine glass': { limitHz: 14000 },
  'prayer bell': { limitHz: 14000 },
  'gamelan pot': { limitHz: 14000 },
  'bowed plate': { limitHz: 14000 },
  'saw blade': { limitHz: 14000 },
  hubcap: { limitHz: 14000 },
};

export function exportLimit(sound) {
  return RAISED_LIMITS[darkerObject(sound)] || { limitHz: ZEBRA_PARTIAL_LIMIT_HZ };
}

export function darkerLabel(sound, count) {
  const noun = darkerObject(sound);
  if (!noun) return '';
  const n = Math.max(0, Math.floor(Number(count) || 0));
  // Only when something audible is actually left out.
  if (!n) return '';
  const cut = khz(exportLimit(sound).limitHz);
  const rows = n === 1 ? '1 partial' : `${n} partials`;
  return `Darker than a real ${noun}: this profile stops at ${cut}, so ${rows} of its bright ring ${n === 1 ? 'is' : 'are'} left out.`;
}

export function exportFromSound(sound, extra = {}) {
  const referenceHz = Number(sound?.referenceHz || sound?.refHz || sound?.playReferenceHz);
  const fundamental = Number(sound?.fundamental);
  return zebraExport(sound?.partials || [], {
    ...exportLimit(sound),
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

// Free-tool usage count. Off until the page carries data-count-url (the
// modal-count Worker). Sends only the object slug from the filename, the tab
// and the cut: no prompt text, no id, no cookie. Never blocks the download.
export function countPayload(exported, mode) {
  const m = /^([a-z0-9-]+?)(?:-at-[a-z0-9]+)?-decay\d+/.exec(String(exported?.filename || ''));
  return { object: m ? m[1].slice(0, 48) : 'custom', mode, limit: exported?.limitHz || 6000 };
}

// Anonymous use counts for Hear presses and object picks. The body is the
// event type, the object slug and the tab only. It has no "mode" key, so the
// export counter deployed before round 7 drops it instead of counting an export.
export const COUNT_EVENTS = new Set(['hear', 'select']);

export function eventPayload(type, object, tool = 'generator') {
  if (!COUNT_EVENTS.has(type)) return null;
  const slug = String(object || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return { event: type, object: slug || 'custom', tool: tool === 'designer' ? 'designer' : 'generator' };
}

export function countEvent(type, object, tool = 'generator', doc = globalThis.document, nav = globalThis.navigator) {
  try {
    const payload = eventPayload(type, object, tool);
    const url = doc?.getElementById?.('modal-app')?.dataset?.countUrl || '';
    if (!payload || !url || typeof nav?.sendBeacon !== 'function') return false;
    return nav.sendBeacon(url, new Blob([JSON.stringify(payload)], { type: 'text/plain' }));
  } catch {
    return false;
  }
}

// Object picks wait until the visitor settles: only the last pick in a burst counts.
export function debounceCount(send, waitMs = 1500, timers = globalThis) {
  let timer = 0;
  let last = null;
  return (...args) => {
    last = args;
    timers.clearTimeout(timer);
    timer = timers.setTimeout(() => { timer = 0; send(...last); }, waitMs);
  };
}

// Hear presses closer than minMs apart count once.
export function throttleCount(send, minMs = 750, now = () => Date.now()) {
  let lastAt = -Infinity;
  return (...args) => {
    const t = now();
    if (t - lastAt < minMs) return false;
    lastAt = t;
    return send(...args);
  };
}

export function countExport(exported, mode, doc = globalThis.document, nav = globalThis.navigator) {
  try {
    const url = doc?.getElementById?.('modal-app')?.dataset?.countUrl || '';
    if (!url || typeof nav?.sendBeacon !== 'function') return false;
    const body = new Blob([JSON.stringify(countPayload(exported, mode))], { type: 'text/plain' });
    return nav.sendBeacon(url, body);
  } catch {
    return false;
  }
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
