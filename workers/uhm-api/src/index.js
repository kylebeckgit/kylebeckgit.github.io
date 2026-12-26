/**
 * Sound-design AI Worker (uhm-api.kyle-beck.com):
 * - POST /generate    : Hive 2 .uhm multi-technique LLM composer
 * - POST /lyria       : Google Lyria 4 sound-design source audio generator (for Modal & Hive 2 resynthesis)
 * - GET  /lyria/:id   : Poll an async Lyria 4 generation until 48 kHz audio is ready
 * - GET  /lyria/quota : Today's remaining Lyria generations for the signed-in member (no slot used)
 * Optional POST body format:"wav" asks Lyria 4 for 48 kHz stereo WAV; delivery:"raw" (or ?delivery=raw on poll)
 * returns the original WAV bytes with Content-Type audio/wav.
 *
 * Verifies site membership tokens against Polar active subscriptions and
 * enforces separate daily rate limits in the UhmLedger Durable Object.
 */

import {
  SITE_MEMBER_PRODUCT_IDS,
  accessFromState,
  verifyMemberToken,
} from '../../../src/tools/zebra-theme/entitlement.js';
import { polarFetch } from '../../zebra-theme/src/polar.js';
import {
  LYRIA_IP_DAILY,
  LYRIA_MEMBER_DAILY,
  LYRIA_MEMBER_MONTHLY,
  UHM_IP_DAILY,
  UHM_MEMBER_DAILY,
  UhmLedger,
  durableLedger,
} from './ledger.js';
import { DEFAULT_LLM_MODEL, generateUhmWithLlm } from './llm.js';
import {
  DEFAULT_LYRIA_MODEL,
  MAX_REFERENCE_AUDIO_B64,
  MAX_REFERENCE_IMAGE_B64,
  MAX_RAW_WAV_BYTES,
  MAX_WAV_AUDIO_B64,
  base64DecodedLength,
  decodeBase64Bytes,
  inspectWavBytes,
  isWavMime,
  normalizeOutputFormat,
  isValidInteractionId,
  normalizeAudioMime,
  normalizeBpm,
  normalizeImageMime,
  normalizeStem,
  normalizeTarget,
  pollLyriaInteraction,
  startLyriaGeneration,
  slicePromptPreservingKey,
} from './lyria.js';

const MEMBERS_URL = 'https://kyle-beck.com/members/';

const ORIGINS = new Set([
  'https://kyle-beck.com',
  'http://localhost:4321',
  'http://127.0.0.1:4321',
  'http://localhost:8788',
  'http://127.0.0.1:8788',
]);

const bursts = new Map();

function idList(value) {
  return String(value || '').split(/[\s,]+/).map((id) => id.trim()).filter(Boolean);
}

export function configFromEnv(env = {}) {
  const listed = idList(env.POLAR_MEMBER_PRODUCT_IDS);
  const memberProductIds = listed.length
    ? listed
    : (env.POLAR_MEMBER_PRODUCT_ID ? idList(env.POLAR_MEMBER_PRODUCT_ID) : SITE_MEMBER_PRODUCT_IDS);
  return {
    server: env.POLAR_SERVER === 'production' ? 'production' : 'sandbox',
    memberProductIds,
    token: env.POLAR_ACCESS_TOKEN || '',
    memberTokenSecret: env.MEMBER_TOKEN_SECRET || '',
    allowDev: String(env.ALLOW_DEV_LLM || '').toLowerCase() === 'true',
  };
}

function localOrigin(origin) {
  try {
    const host = new URL(origin).hostname;
    return host === 'localhost' || host === '127.0.0.1';
  } catch {
    return false;
  }
}

function corsHeaders(origin) {
  return {
    'access-control-allow-origin': ORIGINS.has(origin) ? origin : 'https://kyle-beck.com',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type, authorization',
    'access-control-expose-headers': 'x-lyria-remaining, x-lyria-limit, x-lyria-daily-remaining, x-lyria-monthly-remaining, x-lyria-monthly-limit, x-lyria-mime-type, x-lyria-c2pa, x-lyria-channels, x-lyria-sample-rate',
    vary: 'Origin',
  };
}

function json(payload, status, origin) {
  return Response.json(payload, { status, headers: corsHeaders(origin) });
}

function burstOk(ip) {
  const now = Date.now();
  const recent = (bursts.get(ip) || []).filter((time) => now - time < 60_000);
  if (recent.length >= 60) return false;
  recent.push(now);
  bursts.set(ip, recent);
  return true;
}

function utcDay() {
  return new Date().toISOString().slice(0, 10);
}

function cleanIp(ip) {
  return String(ip || 'local').replace(/[^\w.:]/g, '').slice(0, 80) || 'local';
}

function bearerToken(request) {
  const auth = request.headers.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match ? match[1].trim() : '';
}

async function verifyActiveMember(token, cfg, fetchImpl) {
  if (!token) return { ok: false, reason: 'missing_token' };
  if (!cfg?.memberTokenSecret || !cfg?.token) return { ok: false, reason: 'auth_not_configured' };
  const proof = await verifyMemberToken(token, cfg.memberTokenSecret);
  if (!proof?.sub) return { ok: false, reason: 'invalid_token' };
  try {
    const state = await polarFetch(cfg, `/customers/${encodeURIComponent(proof.sub)}/state`, {
      token: cfg.token,
      fetchImpl,
    });
    const access = accessFromState(state, cfg);
    if (!access.member) return { ok: false, reason: 'no_active_subscription' };
    return { ok: true, customerId: access.customerId || proof.sub };
  } catch (error) {
    if (error.status === 404) return { ok: false, reason: 'customer_not_found' };
    const polar = new Error('The membership check did not answer. Try again.');
    polar.code = 'polar';
    polar.status = 502;
    throw polar;
  }
}

// Daily + monthly quota fields for Lyria responses. `remaining`/`limit` stay the daily pair for older clients.
function lyriaQuotaFields(q, limits) {
  const daily = q?.daily || { used: undefined, limit: limits.memberLimit, remaining: q?.remaining };
  const monthly = q?.monthly || null;
  const out = { remaining: q?.remaining, limit: limits.memberLimit };
  if (daily && typeof daily.remaining === 'number') out.daily = { remaining: daily.remaining, limit: daily.limit ?? limits.memberLimit, used: daily.used };
  if (monthly) out.monthly = { remaining: monthly.remaining, limit: monthly.limit ?? limits.monthLimit, used: monthly.used };
  return out;
}

function lyriaLimitsFromEnv(env = {}) {
  const memberLimit = Number(env.LYRIA_MEMBER_DAILY) > 0 ? Math.floor(Number(env.LYRIA_MEMBER_DAILY)) : LYRIA_MEMBER_DAILY;
  const ipLimit = Number(env.LYRIA_IP_DAILY) > 0 ? Math.floor(Number(env.LYRIA_IP_DAILY)) : LYRIA_IP_DAILY;
  const monthLimit = Number(env.LYRIA_MEMBER_MONTHLY) > 0 ? Math.floor(Number(env.LYRIA_MEMBER_MONTHLY)) : LYRIA_MEMBER_MONTHLY;
  return { memberLimit, ipLimit, monthLimit };
}

export async function handle(request, deps = {}) {
  const origin = request.headers.get('Origin') || '';
  if (origin && !ORIGINS.has(origin)) return new Response('Forbidden', { status: 403 });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });

  const url = new URL(request.url);
  const env = deps.env || {};
  const cfg = deps.cfg || configFromEnv(env);
  const fetchImpl = deps.fetchImpl || fetch;

  if (request.method === 'GET' && url.pathname === '/config') {
    const lyriaLimits = lyriaLimitsFromEnv(env);
    return json({
      ready: Boolean(env.LLM_API_KEY),
      model: env.LLM_MODEL || DEFAULT_LLM_MODEL,
      limits: { memberPerDay: UHM_MEMBER_DAILY, ipPerDay: UHM_IP_DAILY },
      lyria: {
        ready: Boolean(env.LYRIA_API_KEY || env.LLM_API_KEY),
        model: env.LYRIA_MODEL || DEFAULT_LYRIA_MODEL,
        limits: { memberPerDay: lyriaLimits.memberLimit, memberPerMonth: lyriaLimits.monthLimit, ipPerDay: lyriaLimits.ipLimit },
        capabilities: ['multi_turn', 'audio_reference', 'image_reference', 'stem_isolation', 'groove', 'formant', 'chain', 'multisample', 'companion', 'ir'],
      },
      membersUrl: MEMBERS_URL,
    }, 200, origin);
  }

  if (request.method === 'POST' && url.pathname === '/generate') {
    const ip = request.headers.get('cf-connecting-ip') || 'local';
    if (!burstOk(ip)) return json({ error: 'busy', detail: 'Too many requests. Wait a moment and try again.' }, 429, origin);

    let body;
    try { body = await request.json(); } catch { return json({ error: 'json', detail: 'Bad JSON payload.' }, 400, origin); }

    const prompt = String(body?.prompt || '').trim().slice(0, 500);
    if (prompt.length < 3) {
      return json({ error: 'prompt', detail: 'Describe the wavetable you want in a few words.' }, 400, origin);
    }

    let member = null;
    let authReason = '';
    if (cfg.allowDev && localOrigin(origin)) {
      member = { customerId: 'dev' };
    } else {
      try {
        const auth = await verifyActiveMember(body?.memberToken, cfg, fetchImpl);
        if (auth.ok) member = { customerId: auth.customerId };
        else authReason = auth.reason;
      } catch (err) {
        return json({ error: 'polar', detail: err.message }, 502, origin);
      }
    }
    if (!member) {
      return json({
        error: 'member_required',
        reason: authReason || 'missing_token',
        detail: 'AI multi-technique wavetables are for members. Sign in on the Members page to unlock them.',
        membersUrl: MEMBERS_URL,
      }, 403, origin);
    }

    if (!env.LLM_API_KEY) {
      return json({ error: 'llm_not_configured', detail: 'AI wavetable generation is not configured yet.' }, 503, origin);
    }

    if (!deps.ledger?.takeLlm) {
      return json({ error: 'ledger', detail: 'Rate limit ledger unavailable.' }, 500, origin);
    }

    let slot;
    try {
      slot = await deps.ledger.takeLlm({
        ip: cleanIp(ip),
        day: utcDay(),
        customerId: member.customerId,
        limit: UHM_MEMBER_DAILY,
        ipLimit: UHM_IP_DAILY,
      });
    } catch {
      return json({ error: 'ledger', detail: 'Could not check daily limit.' }, 500, origin);
    }
    if (!slot?.ok) {
      return json({
        error: 'rate_limit',
        detail: slot?.reason === 'ip'
          ? 'Daily request limit reached for this network. Try again tomorrow.'
          : `You reached today's ${UHM_MEMBER_DAILY}-wavetable AI limit. Try again tomorrow.`,
      }, 429, origin);
    }

    const result = await generateUhmWithLlm(prompt, env, fetchImpl, {
      frames: body?.frames,
      seed: body?.seed,
    });
    if (!result.ok) {
      return json({
        error: 'generation_failed',
        detail: 'Could not build a valid Hive 2 script for that prompt. Try rephrasing it.',
        reasons: result.errors?.slice(0, 4) || [],
      }, 422, origin);
    }

    return json({
      script: result.script,
      title: result.title,
      summary: result.summary,
      techniques: result.techniques,
      frames: result.frames,
      repaired: result.repaired,
      remaining: slot.remaining,
    }, 200, origin);
  }

  if (request.method === 'POST' && url.pathname === '/lyria') {
    const ip = request.headers.get('cf-connecting-ip') || 'local';
    if (!burstOk(ip)) return json({ error: 'busy', detail: 'Too many requests. Wait a moment and try again.' }, 429, origin);

    let body;
    try { body = await request.json(); } catch { return json({ error: 'json', detail: 'Bad JSON payload.' }, 400, origin); }

    const prompt = slicePromptPreservingKey(body?.prompt, 500);
    const stem = normalizeStem(body?.stem || '');
    const bpm = normalizeBpm(body?.bpm);
    const referenceAudioBase64 = String(body?.referenceAudioBase64 || '').replace(/\s+/g, '');
    const referenceMimeType = body?.referenceMimeType || 'audio/wav';
    const referenceImageBase64 = String(body?.referenceImageBase64 || '').replace(/\s+/g, '');
    const referenceImageMimeType = body?.referenceImageMimeType || 'image/jpeg';
    if (prompt.length < 3 && !stem && !referenceImageBase64) {
      return json({ error: 'prompt', detail: 'Describe the sound source you want in a few words, or attach an image.' }, 400, origin);
    }
    const target = normalizeTarget(body?.target);
    // Optional per-request output format. Absent (Tools callers) keeps the existing default (MP3 from Lyria).
    const outputFormat = normalizeOutputFormat(body?.format ?? body?.outputFormat);
    if (outputFormat === null) {
      return json({ error: 'bad_format', detail: 'Unsupported output format. Use "wav" or omit format.' }, 400, origin);
    }
    const wantWav = outputFormat === 'wav';
    const wantRaw = wantWav && String(body?.delivery || '').trim().toLowerCase() === 'raw';
    const previousInteractionId = String(body?.previousInteractionId || '').trim();
    if (previousInteractionId && !isValidInteractionId(previousInteractionId)) {
      return json({ error: 'bad_interaction', detail: 'Invalid previous generation reference.' }, 400, origin);
    }
    if (referenceAudioBase64) {
      if (referenceAudioBase64.length > MAX_REFERENCE_AUDIO_B64) {
        return json({ error: 'reference_too_large', detail: 'Reference audio is too large. Trim your slice to under 20 seconds.' }, 413, origin);
      }
      if (!normalizeAudioMime(referenceMimeType)) {
        return json({ error: 'bad_reference_mime', detail: 'Unsupported reference audio format. Use WAV or MP3.' }, 400, origin);
      }
    }
    if (referenceImageBase64) {
      if (referenceImageBase64.length > MAX_REFERENCE_IMAGE_B64) {
        return json({ error: 'image_too_large', detail: 'Reference image is too large. Keep images under 1.5 MB.' }, 413, origin);
      }
      if (!normalizeImageMime(referenceImageMimeType)) {
        return json({ error: 'bad_image_mime', detail: 'Unsupported reference image format. Use JPEG, PNG, or WebP.' }, 400, origin);
      }
    }

    let member = null;
    let authReason = '';
    const token = body?.memberToken || bearerToken(request);
    if (cfg.allowDev && localOrigin(origin)) {
      member = { customerId: 'dev' };
    } else {
      try {
        const auth = await verifyActiveMember(token, cfg, fetchImpl);
        if (auth.ok) member = { customerId: auth.customerId };
        else authReason = auth.reason;
      } catch (err) {
        return json({ error: 'polar', detail: err.message }, 502, origin);
      }
    }
    if (!member) {
      return json({
        error: 'member_required',
        reason: authReason || 'missing_token',
        detail: 'AI audio generation is for members. Drop your own audio file for free, or sign in on the Members page.',
        membersUrl: MEMBERS_URL,
      }, 403, origin);
    }

    if (!(env.LYRIA_API_KEY || env.LLM_API_KEY)) {
      return json({ error: 'lyria_not_configured', detail: 'AI audio generation is not configured yet.' }, 503, origin);
    }

    if (!deps.ledger?.takeLyria) {
      return json({ error: 'ledger', detail: 'Rate limit ledger unavailable.' }, 500, origin);
    }

    const { memberLimit, ipLimit, monthLimit } = lyriaLimitsFromEnv(env);
    let slot;
    try {
      slot = await deps.ledger.takeLyria({
        ip: cleanIp(ip),
        day: utcDay(),
        month: utcDay().slice(0, 7),
        customerId: member.customerId,
        limit: memberLimit,
        monthLimit,
        ipLimit,
      });
    } catch {
      return json({ error: 'ledger', detail: 'Could not check daily limit.' }, 500, origin);
    }
    if (!slot?.ok) {
      const detail = slot?.reason === 'ip'
        ? 'Daily AI audio limit reached for this network. Try again tomorrow.'
        : slot?.reason === 'member_month'
          ? `You reached this month's ${monthLimit}-generation AI audio limit. You can still scrub your current source or drop local audio for free.`
          : `You reached today's ${memberLimit}-generation AI audio limit. You can still scrub your current source or drop local audio for free.`;
      return json({
        error: 'rate_limit',
        reason: slot?.reason || 'member',
        detail,
        ...lyriaQuotaFields({ ...slot, remaining: 0 }, { memberLimit, monthLimit }),
        remaining: 0,
      }, 429, origin);
    }

    const result = await startLyriaGeneration({
      prompt,
      target,
      previousInteractionId,
      referenceAudioBase64,
      referenceMimeType,
      referenceImageBase64,
      referenceImageMimeType,
      stem,
      bpm,
      outputFormat,
    }, env, fetchImpl);
    if (!result.ok) {
      // Refund when Google did not accept the job. Once accepted, the slot stays used,
      // except when the accepted reply is too large to deliver: the member never receives audio.
      let remaining = slot.remaining;
      let refunded = false;
      let refundedQuota = null;
      if ((result.accepted !== true || result.error === 'audio_too_large') && deps.ledger?.refundLyria) {
        try {
          const back = await deps.ledger.refundLyria({ ip: cleanIp(ip), day: utcDay(), month: utcDay().slice(0, 7), customerId: member.customerId, limit: memberLimit, monthLimit, ipLimit });
          if (back?.ok) refundedQuota = back;
          if (back?.ok) { remaining = back.remaining; refunded = true; }
        } catch { /* leave quota as charged if the ledger cannot refund */ }
      }
      return json({ error: result.error, detail: result.detail, ...lyriaQuotaFields(refundedQuota || slot, { memberLimit, monthLimit }), remaining, limit: memberLimit, quotaRefunded: refunded }, result.statusCode || 502, origin);
    }

    let quotaFields = lyriaQuotaFields(slot, { memberLimit, monthLimit });
    if (result.audioBase64 && result.audioBase64.length > MAX_WAV_AUDIO_B64) {
      // The size cap is a Worker memory guard (about 94 s of 48 kHz stereo 16-bit WAV). The audio
      // cannot be delivered, so give the charged slot back.
      let refunded = false;
      if (deps.ledger?.refundLyria) {
        try {
          const back = await deps.ledger.refundLyria({ ip: cleanIp(ip), day: utcDay(), month: utcDay().slice(0, 7), customerId: member.customerId, limit: memberLimit, monthLimit, ipLimit });
          if (back?.ok) { refunded = true; quotaFields = lyriaQuotaFields(back, { memberLimit, monthLimit }); }
        } catch { /* leave quota as charged if the ledger cannot refund */ }
      }
      return json({ status: 'failed', interactionId: result.interactionId, error: 'audio_too_large', detail: 'The generated audio is too large to deliver safely.', ...quotaFields, quotaRefunded: refunded }, 413, origin);
    }
    if (result.interactionId && deps.ledger?.rememberLyriaJob) {
      try {
        await deps.ledger.rememberLyriaJob({
          interactionId: result.interactionId,
          ip: cleanIp(ip),
          day: utcDay(),
          month: utcDay().slice(0, 7),
          customerId: member.customerId,
          limit: memberLimit,
          monthLimit,
          ipLimit,
        });
      } catch { /* a missing job record only means a later oversized poll cannot refund */ }
    }
    if (wantRaw && result.status === 'completed' && result.audioBase64) {
      return rawWavResponse(result, { remaining: slot.remaining, limit: memberLimit, daily: slot.daily, monthly: slot.monthly }, origin);
    }
    return json({
      status: result.status,
      interactionId: result.interactionId,
      audioBase64: result.audioBase64 || undefined,
      mimeType: result.mimeType || undefined,
      model: result.model,
      ...quotaFields,
      ...(wantWav ? wavMeta(result) : {}),
    }, result.status === 'completed' ? 200 : 202, origin);
  }

  // Lightweight quota status (no slot consumed): GET /lyria/quota
  if (request.method === 'GET' && url.pathname === '/lyria/quota') {
    const ip = request.headers.get('cf-connecting-ip') || 'local';
    let customerId = '';
    if (cfg.allowDev && localOrigin(origin)) {
      customerId = 'dev';
    } else {
      const token = bearerToken(request);
      const proof = token && cfg.memberTokenSecret ? await verifyMemberToken(token, cfg.memberTokenSecret) : null;
      if (!proof?.sub) {
        return json({ error: 'member_required', detail: 'Sign in on the Members page to see AI audio generations left.', membersUrl: MEMBERS_URL }, 403, origin);
      }
      customerId = proof.sub;
    }
    if (!deps.ledger?.peekLyria) return json({ error: 'ledger', detail: 'Rate limit ledger unavailable.' }, 500, origin);
    const { memberLimit, ipLimit, monthLimit } = lyriaLimitsFromEnv(env);
    try {
      const q = await deps.ledger.peekLyria({ ip: cleanIp(ip), day: utcDay(), month: utcDay().slice(0, 7), customerId, limit: memberLimit, monthLimit, ipLimit });
      return json({ ...lyriaQuotaFields(q, { memberLimit, monthLimit }), used: q.used, resets: 'daily at 00:00 UTC', monthlyResets: 'monthly at 00:00 UTC on the 1st' }, 200, origin);
    } catch {
      return json({ error: 'ledger', detail: 'Could not read daily limit.' }, 500, origin);
    }
  }


  const lyriaPoll = request.method === 'GET' ? /^\/lyria\/([^/]+)$/.exec(url.pathname) : null;
  if (lyriaPoll) {
    const interactionId = decodeURIComponent(lyriaPoll[1]);
    if (!isValidInteractionId(interactionId)) {
      return json({ error: 'bad_interaction', detail: 'Invalid generation id.' }, 400, origin);
    }

    let authed = false;
    if (cfg.allowDev && localOrigin(origin)) {
      authed = true;
    } else {
      const token = bearerToken(request) || url.searchParams.get('memberToken') || '';
      const proof = token && cfg.memberTokenSecret
        ? await verifyMemberToken(token, cfg.memberTokenSecret)
        : null;
      authed = Boolean(proof?.sub);
    }
    if (!authed) {
      return json({ error: 'member_required', detail: 'Sign in on the Members page to check generation status.', membersUrl: MEMBERS_URL }, 403, origin);
    }

    const result = await pollLyriaInteraction(interactionId, env, fetchImpl);
    if (!result.ok) {
      if (result.error === 'audio_too_large') {
        const refund = await refundUndeliverableLyriaJob(deps.ledger, interactionId);
        return json({ error: result.error, detail: result.detail, ...refund.fields, quotaRefunded: refund.refunded }, result.statusCode || 502, origin);
      }
      return json({ error: result.error, detail: result.detail }, result.statusCode || 502, origin);
    }
    if (result.audioBase64 && result.audioBase64.length > MAX_WAV_AUDIO_B64) {
      const refund = await refundUndeliverableLyriaJob(deps.ledger, result.interactionId || interactionId);
      return json({ status: 'failed', interactionId: result.interactionId || interactionId, error: 'audio_too_large', detail: 'The generated audio is too large to deliver safely.', audioBytes: base64DecodedLength(result.audioBase64), ...refund.fields, quotaRefunded: refund.refunded }, 413, origin);
    }
    if (String(url.searchParams.get('delivery') || '').toLowerCase() === 'raw' && result.status === 'completed' && result.audioBase64) {
      return rawWavResponse(result, null, origin);
    }
    return json({
      status: result.status,
      interactionId: result.interactionId || interactionId,
      audioBase64: result.audioBase64 || undefined,
      mimeType: result.mimeType || undefined,
      detail: result.detail || undefined,
      ...wavMeta(result),
    }, 200, origin);
  }

  return json({ error: 'not_found' }, 404, origin);
}


// Give back the slot charged for a job whose audio cannot be delivered. Refunds at most once per job.
async function refundUndeliverableLyriaJob(ledger, interactionId) {
  if (!ledger?.refundLyriaJob || !interactionId) return { refunded: false, fields: {} };
  try {
    const back = await ledger.refundLyriaJob({ interactionId });
    if (back?.ok && back.refunded) return { refunded: true, fields: lyriaQuotaFields(back, { memberLimit: back.limit, monthLimit: back.monthly?.limit }) };
    if (back?.ok) return { refunded: false, fields: lyriaQuotaFields(back, { memberLimit: back.limit, monthLimit: back.monthly?.limit }) };
  } catch { /* leave quota as charged if the ledger cannot refund */ }
  return { refunded: false, fields: {} };
}

// Priority 1: describe WAV results without altering the bytes.
function wavMeta(result) {
  if (!result?.audioBase64) return {};
  const mime = String(result.mimeType || '').toLowerCase();
  if (!isWavMime(mime)) return { format: mime === 'audio/mpeg' ? 'mp3' : mime || undefined };
  if (result.audioBase64.length > MAX_WAV_AUDIO_B64) return { format: 'wav', tooLarge: true };
  const info = inspectWavBytes(decodeBase64Bytes(result.audioBase64));
  return {
    format: 'wav',
    audioBytes: base64DecodedLength(result.audioBase64),
    channels: info.channels || undefined,
    sampleRate: info.sampleRate || undefined,
    c2pa: info.c2pa,
  };
}

// Raw delivery: the exact bytes Lyria returned (SynthID audio + C2PA chunk intact), no re-encoding.
function rawWavResponse(result, quota, origin) {
  const mime = String(result.mimeType || '').toLowerCase();
  if (!isWavMime(mime)) {
    return json({ error: 'not_wav', detail: 'The AI audio service did not return WAV for this generation.', mimeType: result.mimeType || undefined, audioBase64: result.audioBase64 }, 409, origin);
  }
  if (result.audioBase64.length > MAX_WAV_AUDIO_B64 || base64DecodedLength(result.audioBase64) > MAX_RAW_WAV_BYTES) {
    return json({ error: 'audio_too_large', detail: 'The generated WAV is too large to return as raw bytes. Request JSON delivery instead.', audioBytes: base64DecodedLength(result.audioBase64) }, 413, origin);
  }
  const bytes = decodeBase64Bytes(result.audioBase64);
  const info = inspectWavBytes(bytes);
  if (!info.riff || !info.wave) {
    return json({ error: 'not_wav', detail: 'The AI audio service returned data that is not a WAV file.', mimeType: result.mimeType }, 409, origin);
  }
  const headers = {
    ...corsHeaders(origin),
    'content-type': 'audio/wav',
    'content-length': String(bytes.length),
    'cache-control': 'no-store',
    'x-lyria-mime-type': 'audio/wav',
    'x-lyria-c2pa': info.c2pa ? 'present' : 'absent',
    'x-lyria-channels': String(info.channels || ''),
    'x-lyria-sample-rate': String(info.sampleRate || ''),
  };
  if (quota) {
    headers['x-lyria-remaining'] = String(quota.remaining);
    headers['x-lyria-limit'] = String(quota.limit);
    if (quota.daily) headers['x-lyria-daily-remaining'] = String(quota.daily.remaining);
    if (quota.monthly) {
      headers['x-lyria-monthly-remaining'] = String(quota.monthly.remaining);
      headers['x-lyria-monthly-limit'] = String(quota.monthly.limit);
    }
  }
  return new Response(bytes, { status: 200, headers });
}

export default {
  async fetch(request, env) {
    const ledger = env.LEDGER
      ? durableLedger(env.LEDGER.get(env.LEDGER.idFromName('uhm-llm')))
      : null;
    if (!ledger) return Response.json({ error: 'ledger' }, { status: 500 });
    return handle(request, { env, cfg: configFromEnv(env), ledger });
  },
};

export { UhmLedger };
