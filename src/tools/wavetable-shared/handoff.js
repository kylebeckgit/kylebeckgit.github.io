// Same-origin IndexedDB wavetable handoff between Wavetable Generator (/tools/wavetable-generator/)
// and Wavetable Bridge (/tools/wavetable-bridge/). Pure binary pack/unpack helpers are also
// exported so Node unit tests can verify exact round-trips without a browser DOM.

const DB_NAME = 'kb-wavetable-handoff';
const STORE_NAME = 'slot';
const KEY_NAME = 'active';
const DEFAULT_MAX_AGE_MS = 15 * 60 * 1000; // 15 minutes

/** Pack an array of Float32Array/Float64Array frames into a compact transferable blob record. */
export function packHandoffFrames(frames) {
  if (!Array.isArray(frames) || !frames.length) {
    throw new Error('No wavetable frames to hand off.');
  }
  const numFrames = frames.length;
  const frameSize = frames[0].length;
  const flat = new Float32Array(numFrames * frameSize);
  for (let f = 0; f < numFrames; f += 1) {
    const src = frames[f];
    const base = f * frameSize;
    for (let i = 0; i < frameSize; i += 1) {
      flat[base + i] = src[i] || 0;
    }
  }
  return { numFrames, frameSize, buffer: flat.buffer };
}

/** Unpack a stored handoff record back into Float32Array[] frames. */
export function unpackHandoffFrames(packed) {
  if (!packed?.buffer || !packed.numFrames || !packed.frameSize) return [];
  const flat = new Float32Array(packed.buffer);
  const out = [];
  for (let f = 0; f < packed.numFrames; f += 1) {
    const base = f * packed.frameSize;
    if (base + packed.frameSize > flat.length) break;
    out.push(flat.slice(base, base + packed.frameSize));
  }
  return out;
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open handoff DB'));
  });
}

/** Save a wavetable payload for instant cross-tool handoff on kyle-beck.com. */
export async function saveHandoffWavetable({ name = 'Wavetable', source = 'generator', frames, script = '' } = {}) {
  const packed = packHandoffFrames(frames);
  const record = {
    name: String(name || 'Wavetable').trim() || 'Wavetable',
    source: String(source || 'generator'),
    script: String(script || ''),
    packed,
    timestamp: Date.now(),
  };
  const db = await openDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record, KEY_NAME);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to write handoff record'));
    });
  } finally {
    db.close();
  }
  return true;
}

/** Load the latest handed-off wavetable if present and fresh. */
export async function loadHandoffWavetable({ maxAgeMs = DEFAULT_MAX_AGE_MS } = {}) {
  try {
    const db = await openDb();
    let record = null;
    try {
      record = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(KEY_NAME);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
    if (!record || (Date.now() - (record.timestamp || 0) > maxAgeMs)) return null;
    const frames = unpackHandoffFrames(record.packed);
    if (!frames.length) return null;
    return {
      name: record.name || 'Wavetable',
      source: record.source || 'bridge',
      script: record.script || '',
      frames,
    };
  } catch {
    return null;
  }
}
