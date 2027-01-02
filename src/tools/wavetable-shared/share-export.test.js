import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createExportLimit, allowProfileExport } from '../modal-preview/export-limit.js';
import { UHM_STORAGE_KEY } from '../uhm-generator/export-gate.js';
import {
  fileShareSupported, gateShareClick, makeExportFile, mimeForExportName, shareExportFile,
} from './share-export.js';

test('file share support requires share, canShare, and a yes from a test File', () => {
  assert.equal(fileShareSupported(null), false);
  assert.equal(fileShareSupported({ share() {} }), false);
  assert.equal(fileShareSupported({ canShare() { return true; } }), false);

  const calls = [];
  const nav = {
    share() {},
    canShare(data) {
      calls.push(data);
      return data.files?.[0] instanceof File && data.files[0].name === 'share-test.wav';
    },
  };
  assert.equal(fileShareSupported(nav), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].files[0].type, 'audio/wav');

  assert.equal(fileShareSupported({ share() {}, canShare() { return false; } }), false);
  assert.equal(fileShareSupported({ share() {}, canShare() { throw new Error('no'); } }), false);
});

test('export MIME types are audio/wav for wav and octet-stream for wt and uhm', () => {
  assert.equal(mimeForExportName('table.wav'), 'audio/wav');
  assert.equal(mimeForExportName('table.WT'), 'application/octet-stream');
  assert.equal(mimeForExportName('table.uhm'), 'application/octet-stream');
  const wav = makeExportFile(new Uint8Array([1, 2]), 'tone.wav');
  const wt = makeExportFile(new Uint8Array([3]), 'tone.wt');
  assert.equal(wav.type, 'audio/wav');
  assert.equal(wt.type, 'application/octet-stream');
  assert.equal(wav.name, 'tone.wav');
});

test('share quota uses the same free export allowance as a download', async () => {
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  const limit = createExportLimit({
    storage,
    storageKey: UHM_STORAGE_KEY,
    fetchImpl: async () => ({ ok: true, json: async () => ({ isMember: false }) }),
  });
  await limit.ready;

  let shares = 0;
  let blocked = 0;
  const share = () => { shares += 1; };
  const onBlocked = () => { blocked += 1; };

  for (const name of ['a', 'b', 'c']) {
    const allowed = allowProfileExport({ filename: `${name}.wav`, csv: name }, limit);
    assert.equal(gateShareClick(allowed, { share, onBlocked }), 'shared');
  }
  const refused = allowProfileExport({ filename: 'd.wav', csv: 'd' }, limit);
  assert.equal(refused, false);
  assert.equal(gateShareClick(refused, { share, onBlocked }), 'blocked');
  assert.equal(shares, 3);
  assert.equal(blocked, 1);

  // The same file shared again does not use another free export.
  const again = allowProfileExport({ filename: 'a.wav', csv: 'a' }, limit);
  assert.equal(gateShareClick(again, { share, onBlocked }), 'shared');
  assert.equal(shares, 4);
  assert.equal(limit.used(), 3);
});

test('a pending members check does not call share after the gesture', async () => {
  let shares = 0;
  let pending = 0;
  const allowed = Promise.resolve(true);
  assert.equal(gateShareClick(allowed, {
    share: () => { shares += 1; },
    onPending: () => { pending += 1; },
  }), 'pending');
  assert.equal(shares, 0);
  assert.equal(pending, 1);
  assert.equal(await allowed, true);
});

test('shareExportFile passes the prepared file and rejects when canShare says no', async () => {
  const file = makeExportFile('Wave 1', 'tone.uhm');
  let sent = null;
  const nav = {
    canShare: (data) => data.files[0] === file,
    share: async (data) => { sent = data; },
  };
  await shareExportFile(file, { title: 'tone.uhm', nav });
  assert.equal(sent.files[0], file);
  assert.equal(sent.title, 'tone.uhm');
  assert.equal(file.type, 'application/octet-stream');

  await assert.rejects(
    () => shareExportFile(file, { nav: { canShare: () => false, share: async () => {} } }),
    /cannot be shared/,
  );
});
