// Web Share API Level 2 helpers for wavetable exports.
// Feature detection uses a tiny test File. Sharing itself must stay inside the
// click handler: callers prepare the File first, then call shareExportFile.

export const SHARE_NOTE = 'Most iOS synths accept WAV. If your synth isn\'t listed, choose Save to Files and import it there.';

export function mimeForExportName(filename) {
  const name = String(filename || '').toLowerCase();
  if (name.endsWith('.wav')) return 'audio/wav';
  return 'application/octet-stream';
}

export function makeExportFile(data, filename, mime = mimeForExportName(filename)) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return new File([bytes], filename, { type: mime });
}

export function fileShareSupported(nav = globalThis.navigator, FileCtor = globalThis.File) {
  if (!nav || typeof nav.share !== 'function' || typeof nav.canShare !== 'function') return false;
  if (typeof FileCtor !== 'function') return false;
  try {
    const probe = new FileCtor([new Uint8Array([0])], 'share-test.wav', { type: 'audio/wav' });
    return nav.canShare({ files: [probe] }) === true;
  } catch {
    return false;
  }
}

export function isShareAbort(err) {
  return !!err && (err.name === 'AbortError' || err.code === 20);
}

/** Call navigator.share with an already built File. Must run in the user gesture. */
export function shareExportFile(file, { title, nav = globalThis.navigator } = {}) {
  if (!file || !nav || typeof nav.share !== 'function') {
    return Promise.reject(new Error('File sharing is not available'));
  }
  if (typeof nav.canShare === 'function' && !nav.canShare({ files: [file] })) {
    return Promise.reject(new Error('This file cannot be shared'));
  }
  return nav.share({ files: [file], title: title || file.name });
}

/**
 * Quota gate for a share click.
 * allow() must be the same allowProfileExport result a download uses.
 * A true result shares immediately. A false result blocks. A pending promise
 * cannot call share after it settles, so the caller falls back to download.
 */
export function gateShareClick(allowed, { share, onBlocked, onPending }) {
  if (allowed === true) {
    share();
    return 'shared';
  }
  if (allowed === false) {
    if (onBlocked) onBlocked();
    return 'blocked';
  }
  if (onPending) onPending(allowed);
  return 'pending';
}
