// How many modal profile exports a visitor gets, and the members check that
// lifts it. Kyle, Dec 3: "we will limit users to 3 free modal profiles and
// then charge for more (require subscription)". The limit is on downloads of
// a Zebra 3 profile from either tab. Describe, Refine, Hear, editing and
// starters are never limited.
//
// The count lives in this browser (localStorage), so it is a nudge, not a
// security boundary. The exported file itself is untouched: this only decides
// whether downloadExport runs.

export const SESSION_URL = 'https://members.kyle-beck.com/session';
export const SESSION_TIMEOUT_MS = 3000;

// Free visitors: distinct profiles, counted for the life of this browser.
export const FREE_PROFILE_EXPORTS = 3;
// Members: unlimited unless the session answer carries an export number.
export const MEMBER_PROFILE_EXPORTS = Infinity;

export const STORAGE_KEY = 'modal-profile-exports';

export const LIMIT_TEXT = "You've used your 3 free profiles.";
export const LIMIT_LINK_TEXT = 'Members get more.';
export const LIMIT_HREF = '/members/';

// A member's export allowance from the session answer, or unlimited.
export function memberAllowance(json) {
  const limits = json?.limits || {};
  for (const key of ['profileExports', 'exports', 'exportsTotal']) {
    const value = limits[key];
    if (value === null) return Infinity;
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.floor(value);
  }
  return MEMBER_PROFILE_EXPORTS;
}

// Two downloads of the same file are one profile: same name and same CSV.
export function profileKey(exported) {
  const text = `${exported?.filename || ''}\n${exported?.csv || ''}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0') + ':' + text.length;
}

function defaultStorage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

export function createExportLimit({ fetchImpl, storage, url = SESSION_URL, timeoutMs = SESSION_TIMEOUT_MS, storageKey = STORAGE_KEY } = {}) {
  // Without a page there is nothing to check, so tests and tools stay offline.
  const doFetch = fetchImpl || (typeof window !== 'undefined' && typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  const store = storage === undefined ? defaultStorage() : storage;
  let memberMax = null; // null until the session says member
  let memory = [];

  function read() {
    let saved = null;
    try { saved = JSON.parse(store?.getItem(storageKey) || 'null'); } catch { saved = null; }
    const list = Array.isArray(saved) ? saved : memory;
    return list.filter((key) => typeof key === 'string');
  }
  function write(list) {
    memory = list;
    try { store?.setItem(storageKey, JSON.stringify(list)); } catch { /* private mode: the in-memory list still holds */ }
  }

  // True once the session check has finished, or immediately when there is no check.
  let settled = !doFetch;

  const limit = {
    isMember: () => memberMax !== null,
    settled: () => settled,
    max: () => (memberMax !== null ? memberMax : FREE_PROFILE_EXPORTS),
    used: () => read().length,
    /** True when this download may go ahead. Counts a new profile when it does. */
    allow(exported) {
      const key = profileKey(exported);
      const list = read();
      if (list.includes(key)) return true; // a re-download of the same profile
      if (list.length >= limit.max()) return false;
      write([...list, key]);
      return true;
    },
    ready: Promise.resolve(false),
  };

  if (!doFetch) return limit;

  limit.ready = (async () => {
    let timer;
    try {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => { controller?.abort(); resolve(null); }, timeoutMs);
      });
      const request = Promise.resolve(doFetch(url, { method: 'GET', credentials: 'include', cache: 'no-store', signal: controller?.signal }))
        .then(async (response) => (response && response.ok ? response.json() : null))
        .catch(() => null);
      const json = await Promise.race([request, timeout]);
      if (json && json.isMember === true) {
        memberMax = memberAllowance(json);
        return true;
      }
    } catch { /* keep the free allowance */ } finally {
      clearTimeout(timer);
      settled = true;
    }
    return false;
  })();
  return limit;
}

let shared = null;
/** One limit per page, shared by the generator and designer tabs. Both modules load with the page, so the check starts then. */
export function pageExportLimit() {
  if (!shared) shared = createExportLimit();
  return shared;
}

/** Shows "You've used your 3 free profiles. Members get more." under the export notes. */
export function showExportLimitMessage(anchor, doc = globalThis.document) {
  if (!anchor || !doc) return null;
  const host = anchor.parentElement || anchor;
  let note = host.querySelector('[data-export-limit]');
  if (!note) {
    note = doc.createElement('p');
    note.className = 'status';
    note.setAttribute('data-export-limit', '');
    note.setAttribute('role', 'status');
    note.style.flex = '1 1 100%';
    const text = doc.createElement('span');
    text.textContent = LIMIT_TEXT + ' ';
    const link = doc.createElement('a');
    const back = globalThis.location?.pathname
      ? `${globalThis.location.pathname}${globalThis.location.search || ''}${globalThis.location.hash || ''}`
      : '';
    link.href = back && back.startsWith('/') ? `${LIMIT_HREF}?return=${encodeURIComponent(back)}` : LIMIT_HREF;
    link.textContent = LIMIT_LINK_TEXT;
    note.append(text, link);
    anchor.after(note);
  }
  note.hidden = false;
  return note;
}

/** The gate both export buttons call.
 *  Under the cap this returns true immediately, so the download stays inside the click.
 *  At the cap before the session answers, it returns a promise and tries once more
 *  when the check settles. A member is not refused on the free cap, and a failed
 *  check still stays on the free allowance.
 */
export function allowProfileExport(exported, limit = pageExportLimit()) {
  if (limit.allow(exported)) return true;
  if (limit.isMember() || limit.settled()) return false;
  return limit.ready.then(() => limit.allow(exported));
}

export function hideExportLimitMessage(anchor) {
  const note = anchor?.parentElement?.querySelector('[data-export-limit]');
  if (note) note.hidden = true;
}
