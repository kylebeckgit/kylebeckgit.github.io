import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  FREE_PROFILE_EXPORTS,
  LIMIT_HREF,
  LIMIT_LINK_TEXT,
  LIMIT_TEXT,
  SESSION_URL,
  STORAGE_KEY,
  allowProfileExport,
  createExportLimit,
  memberAllowance,
  profileKey,
} from './export-limit.js';

function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), data };
}
const reply = (body, ok = true) => async () => ({ ok, json: async () => body });
const MEMBER = { isMember: true, limits: { describePerDay: 40 }, plan: 'month' };
const FREE = { isMember: false, limits: { describePerDay: 5 } };
const profile = (n) => ({ filename: 'bell-' + n + '-decay50.csv', csv: 'partial,ratio\n1,1.0' + n });

async function limitFor(answer, options = {}) {
  const limit = createExportLimit({ fetchImpl: answer, storage: memoryStorage(), ...options });
  await limit.ready;
  return limit;
}
function exportMany(limit, count, offset = 0) {
  let ok = 0;
  for (let i = 0; i < count; i++) if (limit.allow(profile(i + offset))) ok++;
  return ok;
}

test('the free allowance is 3 profiles', () => {
  assert.equal(FREE_PROFILE_EXPORTS, 3);
});

test('a free visitor gets 3 profile exports and the 4th is refused', async () => {
  const limit = await limitFor(reply(FREE));
  assert.equal(limit.isMember(), false);
  assert.equal(exportMany(limit, 3), 3);
  assert.equal(limit.allow(profile(3)), false);
  assert.equal(limit.used(), 3);
});

test('the count is for the life of the browser, not per day, and survives a reload', async () => {
  const storage = memoryStorage();
  const first = createExportLimit({ fetchImpl: reply(FREE), storage });
  await first.ready;
  exportMany(first, 3);
  const later = createExportLimit({ fetchImpl: reply(FREE), storage });
  await later.ready;
  assert.equal(later.allow(profile(9)), false);
});

test('downloading the same profile again does not count again', async () => {
  const limit = await limitFor(reply(FREE));
  for (let i = 0; i < 5; i++) assert.equal(limit.allow(profile(0)), true);
  assert.equal(limit.used(), 1);
  assert.notEqual(profileKey(profile(0)), profileKey(profile(1)));
  assert.notEqual(profileKey({ filename: 'a.csv', csv: 'x' }), profileKey({ filename: 'a.csv', csv: 'y' }));
});

test('a signed-in member is unlimited when the session gives no export number', async () => {
  const limit = await limitFor(reply(MEMBER));
  assert.equal(limit.isMember(), true);
  assert.equal(limit.max(), Infinity);
  assert.equal(exportMany(limit, 25), 25);
});

test('a member export number in the session limits is used when present', async () => {
  assert.equal(memberAllowance({ limits: { profileExports: 12 } }), 12);
  assert.equal(memberAllowance({ limits: { profileExports: null } }), Infinity);
  assert.equal(memberAllowance({ limits: { describePerDay: 40 } }), Infinity);
  assert.equal(memberAllowance({}), Infinity);
  const limit = await limitFor(reply({ isMember: true, limits: { profileExports: 4 } }));
  assert.equal(exportMany(limit, 4), 4);
  assert.equal(limit.allow(profile(4)), false);
});

test('not signed in, ended membership and malformed answers stay free', async () => {
  for (const body of [{ isMember: false, reason: 'membership_ended' }, { isMember: 'true' }, {}, null]) {
    const limit = await limitFor(reply(body));
    assert.equal(limit.isMember(), false);
    assert.equal(limit.max(), FREE_PROFILE_EXPORTS);
  }
  const bad = await limitFor(reply(MEMBER, false));
  assert.equal(bad.isMember(), false);
});

test('a failed or timed-out session check falls back to the free 3', async () => {
  const failed = await limitFor(async () => { throw new TypeError('Failed to fetch'); });
  assert.equal(failed.max(), FREE_PROFILE_EXPORTS);
  const broken = await limitFor(async () => ({ ok: true, json: async () => { throw new SyntaxError('bad'); } }));
  assert.equal(broken.max(), FREE_PROFILE_EXPORTS);
  const hung = createExportLimit({ fetchImpl: () => new Promise(() => {}), storage: memoryStorage(), timeoutMs: 20 });
  assert.equal(await hung.ready, false);
  assert.equal(hung.max(), FREE_PROFILE_EXPORTS);
  assert.equal(exportMany(hung, 3), 3);
  assert.equal(hung.allow(profile(3)), false);
});

test('a slow member answer that lands after the timeout does not upgrade the visitor', async () => {
  let release;
  const slow = createExportLimit({
    fetchImpl: () => new Promise((resolve) => { release = () => resolve({ ok: true, json: async () => MEMBER }); }),
    storage: memoryStorage(),
    timeoutMs: 10,
  });
  await slow.ready;
  release();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(slow.isMember(), false);
});

test('the session check sends cookies to the members Worker and nothing else', async () => {
  const calls = [];
  await limitFor(async (url, init) => { calls.push({ url, init }); return { ok: true, json: async () => FREE }; });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, SESSION_URL);
  assert.equal(calls[0].init.credentials, 'include');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.headers, undefined);
  const membership = JSON.parse(readFileSync(new URL('../../data/membership.json', import.meta.url), 'utf8'));
  assert.equal(SESSION_URL, membership.workerUrl + '/session');
});

test('with no page and no fetch given, nothing is requested', async () => {
  const limit = createExportLimit({ storage: memoryStorage() });
  assert.equal(await limit.ready, false);
  assert.equal(limit.max(), FREE_PROFILE_EXPORTS);
});

test('a browser without storage still counts in memory', async () => {
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  const limit = createExportLimit({ fetchImpl: reply(FREE), storage: broken });
  await limit.ready;
  assert.equal(exportMany(limit, 3), 3);
  assert.equal(limit.allow(profile(3)), false);
});

test('a click at the free cap waits for the session, then follows that answer', async () => {
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify(['1', '2', '3']));
  let release;
  const member = createExportLimit({
    fetchImpl: () => new Promise((resolve) => {
      release = () => resolve({ ok: true, json: async () => MEMBER });
    }),
    storage,
    timeoutMs: 1000,
  });
  const pending = allowProfileExport(profile(4), member);
  assert.equal(typeof pending.then, 'function');
  assert.equal(member.used(), 3);
  release();
  assert.equal(await pending, true);
  assert.equal(member.isMember(), true);
  assert.equal(member.used(), 4);

  const freeStorage = memoryStorage();
  freeStorage.setItem(STORAGE_KEY, JSON.stringify(['1', '2', '3']));
  let releaseFree;
  const free = createExportLimit({
    fetchImpl: () => new Promise((resolve) => {
      releaseFree = () => resolve({ ok: true, json: async () => FREE });
    }),
    storage: freeStorage,
    timeoutMs: 1000,
  });
  const refused = allowProfileExport(profile(4), free);
  releaseFree();
  assert.equal(await refused, false);
  assert.equal(free.used(), 3);
  assert.equal(allowProfileExport(profile(5), free), false);
});

test('under the cap the export gate stays synchronous', async () => {
  const limit = createExportLimit({
    fetchImpl: () => new Promise(() => {}),
    storage: memoryStorage(),
    timeoutMs: 20,
  });
  assert.equal(allowProfileExport(profile(0), limit), true);
  assert.equal(allowProfileExport(profile(1), limit), true);
  assert.equal(allowProfileExport(profile(2), limit), true);
  const fourth = allowProfileExport(profile(3), limit);
  assert.equal(typeof fourth.then, 'function');
  assert.equal(await fourth, false);
  assert.equal(allowProfileExport(profile(4), limit), false);
});

test('the limit message is one sentence-case line that links to /members/', () => {
  assert.equal(LIMIT_TEXT + ' ' + LIMIT_LINK_TEXT, "You've used your 3 free profiles. Members get more.");
  assert.equal(LIMIT_HREF, '/members/');
  assert.doesNotMatch(LIMIT_TEXT + LIMIT_LINK_TEXT, /[^\x00-\x7f]/);
});

test('both export buttons check the limit before downloading, and Describe is not limited', () => {
  const gen = readFileSync(new URL('./generator.js', import.meta.url), 'utf8');
  const des = readFileSync(new URL('./ui.js', import.meta.url), 'utf8');
  const studio = readFileSync(new URL('./studio.js', import.meta.url), 'utf8');
  for (const src of [gen, des]) {
    const gate = src.indexOf('allowProfileExport(exported)');
    assert.ok(gate > 0);
    assert.ok(gate < src.indexOf('downloadExport(exported)', gate), 'the gate runs before the download');
  }
  assert.doesNotMatch(studio, /describeLimit|export-limit/);
  assert.doesNotMatch(gen, /describe-limit/);
});
