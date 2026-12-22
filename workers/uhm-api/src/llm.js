/** Multi-technique Hive 2 .uhm script generation with Gemini and strict validation + 1 repair pass. */

import { LLM_EXAMPLES } from '../../../src/tools/uhm-generator/samples.js';
import { STRICT_MAX_LINE_LENGTH, validateAndRender, parenthesizeSelectConditions } from '../../../src/tools/uhm-generator/validate.js';

export const DEFAULT_LLM_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
export const DEFAULT_LLM_MODEL = 'gemini-3.1-flash-lite';

function exampleBlock() {
  return LLM_EXAMPLES.slice(0, 2).map((ex) => (
    `Example (${ex.label}):\n${ex.script.trim()}`
  )).join('\n\n');
}

export function systemPrompt() {
  return [
    'You are an expert u-he Hive 2 wavetable sound designer writing multi-technique .uhm scripts.',
    'Reply with JSON only (no markdown fences): {"title":"Short Title","summary":"One plain sentence describing how the wavetable evolves","techniques":["Wave","Spectrum",...],"script":"...full .uhm script..."}',
    '',
    'Strict Hive 2 .uhm language rules:',
    '1. Allowed commands ONLY: Info, NumFrames, Seed, Wave, Spectrum, Phase, Move, Interpolate, Normalize, Envelope. NEVER use Import or Export.',
    '2. Every single line MUST be ASCII-only, straight quotes (") only, and <= 800 characters. Split long additive sums across multiple `Wave Blend=add "..."` lines.',
    '3. Allowed variables: e, pi, x, y, frame, table, index, phase, rand, randf, rands, main, aux1, aux2.',
    '4. Allowed functions: sin, cos, tan, asin, acos, atan, atan2, sinh, cosh, tanh, abs, ceil, floor, frac, round, select(c,a,b), exp, fac, ln, log, log10, pow(a,b), sqrt, lin_db, db_lin, env(t), lowpass(in,cut,res), bandpass(in,cut,res), highpass(in,cut,res), main_fi, main_fp, aux1_fi, aux1_fp, aux2_fi, aux2_fp.',
    '5. Allowed Blend values: replace, add, sub, multiply, multiplyabs, divide, divideabs, min, max.',
    '5b. Allowed Interpolate types: switch, crossfade, spectrum, zerophase, morph1, morph2 (NEVER type=morph).',
    '5c. Move MUST include start=, end=, and to= (e.g. Move start=0 end=63 to=0 source=main target=aux1).',
    '5d. Always parenthesize comparisons inside select(), e.g. select((phase>0.5), a, b). Avoid abrupt start/end layer cuts; crossfade layers smoothly so adjacent frames correlate and every frame loops cleanly.',
    '6. Allowed buffers for target/source: main, aux1, aux2. `table` runs 0..1 across start..end; `phase` runs 0..1 across each cycle.',
    '7. Keep every frame periodic and loop-friendly (integer harmonic multipliers of `2*pi*phase`, or smooth windowing like `sin(pi*phase)` on hard-sync waves).',
    '8. Layer multiple techniques in one script (e.g. Wave + aux1/aux2 + Envelope + SVF filter + Spectrum + Phase + Blend modes) so the timbre evolves dramatically across `table`.',
    '9. Always include `Info "..."`, `NumFrames = N` (16 to 128), `Seed = S`, DC removal `Spectrum lowest=0 highest=0 "0"`, and end with `Normalize metric=Peak db=0`.',
    '',
    exampleBlock(),
  ].join('\n');
}

function messageText(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('');
  return '';
}

function parseJsonPayload(text) {
  const trimmed = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(trimmed);
}

export function cleanScript(raw) {
  const stripped = String(raw || '')
    .replace(/\r\n?/g, '\n')
    .replace(/^```(?:uhm|text)?\s*\n?/i, '')
    .replace(/\n?```\s*$/, '')
    .trim() + '\n';
  return parenthesizeSelectConditions(stripped);
}

function cleanTitle(raw, fallbackPrompt) {
  const t = String(raw || '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 60);
  if (t) return t;
  return String(fallbackPrompt || 'Custom wavetable').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 48) || 'Custom wavetable';
}

function cleanSummary(raw) {
  return String(raw || '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 200);
}

function detectTechniques(script, suggested) {
  const found = [];
  const add = (label) => { if (!found.includes(label)) found.push(label); };
  if (/^\s*Wave\b/m.test(script)) add('Wave');
  if (/\b(?:aux1|aux2)\b/i.test(script)) add('Aux buffers');
  if (/^\s*Envelope\b/m.test(script)) add('Envelope');
  if (/\b(?:lowpass|bandpass|highpass)\s*\(/i.test(script)) add('SVF filter');
  if (/^\s*Spectrum\b(?![^\n]*lowest=0\s+highest=0\s+"0")/m.test(script)) add('Spectrum');
  if (/^\s*Phase\b/m.test(script)) add('Phase');
  if (/\bBlend=(?!replace\b)[a-z]+/i.test(script)) add('Blend');
  if (/^\s*Move\b/m.test(script)) add('Move');
  if (/^\s*Interpolate\b/m.test(script)) add('Interpolate');
  if (/^\s*Normalize\b/m.test(script)) add('Normalize');
  if (found.length) return found;
  return Array.isArray(suggested) ? suggested.map((s) => String(s).slice(0, 24)).filter(Boolean).slice(0, 8) : ['Wave'];
}

async function callModel(messages, env, fetchImpl) {
  const key = env.LLM_API_KEY;
  if (!key) return { ok: false, reason: 'missing_key' };
  const url = env.LLM_API_URL || DEFAULT_LLM_URL;
  const model = env.LLM_MODEL || DEFAULT_LLM_MODEL;
  const timeoutMs = Number(env.LLM_TIMEOUT_MS) > 0 ? Number(env.LLM_TIMEOUT_MS) : 20_000;
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model,
        temperature: 0.4,
        max_tokens: 1800,
        response_format: { type: 'json_object' },
        messages,
      }),
    });
  } catch (err) {
    return { ok: false, reason: err?.name === 'AbortError' ? 'timeout' : 'request_failed' };
  }
  if (!response?.ok) return { ok: false, reason: `http_${response.status}` };
  let payload;
  try { payload = await response.json(); } catch { return { ok: false, reason: 'bad_json' }; }
  let parsed;
  try { parsed = parseJsonPayload(messageText(payload)); } catch { return { ok: false, reason: 'bad_json' }; }
  if (!parsed || typeof parsed !== 'object' || typeof parsed.script !== 'string') {
    return { ok: false, reason: 'missing_script' };
  }
  return { ok: true, parsed };
}

export async function generateUhmWithLlm(prompt, env, fetchImpl = fetch, options = {}) {
  const cleanPrompt = String(prompt || '').trim().slice(0, 500);
  const frames = Math.max(16, Math.min(128, Math.round(Number(options.frames) || 64)));
  const seed = Math.max(1, Math.min(2147483646, Math.floor(Number(options.seed) || 1000)));
  const userMsg = `Design a Hive 2 .uhm wavetable for: "${cleanPrompt}". Use NumFrames = ${frames} and Seed = ${seed}. Combine multiple .uhm techniques so it morphs richly across the table.`;

  const baseMessages = [
    { role: 'system', content: systemPrompt() },
    { role: 'user', content: userMsg },
  ];

  const first = await callModel(baseMessages, env, fetchImpl);
  if (!first.ok) return { ok: false, reason: first.reason, errors: [first.reason] };

  let candidate = first.parsed;
  let script = cleanScript(candidate.script);
  let checked = validateAndRender(script, { maxLineLength: STRICT_MAX_LINE_LENGTH });
  let repaired = false;

  if (!checked.ok) {
    const repairMessages = [
      ...baseMessages,
      { role: 'assistant', content: JSON.stringify(candidate) },
      {
        role: 'user',
        content: `That .uhm script failed validation with these errors:\n- ${checked.errors.slice(0, 8).join('\n- ')}\n\nFix every error (keep all lines <= 800 ASCII chars, no Import/Export, valid formulas, non-silent finite frames) and reply with JSON only.`,
      },
    ];
    const second = await callModel(repairMessages, env, fetchImpl);
    if (!second.ok) {
      return { ok: false, reason: 'validation_failed', errors: checked.errors };
    }
    candidate = second.parsed;
    script = cleanScript(candidate.script);
    checked = validateAndRender(script, { maxLineLength: STRICT_MAX_LINE_LENGTH });
    repaired = true;
    if (!checked.ok) {
      return { ok: false, reason: 'validation_failed', errors: checked.errors };
    }
  }

  return {
    ok: true,
    script,
    title: cleanTitle(candidate.title, cleanPrompt),
    summary: cleanSummary(candidate.summary),
    techniques: detectTechniques(script, candidate.techniques),
    frames: checked.numFrames,
    repaired,
  };
}
