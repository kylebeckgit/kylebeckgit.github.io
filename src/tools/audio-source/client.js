/**
 * Client for Lyria 4 sound-design source generation (uhm-api.kyle-beck.com/lyria)
 * reusing the existing members.kyle-beck.com Polar membership token flow.
 */

const POLL_INTERVAL_MS = 2500;
const MAX_POLL_MS = 180_000;

export async function fetchMemberSession(membersApi) {
  const base = String(membersApi || 'https://members.kyle-beck.com').replace(/\/$/, '');
  try {
    const res = await fetch(`${base}/session`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) return { isMember: false, memberToken: '', reason: `session_http_${res.status}` };
    const json = await res.json();
    const isMember = json?.isMember === true;
    const memberToken = isMember && typeof json.memberToken === 'string' ? json.memberToken : '';
    return {
      isMember,
      memberToken,
      reason: isMember && !memberToken ? 'missing_member_token_in_session' : (json?.reason || ''),
    };
  } catch {
    return { isMember: false, memberToken: '', reason: 'session_unreachable' };
  }
}

export async function fetchMemberToken(membersApi) {
  const s = await fetchMemberSession(membersApi);
  return s.memberToken;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function generateLyriaSource({
  apiBase,
  membersApi,
  prompt = '',
  target = 'wavetable',
  previousInteractionId = '',
  referenceAudioBase64 = '',
  referenceMimeType = '',
  referenceImageBase64 = '',
  referenceImageMimeType = '',
  stem = '',
  bpm = null,
  onProgress,
  signal,
}) {
  const base = String(apiBase || '').replace(/\/$/, '');
  if (!base) {
    return { ok: false, error: 'not_configured', detail: 'AI audio endpoint is not configured.' };
  }

  const session = await fetchMemberSession(membersApi);
  const memberToken = session.memberToken;
  if (session.isMember && !memberToken) {
    return {
      ok: false,
      status: 403,
      error: 'member_required',
      reason: session.reason || 'missing_member_token_in_session',
      detail: 'You are signed in on Members, but members.kyle-beck.com/session did not return a memberToken. Sign out and back in on Members, or check MEMBER_TOKEN_SECRET on the members worker.',
    };
  }
  const progressVerb = stem
    ? `Isolating ${stem} stem`
    : referenceAudioBase64
      ? 'Reimagining reference audio'
      : referenceImageBase64
        ? 'Translating image into 48 kHz AI audio'
        : target === 'ir'
          ? 'Rendering 48 kHz AI impulse response'
          : target === 'groove'
            ? 'Rendering 48 kHz AI groove'
            : 'Rendering 48 kHz AI audio';
  onProgress?.(`${progressVerb}...`);

  let startRes;
  try {
    startRes = await fetch(`${base}/lyria`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal,
      body: JSON.stringify({
        prompt,
        target,
        previousInteractionId: previousInteractionId || undefined,
        referenceAudioBase64: referenceAudioBase64 || undefined,
        referenceMimeType: referenceAudioBase64 ? (referenceMimeType || 'audio/wav') : undefined,
        referenceImageBase64: referenceImageBase64 || undefined,
        referenceImageMimeType: referenceImageBase64 ? (referenceImageMimeType || 'image/jpeg') : undefined,
        stem: stem || undefined,
        bpm: bpm || undefined,
        memberToken: memberToken || undefined,
      }),
    });
  } catch (err) {
    if (err?.name === 'AbortError') return { ok: false, error: 'aborted', detail: 'Cancelled.' };
    return { ok: false, error: 'network', detail: 'Could not reach the AI audio server. Try again.' };
  }

  const startBody = await startRes.json().catch(() => null);
  if (!startRes.ok) {
    return {
      ok: false,
      status: startRes.status,
      error: startBody?.error || (startRes.status === 403 ? 'member_required' : 'request_failed'),
      reason: startBody?.reason || '',
      detail: startBody?.detail || 'Could not start AI audio generation.',
    };
  }

  if (startBody?.status === 'completed' && startBody?.audioBase64) {
    return {
      ok: true,
      interactionId: startBody.interactionId || '',
      audioBase64: startBody.audioBase64,
      mimeType: startBody.mimeType || 'audio/mpeg',
      remaining: startBody.remaining,
    };
  }

  const interactionId = startBody?.interactionId;
  if (!interactionId) {
    return { ok: false, error: 'upstream', detail: 'AI audio service did not return a generation id.' };
  }

  const startedAt = Date.now();
  while (Date.now() - startedAt < MAX_POLL_MS) {
    const elapsed = Math.round((Date.now() - startedAt) / 1000);
    onProgress?.(`${progressVerb}... (${elapsed}s)`);
    try {
      await sleep(POLL_INTERVAL_MS, signal);
    } catch {
      return { ok: false, error: 'aborted', detail: 'Cancelled.' };
    }

    let pollRes;
    try {
      const headers = {};
      if (memberToken) headers.authorization = `Bearer ${memberToken}`;
      pollRes = await fetch(`${base}/lyria/${encodeURIComponent(interactionId)}`, {
        method: 'GET',
        headers,
        signal,
      });
    } catch (err) {
      if (err?.name === 'AbortError') return { ok: false, error: 'aborted', detail: 'Cancelled.' };
      continue;
    }

    const pollBody = await pollRes.json().catch(() => null);
    if (!pollRes.ok) {
      return {
        ok: false,
        status: pollRes.status,
        error: pollBody?.error || 'poll_failed',
        detail: pollBody?.detail || 'Could not check AI audio status.',
      };
    }

    if (pollBody?.status === 'completed' && pollBody?.audioBase64) {
      return {
        ok: true,
        interactionId: pollBody.interactionId || interactionId,
        audioBase64: pollBody.audioBase64,
        mimeType: pollBody.mimeType || 'audio/mpeg',
        remaining: startBody.remaining,
      };
    }
    if (pollBody?.status === 'failed') {
      return {
        ok: false,
        error: 'generation_failed',
        detail: pollBody.detail || 'AI audio failed to render for that prompt.',
      };
    }
  }

  return { ok: false, error: 'timeout', detail: 'AI audio generation took too long to finish. Try again.' };
}
