/**
 * Google Lyria 4 (Gemini v1beta Interactions API) client for sound-design
 * source audio generation and iterative refinement.
 *
 * Flat $0.10/generation on Gemini API paid tier (45s–5min, 48 kHz stereo).
 * Uses background=true & store=true so Cloudflare Workers return immediately
 * and the browser polls GET /lyria/:id until audio is ready.
 */

export const DEFAULT_LYRIA_MODEL = 'lyria-4';
export const DEFAULT_GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const VALID_TARGETS = new Set(['wavetable', 'modal', 'groove', 'formant', 'chain', 'multisample', 'companion', 'ir']);
export const ALLOWED_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/flac',
  'audio/m4a',
  'audio/mp4',
  'audio/aac',
  'audio/webm',
]);
export const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);
export const MAX_REFERENCE_AUDIO_B64 = 8_000_000; // ~6 MB binary audio (comfortably under Gemini 20 MB inline limit)
export const MAX_REFERENCE_IMAGE_B64 = 2_000_000; // ~1.5 MB inline image

// Priority 1: optional WAV output.
// Google docs (ai.google.dev/gemini-api/docs/music-generation#output-format, checked 2026-12-25):
// lyria-4 returns 48 kHz stereo 192 kbps MP3 (audio/mpeg) by default; to get uncompressed
// 48 kHz stereo 16-bit PCM WAV, POST /v1beta/interactions with
//   "response_format": { "type": "audio", "mime_type": "audio/wav" }
export const LYRIA_WAV_RESPONSE_FORMAT = Object.freeze({ type: 'audio', mime_type: 'audio/wav' });

// Worker memory guard for WAV results. Cloudflare Workers have 128 MB per isolate.
// 48 kHz stereo 16-bit PCM = 192,000 bytes/s, base64 expands 4/3:
//   45 s  ->  8.64 MB WAV -> ~11.5 MB base64
//   120 s -> 23.0 MB WAV  -> ~30.7 MB base64
//   300 s -> 57.6 MB WAV  -> ~76.8 MB base64
// Peak per request is roughly 3x the base64 text (upstream text + parsed string + re-serialized
// JSON) plus, for raw delivery, the decoded bytes (~0.75x base64): about 3.75x base64.
// Cap base64 at 24 MB (~94 s of audio): ~90 MB worst case, and raw WAV bytes at 18 MB.
export const MAX_WAV_AUDIO_B64 = 24_000_000;
export const MAX_RAW_WAV_BYTES = 18_000_000;
// Largest upstream JSON body (characters) the Worker will parse for a Lyria poll or start.
// Checked from Content-Length before reading, so an oversized reply is refused without parsing it.
export const MAX_UPSTREAM_JSON_CHARS = 28_000_000;

export function normalizeOutputFormat(value) {
  const v = String(value || '').trim().toLowerCase();
  if (!v || v === 'mp3' || v === 'audio/mpeg' || v === 'default') return '';
  if (v === 'wav' || v === 'audio/wav' || v === 'wave') return 'wav';
  return null; // unknown value
}

export function isWavMime(mime) {
  return normalizeAudioMime(mime) === 'audio/wav';
}

export function base64DecodedLength(b64) {
  const s = String(b64 || '').replace(/\s+/g, '');
  if (!s) return 0;
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  return Math.floor((s.length * 3) / 4) - pad;
}

export function decodeBase64Bytes(b64) {
  const bin = atob(String(b64 || '').replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

// Walk RIFF chunks without decoding samples. Reports whether the bytes are a RIFF/WAVE file,
// its channel count, sample rate, and whether a C2PA manifest store (JUMBF, chunk id 'jumd'/'jumb'
// or a top-level 'C2PA' chunk) is present.
export function inspectWavBytes(bytes) {
  const info = { riff: false, wave: false, channels: 0, sampleRate: 0, bitsPerSample: 0, c2pa: false, chunks: [] };
  if (!bytes || bytes.length < 12) return info;
  const tag = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  const u32 = (o) => (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0;
  const u16 = (o) => bytes[o] | (bytes[o + 1] << 8);
  info.riff = tag(0) === 'RIFF';
  info.wave = tag(8) === 'WAVE';
  if (!info.riff || !info.wave) return info;
  let o = 12;
  while (o + 8 <= bytes.length) {
    const id = tag(o);
    const size = u32(o + 4);
    info.chunks.push(id);
    if (id === 'fmt ' && o + 24 <= bytes.length) {
      info.channels = u16(o + 10);
      info.sampleRate = u32(o + 12);
      info.bitsPerSample = u16(o + 22);
    }
    if (/c2pa/i.test(id) || id === 'jumb' || id === 'jumd') info.c2pa = true;
    if (id !== 'fmt ' && id !== 'data') {
      // C2PA stores its manifest as JUMBF boxes; look for the 'jumb'/'c2pa' signatures inside.
      const end = Math.min(bytes.length, o + 8 + size);
      for (let i = o + 8; i + 4 <= end; i += 1) {
        const s = tag(i);
        if (s === 'jumb' || s === 'c2pa' || s === 'C2PA') { info.c2pa = true; break; }
      }
    }
    o += 8 + size + (size & 1);
  }
  return info;
}

const INTERACTION_ID_RE = /^[A-Za-z0-9._-]{4,160}$/;
const STEM_RE = /^[a-zA-Z0-9 /+_-]{2,40}$/;

export function isValidInteractionId(id) {
  return typeof id === 'string' && INTERACTION_ID_RE.test(id);
}

export function normalizeTarget(target) {
  const t = String(target || '').trim().toLowerCase();
  return VALID_TARGETS.has(t) ? t : 'wavetable';
}

export function normalizeAudioMime(mime) {
  const m = String(mime || '').trim().toLowerCase().split(';')[0].trim();
  if (m === 'audio/x-wav' || m === 'audio/wave') return 'audio/wav';
  if (m === 'audio/mp4') return 'audio/m4a';
  return ALLOWED_AUDIO_MIMES.has(m) ? m : '';
}

export function normalizeImageMime(mime) {
  const m = String(mime || '').trim().toLowerCase().split(';')[0].trim();
  if (m === 'image/jpg') return 'image/jpeg';
  return ALLOWED_IMAGE_MIMES.has(m) ? m : '';
}

export function normalizeStem(stem) {
  const s = String(stem || '').trim().replace(/\s+/g, ' ');
  return STEM_RE.test(s) ? s : '';
}

export function normalizeBpm(bpm) {
  const n = Math.round(Number(bpm));
  return Number.isFinite(n) && n >= 40 && n <= 240 ? n : null;
}

const KEY_HINT_RE = /\s+(The loop is in [A-G](?:[#b])?(?:\s+[a-zA-Z]+)?\.)$/i;

export function slicePromptPreservingKey(rawPrompt, maxLen = 500) {
  const text = String(rawPrompt || '').trim().replace(/\s+/g, ' ');
  if (text.length <= maxLen) return text;
  const m = text.match(KEY_HINT_RE);
  if (!m) return text.slice(0, maxLen).trimEnd();
  const suffix = ' ' + m[1];
  const baseBudget = Math.max(0, maxLen - suffix.length);
  const base = text.slice(0, text.length - m[0].length).slice(0, baseBudget).trimEnd();
  return (base + suffix).slice(0, maxLen);
}

export function buildSourcePrompt(prompt, target = 'wavetable', {
  isEdit = false,
  hasReference = false,
  hasImage = false,
  stem = '',
  bpm = null,
} = {}) {
  const clean = slicePromptPreservingKey(prompt, 500);
  const cleanStem = normalizeStem(stem);
  const cleanBpm = normalizeBpm(bpm);
  const resolvedTarget = normalizeTarget(target);

  if (cleanStem) {
    const extra = clean ? ` ${clean}.` : '';
    return [
      `Isolate only the ${cleanStem} stem from the audio.`,
      'Mute and remove all other instruments so only that single clean, dry stem remains with clear dynamics and transients.',
      extra,
    ].join(' ').trim();
  }

  if (isEdit) {
    return `${clean}. Keep the recording focused, clean, and useful as raw synthesis source material.`;
  }

  const refLead = hasReference
    ? 'Use the attached instrumental audio as a harmonic, rhythmic, and timbral reference, reimagining it into a'
    : hasImage
      ? 'Translate the mood, material textures, colors, and atmosphere of the attached image into a solo'
      : 'Solo';

  if (resolvedTarget === 'ir') {
    return [
      `${hasImage ? 'Translate the architectural space, materials, and atmosphere of the attached image into a' : hasReference ? `${refLead}` : 'Clean acoustic'} stereo impulse response and resonant reverb tail capture: ${clean || 'lush resonant chamber'}.`,
      'Begin with a single crisp transient impulse click or sharp dry clap followed immediately by a pure, unobstructed decaying reverb tail and resonant space decay.',
      'No melody, no rhythm loop, no drums, no vocals, no chord progression — only the acoustic space response decaying cleanly to silence.',
    ].join(' ');
  }

  if (resolvedTarget === 'groove') {
    const tempoHint = cleanBpm ? ` Steady ${cleanBpm} BPM.` : '';
    return [
      `${hasReference ? `${refLead} crisp rhythmic studio groove` : 'Rhythmic percussive studio pattern'} for MSEG modulation envelope extraction: ${clean}.${tempoHint}`,
      'Clean dry studio capture with sharp transients, clear silence/valleys between hits, strong accent contrast, and tight groove timing.',
      'Minimal reverb tail, no muddy pads or washed-out ambience.',
    ].join(' ');
  }

  if (resolvedTarget === 'formant') {
    return [
      `${refLead} sustained vocal or choir formant drone for wavetable resynthesis: ${clean}.`,
      'Steady pitch with smooth vowel transitions (oo, oh, ah, eh, ee) and expressive harmonic formant sweeps over 45 seconds.',
      'Clean dry studio capture, no drums, no percussion beat, no chord changes.',
    ].join(' ');
  }

  if (resolvedTarget === 'chain') {
    return [
      `${refLead} sparse percussive and sound-design one-shot session for hardware sample-chain slicing: ${clean}.`,
      'Cohesive single acoustic space with distinct individual strikes and clean silent gaps between each hit so transients slice cleanly.',
      'No continuous pad, no backing loop, dry close-mic studio capture.',
    ].join(' ');
  }

  if (resolvedTarget === 'multisample') {
    return [
      `${refLead} sparse solo instrument multisample recording session: ${clean}.`,
      'Play 6 to 10 individual sustained notes slowly stepping from low to mid to high registers, holding each note cleanly for 2 to 3 seconds with brief silence between notes.',
      'Consistent close-mic studio tone, no chords, no drums, no backing accompaniment, dry natural decay.',
    ].join(' ');
  }

  if (resolvedTarget === 'companion') {
    const tempoHint = cleanBpm ? ` Lock tightly to ${cleanBpm} BPM.` : '';
    return [
      `${hasReference ? 'Listen closely to the attached instrumental jam loop and compose a musical companion layer locked to its tempo, key, harmony, and feel:' : 'Compose a musical accompaniment stem:'} ${clean}.${tempoHint}`,
      'Keep the new companion part focused, clean, and well-separated in the mix so it can be isolated as a standalone stem.',
    ].join(' ');
  }

  if (resolvedTarget === 'modal') {
    return [
      `${refLead} acoustic or physical sound-design recording for modal resynthesis: ${clean}.`,
      'Clean dry studio capture with distinct struck, plucked, or bowed resonances, clear natural decay tails,',
      'brief space between strikes or slowly evolving resonant overtones.',
      'No drums, no backing beat, no chord progression, no vocals unless explicitly requested.',
    ].join(' ');
  }

  return [
    `${refLead} sustained sound-design texture for wavetable resynthesis: ${clean}.`,
    'Single evolving tonal drone or sustained pitch with rich harmonic movement and shifting timbres over 45 seconds.',
    'Clean studio capture, no drums, no percussion beat, no backing accompaniment.',
  ].join(' ');
}

function findAudioInOutputs(outputs) {
  if (!Array.isArray(outputs)) return null;
  for (const item of outputs) {
    if (!item || typeof item !== 'object') continue;
    const direct = item.data && typeof item.data === 'string' && String(item.mime_type || item.mimeType || item.type || '').includes('audio')
      ? { data: item.data, mimeType: item.mime_type || item.mimeType || 'audio/mpeg' }
      : null;
    if (direct) return direct;
    if (item.audio?.data) {
      return { data: item.audio.data, mimeType: item.audio.mime_type || item.audio.mimeType || 'audio/mpeg' };
    }
    const inline = item.inline_data || item.inlineData;
    if (inline?.data && String(inline.mime_type || inline.mimeType || '').includes('audio')) {
      return { data: inline.data, mimeType: inline.mime_type || inline.mimeType || 'audio/mpeg' };
    }
    if (Array.isArray(item.parts)) {
      const nested = findAudioInOutputs(item.parts);
      if (nested) return nested;
    }
  }
  return null;
}

function findAudioInSteps(steps) {
  if (!Array.isArray(steps)) return null;
  let found = null;
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const content = Array.isArray(step.content) ? step.content : [];
    for (const block of content) {
      if (block && block.type === 'audio' && typeof block.data === 'string' && block.data) {
        found = { data: block.data, mimeType: block.mime_type || block.mimeType || 'audio/mpeg' };
      }
    }
  }
  return found;
}

export function extractLyriaState(payload) {
  if (!payload || typeof payload !== 'object') {
    return { status: 'failed', detail: 'Empty response from AI audio service.' };
  }
  const interactionId = String(payload.id || payload.name || '').replace(/^interactions\//, '');
  const rawStatus = String(payload.status || '').toLowerCase();

  const directAudio = payload.output_audio || payload.outputAudio;
  const audio = directAudio?.data
    ? { data: directAudio.data, mimeType: directAudio.mime_type || directAudio.mimeType || 'audio/mpeg' }
    : findAudioInOutputs(payload.outputs || payload.candidates?.[0]?.content?.parts) || findAudioInSteps(payload.steps);

  if (audio?.data) {
    return {
      status: 'completed',
      interactionId,
      audioBase64: audio.data,
      mimeType: audio.mimeType || 'audio/mpeg',
    };
  }

  if (rawStatus === 'failed' || rawStatus === 'cancelled' || rawStatus === 'canceled' || payload.error) {
    const detail = payload.error?.message || payload.error?.detail || 'AI audio could not be generated for that prompt.';
    return { status: 'failed', interactionId, detail };
  }

  if (rawStatus === 'completed' || rawStatus === 'succeeded' || rawStatus === 'done') {
    return {
      status: 'failed',
      interactionId,
      detail: 'AI audio finished without returning audio. Try rephrasing the prompt.',
    };
  }

  return { status: 'in_progress', interactionId };
}

function upstreamTooLarge(res) {
  const len = Number(res?.headers?.get?.('content-length'));
  return Number.isFinite(len) && len > MAX_UPSTREAM_JSON_CHARS;
}

function apiConfig(env = {}) {
  const apiKey = String(env.LYRIA_API_KEY || env.LLM_API_KEY || '').trim();
  const model = String(env.LYRIA_MODEL || DEFAULT_LYRIA_MODEL).trim() || DEFAULT_LYRIA_MODEL;
  const base = String(env.LYRIA_API_BASE || DEFAULT_GEMINI_API_BASE).replace(/\/$/, '');
  return { apiKey, model, base };
}

export async function startLyriaGeneration({
  prompt = '',
  target = 'wavetable',
  previousInteractionId = '',
  referenceAudioBase64 = '',
  referenceMimeType = 'audio/wav',
  referenceImageBase64 = '',
  referenceImageMimeType = 'image/jpeg',
  stem = '',
  bpm = null,
  outputFormat = '',
}, env = {}, fetchImpl = fetch) {
  const { apiKey, model, base } = apiConfig(env);
  const wantWav = normalizeOutputFormat(outputFormat) === 'wav';
  if (!apiKey) return { ok: false, statusCode: 503, error: 'lyria_not_configured', detail: 'AI audio generation is not configured yet.' };

  const isEdit = Boolean(previousInteractionId);
  if (isEdit && !isValidInteractionId(previousInteractionId)) {
    return { ok: false, statusCode: 400, error: 'bad_interaction', detail: 'Invalid previous generation reference.' };
  }

  const cleanRefB64 = String(referenceAudioBase64 || '').replace(/\s+/g, '');
  const hasReference = cleanRefB64.length > 0;
  let refMime = '';
  if (hasReference) {
    if (cleanRefB64.length > MAX_REFERENCE_AUDIO_B64) {
      return { ok: false, statusCode: 413, error: 'reference_too_large', detail: 'Reference audio is too large. Trim your slice to under 20 seconds and try again.' };
    }
    if (!/^[A-Za-z0-9+/=]+$/.test(cleanRefB64)) {
      return { ok: false, statusCode: 400, error: 'bad_reference', detail: 'Invalid reference audio encoding.' };
    }
    refMime = normalizeAudioMime(referenceMimeType);
    if (!refMime) {
      return { ok: false, statusCode: 400, error: 'bad_reference_mime', detail: 'Unsupported reference audio format. Use WAV or MP3.' };
    }
  }

  const cleanImgB64 = String(referenceImageBase64 || '').replace(/\s+/g, '');
  const hasImage = cleanImgB64.length > 0;
  let imgMime = '';
  if (hasImage) {
    if (cleanImgB64.length > MAX_REFERENCE_IMAGE_B64) {
      return { ok: false, statusCode: 413, error: 'image_too_large', detail: 'Reference image is too large. Keep images under 1.5 MB.' };
    }
    if (!/^[A-Za-z0-9+/=]+$/.test(cleanImgB64)) {
      return { ok: false, statusCode: 400, error: 'bad_image', detail: 'Invalid reference image encoding.' };
    }
    imgMime = normalizeImageMime(referenceImageMimeType);
    if (!imgMime) {
      return { ok: false, statusCode: 400, error: 'bad_image_mime', detail: 'Unsupported reference image format. Use JPEG, PNG, or WebP.' };
    }
  }

  const promptText = buildSourcePrompt(prompt, target, {
    isEdit,
    hasReference,
    hasImage,
    stem,
    bpm,
  });

  const parts = [];
  if (hasReference) parts.push({ type: 'audio', data: cleanRefB64, mime_type: refMime });
  if (hasImage) parts.push({ type: 'image', data: cleanImgB64, mime_type: imgMime });
  if (parts.length) parts.push({ type: 'text', text: promptText });

  const body = {
    model,
    input: parts.length ? parts : promptText,
    background: true,
    store: true,
  };
  if (isEdit) body.previous_interaction_id = previousInteractionId;
  if (wantWav) body.response_format = { ...LYRIA_WAV_RESPONSE_FORMAT };

  let res;
  try {
    res = await fetchImpl(`${base}/interactions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
    });
  } catch {
    // No response from Google: the job was not accepted.
    return { ok: false, accepted: false, statusCode: 502, error: 'upstream', detail: 'Could not reach the AI audio service. Try again.' };
  }

  if (upstreamTooLarge(res)) {
    // Google accepted the job, but the reply is too large to handle safely.
    return { ok: false, accepted: true, statusCode: 502, error: 'audio_too_large', detail: 'The AI audio reply was too large to handle. Try a shorter request.' };
  }
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = payload?.error?.message || `AI audio service returned HTTP ${res.status}.`;
    const statusCode = res.status === 429 ? 429 : res.status >= 400 && res.status < 500 ? 422 : 502;
    // Google answered with an error, so no job was created.
    return { ok: false, accepted: false, statusCode, error: res.status === 429 ? 'upstream_rate_limit' : 'upstream', detail: msg };
  }

  // Google answered 2xx: the job exists (accepted), even if it already reports failure.
  const state = extractLyriaState(payload);
  if (state.status === 'failed') {
    return { ok: false, accepted: true, statusCode: 422, error: 'generation_failed', detail: state.detail };
  }
  return { ok: true, accepted: true, ...state, model };
}

export async function pollLyriaInteraction(interactionId, env = {}, fetchImpl = fetch) {
  const { apiKey, base } = apiConfig(env);
  if (!apiKey) return { ok: false, statusCode: 503, error: 'lyria_not_configured', detail: 'AI audio generation is not configured yet.' };
  if (!isValidInteractionId(interactionId)) {
    return { ok: false, statusCode: 400, error: 'bad_interaction', detail: 'Invalid generation id.' };
  }

  let res;
  try {
    res = await fetchImpl(`${base}/interactions/${encodeURIComponent(interactionId)}`, {
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey },
    });
  } catch {
    return { ok: false, statusCode: 502, error: 'upstream', detail: 'Could not check AI audio status. Try again.' };
  }

  if (upstreamTooLarge(res)) {
    return { ok: false, statusCode: 502, error: 'audio_too_large', detail: 'The AI audio reply was too large to handle.' };
  }
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = payload?.error?.message || `AI audio status returned HTTP ${res.status}.`;
    return { ok: false, statusCode: res.status === 404 ? 404 : 502, error: 'upstream', detail: msg };
  }

  const state = extractLyriaState(payload);
  return { ok: true, ...state };
}
