import test from 'node:test';
import assert from 'node:assert/strict';
import { readLinkState, writeLinkState, encodeSteps, decodeSteps, DEFAULT_WILD } from './link-state.js';

const ctx = { starterCount: 8, hasObject: (id) => ['gong', 'saw-blade', 'church-bell'].includes(id) };

test('state round-trips through the query string', () => {
  const steps = [['o', 'gong'], ['r', 123456789, 0.55, 'gong'], ['f', 'darker', 4, 0.55], ['m'], ['c', 2]];
  const { query, soundOk } = writeLinkState('', { tool: 'designer', view: 'object', wild: 0.55, steps });
  assert.equal(soundOk, true);
  assert.deepEqual(readLinkState(query, ctx), { tool: 'designer', view: 'object', wild: 0.55, steps, invalidSound: false });
});

test('defaults leave a clean address and keep other parameters', () => {
  assert.equal(writeLinkState('', { steps: [['d', 'church bell']] }).query, '');
  assert.equal(writeLinkState('?cb=1&sound=x', { steps: [['d', 'church bell']] }).query, '?cb=1');
});

test('bad or old values fall back to defaults', () => {
  const s = readLinkState('?tool=x&view=3d&wild=7&sound=%%%', ctx);
  assert.deepEqual(s, { tool: 'generator', view: 'partials', wild: DEFAULT_WILD, steps: null, invalidSound: true });
  assert.equal(readLinkState('?wild=-0.1', ctx).wild, DEFAULT_WILD);
  assert.equal(readLinkState('?wild=abc', ctx).wild, DEFAULT_WILD);
  for (const bad of [
    [['o', 'not-an-object']],
    [['s', 8]],
    [['c', 1]],
    [['f', 'x', 1, 0.3]],
    [['d', '']],
    [['d', 'x'.repeat(201)]],
    [['r', -1, 0.3, '']],
    [['r', 1, 2, '']],
    [['zz']],
    'notarray',
    Array.from({ length: 33 }, () => ['m']),
  ]) assert.equal(decodeSteps(encodeSteps(bad), ctx), null, JSON.stringify(bad).slice(0, 40));
  assert.equal(decodeSteps('e30', ctx), null);
});

test('steps that do not fit in a link drop the sound key', () => {
  const steps = [['d', 'bell'], ...Array.from({ length: 31 }, () => ['f', 'y'.repeat(150), 1, 0.3])];
  const out = writeLinkState('', { steps });
  assert.equal(out.soundOk, false);
  assert.equal(out.query.includes('sound='), false);
});
