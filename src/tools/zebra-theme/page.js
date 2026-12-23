/** Page behavior for Design your Zebra theme. Preview works in the browser. Downloads need the API. */

import baseColours from './base-colours.json' with { type: 'json' };
import { buildPalette, LIGHT_THEME_MESSAGE, MEMBER_UNKNOWN_MESSAGE, UNKNOWN_MESSAGE } from './palette.js';
import { dominantColors, loadCapture } from './preview.js';
import { openSlotPack, paintSlotImageData } from './slot-preview.js';
import { contrastChecks, cvdPairs } from './contrast.js';
import { saveThemeImageHandoff } from '../audio-source/tray.js';

const GRANT_KEY = 'zebra-theme-grant';
const DRAFT_KEY = 'zebra-theme-draft';
export const VISION_MODES = ['normal', 'protan', 'deutan', 'tritan'];
const SLOT_ERROR = 'The Zebra slot masks did not load, so the preview cannot be drawn.';
const SAMPLE_PREVIEWS = new Map([
  ['cool charcoal with a copper grid in the editor', '/design-zebra-theme/samples/charcoal.png'],
  ['warm terracotta', '/design-zebra-theme/samples/terracotta.png'],
  ['dark purple', '/design-zebra-theme/samples/purple.png'],
]);
const SLOT_BASELINE = '/design-zebra-theme/slotmask/baseline.png';
const SLOT_PACK = '/design-zebra-theme/slotmask/slots.bin.gz';
export const REDRAW_MESSAGE = "That change didn't work. Your last theme is still here.";
export const PREVIEW_FAILED_MESSAGE = "That preview didn't work.";
export const READABILITY_MESSAGE = "That theme would be hard to read. Try a different colour.";
export const PICTURE_FAILED_MESSAGE = "That picture did not load.";
export const SIGN_IN_AGAIN_MESSAGE = "Sign in again to download.";

const CVD_MATRICES = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
};

const LIN_LUT = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  const c = i / 255;
  LIN_LUT[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

const UNLIN_SIZE = 4096;
const UNLIN_LUT = new Uint8Array(UNLIN_SIZE + 1);
for (let i = 0; i <= UNLIN_SIZE; i += 1) {
  const v = i / UNLIN_SIZE;
  const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  UNLIN_LUT[i] = Math.max(0, Math.min(255, Math.round(s * 255)));
}

/** Apply a color-vision deficiency simulation in-place to an RGBA pixel buffer. */
export function applyVisionFilter(rgbaData, mode) {
  if (!mode || mode === 'normal' || !CVD_MATRICES[mode]) return rgbaData;
  const m = CVD_MATRICES[mode];
  const m00 = m[0][0], m01 = m[0][1], m02 = m[0][2];
  const m10 = m[1][0], m11 = m[1][1], m12 = m[1][2];
  const m20 = m[2][0], m21 = m[2][1], m22 = m[2][2];
  for (let p = 0; p < rgbaData.length; p += 4) {
    const lr = LIN_LUT[rgbaData[p]];
    const lg = LIN_LUT[rgbaData[p + 1]];
    const lb = LIN_LUT[rgbaData[p + 2]];
    let nr = m00 * lr + m01 * lg + m02 * lb;
    let ng = m10 * lr + m11 * lg + m12 * lb;
    let nb = m20 * lr + m21 * lg + m22 * lb;
    nr = nr <= 0 ? 0 : nr >= 1 ? UNLIN_SIZE : (nr * UNLIN_SIZE + 0.5) | 0;
    ng = ng <= 0 ? 0 : ng >= 1 ? UNLIN_SIZE : (ng * UNLIN_SIZE + 0.5) | 0;
    nb = nb <= 0 ? 0 : nb >= 1 ? UNLIN_SIZE : (nb * UNLIN_SIZE + 0.5) | 0;
    rgbaData[p] = UNLIN_LUT[nr];
    rgbaData[p + 1] = UNLIN_LUT[ng];
    rgbaData[p + 2] = UNLIN_LUT[nb];
  }
  return rgbaData;
}

/** Undo/redo history stack for theme design steps. */
export function createThemeHistory(maxEntries = 24) {
  let items = [];
  let cursor = -1;
  return {
    push(entry) {
      const next = items.slice(0, cursor + 1);
      next.push(entry);
      if (next.length > maxEntries) next.shift();
      items = next;
      cursor = items.length - 1;
      return entry;
    },
    reset(entry) {
      items = entry ? [entry] : [];
      cursor = entry ? 0 : -1;
      return entry || null;
    },
    canUndo() { return cursor > 0; },
    canRedo() { return cursor >= 0 && cursor < items.length - 1; },
    undo() {
      if (cursor <= 0) return null;
      cursor -= 1;
      return items[cursor];
    },
    redo() {
      if (cursor < 0 || cursor >= items.length - 1) return null;
      cursor += 1;
      return items[cursor];
    },
    jump(index) {
      if (index < 0 || index >= items.length) return null;
      cursor = index;
      return items[cursor];
    },
    current() { return cursor >= 0 ? items[cursor] : null; },
    previous() { return cursor > 0 ? items[cursor - 1] : null; },
    entries() { return items.slice(); },
    index() { return cursor; },
  };
}

/** Build a shareable URL from a prompt and optional refinement steps. */
export function buildShareUrl(baseHref, entries, upToIndex) {
  const url = new URL(baseHref, 'https://kyle-beck.com');
  url.search = '';
  url.hash = '';
  const slice = Array.isArray(entries)
    ? entries.slice(0, upToIndex == null ? entries.length : upToIndex + 1)
    : [];
  if (!slice.length) return url.toString();
  const first = slice[0];
  if (first?.note) url.searchParams.set('prompt', first.note);
  for (let i = 1; i < slice.length; i += 1) {
    if (slice[i]?.note) url.searchParams.append('then', slice[i].note);
  }
  return url.toString();
}

/** Read prompt and ordered refinement notes from a query string. */
export function readShareParams(search) {
  const params = new URLSearchParams(search || '');
  const prompt = (params.get('prompt') || '').trim();
  const then = params.getAll('then').map((s) => s.trim()).filter(Boolean);
  return { prompt, then };
}

/** Summarize contrast and CVD verification metrics for display. */
export function summarizeChecks(colors) {
  if (!colors || !colors['Module Panel']) return null;
  try {
    const full = { ...baseColours, ...colors };
    const contrast = contrastChecks(full);
    const cvd = cvdPairs(full);
    const lowestContrast = contrast.reduce((lo, row) => (!lo || row.ratio < lo.ratio ? row : lo), null);
    const lowestCvd = cvd.reduce((lo, row) => (!lo || row.de < lo.de ? row : lo), null);
    const allContrastOk = contrast.every((row) => row.ok);
    return {
      ok: allContrastOk,
      contrastCount: contrast.length,
      lowestContrast,
      lowestCvd,
      rows: contrast,
    };
  } catch {
    return null;
  }
}

/** Later preview requests win. An older response must not paint over a newer one. */
export function previewRequests() {
  let ticket = 0;
  return {
    start() { ticket += 1; return ticket; },
    isLatest(id) { return id === ticket; },
  };
}

/** Plain status text. Technical errors stay in the console. */
export function publicMessage(error, { hasTheme = false } = {}) {
  if (error?.detail) console.error(error.detail);
  if (error?.code === 'light' || error?.code === 'unknown' || error?.code === 'polar') return error.message;
  if (error?.code === 'redraw') return hasTheme ? REDRAW_MESSAGE : PREVIEW_FAILED_MESSAGE;
  console.error(error);
  const raw = String(error?.message || '');
  if (/hard to read/i.test(raw)) return READABILITY_MESSAGE;
  if (/failed to load|did not load/i.test(raw)) return PICTURE_FAILED_MESSAGE;
  return hasTheme ? "That didn't work. Your last theme is still here." : PREVIEW_FAILED_MESSAGE;
}

export function codedApiError(body) {
  if (body?.error === 'polar') {
    const error = new Error(body.detail || 'The membership check did not answer. Try again.');
    error.code = 'polar';
    return error;
  }
  const detail = body?.detail;
  if (!detail || (body.error !== 'description' && body.error !== 'contrast')) return null;
  const error = new Error(detail);
  if (detail === LIGHT_THEME_MESSAGE) error.code = 'light';
  else if (detail === UNKNOWN_MESSAGE || detail === MEMBER_UNKNOWN_MESSAGE) error.code = 'unknown';
  else if (/hard to read/i.test(detail)) error.code = 'contrast';
  else return null;
  return error;
}

function redrawError() {
  const error = new Error(REDRAW_MESSAGE);
  error.code = 'redraw';
  return error;
}

/** Draw the themed window on a scratch canvas, then copy it across. The visible canvas stays put if this throws. */
export function drawTheme(canvas, view, colors, doc = globalThis.document, { vision = 'normal' } = {}) {
  const scratch = doc.createElement('canvas');
  scratch.width = view.width;
  scratch.height = view.height;
  const prep = scratch.getContext('2d', { willReadFrequently: true });
  if (!prep) throw redrawError();
  try {
    prep.drawImage(view.image, 0, 0);
    const frame = prep.getImageData(0, 0, view.width, view.height);
    paintSlotImageData(frame.data, view.width, view.height, view.rgb, view.slots, colors);
    if (vision && vision !== 'normal') applyVisionFilter(frame.data, vision);
    prep.putImageData(frame, 0, 0);
  } catch (error) {
    if (error?.code === 'redraw') throw error;
    console.error(error);
    throw redrawError();
  }
  const live = canvas.getContext('2d');
  if (!live) throw redrawError();
  canvas.width = view.width;
  canvas.height = view.height;
  live.drawImage(scratch, 0, 0);
}

function drawPhoto(canvas, photo, doc, { vision = 'normal' } = {}) {
  const width = photo.naturalWidth || photo.width;
  const height = photo.naturalHeight || photo.height;
  const scratch = doc.createElement('canvas');
  scratch.width = width;
  scratch.height = height;
  const prep = scratch.getContext('2d', { willReadFrequently: vision !== 'normal' });
  if (!prep) throw redrawError();
  prep.drawImage(photo, 0, 0);
  if (vision && vision !== 'normal') {
    const frame = prep.getImageData(0, 0, width, height);
    applyVisionFilter(frame.data, vision);
    prep.putImageData(frame, 0, 0);
  }
  const live = canvas.getContext('2d');
  if (!live) throw redrawError();
  canvas.width = width;
  canvas.height = height;
  live.drawImage(scratch, 0, 0);
}

export function boot(doc = document) {
  const root = doc.querySelector('[data-zebra-theme]');
  if (!root || root.dataset.ready === 'true') return;
  root.dataset.ready = 'true';

  const host = location.hostname;
  const local = host === 'localhost' || host === '127.0.0.1';
  const api = root.dataset.api || (local ? 'http://127.0.0.1:8788' : '');
  const membersApi = (root.dataset.members || 'https://members.kyle-beck.com').replace(/\/$/, '');
  const prompt = root.querySelector('[data-prompt]');
  const status = root.querySelector('[data-status]');
  const quote = root.querySelector('[data-quote]');
  const swatches = root.querySelector('[data-swatches]');
  const canvas = root.querySelector('[data-preview]');
  const fallback = root.querySelector('[data-fallback]');
  const log = root.querySelector('[data-log]');
  const folder = root.querySelector('[data-folder]');
  const folderInput = root.querySelector('[data-folder-input]');
  const checksSummary = root.querySelector('[data-checks-summary]');
  const checksList = root.querySelector('[data-checks-list]');
  const downloadNote = root.querySelector('[data-download-note]');
  const before = root.querySelector('[data-before]');
  const after = root.querySelector('[data-after]');
  const steps = root.querySelector('[data-steps]');
  const undoButtons = [...root.querySelectorAll('[data-undo]')];
  const redoButtons = [...root.querySelectorAll('[data-redo]')];
  const copyLinkBtn = root.querySelector('[data-copy-link]');
  const shareStatus = root.querySelector('[data-share-status]');
  const visionButtons = [...root.querySelectorAll('[data-vision]')];
  let slotView = null;
  let slotError = '';
  let painted = false;
  let current = null;
  let currentPhoto = null;
  let customName = '';
  let visionMode = 'normal';
  let sample = true;
  let userTheme = false;
  let config = { paymentsLive: false, devDownload: false };
  let imageColors = [];
  let grant = '';
  let memberToken = '';
  try { grant = localStorage.getItem(GRANT_KEY) || ''; } catch { grant = ''; }
  const previews = previewRequests();
  const history = createThemeHistory();

  const membersHref = () => {
    const back = `${location.pathname}${location.search || ''}${location.hash || ''}`;
    return `/members/?return=${encodeURIComponent(back)}`;
  };

  const say = (text) => {
    if (text !== MEMBER_UNKNOWN_MESSAGE) { status.textContent = text; return; }
    const [head, tail] = text.split('Members');
    const link = doc.createElement('a');
    link.href = membersHref();
    link.className = 'link';
    link.textContent = 'Members';
    status.replaceChildren(doc.createTextNode(head), link, doc.createTextNode(tail));
  };

  const drawSlots = (target, colors, opts = {}) => {
    if (!slotView || !target) return false;
    try {
      drawTheme(target, slotView, colors, doc, opts);
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  };

  const saveDraft = () => {
    const entries = history.entries().slice(0, history.index() + 1);
    if (!entries.length) return;
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
        prompt: entries[0]?.note || '',
        then: entries.slice(1).map((e) => e.note).filter(Boolean),
        themeName: customName || '',
      }));
    } catch { /* private mode */ }
  };

  const updateChecks = (colors) => {
    if (!checksSummary && !checksList) return;
    const summary = summarizeChecks(colors);
    if (!summary) return;
    if (checksSummary) {
      const minRatio = summary.lowestContrast ? `${summary.lowestContrast.ratio}:1` : '';
      const minDe = summary.lowestCvd ? `ΔE ${summary.lowestCvd.de}` : '';
      checksSummary.textContent = summary.ok
        ? `Checked against Zebra’s theme rules (${minRatio} min contrast, ${minDe} min CVD)`
        : 'Contrast check warning';
    }
    if (checksList) {
      checksList.replaceChildren(...summary.rows.map((row) => {
        const li = doc.createElement('li');
        li.textContent = `${row.check}: ${row.ratio}:1 (min ${row.need}:1)`;
        return li;
      }));
    }
  };

  const syncHistoryUi = () => {
    const canUndo = history.canUndo();
    const canRedo = history.canRedo();
    undoButtons.forEach((btn) => { btn.disabled = !canUndo; });
    redoButtons.forEach((btn) => { btn.disabled = !canRedo; });

    const cur = history.current();
    const prev = history.previous();
    if (before && after && cur && prev) {
      const drewPrev = prev.photo
        ? (drawPhoto(before, prev.photo, doc), true)
        : drawSlots(before, prev.palette.colors);
      const drewCur = cur.photo
        ? (drawPhoto(after, cur.photo, doc), true)
        : drawSlots(after, cur.palette.colors);
      if (drewPrev && drewCur) {
        before.hidden = false;
        after.hidden = false;
        root.querySelectorAll('[data-still]').forEach((node) => { node.hidden = true; });
        const caps = root.querySelectorAll('[data-cap]');
        if (caps[0]) caps[0].textContent = prev.label;
        if (caps[1]) caps[1].textContent = cur.label;
      }
    }

    const entries = history.entries();
    const activeIndex = history.index();
    if (steps && entries.length > 0 && slotView) {
      const start = Math.max(0, entries.length - 6);
      const shownEntries = entries.slice(start);
      const nodes = shownEntries.map((entry, offset) => {
        const idx = start + offset;
        const fig = doc.createElement('figure');
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'step-btn';
        btn.dataset.stepIndex = String(idx);
        if (idx === activeIndex) btn.setAttribute('aria-current', 'step');
        const shot = doc.createElement('canvas');
        if (entry.photo) drawPhoto(shot, entry.photo, doc);
        else drawSlots(shot, entry.palette.colors);
        const cap = doc.createElement('figcaption');
        const strong = doc.createElement('b');
        strong.textContent = idx === 0 ? 'Start' : entry.note;
        cap.append(strong, doc.createElement('br'), doc.createTextNode(entry.palette.theme_name));
        btn.append(shot, cap);
        fig.append(btn);
        return fig;
      });
      steps.replaceChildren(...nodes);
    }
  };

  const reveal = (palette) => {
    current = palette;
    quote.textContent = palette.description;
    const displayName = customName || palette.theme_name;
    if (folder) folder.textContent = displayName;
    if (folderInput && folderInput !== doc.activeElement) folderInput.value = displayName;
    swatches.replaceChildren(...palette.swatches.map((color) => {
      const chip = doc.createElement('i');
      chip.style.background = color;
      return chip;
    }));
    updateChecks(palette.colors);
    canvas.hidden = false;
    if (fallback) fallback.hidden = true;
    painted = true;
  };

  const paint = (palette, photo = null) => {
    if (!canvas) return false;
    const opts = { vision: visionMode };
    if (photo) drawPhoto(canvas, photo, doc, opts);
    else if (!slotView) return false;
    else drawTheme(canvas, slotView, palette.colors, doc, opts);
    currentPhoto = photo || null;
    reveal(palette);
    return true;
  };

  const repaintVision = () => {
    if (!current || !canvas) return;
    paint(current, currentPhoto);
  };

  const applyEntry = (entry) => {
    if (!entry) return;
    customName = '';
    paint(entry.palette, entry.photo);
    syncHistoryUi();
    saveDraft();
  };


  const turn = (who, text) => {
    const row = doc.createElement('div');
    row.className = who === 'you' ? 'turn' : 'turn tool';
    const bubble = doc.createElement('span');
    bubble.className = 'bubble';
    bubble.textContent = text;
    row.append(bubble);
    return row;
  };

  const setLog = (items) => {
    sample = false;
    log.replaceChildren(...items.map(([who, text]) => turn(who, text)));
  };

  async function refreshMemberToken() {
    if (!api) return memberToken;
    try {
      const res = await fetch(`${membersApi}/session`, { method: 'GET', credentials: 'include', cache: 'no-store' });
      if (!res.ok) return memberToken;
      const json = await res.json();
      memberToken = json?.isMember === true && json.memberToken ? json.memberToken : '';
    } catch { /* keep the token already in hand */ }
    return memberToken;
  }

  async function paletteFor(description, previous, opts = {}) {
    await refreshMemberToken();
    const payload = {
      description,
      previous,
      imageColors: opts.imageFirst ? imageColors : [],
      imageFirst: Boolean(opts.imageFirst),
      memberToken: memberToken || undefined,
    };
    if (api) {
      try {
        const res = await fetch(`${api}/palette`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const body = await res.json().catch(() => null);
        if (res.ok && body?.colors) return body;
        const coded = codedApiError(body);
        if (coded) throw coded;
      } catch (error) {
        if (error?.code === 'light' || error?.code === 'unknown' || error?.code === 'contrast' || error?.code === 'polar') throw error;
      }
    }
    return buildPalette(description, payload);
  }

  async function show(description, opts = {}) {
    const text = description.trim();
    if (!text) { say('Type what you want it to look like.'); return false; }
    const ticket = previews.start();
    say('Making the preview.');
    try {
      await slotsReady;
      const palette = await paletteFor(text, null, opts);
      const sampleUrl = !opts.imageFirst && SAMPLE_PREVIEWS.get(text.toLowerCase());
      const photo = sampleUrl ? await loadCapture(sampleUrl) : null;
      if (!previews.isLatest(ticket)) return false;
      customName = opts.themeName || '';
      const entryPalette = { ...palette, description: text };
      if (!paint(entryPalette, photo)) {
        say(slotError || SLOT_ERROR);
        return false;
      }
      history.reset({ palette: entryPalette, photo, note: text, label: text });
      syncHistoryUi();
      if (!opts.opening) saveDraft();
      setLog([['you', text], ['tool', 'Preview ready.']]);
      say(api ? 'Preview ready.' : 'Preview ready in this browser.');
      if (!opts.opening) userTheme = true;
      return true;
    } catch (error) {
      if (!previews.isLatest(ticket)) return false;
      const message = publicMessage(error, { hasTheme: userTheme });
      say(error?.code === 'unknown' && !memberToken ? MEMBER_UNKNOWN_MESSAGE : message);
      return false;
    }
  }

  async function change(note, opts = {}) {
    const text = note.trim();
    if (!text || !current) { say('Make a preview first.'); return; }
    const ticket = previews.start();
    say('Updating the preview.');
    try {
      await slotsReady;
      if (!previews.isLatest(ticket)) return;
      const previous = current;
      const palette = await paletteFor(text, previous.intent);
      if (!previews.isLatest(ticket)) return;
      if (sample) setLog([['you', previous.description], ['tool', 'Preview ready.']]);
      const entryPalette = { ...palette, description: text };
      customName = '';
      if (!paint(entryPalette, null)) {
        sample = false;
        log.append(turn('you', text), turn('tool', slotError || SLOT_ERROR));
        say(slotError || SLOT_ERROR);
        return;
      }
      sample = false;
      log.append(turn('you', text), turn('tool', 'Updated.'));
      history.push({ palette: entryPalette, photo: null, note: text, label: `after ${text}` });
      syncHistoryUi();
      if (!opts.opening) saveDraft();
      userTheme = true;
      say('Updated.');
    } catch (error) {
      if (!previews.isLatest(ticket)) return;
      const message = publicMessage(error, { hasTheme: userTheme });
      const shown = error?.code === 'unknown' && !memberToken ? MEMBER_UNKNOWN_MESSAGE : message;
      if (sample && current) setLog([['you', current.description], ['tool', 'Preview ready.']]);
      log.append(turn('you', text), turn('tool', shown));
      sample = false;
      say(shown);
    }
  }

  async function renewGrant() {
    if (!api || !grant) return 'no';
    let res;
    try {
      res = await fetch(`${api}/session`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ grant }),
      });
    } catch {
      return 'no';
    }
    const body = await res.json().catch(() => ({}));
    if (body.grant) {
      grant = body.grant;
      try { localStorage.setItem(GRANT_KEY, grant); } catch { /* private mode */ }
      return 'ok';
    }
    if (body.reason === 'membership_ended') {
      grant = '';
      try { localStorage.removeItem(GRANT_KEY); } catch { /* private mode */ }
      return 'ended';
    }
    return 'no';
  }

  async function download(kind, renewed = false) {
    if (!current && kind !== 'monthly') { say('Make a preview first.'); return; }
    if (!api) {
      downloadNote.textContent = 'The download service is not running. From workers/zebra-theme, run node dev-server.mjs.';
      return;
    }
    downloadNote.textContent = 'Preparing the zip.';
    const headers = { 'content-type': 'application/json' };
    if (grant) headers.authorization = `Bearer ${grant}`;
    let res;
    try {
      res = await fetch(`${api}/download`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          kind,
          palette: kind === 'monthly' ? undefined : {
            theme_name: (customName || current.theme_name || 'Zebra theme').trim(),
            description: current.description,
            colors: current.colors,
            mod_families: current.mod_families,
          },
        }),
      });
    } catch {
      downloadNote.textContent = 'The download service is not running. From workers/zebra-theme, run node dev-server.mjs.';
      return;
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      if (body.error === 'grant' && !renewed) {
        const next = await renewGrant();
        if (next === 'ok') return download(kind, true);
        downloadNote.textContent = next === 'ended'
          ? 'That membership has ended.'
          : SIGN_IN_AGAIN_MESSAGE;
        return;
      }
      if (body.error === 'free') {
        downloadNote.replaceChildren('Previews are free. A download needs a membership. ');
        const join = doc.createElement('a');
        join.href = membersHref();
        join.className = 'link';
        join.textContent = 'Become a member';
        downloadNote.append(join, '.');
        return;
      }
      const messages = {
        limit: 'That is 5 themes this month. Unused downloads do not carry over.',
        used: 'That purchase has already been downloaded.',
        monthly_taken: 'The member theme for this month is already downloaded.',
        member: 'The monthly theme is for members.',
        membership_ended: 'That membership has ended.',
        payments_not_configured: 'Payments are not turned on yet.',
      };
      downloadNote.textContent = messages[body.error] || 'The download did not start.';
      return;
    }
    const blob = await res.blob();
    const name = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1]
      || `${(current && current.theme_name) || 'Zebra-theme'}.zip`;
    const link = doc.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    URL.revokeObjectURL(link.href);
    downloadNote.textContent = config.devDownload
      ? 'Downloaded. Payments are not live. This computer can download while the local service is running.'
      : 'Downloaded. Unzip it, run the installer, then pick the theme in Zebra.';
  }

  function listen(button, onText) {
    const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
    button.addEventListener('click', () => {
      if (!Rec) { say("This browser can't take dictation. Type it instead."); return; }
      const rec = new Rec();
      rec.lang = 'en-US';
      button.classList.add('on');
      rec.onresult = (event) => onText(event.results[0][0].transcript);
      rec.onerror = () => say("Didn't catch that. Type it instead.");
      rec.onend = () => button.classList.remove('on');
      try { rec.start(); say('Listening.'); } catch { say("Didn't catch that. Type it instead."); }
    });
  }

  root.querySelector('.how')?.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-example]');
    if (!chip || !prompt) return;
    prompt.value = chip.dataset.example;
    prompt.focus();
  });
  root.querySelector('[data-show]').addEventListener('click', () => {
    imageColors = [];
    show(prompt.value);
  });
  prompt.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); show(prompt.value); }
  });
  listen(root.querySelector('[data-mic]'), (text) => { prompt.value = text; show(text); });

  const changeForm = root.querySelector('[data-change-form]');
  changeForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const field = changeForm.elements.note;
    change(field.value);
    field.value = '';
  });
  listen(root.querySelector('[data-change-mic]'), (text) => change(text));

  const drop = root.querySelector('[data-drop]');
  const file = root.querySelector('[data-file]');
  const takeFile = async (picked) => {
    if (!picked || !picked.type.startsWith('image/')) { say('Drop a picture.'); return; }
    const url = URL.createObjectURL(picked);
    try {
      const image = await loadCapture(url);
      imageColors = dominantColors(image);
      say('Using colors from that picture.');
      show(prompt.value.trim() || 'colors from this picture', { imageFirst: true });
    } catch {
      say('That picture did not load.');
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  drop.addEventListener('click', () => file.click());
  file.addEventListener('change', () => takeFile(file.files[0]));
  drop.addEventListener('dragover', (event) => { event.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    drop.classList.remove('over');
    takeFile(event.dataTransfer.files[0]);
  });

  root.querySelectorAll('[data-download]').forEach((button) => {
    button.addEventListener('click', () => download('custom'));
  });

  function collectThemeSwatches(pal) {
    if (!pal || typeof pal !== 'object') return ['#1c1b18', '#2a2620', '#c86d3b', '#e6c589', '#efe6d6'];
    const hexes = [];
    for (const val of Object.values(pal)) {
      if (typeof val === 'string' && /^#[0-9a-f]{6}$/i.test(val.trim())) {
        if (!hexes.includes(val.trim().toLowerCase())) hexes.push(val.trim().toLowerCase());
      }
      if (hexes.length >= 6) break;
    }
    return hexes.length >= 3 ? hexes : ['#1c1b18', '#2a2620', '#c86d3b', '#e6c589', '#efe6d6'];
  }

  function renderThemeSwatchCard(pal) {
    const swatches = collectThemeSwatches(pal);
    const canvas = doc.createElement('canvas');
    canvas.width = 480;
    canvas.height = 240;
    const g = canvas.getContext('2d');
    const colW = canvas.width / swatches.length;
    swatches.forEach((hex, idx) => {
      g.fillStyle = hex;
      g.fillRect(Math.floor(idx * colW), 0, Math.ceil(colW) + 1, canvas.height);
    });
    g.fillStyle = 'rgba(0,0,0,0.42)';
    g.fillRect(0, canvas.height - 44, canvas.width, 44);
    g.fillStyle = '#f6f2ea';
    g.font = '600 18px system-ui, sans-serif';
    g.fillText(`${pal?.theme_name || customName || 'Zebra 3 Theme'} · ${swatches.slice(0, 4).join(' ')}`, 16, canvas.height - 16);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    return {
      base64: dataUrl.split(',')[1] || '',
      mimeType: 'image/jpeg',
      title: pal?.theme_name || customName || 'Zebra 3 Theme',
      prompt: `Evolving synthesizer soundscape inspired by the "${pal?.theme_name || customName || 'custom'}" Zebra 3 color palette (${swatches.slice(0, 4).join(', ')})`,
    };
  }

  function playThemeChord(pal) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const swatches = collectThemeSwatches(pal);
    const accent = swatches[2] || swatches[0];
    const r = parseInt(accent.slice(1, 3), 16) / 255;
    const g = parseInt(accent.slice(3, 5), 16) / 255;
    const b = parseInt(accent.slice(5, 7), 16) / 255;
    const rootMidi = 48 + Math.round((r * 7 + g * 5 + b * 3) % 12);
    const intervals = r > b ? [0, 7, 11, 14] : [0, 3, 7, 10];
    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(0.18, now + 0.14);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(420 + (r + g + b) * 700, now);
    filt.frequency.exponentialRampToValueAtTime(280, now + 2.3);
    filt.connect(master).connect(ctx.destination);
    intervals.forEach((semi, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'triangle' : 'sawtooth';
      osc.frequency.value = 440 * Math.pow(2, (rootMidi + semi - 69) / 12);
      osc.detune.value = (idx - 1.5) * 4;
      osc.connect(filt);
      osc.start(now + idx * 0.04);
      osc.stop(now + 2.5);
    });
    setTimeout(() => ctx.close().catch(() => {}), 2700);
  }

  root.querySelector('[data-hear-theme]')?.addEventListener('click', () => {
    playThemeChord(current);
    say(`Playing harmonic preview for ${current?.theme_name || customName || 'your theme'}.`);
  });

  function sendThemeToAudioTool(destUrl) {
    const card = renderThemeSwatchCard(current);
    saveThemeImageHandoff(card);
    saveDraft();
    window.location.href = destUrl;
  }

  root.querySelector('[data-theme-to-wavetable]')?.addEventListener('click', () => {
    sendThemeToAudioTool('/tools/wavetable-generator/');
  });
  root.querySelector('[data-theme-to-modal]')?.addEventListener('click', () => {
    sendThemeToAudioTool('/tools/modal-resonator-suite/');
  });
  root.querySelector('[data-monthly]')?.addEventListener('click', () => download('monthly'));
  root.querySelector('[data-try]')?.addEventListener('click', () => {
    location.hash = 'hero';
    prompt.focus();
  });

  root.querySelectorAll('[data-remix]').forEach((button) => {
    button.addEventListener('click', () => {
      prompt.value = button.dataset.remix;
      show(button.dataset.remix);
      location.hash = 'hero';
    });
  });

  undoButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const prev = history.undo();
      if (prev) {
        applyEntry(prev);
        say(`Back to ${prev.palette.theme_name}.`);
      }
    });
  });
  redoButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const next = history.redo();
      if (next) {
        applyEntry(next);
        say(`Forward to ${next.palette.theme_name}.`);
      }
    });
  });
  steps?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-step-index]');
    if (!btn) return;
    const idx = Number(btn.dataset.stepIndex);
    const target = history.jump(idx);
    if (target) {
      applyEntry(target);
      say(`Jumped to ${target.palette.theme_name}.`);
    }
  });

  visionButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const mode = button.dataset.vision || 'normal';
      if (!VISION_MODES.includes(mode)) return;
      visionMode = mode;
      visionButtons.forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
      repaintVision();
    });
  });

  folderInput?.addEventListener('input', () => {
    customName = folderInput.value.trim().slice(0, 60);
    if (folder && current) folder.textContent = customName || current.theme_name;
    saveDraft();
  });

  copyLinkBtn?.addEventListener('click', async () => {
    const shareUrl = buildShareUrl(location.href, history.entries(), history.index());
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        if (shareStatus) shareStatus.textContent = 'Link copied.';
        else say('Link copied.');
        return;
      }
    } catch { /* fallback below */ }
    if (shareStatus) shareStatus.textContent = shareUrl;
    else say(shareUrl);
  });

  root.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="/members"]');
    if (link) saveDraft();
  });

  const slotsReady = Promise.all([
    loadCapture(SLOT_BASELINE),
    fetch(SLOT_PACK).then((res) => {
      if (!res.ok) throw new Error(SLOT_ERROR);
      return res.arrayBuffer();
    }),
  ]).then(async ([image, packed]) => {
    const decoded = await openSlotPack(packed);
    const scratch = doc.createElement('canvas');
    scratch.width = decoded.width;
    scratch.height = decoded.height;
    const ctx = scratch.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    const frame = ctx.getImageData(0, 0, decoded.width, decoded.height);
    const rgb = new Uint8Array(decoded.width * decoded.height * 3);
    for (let p = 0, i = 0; p < frame.data.length; p += 4, i += 3) {
      rgb[i] = frame.data[p];
      rgb[i + 1] = frame.data[p + 1];
      rgb[i + 2] = frame.data[p + 2];
    }
    slotView = { image, rgb, slots: decoded.slots, width: decoded.width, height: decoded.height };
  }).catch(() => {
    slotError = SLOT_ERROR;
  });

  const shared = readShareParams(location.search);
  let draft = null;
  if (!shared.prompt) {
    try { draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null'); } catch { draft = null; }
  }
  const initialPrompt = shared.prompt || draft?.prompt || '';
  const initialThen = shared.prompt ? shared.then : (Array.isArray(draft?.then) ? draft.then : []);
  const initialName = shared.prompt ? '' : (draft?.themeName || '');
  if (initialPrompt) prompt.value = initialPrompt;
  if (fallback) fallback.hidden = true;
  say('Loading the preview.');
  slotsReady.then(async () => {
    const kept = await show(prompt.value, { opening: true, themeName: initialName });
    if (kept && initialThen.length) {
      for (const stepNote of initialThen) {
        await change(stepNote, { opening: true });
      }
      if (initialName) {
        customName = initialName;
        if (folder) folder.textContent = customName;
        if (folderInput) folderInput.value = customName;
      }
    }
  }).catch(() => say(SLOT_ERROR));

  if (api) {
    fetch(`${api}/config`).then((res) => res.json()).then((body) => { config = body; }).catch(() => {});
    const keepGrant = (body) => {
      if (!body?.grant) return;
      grant = body.grant;
      try { localStorage.setItem(GRANT_KEY, grant); } catch { /* private mode */ }
      const left = `${body.downloadsRemaining} downloads left this month.`;
      say(body.isMember ? `Signed in. ${left}` : left);
    };
    fetch(`${membersApi}/session`, { method: 'GET', credentials: 'include', cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!json || json.isMember !== true) return;
        if (!json.memberToken) {
          say("You're a member. Downloads will work once sign-in can confirm it.");
          return;
        }
        memberToken = json.memberToken;
        return fetch(`${api}/session`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ memberToken: json.memberToken }),
        }).then((res) => res.json()).then(keepGrant);
      })
      .catch(() => {});
  }
}
