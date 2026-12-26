// Priority 1 backend tests: optional WAV output, raw WAV passthrough, quota refund, quota status.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signMemberToken, SITE_MEMBER_PRODUCT_IDS } from '../../../src/tools/zebra-theme/entitlement.js';
import { handle } from './index.js';
import { memoryLedger, LYRIA_MEMBER_DAILY, LYRIA_MEMBER_MONTHLY, LYRIA_IP_DAILY } from './ledger.js';
import { inspectWavBytes, normalizeOutputFormat, slicePromptPreservingKey,
  buildSourcePrompt,
} from './lyria.js';

const CFG = { server: 'sandbox', memberProductIds: SITE_MEMBER_PRODUCT_IDS, token: 'polar-secret', memberTokenSecret: 'member-secret', allowDev: false };
const ENV = { LLM_API_KEY: 'llm-secret', LLM_MODEL: 'gemini-3.1-flash-lite' };

async function memberToken() {
  return signMemberToken({ sub: 'cus_42', exp: new Date(Date.now() + 300_000).toISOString() }, 'member-secret');
}

// Build a 48 kHz stereo 16-bit WAV with distinct L/R and an optional C2PA chunk holding a JUMBF box.
export function makeStereoWav({ seconds = 0.5, c2pa = true } = {}) {
  const sr = 48000, frames = Math.round(sr * seconds), ch = 2;
  const dataLen = frames * ch * 2;
  const c2paPayload = c2pa ? Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('jumb'), Buffer.from('c2pa-manifest-store-test'), Buffer.alloc(8, 7)]) : null;
  const extra = c2paPayload ? 8 + c2paPayload.length + (c2paPayload.length & 1) : 0;
  const buf = Buffer.alloc(44 + dataLen + extra);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataLen + extra, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(ch, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * ch * 2, 28); buf.writeUInt16LE(ch * 2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(dataLen, 40);
  for (let i = 0; i < frames; i++) {
    buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 220 * i / sr) * 12000), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 331 * i / sr) * 9000), 46 + i * 4);
  }
  if (c2paPayload) {
    const o = 44 + dataLen;
    buf.write('C2PA', o); buf.writeUInt32LE(c2paPayload.length, o + 4); c2paPayload.copy(buf, o + 8);
  }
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
  const seen = [];
  const impl = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/customers/')) {
      return Response.json({ id: 'cus_42', active_subscriptions: [{ id: 'sub_1', product_id: SITE_MEMBER_PRODUCT_IDS[0], status: 'active' }] });
    }
    if (u.endsWith('/v1beta/interactions') && init.method === 'POST') {
      seen.push(JSON.parse(init.body));
      return start ? start() : Response.json({ id: 'inter_p1_001', status: 'in_progress' });
    }
    if (u.includes('/v1beta/interactions/')) {
      return poll ? poll() : Response.json({ id: 'inter_p1_001', status: 'in_progress' });
    }
    return new Response('not found', { status: 404 });
  };
  return { impl, seen };
}

async function usedSlots(ledger, ip = '203.0.113.77') {
  const day = new Date().toISOString().slice(0, 10);
  const q = await ledger.peekLyria({ ip, day, customerId: 'cus_42', limit: LYRIA_MEMBER_DAILY, ipLimit: LYRIA_IP_DAILY });
  return q.used;
}

test('caps are 3 per member per day, 30 per member per month, and 15 per IP per day', () => {
  assert.equal(LYRIA_MEMBER_DAILY, 3);
  assert.equal(LYRIA_MEMBER_MONTHLY, 30);
  assert.equal(LYRIA_IP_DAILY, 15);
});

test('format normalization accepts wav and rejects unknown values', () => {
  assert.equal(normalizeOutputFormat(undefined), '');
  assert.equal(normalizeOutputFormat('wav'), 'wav');
  assert.equal(normalizeOutputFormat('audio/wav'), 'wav');
  assert.equal(normalizeOutputFormat('flac'), null);
});

test('Tools callers without format keep the default request (no response_format) and JSON reply', async () => {
  const tok = await memberToken();
  const up = upstream();
  const ledger = memoryLedger();
  const res = await handle(post({ prompt: 'bowed bronze bell', target: 'modal', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: up.impl });
  assert.equal(res.status, 202);
  assert.equal(up.seen.length, 1);
  assert.equal('response_format' in up.seen[0], false);
  assert.match(res.headers.get('content-type'), /application\/json/);
  const body = await res.json();
  assert.equal(body.remaining, LYRIA_MEMBER_DAILY - 1);
  assert.equal(body.limit, LYRIA_MEMBER_DAILY);
});

test('format wav adds response_format {type:audio, mime_type:audio/wav} to the Lyria request', async () => {
  const tok = await memberToken();
  const up = upstream();
  const res = await handle(post({ prompt: 'companion pad', target: 'companion', format: 'wav', memberToken: tok }), { env: ENV, cfg: CFG, ledger: memoryLedger(), fetchImpl: up.impl });
  assert.equal(res.status, 202);
  assert.deepEqual(up.seen[0].response_format, { type: 'audio', mime_type: 'audio/wav' });
});

test('unknown format is rejected before any quota is used', async () => {
  const tok = await memberToken();
  const ledger = memoryLedger();
  const up = upstream();
  const res = await handle(post({ prompt: 'companion pad', target: 'companion', format: 'flac', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: up.impl });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'bad_format');
  assert.equal(up.seen.length, 0);
  assert.equal(await usedSlots(ledger), 0);
});

test('poll JSON keeps base64 bytes identical and reports WAV channels, sample rate and C2PA presence', async () => {
  const tok = await memberToken();
  const wav = makeStereoWav();
  const b64 = wav.toString('base64');
  const up = upstream({ poll: () => Response.json({ id: 'inter_p1_001', status: 'completed', output_audio: { data: b64, mime_type: 'audio/wav' } }) });
  const res = await handle(get('/lyria/inter_p1_001', tok), { env: ENV, cfg: CFG, ledger: memoryLedger(), fetchImpl: up.impl });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.audioBase64, b64);
  assert.ok(Buffer.from(body.audioBase64, 'base64').equals(wav));
  assert.equal(body.format, 'wav');
  assert.equal(body.channels, 2);
  assert.equal(body.sampleRate, 48000);
  assert.equal(body.c2pa, true);
});

test('audio in steps[].content[] is found (Interactions API layout)', async () => {
  const tok = await memberToken();
  const wav = makeStereoWav();
  const b64 = wav.toString('base64');
  const up = upstream({ poll: () => Response.json({ id: 'inter_p1_001', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: 'plan' }, { type: 'audio', data: b64, mime_type: 'audio/wav' }] }] }) });
  const res = await handle(get('/lyria/inter_p1_001', tok), { env: ENV, cfg: CFG, ledger: memoryLedger(), fetchImpl: up.impl });
  const body = await res.json();
  assert.equal(body.status, 'completed');
  assert.equal(body.audioBase64, b64);
});

test('poll ?delivery=raw returns the exact WAV bytes with audio/wav and provenance headers', async () => {
  const tok = await memberToken();
  const wav = makeStereoWav();
  const up = upstream({ poll: () => Response.json({ id: 'inter_p1_001', status: 'completed', output_audio: { data: wav.toString('base64'), mime_type: 'audio/wav' } }) });
  const res = await handle(get('/lyria/inter_p1_001?delivery=raw', tok), { env: ENV, cfg: CFG, ledger: memoryLedger(), fetchImpl: up.impl });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/wav');
  assert.equal(res.headers.get('x-lyria-c2pa'), 'present');
  assert.equal(res.headers.get('x-lyria-channels'), '2');
  const got = Buffer.from(await res.arrayBuffer());
  assert.ok(got.equals(wav), 'raw bytes must be byte-identical');
  const info = inspectWavBytes(new Uint8Array(got));
  assert.equal(info.channels, 2);
  assert.equal(info.c2pa, true);
  // stereo check: L and R differ
  let diff = 0;
  for (let i = 0; i < 4800; i++) diff += Math.abs(got.readInt16LE(44 + i * 4) - got.readInt16LE(46 + i * 4));
  assert.ok(diff > 0);
});

test('raw delivery refuses non-WAV results and oversized WAVs', async () => {
  const tok = await memberToken();
  const mp3 = Buffer.from('ID3fake-mp3-bytes');
  let up = upstream({ poll: () => Response.json({ id: 'inter_p1_001', status: 'completed', output_audio: { data: mp3.toString('base64'), mime_type: 'audio/mpeg' } }) });
  let res = await handle(get('/lyria/inter_p1_001?delivery=raw', tok), { env: ENV, cfg: CFG, ledger: memoryLedger(), fetchImpl: up.impl });
  assert.equal(res.status, 409);
  const big = makeStereoWav({ seconds: 130 });
  assert.ok(big.length > 24_000_000);
  up = upstream({ poll: () => Response.json({ id: 'inter_p1_001', status: 'completed', output_audio: { data: big.toString('base64'), mime_type: 'audio/wav' } }) });
  res = await handle(get('/lyria/inter_p1_001?delivery=raw', tok), { env: ENV, cfg: CFG, ledger: memoryLedger(), fetchImpl: up.impl });
  assert.equal(res.status, 413);
  assert.equal((await res.json()).error, 'audio_too_large');
});

test('quota is refunded when Google rejects or cannot be reached (pre-accept failures)', async () => {
  const tok = await memberToken();
  for (const start of [
    () => Response.json({ error: { message: 'bad request' } }, { status: 400 }),
    () => Response.json({ error: { message: 'overloaded' } }, { status: 503 }),
    () => { throw new Error('network down'); },
  ]) {
    const ledger = memoryLedger();
    const up = upstream({ start });
    const res = await handle(post({ prompt: 'companion pad', target: 'companion', format: 'wav', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: up.impl });
    assert.ok(res.status >= 400);
    const body = await res.json();
    assert.equal(body.quotaRefunded, true);
    assert.equal(body.remaining, LYRIA_MEMBER_DAILY);
    assert.equal(await usedSlots(ledger), 0);
  }
});

test('quota stays used when Google accepted the job but reported failure', async () => {
  const tok = await memberToken();
  const ledger = memoryLedger();
  const up = upstream({ start: () => Response.json({ id: 'inter_p1_002', status: 'failed', error: { message: 'prohibited_content' } }) });
  const res = await handle(post({ prompt: 'companion pad', target: 'companion', format: 'wav', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: up.impl });
  assert.equal(res.status, 422);
  const body = await res.json();
  assert.equal(body.quotaRefunded, false);
  assert.equal(await usedSlots(ledger), 1);
});

test('quota stays used when a later poll reports failure', async () => {
  const tok = await memberToken();
  const ledger = memoryLedger();
  let up = upstream();
  let res = await handle(post({ prompt: 'companion pad', target: 'companion', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: up.impl });
  assert.equal(res.status, 202);
  up = upstream({ poll: () => Response.json({ id: 'inter_p1_001', status: 'failed', error: { message: 'failed later' } }) });
  res = await handle(get('/lyria/inter_p1_001', tok), { env: ENV, cfg: CFG, ledger, fetchImpl: up.impl });
  assert.equal((await res.json()).status, 'failed');
  assert.equal(await usedSlots(ledger), 1);
});

test('validation and membership failures never consume quota', async () => {
  const ledger = memoryLedger();
  const up = upstream();
  let res = await handle(post({ prompt: 'x', target: 'companion' }), { env: ENV, cfg: CFG, ledger, fetchImpl: up.impl });
  assert.equal(res.status, 400);
  res = await handle(post({ prompt: 'companion pad', target: 'companion' }), { env: ENV, cfg: CFG, ledger, fetchImpl: up.impl });
  assert.equal(res.status, 403);
  assert.equal(await usedSlots(ledger), 0);
});

test('GET /lyria/quota reports remaining without consuming a slot and requires a member token', async () => {
  const tok = await memberToken();
  const ledger = memoryLedger();
  let res = await handle(get('/lyria/quota', ''), { env: ENV, cfg: CFG, ledger, fetchImpl: upstream().impl });
  assert.equal(res.status, 403);
  res = await handle(get('/lyria/quota', tok), { env: ENV, cfg: CFG, ledger, fetchImpl: upstream().impl });
  assert.equal(res.status, 200);
  let body = await res.json();
  assert.equal(body.remaining, LYRIA_MEMBER_DAILY);
  assert.equal(body.limit, LYRIA_MEMBER_DAILY);
  await handle(post({ prompt: 'companion pad', target: 'companion', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: upstream().impl });
  res = await handle(get('/lyria/quota', tok), { env: ENV, cfg: CFG, ledger, fetchImpl: upstream().impl });
  body = await res.json();
  assert.equal(body.remaining, LYRIA_MEMBER_DAILY - 1);
  assert.equal(await usedSlots(ledger), 1);
});

test('oversized WAV results are refused without forwarding audio, and upstream Content-Length is checked before parsing', async () => {
  const tok = await memberToken();
  const big = makeStereoWav({ seconds: 130 });
  let up = upstream({ poll: () => Response.json({ id: 'inter_p1_001', status: 'completed', output_audio: { data: big.toString('base64'), mime_type: 'audio/wav' } }) });
  let res = await handle(get('/lyria/inter_p1_001', tok), { env: ENV, cfg: CFG, ledger: memoryLedger(), fetchImpl: up.impl });
  assert.equal(res.status, 413);
  const body = await res.json();
  assert.equal(body.error, 'audio_too_large');
  assert.equal(body.audioBase64, undefined);

  let parsed = false;
  up = upstream({ poll: () => ({ ok: true, status: 200, headers: new Headers({ 'content-length': '90000000' }), json: async () => { parsed = true; return {}; } }) });
  res = await handle(get('/lyria/inter_p1_001', tok), { env: ENV, cfg: CFG, ledger: memoryLedger(), fetchImpl: up.impl });
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error, 'audio_too_large');
  assert.equal(parsed, false);
});

test('audio/x-wav mime is treated as WAV', async () => {
  const tok = await memberToken();
  const wav = makeStereoWav();
  const up = upstream({ poll: () => Response.json({ id: 'inter_p1_001', status: 'completed', output_audio: { data: wav.toString('base64'), mime_type: 'audio/x-wav' } }) });
  const res = await handle(get('/lyria/inter_p1_001?delivery=raw', tok), { env: ENV, cfg: CFG, ledger: memoryLedger(), fetchImpl: up.impl });
  assert.equal(res.status, 200);
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(wav));
});

test('remaining counts the IP cap too, and 429 reports remaining 0 and limit', async () => {
  const tok = await memberToken();
  const ledger = memoryLedger();
  const day = new Date().toISOString().slice(0, 10);
  // Other members on the same IP use up the IP allowance.
  for (let i = 0; i < LYRIA_IP_DAILY; i++) await ledger.takeLyria({ ip: '203.0.113.77', day, customerId: 'other_' + i, limit: LYRIA_MEMBER_DAILY, ipLimit: LYRIA_IP_DAILY });
  const q = await handle(new Request('https://uhm-api.kyle-beck.com/lyria/quota', { headers: { origin: 'https://kyle-beck.com', authorization: 'Bearer ' + tok, 'cf-connecting-ip': '203.0.113.77' } }), { env: ENV, cfg: CFG, ledger, fetchImpl: upstream().impl });
  assert.equal((await q.json()).remaining, 0);
  const res = await handle(post({ prompt: 'companion pad', target: 'companion', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: upstream().impl });
  assert.equal(res.status, 429);
  const body = await res.json();
  assert.equal(body.remaining, 0);
  assert.equal(body.limit, LYRIA_MEMBER_DAILY);
});


// ---- 3/day + 30/month member caps (Kyle approved 2026-12-25) ----
const month = () => new Date().toISOString().slice(0, 7);
async function monthUsed(ledger, customerId = 'cus_42') {
  const q = await ledger.peekLyria({ ip: '203.0.113.77', day: new Date().toISOString().slice(0, 10), month: month(), customerId });
  return q.monthly.used;
}

test('the fourth generation in one UTC day is refused with daily metadata', async () => {
  const tok = await memberToken();
  const ledger = memoryLedger();
  for (let i = 0; i < 3; i++) {
    const ok = await handle(post({ prompt: 'companion pad', target: 'companion', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: upstream().impl });
    assert.equal(ok.status, 202);
    const b = await ok.json();
    assert.equal(b.daily.remaining, 3 - i - 1);
    assert.equal(b.daily.limit, 3);
    assert.equal(b.monthly.remaining, 30 - i - 1);
    assert.equal(b.monthly.limit, 30);
  }
  const res = await handle(post({ prompt: 'companion pad', target: 'companion', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: upstream().impl });
  assert.equal(res.status, 429);
  const body = await res.json();
  assert.equal(body.reason, 'member');
  assert.match(body.detail, /today's 3-generation/);
  assert.equal(body.remaining, 0);
  assert.equal(body.daily.remaining, 0);
  assert.equal(body.daily.limit, 3);
  assert.equal(body.monthly.remaining, 27);
  assert.equal(body.monthly.limit, 30);
});

test('the monthly cap of 30 refuses even when the daily count is fresh', async () => {
  const ledger = memoryLedger();
  const m = '2026-12';
  for (let d = 1; d <= 10; d++) {
    const day = `${m}-${String(d).padStart(2, '0')}`;
    for (let i = 0; i < 3; i++) {
      const r = await ledger.takeLyria({ ip: '198.51.100.9', day, month: m, customerId: 'cus_m' });
      assert.equal(r.ok, true, `${day} #${i}`);
    }
    const dayOver = await ledger.takeLyria({ ip: '198.51.100.9', day, month: m, customerId: 'cus_m' });
    assert.equal(dayOver.ok, false);
    assert.equal(dayOver.reason, 'member');
  }
  const next = await ledger.takeLyria({ ip: '198.51.100.9', day: '2026-12-11', month: m, customerId: 'cus_m' });
  assert.equal(next.ok, false);
  assert.equal(next.reason, 'member_month');
  assert.equal(next.monthly.used, 30);
  assert.equal(next.monthly.remaining, 0);
  assert.equal(next.daily.remaining, 3);
  // A new month starts fresh.
  const jan = await ledger.takeLyria({ ip: '198.51.100.9', day: '2027-01-01', month: '2027-01', customerId: 'cus_m' });
  assert.equal(jan.ok, true);
  assert.equal(jan.monthly.used, 1);
});

test('POST /lyria returns 429 with monthly metadata once 30 are used this month', async () => {
  const tok = await memberToken();
  const ledger = memoryLedger();
  const day = new Date().toISOString().slice(0, 10);
  // Seed 30 monthly uses without filling today.
  const m = month();
  let seeded = 0;
  for (let d = 1; d <= 28 && seeded < 30; d++) {
    const dd = `${m}-${String(d).padStart(2, '0')}`;
    if (dd === day) continue;
    for (let i = 0; i < 3 && seeded < 30; i++) {
      const r = await ledger.takeLyria({ ip: '203.0.113.5', day: dd, month: m, customerId: 'cus_42' });
      if (r.ok) seeded++;
    }
  }
  assert.equal(seeded, 30);
  const res = await handle(post({ prompt: 'companion pad', target: 'companion', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: upstream().impl });
  assert.equal(res.status, 429);
  const body = await res.json();
  assert.equal(body.reason, 'member_month');
  assert.match(body.detail, /this month's 30-generation/);
  assert.equal(body.monthly.remaining, 0);
  assert.equal(body.monthly.limit, 30);
  assert.equal(body.daily.remaining, 3);
  const q = await handle(get('/lyria/quota', tok), { env: ENV, cfg: CFG, ledger, fetchImpl: upstream().impl });
  const qb = await q.json();
  assert.equal(qb.remaining, 0);
  assert.equal(qb.monthly.remaining, 0);
  assert.equal(qb.daily.remaining, 3);
  assert.equal(qb.daily.limit, 3);
});

test('pre-accept failure refunds both the daily and the monthly counters', async () => {
  const tok = await memberToken();
  const ledger = memoryLedger();
  const up = upstream({ start: () => Response.json({ error: { message: 'overloaded' } }, { status: 503 }) });
  const res = await handle(post({ prompt: 'companion pad', target: 'companion', format: 'wav', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: up.impl });
  assert.ok(res.status >= 400);
  const body = await res.json();
  assert.equal(body.quotaRefunded, true);
  assert.equal(body.daily.remaining, 3);
  assert.equal(body.monthly.remaining, 30);
  assert.equal(await usedSlots(ledger), 0);
  assert.equal(await monthUsed(ledger), 0);
});

test('accepted job keeps both daily and monthly slots used', async () => {
  const tok = await memberToken();
  const ledger = memoryLedger();
  const res = await handle(post({ prompt: 'companion pad', target: 'companion', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: upstream().impl });
  assert.equal(res.status, 202);
  assert.equal(await usedSlots(ledger), 1);
  assert.equal(await monthUsed(ledger), 1);
});

test('GET /lyria/quota reports daily and monthly remaining and limits', async () => {
  const tok = await memberToken();
  const ledger = memoryLedger();
  let res = await handle(get('/lyria/quota', tok), { env: ENV, cfg: CFG, ledger, fetchImpl: upstream().impl });
  let body = await res.json();
  assert.deepEqual(body.daily, { remaining: 3, limit: 3, used: 0 });
  assert.deepEqual(body.monthly, { remaining: 30, limit: 30, used: 0 });
  await handle(post({ prompt: 'companion pad', target: 'companion', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl: upstream().impl });
  res = await handle(get('/lyria/quota', tok), { env: ENV, cfg: CFG, ledger, fetchImpl: upstream().impl });
  body = await res.json();
  assert.equal(body.daily.remaining, 2);
  assert.equal(body.monthly.remaining, 29);
  assert.equal(body.remaining, 2);
});

test('wrangler config sets 3/day, 30/month, 15/IP', async () => {
  const fs = await import('node:fs');
  const cfg = fs.readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  assert.match(cfg, /"LYRIA_MEMBER_DAILY":\s*"3"/);
  assert.match(cfg, /"LYRIA_MEMBER_MONTHLY":\s*"30"/);
  assert.match(cfg, /"LYRIA_IP_DAILY":\s*"15"/);
});

test('500-char prompt slice preserves trailing " The loop is in <key>." suffix', () => {
  const base495 = 'Warm analog synth pad with slow tape flutter and gentle filter motion '.repeat(8).slice(0, 495).trimEnd();
  assert.ok(base495.length >= 490 && base495.length <= 495);
  const full = `${base495} The loop is in G minor.`;
  assert.ok(full.length > 500, 'combined prompt exceeds 500 chars');

  const sliced = slicePromptPreservingKey(full, 500);
  assert.ok(sliced.length <= 500, `sliced length ${sliced.length} <= 500`);
  assert.ok(sliced.endsWith(' The loop is in G minor.'), `key suffix preserved: ${sliced.slice(-30)}`);

  const built = buildSourcePrompt(full, 'companion', { hasReference: true, bpm: 124 });
  assert.ok(built.includes('The loop is in G minor.'), 'buildSourcePrompt preserves key hint');

  // Non-key long prompt still slices cleanly to <= 500
  const plainLong = 'x'.repeat(550);
  assert.equal(slicePromptPreservingKey(plainLong, 500).length, 500);
});
