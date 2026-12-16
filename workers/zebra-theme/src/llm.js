/** Gemini, through its OpenAI-compatible chat endpoint. The key stays in the worker environment. */

import { classifyColor, colorVocabulary, LIGHT_THEME_MESSAGE } from '../../../src/tools/zebra-theme/palette.js';

export const DEFAULT_LLM_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
export const DEFAULT_LLM_MODEL = 'gemini-2.5-flash-lite';
const PLAN_KEYS = new Set(['surface', 'accent', 'grid', 'knobs', 'lettering', 'material']);
const MATERIALS = new Set(['', 'plain', 'matte', 'gloss']);
const BRAND = /\b(serum|vital|juno|roland|xfer|arturia|pigments|massive|diva|hive)\b/i;

export function themeNameAllowed(name) {
  return !BRAND.test(String(name || ''));
}

function systemPrompt(words) {
  return [
    'You turn a synthesizer look into colors. Reply with JSON only. No markdown.',
    'Keys, and no others: surface, accent, grid, knobs, lettering, material.',
    'surface is required. accent, grid, knobs, and lettering may be an empty string.',
    'material is plain, matte, or gloss.',
    `Every color must be one of these words: ${words}.`,
    'Colors, materials, lettering, knobs, and panels only. No layout.',
    'If they name a synth, plugin, or product, describe the look with those color words. Do not put the product name in any field.',
    'Dark themes only. Do not use a light color.',
  ].join(' ');
}

function messageText(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('');
  return '';
}

function parseJson(text) {
  const trimmed = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(trimmed);
}

export function validatePlan(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false };
  for (const key of Object.keys(value)) {
    if (!PLAN_KEYS.has(key)) return { ok: false };
  }
  const material = value.material == null || value.material === '' ? 'plain' : String(value.material);
  if (!MATERIALS.has(material)) return { ok: false };
  const plan = { surface: '', accent: '', grid: '', knobs: '', lettering: '', material };
  for (const key of ['surface', 'accent', 'grid', 'knobs', 'lettering']) {
    const word = value[key] == null ? '' : String(value[key]).trim().toLowerCase();
    if (BRAND.test(word)) return { ok: false };
    if (!word) {
      plan[key] = '';
      continue;
    }
    const kind = classifyColor(word);
    if (kind === 'light') return { ok: false, light: true };
    if (kind !== 'color') return { ok: false };
    plan[key] = word;
  }
  if (!plan.surface) return { ok: false };
  return { ok: true, plan };
}

export function phraseFromPlan(plan) {
  const lead = [];
  if (plan.material === 'matte') lead.push('matte');
  if (plan.material === 'gloss') lead.push('gloss');
  lead.push(plan.surface);
  const bits = [];
  if (plan.knobs) bits.push(`${plan.knobs} knobs`);
  if (plan.grid) bits.push(`a ${plan.grid} grid`);
  if (plan.lettering) bits.push(`${plan.lettering} lettering`);
  if (!bits.length && plan.accent && plan.accent !== plan.surface) bits.push(plan.accent);
  let text = lead.join(' ');
  if (bits.length) text += ` with ${bits.join(' and ')}`;
  return text;
}

/**
 * Ask the model for a color plan. Returns a sentence the built-in parser understands,
 * null when the call cannot be used, or throws when the plan is a light theme.
 */
export async function interpretLook(text, env, fetchImpl = fetch) {
  const key = env.LLM_API_KEY;
  if (!key) return null;
  const url = env.LLM_API_URL || DEFAULT_LLM_URL;
  const model = env.LLM_MODEL || DEFAULT_LLM_MODEL;
  const timeoutMs = Number(env.LLM_TIMEOUT_MS) > 0 ? Number(env.LLM_TIMEOUT_MS) : 8000;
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
        temperature: 0,
        max_tokens: 200,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt(colorVocabulary().join(', ')) },
          { role: 'user', content: String(text || '').slice(0, 240) },
        ],
      }),
    });
  } catch {
    return null;
  }
  if (!response?.ok) return null;
  let payload;
  try { payload = await response.json(); } catch { return null; }
  let parsed;
  try { parsed = parseJson(messageText(payload)); } catch { return null; }
  const checked = validatePlan(parsed);
  if (checked.light) {
    const error = new Error(LIGHT_THEME_MESSAGE);
    error.code = 'light';
    throw error;
  }
  if (!checked.ok) return null;
  const sentence = phraseFromPlan(checked.plan);
  if (!themeNameAllowed(sentence)) return null;
  return sentence;
}
