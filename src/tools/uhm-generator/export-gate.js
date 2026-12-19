// Export limit for the Hive 2 wavetable generator. Same rule and same members
// check as the Modal Resonator Suite (src/tools/modal-preview/export-limit.js):
// 3 free exports per browser for visitors, unlimited for signed-in paid members.
// The generator keeps its own count under its own localStorage key, so Modal
// profile exports and .uhm exports do not use up each other's free exports.
import { createExportLimit } from '../modal-preview/export-limit.js';

export const UHM_STORAGE_KEY = 'uhm-wavetable-exports';

export const UHM_LIMIT_TEXT = "You've used your 3 free exports.";
export const LOCKED_NOTICE = '// The full script is hidden. Members get unlimited .uhm exports.';

let shared = null;
export function pageUhmExportLimit() {
  if (!shared) shared = createExportLimit({ storageKey: UHM_STORAGE_KEY });
  return shared;
}

// Same identity rule as Modal: the same file exported again does not count twice.
export function uhmExportRecord(params, script, name) {
  return { filename: name, csv: script };
}

// True when a free visitor has used all free exports. Members are never locked.
export function scriptLocked(limit) {
  return !limit.isMember() && limit.used() >= limit.max();
}

// What the script box shows while locked: the header comment and settings
// lines, then a notice in place of the Wave formulas.
export function lockedPreview(script) {
  const lines = script.split('\n');
  const keep = [];
  for (const line of lines) {
    if (/^Wave\b/.test(line.trim())) break;
    keep.push(line);
  }
  while (keep.length && keep[keep.length - 1].trim() === '') keep.pop();
  return [...keep, '', LOCKED_NOTICE, ''].join('\n');
}
