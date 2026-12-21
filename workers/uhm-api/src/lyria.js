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
const INTERACTION_ID_RE = /^[A-Za-z0-9._-]{4,160}$/;

export function isValidInteractionId(id) {
  return typeof id === 'string' && INTERACTION_ID_RE.test(id);
}

export function buildSourcePrompt(prompt, target = 'wavetable', { isEdit = false } = {}) {
  const clean = String(prompt || '').trim().replace(/\s+/g, ' ').slice(0, 500);
  if (isEdit) {
    return `${clean}. Keep the recording focused, clean, and useful as raw synthesis source material.`;
  }
  if (target === 'modal') {
    return [
      `Solo acoustic or physical sound-design recording for modal resynthesis: ${clean}.`,
      'Clean dry studio capture with distinct struck, plucked, or bowed resonances, clear natural decay tails,',
      'brief space between strikes or slowly evolving resonant overtones.',
      'No drums, no backing beat, no chord progression, no vocals unless explicitly requested.',
    ].join(' ');
  }
  return [
    `Solo sustained sound-design texture for wavetable resynthesis: ${clean}.`,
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

export function extractLyriaState(payload) {
  if (!payload || typeof payload !== 'object') {
    return { status: 'failed', detail: 'Empty response from Lyria 4.' };
  }
  const interactionId = String(payload.id || payload.name || '').replace(/^interactions\//, '');
  const rawStatus = String(payload.status || '').toLowerCase();

  const directAudio = payload.output_audio || payload.outputAudio;
  const audio = directAudio?.data
    ? { data: directAudio.data, mimeType: directAudio.mime_type || directAudio.mimeType || 'audio/mpeg' }
    : findAudioInOutputs(payload.outputs || payload.candidates?.[0]?.content?.parts);

  if (audio?.data) {
    return {
      status: 'completed',
      interactionId,
      audioBase64: audio.data,
      mimeType: audio.mimeType || 'audio/mpeg',
    };
  }

  if (rawStatus === 'failed' || rawStatus === 'cancelled' || rawStatus === 'canceled' || payload.error) {
    const detail = payload.error?.message || payload.error?.detail || 'Lyria 4 could not generate audio for that prompt.';
    return { status: 'failed', interactionId, detail };
  }

  if (rawStatus === 'completed' || rawStatus === 'succeeded' || rawStatus === 'done') {
    return {
      status: 'failed',
      interactionId,
      detail: 'Lyria 4 finished without returning audio. Try rephrasing the prompt.',
    };
  }

  return { status: 'in_progress', interactionId };
}

function apiConfig(env = {}) {
  const apiKey = String(env.LYRIA_API_KEY || env.LLM_API_KEY || '').trim();
  const model = String(env.LYRIA_MODEL || DEFAULT_LYRIA_MODEL).trim() || DEFAULT_LYRIA_MODEL;
  const base = String(env.LYRIA_API_BASE || DEFAULT_GEMINI_API_BASE).replace(/\/$/, '');
  return { apiKey, model, base };
}

export async function startLyriaGeneration({ prompt, target = 'wavetable', previousInteractionId = '' }, env = {}, fetchImpl = fetch) {
  const { apiKey, model, base } = apiConfig(env);
  if (!apiKey) return { ok: false, statusCode: 503, error: 'lyria_not_configured', detail: 'Lyria 4 audio generation is not configured yet.' };

  const isEdit = Boolean(previousInteractionId);
  if (isEdit && !isValidInteractionId(previousInteractionId)) {
    return { ok: false, statusCode: 400, error: 'bad_interaction', detail: 'Invalid previous generation reference.' };
  }

  const body = {
    model,
    input: buildSourcePrompt(prompt, target, { isEdit }),
    background: true,
    store: true,
  };
  if (isEdit) body.previous_interaction_id = previousInteractionId;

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
    return { ok: false, statusCode: 502, error: 'upstream', detail: 'Could not reach Google Lyria 4. Try again.' };
  }

  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = payload?.error?.message || `Lyria 4 returned HTTP ${res.status}.`;
    const statusCode = res.status === 429 ? 429 : res.status >= 400 && res.status < 500 ? 422 : 502;
    return { ok: false, statusCode, error: res.status === 429 ? 'upstream_rate_limit' : 'upstream', detail: msg };
  }

  const state = extractLyriaState(payload);
  if (state.status === 'failed') {
    return { ok: false, statusCode: 422, error: 'generation_failed', detail: state.detail };
  }
  return { ok: true, ...state, model };
}

export async function pollLyriaInteraction(interactionId, env = {}, fetchImpl = fetch) {
  const { apiKey, base } = apiConfig(env);
  if (!apiKey) return { ok: false, statusCode: 503, error: 'lyria_not_configured', detail: 'Lyria 4 audio generation is not configured yet.' };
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
    return { ok: false, statusCode: 502, error: 'upstream', detail: 'Could not check Lyria 4 status. Try again.' };
  }

  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = payload?.error?.message || `Lyria 4 status returned HTTP ${res.status}.`;
    return { ok: false, statusCode: res.status === 404 ? 404 : 502, error: 'upstream', detail: msg };
  }

  const state = extractLyriaState(payload);
  return { ok: true, ...state };
}
