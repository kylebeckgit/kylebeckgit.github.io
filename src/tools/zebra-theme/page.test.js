import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  PICTURE_FAILED_MESSAGE, PREVIEW_FAILED_MESSAGE, READABILITY_MESSAGE, REDRAW_MESSAGE,
  applyVisionFilter, buildShareUrl, codedApiError, createThemeHistory, drawTheme,
  previewRequests, publicMessage, readShareParams, summarizeChecks,
  checksSummaryText, downloadFolderName, FOLDER_BRAND_MESSAGE,
} from './page.js';
import { buildPalette, safeThemeFolderName, themeNameAllowed } from './palette.js';

function context({ failImage = false } = {}) {
  return {
    drawImage() {},
    getImageData() {
      if (failImage) throw new Error("Cannot read properties of null (reading 'getImageData')");
      return { data: new Uint8ClampedArray(16) };
    },
    putImageData() {},
  };
}

function canvas({ failContext = false, failImage = false, width = 8, height = 8 } = {}) {
  return {
    width,
    height,
    marker: 'olive',
    getContext() {
      if (failContext) return null;
      return context({ failImage });
    },
  };
}

const view = { width: 2, height: 2, image: {}, rgb: new Uint8Array(12), slots: [] };

test('a polar outage is shown as a retry, not an unknown description', () => {
  const error = codedApiError({ error: 'polar', detail: 'The membership check did not answer. Try again.' });
  assert.equal(error.code, 'polar');
  assert.equal(publicMessage(error), 'The membership check did not answer. Try again.');
});

test('the description box and controls use the page font', async () => {
  const css = await readFile(new URL('../../styles/design-zebra-theme.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /font:\s*1\.2rem/);
  assert.match(css, /\.zebra-theme \.composer textarea \{[^}]*font-family:\s*inherit/);
  assert.match(css, /\.zebra-theme \.composer textarea \{[^}]*font-size:\s*1\.2rem/);
  assert.match(css, /\.zebra-theme \.composer textarea \{[^}]*line-height:\s*1\.45/);
  assert.match(css, /\.zebra-theme button,\s*\.zebra-theme input,\s*\.zebra-theme textarea \{\s*font-family:\s*inherit;\s*\}/);
});

test('an older preview cannot replace a newer one', () => {
  const requests = previewRequests();
  const first = requests.start();
  const second = requests.start();
  assert.equal(requests.isLatest(first), false);
  assert.equal(requests.isLatest(second), true);
});

test('a queued follow-up runs only if the opening preview is still current', () => {
  const requests = previewRequests();
  const opening = requests.start();
  requests.start();
  const runFollowUp = requests.isLatest(opening);
  assert.equal(runFollowUp, false);
});

test('a lost canvas context leaves the current picture alone', () => {
  const visible = canvas({ failContext: true, width: 1300, height: 910 });
  const doc = { createElement: () => canvas({ width: 2, height: 2 }) };
  assert.throws(() => drawTheme(visible, view, {}, doc), (error) => {
    assert.equal(error.message, REDRAW_MESSAGE);
    assert.equal(error.code, 'redraw');
    assert.doesNotMatch(error.message, /drawImage|null/);
    return true;
  });
  assert.equal(visible.width, 1300);
  assert.equal(visible.height, 910);
  assert.equal(visible.marker, 'olive');
});

test('unrelated failures are not described as a redraw', () => {
  const contrast = new Error('Theme would be hard to read (mod chip ModColour_LFO)');
  assert.equal(publicMessage(contrast, { hasTheme: true }), READABILITY_MESSAGE);
  assert.equal(publicMessage(new Error('Preview image failed to load.')), PICTURE_FAILED_MESSAGE);
  const redraw = new Error(REDRAW_MESSAGE);
  redraw.code = 'redraw';
  assert.equal(publicMessage(redraw, { hasTheme: false }), PREVIEW_FAILED_MESSAGE);
  assert.equal(publicMessage(redraw, { hasTheme: true }), REDRAW_MESSAGE);
  const crash = new TypeError("Cannot read properties of null (reading 'drawImage')");
  assert.equal(publicMessage(crash, { hasTheme: false }), PREVIEW_FAILED_MESSAGE);
  assert.doesNotMatch(publicMessage(crash, { hasTheme: true }), /drawImage|null/);
});

test('a getImageData failure leaves the current picture alone', () => {
  const visible = canvas({ width: 1300, height: 910 });
  const doc = { createElement: () => canvas({ failImage: true, width: 2, height: 2 }) };
  assert.throws(() => drawTheme(visible, view, {}, doc), (error) => {
    assert.equal(error.message, REDRAW_MESSAGE);
    assert.doesNotMatch(error.message, /getImageData|null/);
    return true;
  });
  assert.equal(visible.width, 1300);
  assert.equal(visible.height, 910);
  assert.equal(visible.marker, 'olive');
});

test('theme history supports undo, redo, jump, and trims redo tail on push', () => {
  const h = createThemeHistory();
  assert.equal(h.canUndo(), false);
  assert.equal(h.canRedo(), false);
  h.reset({ note: 'charcoal' });
  h.push({ note: 'warmer' });
  h.push({ note: 'more red' });
  assert.equal(h.index(), 2);
  assert.equal(h.canUndo(), true);
  assert.equal(h.undo().note, 'warmer');
  assert.equal(h.canRedo(), true);
  assert.equal(h.redo().note, 'more red');
  assert.equal(h.jump(0).note, 'charcoal');
  h.push({ note: 'cooler' });
  assert.deepEqual(h.entries().map((e) => e.note), ['charcoal', 'cooler']);
  assert.equal(h.canRedo(), false);
});

test('share url round-trips initial prompt and multiple refinement steps', () => {
  const url = buildShareUrl('https://kyle-beck.com/design-zebra-theme/?old=1', [
    { note: 'navy with cyan knobs' },
    { note: 'warmer' },
    { note: 'darker' },
  ], 2);
  const parsed = readShareParams(new URL(url).search);
  assert.equal(parsed.prompt, 'navy with cyan knobs');
  assert.deepEqual(parsed.then, ['warmer', 'darker']);
});

test('vision filter leaves normal untouched and transforms CVD pixels', () => {
  const normal = new Uint8ClampedArray([220, 40, 40, 255]);
  applyVisionFilter(normal, 'normal');
  assert.deepEqual([...normal], [220, 40, 40, 255]);

  const protan = new Uint8ClampedArray([220, 40, 40, 255]);
  applyVisionFilter(protan, 'protan');
  assert.notEqual(protan[0], 220);
  assert.equal(protan[3], 255);
});

test('summarizeChecks returns passing contrast and CVD metrics for a generated palette', () => {
  const palette = buildPalette('navy with cyan knobs');
  const summary = summarizeChecks(palette.colors);
  assert.equal(summary.ok, true);
  assert.ok(summary.contrastCount >= 10);
  assert.ok(summary.lowestContrast.ratio >= 3);
  assert.ok(summary.lowestCvd.de > 0);
  const text = checksSummaryText(summary);
  assert.match(text, /Checked for readability/);
  assert.match(text, /Lowest contrast is/);
  assert.match(text, /color-vision pair/);
  assert.doesNotMatch(text, /CVD|ΔE|theme rules/);
});

test('download folder names reject product names and fall back to the theme name', () => {
  assert.equal(themeNameAllowed('Charcoal Copper'), true);
  assert.equal(themeNameAllowed('Serum'), false);
  assert.equal(themeNameAllowed('Phase Plant'), false);
  assert.equal(themeNameAllowed('Vital'), false);
  assert.equal(downloadFolderName('Serum', 'Charcoal Copper'), 'Charcoal Copper');
  assert.equal(downloadFolderName('Phase Plant', 'Night Orange'), 'Night Orange');
  assert.equal(downloadFolderName('Night Cyan', 'Night Cyan'), 'Night Cyan');
  assert.equal(safeThemeFolderName('Serum', 'Custom'), 'Custom');
  assert.match(FOLDER_BRAND_MESSAGE, /product name/);
});

test('phone preview styles wrap the toolbar and give the heading full width', async () => {
  const css = await readFile(new URL('../../styles/design-zebra-theme.css', import.meta.url), 'utf8');
  assert.match(css, /\.zebra-theme \.preview-tools \{[^}]*flex-wrap:\s*wrap/);
  assert.match(css, /\.zebra-theme \.shead \{[^}]*flex-direction:\s*column/);
  assert.match(css, /\.zebra-theme \.shead > div:first-child \{[^}]*width:\s*100%/);
});
