import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PICTURE_FAILED_MESSAGE, PREVIEW_FAILED_MESSAGE, READABILITY_MESSAGE, REDRAW_MESSAGE, drawTheme, previewRequests, publicMessage,
} from './page.js';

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
