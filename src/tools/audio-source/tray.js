/**
 * Same-origin IndexedDB Unified Source Tray for kyle-beck.com audio tools.
 *
 * Lets one 48 kHz Lyria 4 generation (or dropped local audio file) flow directly
 * across Wavetable Generator, Modal Resonator Suite, and Spline & Curve Studio
 * without regenerating audio or re-uploading files.
 *
 * Pure pack/unpack helpers are exported so Node unit tests can verify exact
 * round-trips without a browser DOM.
 */

const DB_NAME = 'kb-audio-source-tray';
const STORE_NAME = 'slot';
const KEY_NAME = 'active';
const THEME_IMAGE_KEY = 'kb-theme-image-handoff';
const DEFAULT_MAX_AGE_MS = 6 * 60 * 60 * 1000; // 6 hours

export const SOURCE_TRAY_TOOLS = [
  { id: 'uhm', label: 'Wavetable', href: '/tools/wavetable-generator/?source=tray' },
  { id: 'bridge', label: 'WT Bridge', href: '/tools/wavetable-bridge/?source=tray' },
  { id: 'modal', label: 'Modal', href: '/tools/modal-resonator-suite/?source=tray' },
  { id: 'spline', label: 'Spline MSEG', href: '/tools/zebra-spline-studio/?source=tray' },
  { id: 'forge', label: 'Sample Forge', href: '/tools/sample-forge/?source=tray' },
];

export function packTrayAudio(samples, sampleRate) {
  if (!samples?.length || !(sampleRate > 0)) {
    throw new Error('No audio samples to save in Source Tray.');
  }
  const copy = new Float32Array(samples.length);
  copy.set(samples);
  return {
    sampleRate: Math.round(sampleRate),
    length: copy.length,
    buffer: copy.buffer,
  };
}

export function unpackTrayAudio(packed) {
  if (!packed?.buffer || !packed.length || !(packed.sampleRate > 0)) return null;
  const view = new Float32Array(packed.buffer);
  const length = Math.min(packed.length, view.length);
  if (!length) return null;
  return {
    samples: view.slice(0, length),
    sampleRate: packed.sampleRate,
    duration: length / packed.sampleRate,
  };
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
    req.onerror = () => reject(req.error || new Error('Could not open Source Tray DB'));
  });
}

export async function saveSourceTray({
  samples,
  sampleRate,
  title = 'Audio source',
  sourceKind = 'file',
  interactionId = '',
  prompt = '',
  originTool = '',
  slot = KEY_NAME,
} = {}) {
  const packed = packTrayAudio(samples, sampleRate);
  const key = String(slot || KEY_NAME).trim() || KEY_NAME;
  const record = {
    title: String(title || 'Audio source').trim().slice(0, 80) || 'Audio source',
    sourceKind: sourceKind === 'lyria' ? 'lyria' : 'file',
    interactionId: String(interactionId || '').trim(),
    prompt: String(prompt || '').trim().slice(0, 500),
    originTool: String(originTool || '').trim(),
    packed,
    timestamp: Date.now(),
  };
  try {
    const db = await openDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Failed to write Source Tray'));
      });
    } finally {
      db.close();
    }
    return true;
  } catch {
    return false;
  }
}

export async function loadSourceTray({ maxAgeMs = DEFAULT_MAX_AGE_MS, slot = KEY_NAME } = {}) {
  const key = String(slot || KEY_NAME).trim() || KEY_NAME;
  try {
    const db = await openDb();
    let record = null;
    try {
      record = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
    if (!record || (Date.now() - (record.timestamp || 0) > maxAgeMs)) return null;
    const unpacked = unpackTrayAudio(record.packed);
    if (!unpacked) return null;
    return {
      ...unpacked,
      title: record.title || 'Audio source',
      sourceKind: record.sourceKind === 'lyria' ? 'lyria' : 'file',
      interactionId: record.interactionId || '',
      prompt: record.prompt || '',
      originTool: record.originTool || '',
      timestamp: record.timestamp || 0,
    };
  } catch {
    return null;
  }
}

export async function clearSourceTray() {
  try {
    const db = await openDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(KEY_NAME);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
    return true;
  } catch {
    return false;
  }
}

export function saveThemeImageHandoff({ base64 = '', mimeType = 'image/jpeg', title = '', prompt = '' } = {}) {
  if (!base64 || typeof sessionStorage === 'undefined') return false;
  try {
    sessionStorage.setItem(THEME_IMAGE_KEY, JSON.stringify({
      base64: String(base64).trim(),
      mimeType: String(mimeType || 'image/jpeg').trim(),
      title: String(title || 'Theme palette').trim().slice(0, 80),
      prompt: String(prompt || '').trim().slice(0, 300),
      timestamp: Date.now(),
    }));
    return true;
  } catch {
    return false;
  }
}

export function consumeThemeImageHandoff({ maxAgeMs = 15 * 60 * 1000 } = {}) {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(THEME_IMAGE_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(THEME_IMAGE_KEY);
    const parsed = JSON.parse(raw);
    if (!parsed?.base64 || (Date.now() - (parsed.timestamp || 0) > maxAgeMs)) return null;
    return parsed;
  } catch {
    return null;
  }
}
