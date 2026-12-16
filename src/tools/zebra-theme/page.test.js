import assert from 'node:assert/strict';
import test from 'node:test';
import { drawTheme, REDRAW_MESSAGE } from './page.js';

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
