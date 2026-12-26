import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signMemberToken, SITE_MEMBER_PRODUCT_IDS } from '../../../src/tools/zebra-theme/entitlement.js';
import { LLM_EXAMPLES } from '../../../src/tools/uhm-generator/samples.js';
import { handle } from './index.js';
import {
  memoryLedger, takeUhmLlmFrom, takeLyriaFrom,
  UHM_MEMBER_DAILY, UHM_IP_DAILY, LYRIA_MEMBER_DAILY, LYRIA_IP_DAILY,
} from './ledger.js';
import { buildSourcePrompt, extractLyriaState } from './lyria.js';

const CFG = {
  server: 'sandbox',
  memberProductIds: SITE_MEMBER_PRODUCT_IDS,
  token: 'polar-secret',
  memberTokenSecret: 'member-secret',
  allowDev: false,
};

const ENV = {
  LLM_API_KEY: 'llm-secret',
  LLM_MODEL: 'gemini-3.1-flash-lite',
};

function makeFetch({ active = true, polarStatus = 200, llmReplies = [] } = {}) {
  let llmCall = 0;
  return async (url) => {
    const u = String(url);
    if (u.includes('/customers/')) {
      if (polarStatus !== 200) return new Response(JSON.stringify({ detail: 'err' }), { status: polarStatus });
      return new Response(JSON.stringify({
        id: 'cus_42',
        active_subscriptions: active ? [{ id: 'sub_1', product_id: SITE_MEMBER_PRODUCT_IDS[0], status: 'active' }] : [],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    const reply = llmReplies[Math.min(llmCall, llmReplies.length - 1)] || { ok: true, json: {} };
    llmCall++;
    if (reply.status && reply.status !== 200) {
      return new Response('upstream err', { status: reply.status });
    }
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(reply.body) } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

async function memberToken(sub = 'cus_42', expMs = 5 * 60 * 1000) {
  return signMemberToken({ sub, exp: new Date(Date.now() + expMs).toISOString() }, CFG.memberTokenSecret);
}

function postReq(body, { origin = 'https://kyle-beck.com', ip = '203.0.113.9' } = {}) {
  return new Request('https://uhm-api.kyle-beck.com/generate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', Origin: origin, 'cf-connecting-ip': ip },
    body: JSON.stringify(body),
  });
}

test('GET /config reports readiness and daily limits', async () => {
  const res = await handle(new Request('https://uhm-api.kyle-beck.com/config', {
    headers: { Origin: 'https://kyle-beck.com' },
  }), { env: ENV, cfg: CFG, ledger: memoryLedger() });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ready, true);
  assert.equal(body.model, 'gemini-3.1-flash-lite');
  assert.equal(body.limits.memberPerDay, UHM_MEMBER_DAILY);
  assert.equal(body.limits.ipPerDay, UHM_IP_DAILY);
});

test('non-members, expired tokens, and bad origins are refused without calling Gemini', async () => {
  let calledLlm = false;
  const fetchImpl = async (url) => {
    if (String(url).includes('generativelanguage')) calledLlm = true;
    return makeFetch({ active: false })(url);
  };
  const ledger = memoryLedger();

  const badOrigin = await handle(postReq({ prompt: 'glassy bell' }, { origin: 'https://evil.example' }), { env: ENV, cfg: CFG, ledger, fetchImpl });
  assert.equal(badOrigin.status, 403);

  const noToken = await handle(postReq({ prompt: 'glassy bell' }), { env: ENV, cfg: CFG, ledger, fetchImpl });
  assert.equal(noToken.status, 403);
  assert.equal((await noToken.json()).error, 'member_required');

  const expired = await memberToken('cus_42', -60_000);
  const expRes = await handle(postReq({ prompt: 'glassy bell', memberToken: expired }), { env: ENV, cfg: CFG, ledger, fetchImpl });
  assert.equal(expRes.status, 403);

  const inactiveTok = await memberToken('cus_42');
  const inactiveRes = await handle(postReq({ prompt: 'glassy bell', memberToken: inactiveTok }), { env: ENV, cfg: CFG, ledger, fetchImpl });
  assert.equal(inactiveRes.status, 403);
  assert.equal(calledLlm, false);
});

test('Polar outages surface as 502 polar instead of falsely blaming membership', async () => {
  const tok = await memberToken();
  const res = await handle(postReq({ prompt: 'warm organ', memberToken: tok }), {
    env: ENV, cfg: CFG, ledger: memoryLedger(), fetchImpl: makeFetch({ polarStatus: 503 }),
  });
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error, 'polar');
});

test('active member gets a validated multi-technique script and automatic 1-pass repair works', async () => {
  const tok = await memberToken();
  const validScript = LLM_EXAMPLES[0].script;

  // First try returns invalid syntax (Import), second repair pass returns valid multi-technique script
  const fetchImpl = makeFetch({
    active: true,
    llmReplies: [
      { body: { title: 'Broken', summary: 'Oops', script: 'NumFrames = 16\nImport "bad.wav"\nWave "sin(2*pi*phase)"\n' } },
      { body: { title: 'Glassy Bell Pad', summary: 'FM bell into vocal pad.', script: validScript } },
    ],
  });
  const res = await handle(postReq({ prompt: 'glassy FM bell to vocal pad', frames: 64, seed: 2041, memberToken: tok }), {
    env: ENV, cfg: CFG, ledger: memoryLedger(), fetchImpl,
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.repaired, true);
  assert.equal(body.title, 'Glassy Bell Pad');
  assert.equal(body.frames, 64);
  assert.ok(body.techniques.includes('Wave'));
  assert.ok(body.techniques.includes('Spectrum'));
  assert.equal(body.remaining, UHM_MEMBER_DAILY - 1);
});

test('failed repair returns 422 generation_failed', async () => {
  const tok = await memberToken();
  const fetchImpl = makeFetch({
    active: true,
    llmReplies: [
      { body: { title: 'Bad1', script: 'NumFrames = 8\nWobble "sin(phase)"\n' } },
      { body: { title: 'Bad2', script: 'NumFrames = 8\nWave "0"\n' } },
    ],
  });
  const res = await handle(postReq({ prompt: 'silent broken wave', memberToken: tok }), {
    env: ENV, cfg: CFG, ledger: memoryLedger(), fetchImpl,
  });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error, 'generation_failed');
});

test('UhmLedger enforces 50/member and 60/IP daily rate limits', () => {
  const map = new Map();
  for (let i = 0; i < UHM_MEMBER_DAILY; i++) {
    const ok = takeUhmLlmFrom(map, { ip: '198.51.100.1', day: '2026-12-21', customerId: 'cus_A' });
    assert.equal(ok.ok, true);
  }
  const overMember = takeUhmLlmFrom(map, { ip: '198.51.100.1', day: '2026-12-21', customerId: 'cus_A' });
  assert.equal(overMember.ok, false);
  assert.equal(overMember.reason, 'member');

  // Another member on the same IP can use the remaining 10 IP slots (50 -> 60)
  for (let i = 0; i < UHM_IP_DAILY - UHM_MEMBER_DAILY; i++) {
    const ok = takeUhmLlmFrom(map, { ip: '198.51.100.1', day: '2026-12-21', customerId: 'cus_B' });
    assert.equal(ok.ok, true);
  }
  const overIp = takeUhmLlmFrom(map, { ip: '198.51.100.1', day: '2026-12-21', customerId: 'cus_B' });
  assert.equal(overIp.ok, false);
  assert.equal(overIp.reason, 'ip');
});


function lyriaPost(body, { origin = 'https://kyle-beck.com', ip = '203.0.113.19' } = {}) {
  return new Request('https://uhm-api.kyle-beck.com/lyria', {
    method: 'POST',
    headers: { 'content-type': 'application/json', Origin: origin, 'cf-connecting-ip': ip },
    body: JSON.stringify(body),
  });
}

function lyriaPollReq(id, token, { origin = 'https://kyle-beck.com' } = {}) {
  const headers = { Origin: origin };
  if (token) headers.authorization = `Bearer ${token}`;
  return new Request(`https://uhm-api.kyle-beck.com/lyria/${encodeURIComponent(id)}`, {
    method: 'GET',
    headers,
  });
}

test('GET /config reports Lyria 4 readiness and separate daily limits', async () => {
  const res = await handle(new Request('https://uhm-api.kyle-beck.com/config', {
    headers: { Origin: 'https://kyle-beck.com' },
  }), { env: ENV, cfg: CFG, ledger: memoryLedger() });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.lyria.ready, true);
  assert.equal(body.lyria.model, 'lyria-4');
  assert.equal(body.lyria.limits.memberPerDay, LYRIA_MEMBER_DAILY);
  assert.equal(body.lyria.limits.ipPerDay, LYRIA_IP_DAILY);
});

test('POST /lyria enforces membership and starts async background generation + GET /lyria/:id polls to audio', async () => {
  const tok = await memberToken();
  const seenRequests = [];
  const fakeAudioB64 = Buffer.from('RIFFfakewavdata').toString('base64');

  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    seenRequests.push({ url: u, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    if (u.includes('/customers/')) {
      return new Response(JSON.stringify({
        id: 'cus_42',
        active_subscriptions: [{ id: 'sub_1', product_id: SITE_MEMBER_PRODUCT_IDS[0], status: 'active' }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.endsWith('/v1beta/interactions') && init.method === 'POST') {
      return new Response(JSON.stringify({
        id: 'inter_abc_123',
        status: 'in_progress',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.endsWith('/v1beta/interactions/inter_abc_123')) {
      return new Response(JSON.stringify({
        id: 'inter_abc_123',
        status: 'completed',
        output_audio: { data: fakeAudioB64, mime_type: 'audio/wav' },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('not found', { status: 404 });
  };

  const ledger = memoryLedger();

  // Unauthenticated refused
  const unauth = await handle(lyriaPost({ prompt: 'bowed bronze bell', target: 'modal' }), { env: ENV, cfg: CFG, ledger, fetchImpl });
  assert.equal(unauth.status, 403);
  assert.equal((await unauth.json()).error, 'member_required');

  // Authenticated member starts generation -> 202 in_progress
  const startRes = await handle(lyriaPost({ prompt: 'bowed bronze bell', target: 'modal', memberToken: tok }), { env: ENV, cfg: CFG, ledger, fetchImpl });
  assert.equal(startRes.status, 202);
  const startBody = await startRes.json();
  assert.equal(startBody.status, 'in_progress');
  assert.equal(startBody.interactionId, 'inter_abc_123');
  assert.equal(startBody.remaining, LYRIA_MEMBER_DAILY - 1);

  const postCall = seenRequests.find((r) => r.url.endsWith('/v1beta/interactions'));
  assert.equal(postCall.body.model, 'lyria-4');
  assert.equal(postCall.body.background, true);
  assert.equal(postCall.body.store, true);
  assert.match(postCall.body.input, /modal resynthesis/i);
  assert.match(postCall.body.input, /bowed bronze bell/i);

  // Polling without token fails
  const unauthPoll = await handle(lyriaPollReq('inter_abc_123', ''), { env: ENV, cfg: CFG, ledger, fetchImpl });
  assert.equal(unauthPoll.status, 403);

  // Polling with signed member token succeeds without hitting Polar again
  const polarCallsBefore = seenRequests.filter((r) => r.url.includes('/customers/')).length;
  const pollRes = await handle(lyriaPollReq('inter_abc_123', tok), { env: ENV, cfg: CFG, ledger, fetchImpl });
  assert.equal(pollRes.status, 200);
  const pollBody = await pollRes.json();
  assert.equal(pollBody.status, 'completed');
  assert.equal(pollBody.audioBase64, fakeAudioB64);
  assert.equal(pollBody.mimeType, 'audio/wav');
  assert.equal(seenRequests.filter((r) => r.url.includes('/customers/')).length, polarCallsBefore);
});

test('POST /lyria supports previousInteractionId iterative edits and separate daily quota from UHM LLM', async () => {
  const map = new Map();
  for (let i = 0; i < LYRIA_MEMBER_DAILY; i++) {
    const ok = takeLyriaFrom(map, { ip: '198.51.100.7', day: '2026-12-21', customerId: 'cus_L' });
    assert.equal(ok.ok, true);
  }
  const over = takeLyriaFrom(map, { ip: '198.51.100.7', day: '2026-12-21', customerId: 'cus_L' });
  assert.equal(over.ok, false);
  assert.equal(over.reason, 'member');

  // Text-LLM .uhm quota is completely separate from Lyria quota
  const llmStillOk = takeUhmLlmFrom(map, { ip: '198.51.100.7', day: '2026-12-21', customerId: 'cus_L' });
  assert.equal(llmStillOk.ok, true);

  // Prompt shaping and alternative Gemini output shapes
  assert.match(buildSourcePrompt('warmer overtones', 'wavetable', { isEdit: true }), /warmer overtones/i);
  const parsed = extractLyriaState({
    id: 'interactions/xyz_99',
    status: 'completed',
    outputs: [{ inline_data: { mime_type: 'audio/mpeg', data: 'QUJD' } }],
  });
  assert.equal(parsed.status, 'completed');
  assert.equal(parsed.interactionId, 'xyz_99');
  assert.equal(parsed.audioBase64, 'QUJD');
  assert.equal(parsed.mimeType, 'audio/mpeg');
});

test('POST /lyria supports groove target with BPM, instrumental audio references, and single-stem isolation', async () => {
  const tok = await memberToken();
  const seen = [];
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/customers/')) {
      return new Response(JSON.stringify({
        id: 'cus_42',
        active_subscriptions: [{ id: 'sub_1', product_id: SITE_MEMBER_PRODUCT_IDS[0], status: 'active' }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.endsWith('/v1beta/interactions') && init.method === 'POST') {
      seen.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ id: `inter_${seen.length}`, status: 'in_progress' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('not found', { status: 404 });
  };

  const ledger = memoryLedger();

  // 1) Groove target + BPM
  const grooveRes = await handle(lyriaPost({
    prompt: 'dry woodblock polyrhythm',
    target: 'groove',
    bpm: 124,
    memberToken: tok,
  }), { env: { ...ENV, LYRIA_MEMBER_DAILY: '10' }, cfg: CFG, ledger, fetchImpl });
  assert.equal(grooveRes.status, 202);
  assert.equal(typeof seen[0].input, 'string');
  assert.match(seen[0].input, /MSEG modulation envelope/i);
  assert.match(seen[0].input, /124 BPM/);

  // 2) Instrumental audio reference (multimodal input array)
  const refB64 = Buffer.from('RIFFtestwavpayload').toString('base64');
  const refRes = await handle(lyriaPost({
    prompt: 'reimagine on bowed glass',
    target: 'wavetable',
    referenceAudioBase64: refB64,
    referenceMimeType: 'audio/x-wav',
    memberToken: tok,
  }), { env: { ...ENV, LYRIA_MEMBER_DAILY: '10' }, cfg: CFG, ledger, fetchImpl });
  assert.equal(refRes.status, 202);
  assert.ok(Array.isArray(seen[1].input));
  assert.equal(seen[1].input[0].type, 'audio');
  assert.equal(seen[1].input[0].mime_type, 'audio/wav');
  assert.equal(seen[1].input[0].data, refB64);
  assert.equal(seen[1].input[1].type, 'text');
  assert.match(seen[1].input[1].text, /reimagined|reimagining/i);

  // 3) Single-stem isolation with empty prompt + previousInteractionId
  const stemRes = await handle(lyriaPost({
    prompt: '',
    target: 'groove',
    stem: 'drums and percussion',
    previousInteractionId: 'inter_1',
    memberToken: tok,
  }), { env: { ...ENV, LYRIA_MEMBER_DAILY: '10' }, cfg: CFG, ledger, fetchImpl });
  assert.equal(stemRes.status, 202);
  assert.equal(seen[2].previous_interaction_id, 'inter_1');
  assert.match(seen[2].input, /Isolate only the drums and percussion stem/i);

  // 4) Reject unsupported MIME type
  const badMime = await handle(lyriaPost({
    prompt: 'glass bell',
    referenceAudioBase64: refB64,
    referenceMimeType: 'video/mp4',
    memberToken: tok,
  }), { env: { ...ENV, LYRIA_MEMBER_DAILY: '10' }, cfg: CFG, ledger, fetchImpl });
  assert.equal(badMime.status, 400);
  assert.equal((await badMime.json()).error, 'bad_reference_mime');

  // 5) /config exposes new Lyria capabilities
  const cfgRes = await handle(new Request('https://uhm-api.kyle-beck.com/config', {
    headers: { Origin: 'https://kyle-beck.com' },
  }), { env: { ...ENV, LYRIA_MEMBER_DAILY: '10' }, cfg: CFG, ledger });
  const cfgBody = await cfgRes.json();
  assert.ok(cfgBody.lyria.capabilities.includes('audio_reference'));
  assert.ok(cfgBody.lyria.capabilities.includes('stem_isolation'));
  assert.ok(cfgBody.lyria.capabilities.includes('groove'));
  assert.ok(cfgBody.lyria.capabilities.includes('multisample'));
  assert.ok(cfgBody.lyria.capabilities.includes('companion'));

  // 6) Multisample, Companion & IR targets shape prompts appropriately
  assert.match(buildSourcePrompt('prepared piano', 'multisample'), /multisample recording session/i);
  assert.match(buildSourcePrompt('brushed drums', 'companion', { hasReference: true, bpm: 112 }), /companion layer.*112 BPM/i);
  assert.match(buildSourcePrompt('ice cathedral', 'ir'), /impulse response.*reverb tail/i);

  // 7) Image-to-Sound multimodal reference + IR capability
  assert.ok(cfgBody.lyria.capabilities.includes('image_reference'));
  assert.ok(cfgBody.lyria.capabilities.includes('ir'));
  const imgB64 = Buffer.from('fakejpegbytes').toString('base64');
  const imgRes = await handle(lyriaPost({
    prompt: '',
    target: 'ir',
    referenceImageBase64: imgB64,
    referenceImageMimeType: 'image/jpg',
    memberToken: tok,
  }), { env: { ...ENV, LYRIA_MEMBER_DAILY: '10' }, cfg: CFG, ledger, fetchImpl });
  assert.equal(imgRes.status, 202);
  const imgCall = seen[seen.length - 1];
  assert.ok(Array.isArray(imgCall.input));
  assert.equal(imgCall.input[0].type, 'image');
  assert.equal(imgCall.input[0].mime_type, 'image/jpeg');
  assert.equal(imgCall.input[0].data, imgB64);
  assert.equal(imgCall.input[1].type, 'text');
  assert.match(imgCall.input[1].text, /architectural space|attached image/i);

  // 8) Reject unsupported image MIME type
  const badImgMime = await handle(lyriaPost({
    prompt: 'cathedral',
    referenceImageBase64: imgB64,
    referenceImageMimeType: 'image/gif',
    memberToken: tok,
  }), { env: { ...ENV, LYRIA_MEMBER_DAILY: '10' }, cfg: CFG, ledger, fetchImpl });
  assert.equal(badImgMime.status, 400);
  assert.equal((await badImgMime.json()).error, 'bad_image_mime');
});
