// Bugbot finding 3 on PR #95: a WAV too large to deliver must not keep the charged quota.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signMemberToken, SITE_MEMBER_PRODUCT_IDS } from '../../../src/tools/zebra-theme/entitlement.js';
import { handle } from './index.js';
import { memoryLedger, UhmLedger, LYRIA_MEMBER_DAILY, LYRIA_IP_DAILY } from './ledger.js';

const CFG = { server: 'sandbox', memberProductIds: SITE_MEMBER_PRODUCT_IDS, token: 'polar-secret', memberTokenSecret: 'member-secret', allowDev: false };
const ENV = { LLM_API_KEY: 'llm-secret', LLM_MODEL: 'gemini-3.1-flash-lite' };

async function memberToken() {
  return signMemberToken({ sub: 'cus_42', exp: new Date(Date.now() + 300_000).toISOString() }, 'member-secret');
}

function makeStereoWav({ seconds = 0.5 } = {}) {
  const sr = 48000, frames = Math.round(sr * seconds), ch = 2;
  const dataLen = frames * ch * 2;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataLen, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(ch, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * ch * 2, 28); buf.writeUInt16LE(ch * 2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(dataLen, 40);
  return buf;
}

function post(body, ip = '203.0.113.77') {
  return new Request('https://uhm-api.kyle-beck.com/lyria', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://kyle-beck.com', 'cf-connecting-ip': ip }, body: JSON.stringify(body),
  });
}
function get(path, token) {
  return new Request('https://uhm-api.kyle-beck.com' + path, {
    method: 'GET', headers: { origin: 'https://kyle-beck.com', ...(token ? { authorization: 'Bearer ' + token } : {}) },
  });
}
function upstream({ start, poll } = {}) {
  const impl = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/customers/')) {
      return Response.json({ id: 'cus_42', active_subscriptions: [{ id: 'sub_1', product_id: SITE_MEMBER_PRODUCT_IDS[0], status: 'active' }] });
    }
    if (u.endsWith('/v1beta/interactions') && init.method === 'POST') {
      return start ? start() : Response.json({ id: 'inter_bb_001', status: 'in_progress' });
    }
    if (u.includes('/v1beta/interactions/')) {
      return poll ? poll() : Response.json({ id: 'inter_bb_001', status: 'in_progress' });
    }
    return new Response('not found', { status: 404 });
  };
  return { impl };
}
async function quota(ledger) {
  const day = new Date().toISOString().slice(0, 10);
  return ledger.peekLyria({ ip: '203.0.113.77', day, month: day.slice(0, 7), customerId: 'cus_42', limit: LYRIA_MEMBER_DAILY, ipLimit: LYRIA_IP_DAILY });
}

test('oversized WAV returned by a poll refunds the charged slot once', async () => {
  const tok = await memberToken();
  const ledger = memoryLedger();
  let res = await handle(post({ prompt: 'companion pad', target: 'companion', format: 'wav', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: upstream().impl });
  assert.equal(res.status, 202);
  assert.equal((await quota(ledger)).used, 1);

  const big = makeStereoWav({ seconds: 130 });
  const up = upstream({ poll: () => Response.json({ id: 'inter_bb_001', status: 'completed', output_audio: { data: big.toString('base64'), mime_type: 'audio/wav' } }) });
  res = await handle(get('/lyria/inter_bb_001', tok), { env: ENV, cfg: CFG, ledger, fetchImpl: up.impl });
  assert.equal(res.status, 413);
  let body = await res.json();
  assert.equal(body.error, 'audio_too_large');
  assert.equal(body.quotaRefunded, true);
  assert.equal(body.audioBase64, undefined);
  let q = await quota(ledger);
  assert.equal(q.used, 0);
  assert.equal(q.monthly.used, 0);

  // Polling the same failed job again must not refund a second time.
  res = await handle(get('/lyria/inter_bb_001', tok), { env: ENV, cfg: CFG, ledger, fetchImpl: up.impl });
  body = await res.json();
  assert.equal(body.quotaRefunded, false);
  q = await quota(ledger);
  assert.equal(q.used, 0);
});

test('oversized WAV completed on the start request refunds the charged slot', async () => {
  const tok = await memberToken();
  const ledger = memoryLedger();
  const big = makeStereoWav({ seconds: 130 });
  const up = upstream({ start: () => Response.json({ id: 'inter_bb_002', status: 'completed', output_audio: { data: big.toString('base64'), mime_type: 'audio/wav' } }) });
  const res = await handle(post({ prompt: 'companion pad', target: 'companion', format: 'wav', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: up.impl });
  assert.equal(res.status, 413);
  const body = await res.json();
  assert.equal(body.quotaRefunded, true);
  assert.equal((await quota(ledger)).used, 0);
});

test('upstream reply too large to parse after acceptance refunds the charged slot', async () => {
  const tok = await memberToken();
  const ledger = memoryLedger();
  const up = upstream({ start: () => ({ ok: true, status: 200, headers: new Headers({ 'content-length': '90000000' }), json: async () => ({}) }) });
  const res = await handle(post({ prompt: 'companion pad', target: 'companion', format: 'wav', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: up.impl });
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.equal(body.error, 'audio_too_large');
  assert.equal(body.quotaRefunded, true);
  assert.equal((await quota(ledger)).used, 0);
});

test('a poll for an unknown job does not refund anything', async () => {
  const tok = await memberToken();
  const ledger = memoryLedger();
  await handle(post({ prompt: 'companion pad', target: 'companion', format: 'wav', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: upstream().impl });
  const big = makeStereoWav({ seconds: 130 });
  const up = upstream({ poll: () => Response.json({ id: 'inter_other', status: 'completed', output_audio: { data: big.toString('base64'), mime_type: 'audio/wav' } }) });
  const res = await handle(get('/lyria/inter_other', tok), { env: ENV, cfg: CFG, ledger, fetchImpl: up.impl });
  assert.equal(res.status, 413);
  assert.equal((await res.json()).quotaRefunded, false);
  assert.equal((await quota(ledger)).used, 1);
});

test('durable ledger job refund is idempotent and restores the charged counters', async () => {
  const store = new Map();
  const ctx = { storage: { async get(k) { return store.get(k); }, async put(k, v) { store.set(k, v); } } };
  const obj = new UhmLedger(ctx);
  const call = (body) => obj.fetch(new Request('https://uhm-ledger/x', { method: 'POST', body: JSON.stringify(body) })).then((r) => r.json());
  const day = '2026-12-25';
  const base = { ip: '203.0.113.9', day, month: '2026-12', customerId: 'cus_9' };
  const took = await call({ op: 'lyria', ...base });
  assert.equal(took.ok, true);
  assert.equal((await call({ op: 'lyria-job', interactionId: 'inter_dur_1', ...base })).ok, true);
  const first = await call({ op: 'lyria-job-refund', interactionId: 'inter_dur_1' });
  assert.equal(first.refunded, true);
  assert.equal(first.daily.used, 0);
  assert.equal(first.monthly.used, 0);
  const second = await call({ op: 'lyria-job-refund', interactionId: 'inter_dur_1' });
  assert.equal(second.refunded, false);
  assert.equal(second.alreadyRefunded, true);
  assert.equal(second.daily.used, 0);
  const missing = await call({ op: 'lyria-job-refund', interactionId: 'inter_missing' });
  assert.equal(missing.ok, false);
});


function delayedStorage() {
  const store = new Map();
  const pause = () => new Promise((resolve) => setTimeout(resolve, 12));
  return {
    store,
    storage: {
      async get(key) {
        await pause();
        return store.has(key) ? structuredClone(store.get(key)) : undefined;
      },
      async put(key, value) {
        await pause();
        store.set(key, structuredClone(value));
      },
    },
  };
}

function serialBlock() {
  let chain = Promise.resolve();
  return (fn) => {
    const run = chain.then(fn, fn);
    chain = run.then(() => {}, () => {});
    return run;
  };
}

async function seedChargedJob(call, base, id) {
  const took = await call({ op: 'lyria', ...base });
  assert.equal(took.ok, true);
  assert.equal((await call({ op: 'lyria-job', interactionId: id, ...base })).ok, true);
}

for (const mode of ['queue', 'blockConcurrencyWhile']) {
  test(`durable ledger serializes overlapping job refunds (${mode})`, async () => {
    const delayed = delayedStorage();
    const ctx = { storage: delayed.storage };
    if (mode === 'blockConcurrencyWhile') ctx.blockConcurrencyWhile = serialBlock();
    const obj = new UhmLedger(ctx);
    const call = (body) => obj.fetch(new Request('https://uhm-ledger/x', { method: 'POST', body: JSON.stringify(body) })).then((r) => r.json());
    const base = { ip: '203.0.113.9', day: '2026-12-25', month: '2026-12', customerId: 'cus_9' };
    await seedChargedJob(call, base, 'inter_race_1');

    const [a, b] = await Promise.all([
      call({ op: 'lyria-job-refund', interactionId: 'inter_race_1' }),
      call({ op: 'lyria-job-refund', interactionId: 'inter_race_1' }),
    ]);
    const refundedCount = [a, b].filter((row) => row.refunded === true).length;
    assert.equal(refundedCount, 1, 'only one overlapping refund may restore the slot');
    const peek = await call({ op: 'lyria-peek', ...base });
    assert.equal(peek.daily.used, 0);
    assert.equal(peek.monthly.used, 0);
  });

  test(`durable ledger does not let a job refund overwrite a concurrent takeLyria (${mode})`, async () => {
    const delayed = delayedStorage();
    const ctx = { storage: delayed.storage };
    if (mode === 'blockConcurrencyWhile') ctx.blockConcurrencyWhile = serialBlock();
    const obj = new UhmLedger(ctx);
    const call = (body) => obj.fetch(new Request('https://uhm-ledger/x', { method: 'POST', body: JSON.stringify(body) })).then((r) => r.json());
    const base = { ip: '203.0.113.9', day: '2026-12-25', month: '2026-12', customerId: 'cus_9' };
    await seedChargedJob(call, base, 'inter_race_2');

    await Promise.all([
      call({ op: 'lyria-job-refund', interactionId: 'inter_race_2' }),
      call({ op: 'lyria', ...base }),
    ]);
    const peek = await call({ op: 'lyria-peek', ...base });
    assert.equal(peek.daily.used, 1, 'refund and later take must both apply');
    assert.equal(peek.monthly.used, 1);

    await Promise.all([
      call({ op: 'lyria-job-refund', interactionId: 'inter_race_2' }),
      call({ op: 'lyria', ...base }),
    ]);
    const after = await call({ op: 'lyria-peek', ...base });
    assert.equal(after.daily.used, 2, 'an already refunded job must not rewrite counters over a later take');
    assert.equal(after.monthly.used, 2);
  });
}
