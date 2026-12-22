/** Gemini, through its OpenAI-compatible chat endpoint. The key stays in the worker environment. */

import { classifyColor, colorVocabulary, LIGHT_THEME_MESSAGE, THEME_BRAND, themeNameAllowed as themeNameAllowedShared } from '../../../src/tools/zebra-theme/palette.js';

export const DEFAULT_LLM_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
export const DEFAULT_LLM_MODEL = 'gemini-3.5-flash-lite';
const PLAN_KEYS = new Set(['surface', 'accent', 'grid', 'knobs', 'lettering', 'material', 'name']);
const MATERIALS = new Set(['', 'plain', 'matte', 'gloss']);
const BRAND = THEME_BRAND;
const NAME_BLOCK = new Set(['serum', 'vital', 'juno', 'roland', 'xfer', 'arturia', 'pigments', 'massive', 'diva', 'hive', 'zebra', 'phase', 'plant', 'phaseplant', 'kilohearts', 'grid', 'theme']);
const NEUTRAL = new Set(['charcoal', 'graphite', 'gray', 'grey', 'black', 'slate', 'stone']);
const NIGHT = new Set(['black', 'charcoal', 'graphite']);

export function themeNameAllowed(name) {
  return themeNameAllowedShared(name);
}

const SYNTH_LOOKS = [
  {
    match: /\b(serum|xfer(?:\s+records)?)\b/i,
    plan: { surface: 'charcoal', accent: 'cyan', grid: 'slate', knobs: 'cyan', lettering: 'ivory', material: 'gloss', name: 'Night Cyan' },
  },
  {
    match: /\b(phase\s*plant|phaseplant|kilohearts)\b/i,
    plan: { surface: 'black', accent: 'orange', grid: 'charcoal', knobs: 'orange', lettering: 'ivory', material: 'plain', name: 'Night Orange' },
  },
  {
    match: /\bvital\b/i,
    plan: { surface: 'charcoal', accent: 'gold', grid: 'slate', knobs: 'gold', lettering: 'ivory', material: 'plain', name: 'Night Gold' },
  },
  {
    match: /\bmassive\b/i,
    plan: { surface: 'charcoal', accent: 'blue', grid: 'slate', knobs: 'cyan', lettering: 'ivory', material: 'plain', name: 'Night Blue' },
  },
  {
    match: /\bhive\b/i,
    plan: { surface: 'charcoal', accent: 'amber', grid: 'slate', knobs: 'amber', lettering: 'ivory', material: 'plain', name: 'Night Amber' },
  },
  {
    match: /\bdiva\b/i,
    plan: { surface: 'charcoal', accent: 'copper', grid: 'slate', knobs: 'copper', lettering: 'ivory', material: 'matte', name: 'Night Copper' },
  },
  {
    match: /\bpigments\b/i,
    plan: { surface: 'charcoal', accent: 'teal', grid: 'slate', knobs: 'teal', lettering: 'ivory', material: 'plain', name: 'Night Teal' },
  },
  {
    match: /\b(juno|roland)\b/i,
    plan: { surface: 'charcoal', accent: 'orange', grid: 'slate', knobs: 'orange', lettering: 'ivory', material: 'plain', name: 'Night Orange' },
  },
];

const LOOK_FILLER = /\b(make|it|look|looks|like|a|an|the|my|old|please|theme|synth|plugin|sound|ui|want|wanted|this|that|just|can|you|me)\b/gi;

function knownSynth(text) {
  return SYNTH_LOOKS.find((item) => item.match.test(String(text || ''))) || null;
}

function leftoverLookWords(text, look) {
  LOOK_FILLER.lastIndex = 0;
  return String(text || '')
    .toLowerCase()
    .replace(look.match, ' ')
    .replace(LOOK_FILLER, ' ')
    .replace(/[^a-z]+/g, ' ')
    .trim();
}

/** Bare "make it look like serum" requests use that synth's own dark palette. */
export function synthPlanFromRequest(text, previous = null) {
  const look = knownSynth(text);
  if (!look) return null;
  if (leftoverLookWords(text, look)) return null;
  return { ...look.plan };
}

/** A display name is one or two words, letters only, and not a product name. */
export function acceptThemeName(value) {
  const words = String(value || '').trim().replace(/\s+/g, ' ').split(' ').filter(Boolean);
  if (!words.length || words.length > 2) return '';
  if (!words.every((word) => /^[A-Za-z]+$/.test(word))) return '';
  if (words.some((word) => NAME_BLOCK.has(word.toLowerCase()))) return '';
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(' ');
}

function presentWord(word) {
  if (word === 'hotpink') return 'Hot Pink';
  if (!word) return '';
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** One or two plain words. No stacked color list and no Grid filler. */
export function shortThemeName(intent) {
  const surface = String(intent?.surfaceWord || '').toLowerCase();
  const highlight = [intent?.knobWord, intent?.accentWord, intent?.gridWord]
    .map((word) => String(word || '').toLowerCase())
    .find((word) => word && word !== surface);
  if (highlight === 'hotpink') return 'Hot Pink';
  if (highlight && NIGHT.has(surface) && !NEUTRAL.has(highlight)) return `Night ${presentWord(highlight)}`;
  if (highlight && surface) {
    const name = acceptThemeName(`${presentWord(surface)} ${presentWord(highlight)}`);
    if (name) return name;
  }
  return acceptThemeName(presentWord(highlight || surface)) || 'Custom';
}

const LIGHT_WORDS = /^(light|white|cream|ivory|paper|pale|bright)$/;
const PANEL_WORDS = /^(theme|background|panels?|surface)$/;
const ROLE_WORDS = /^(knobs?|lettering|labels?|letters?|text|grid|editor|accents?|highlights?)$/;

function namesRole(word) {
  return ROLE_WORDS.test(word || '');
}

function panelIsDark(words, panel) {
  const prev = words[panel - 1];
  const prev2 = words[panel - 2];
  if (prev === 'dark') return true;
  if (prev2 === 'dark' && prev && !namesRole(prev)) return true;
  const next = words[panel + 1];
  const next2 = words[panel + 2];
  const next3 = words[panel + 3];
  if (next === 'dark' && !namesRole(next2)) return true;
  if ((next === 'are' || next === 'is') && next2 === 'dark' && !namesRole(next3)) return true;
  if (next === 'should' && next2 === 'be' && next3 === 'dark') return true;
  return false;
}

export function asksForLightBackground(text) {
  const words = String(text || '').toLowerCase().match(/[a-z]+/g) || [];
  const panels = [];
  const lights = [];
  words.forEach((word, index) => {
    if (PANEL_WORDS.test(word)) panels.push(index);
    if (LIGHT_WORDS.test(word)) lights.push(index);
  });
  for (const panel of panels) {
    if (panelIsDark(words, panel)) continue;
    for (const light of lights) {
      if (namesRole(words[light + 1])) continue;
      const start = Math.min(panel, light);
      const end = Math.max(panel, light);
      if (end - start > 4) continue;
      const between = words.slice(start + 1, end);
      if (between.some((word) => namesRole(word) || word === 'dark')) continue;
      return true;
    }
  }
  return false;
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
    'Known looks, dark panels and background only: Serum is charcoal panels, cyan knobs, cyan accent, slate grid, ivory lettering, gloss. Phase Plant is black panels, orange knobs, orange accent, charcoal grid, ivory lettering. Vital is charcoal panels, gold knobs, gold accent, slate grid, ivory lettering. Massive is charcoal panels, cyan knobs, blue accent. Hive is charcoal panels, amber knobs. Diva is charcoal panels, copper knobs, matte. Juno is charcoal panels, orange knobs, ivory lettering. Pigments is charcoal panels, teal knobs.',
    'You may also set name to one or two plain words a person would pick, letters only. No product names, and no word Grid.',
    'If a current theme is listed, keep its colors and change only what they asked. Leave a color empty to keep it.',
    'Use a dark background unless they explicitly ask for a light, white, or bright background. Keep panels and background dark. Colors, materials, lettering, knobs, and panels only.',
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
  const material = value.material == null ? '' : String(value.material).trim().toLowerCase();
  if (!MATERIALS.has(material)) return { ok: false };
  const plan = { surface: '', accent: '', grid: '', knobs: '', lettering: '', material, name: acceptThemeName(value.name) };
  for (const key of ['surface', 'accent', 'grid', 'knobs', 'lettering']) {
    const word = value[key] == null ? '' : String(value[key]).trim().toLowerCase();
    if (BRAND.test(word)) return { ok: false };
    if (!word) {
      plan[key] = '';
      continue;
    }
    const kind = classifyColor(word);
    if (kind !== 'color' && kind !== 'light') return { ok: false };
    plan[key] = word;
  }
  return { ok: true, plan };
}

function colorWord(value) {
  const name = String(value || '').trim().toLowerCase();
  const kind = classifyColor(name);
  return kind === 'color' || kind === 'light' ? name : '';
}

/** Empty fields keep the colors already on screen. */
export function carryTheme(plan, previous) {
  const next = { ...plan };
  if (!next.surface) next.surface = colorWord(previous?.surfaceWord);
  if (!next.accent) next.accent = colorWord(previous?.accentWord);
  if (!next.grid && previous?.gridExplicit) next.grid = colorWord(previous?.gridWord);
  if (!next.knobs) next.knobs = colorWord(previous?.knobWord);
  if (!next.lettering) next.lettering = colorWord(previous?.letterWord);
  if (!next.material && (previous?.material === 'matte' || previous?.material === 'gloss')) next.material = previous.material;
  if (next.accent === next.surface) next.accent = '';
  return next;
}

function themeLine(previous) {
  if (!colorWord(previous?.surfaceWord)) return '';
  const parts = [`surface ${colorWord(previous.surfaceWord)}`];
  const accent = colorWord(previous.accentWord);
  const grid = previous.gridExplicit ? colorWord(previous.gridWord) : '';
  const knobs = colorWord(previous.knobWord);
  const lettering = colorWord(previous.letterWord);
  if (accent) parts.push(`accent ${accent}`);
  if (grid) parts.push(`grid ${grid}`);
  if (knobs) parts.push(`knobs ${knobs}`);
  if (lettering) parts.push(`lettering ${lettering}`);
  if (previous.material === 'matte' || previous.material === 'gloss') parts.push(`material ${previous.material}`);
  return parts.join(', ');
}

function userContent(text, previous) {
  const request = String(text || '').slice(0, 240);
  const current = themeLine(previous);
  if (!current) return request;
  return `Current theme: ${current}\nRequest: ${request}\nKeep colors the request does not change. Leave a color empty to keep it.`;
}

export function phraseFromPlan(plan) {
  const lead = [];
  if (plan.material === 'matte') lead.push('matte');
  if (plan.material === 'gloss') lead.push('gloss');
  lead.push(plan.surface);
  const bits = [];
  const accent = plan.accent && plan.accent !== plan.surface && plan.accent !== plan.knobs
    && plan.accent !== plan.grid && plan.accent !== plan.lettering
    ? plan.accent
    : '';
  if (accent) bits.push(accent);
  if (plan.knobs) bits.push(`${plan.knobs} knobs`);
  if (plan.grid) bits.push(`a ${plan.grid} grid`);
  if (plan.lettering) bits.push(`${plan.lettering} lettering`);
  let text = lead.join(' ');
  if (bits.length) text += ` with ${bits.join(' and ')}`;
  return text;
}

/**
 * Ask the model for a color plan. Returns a sentence the built-in parser understands,
 * null when the call cannot be used, or throws when the plan is a light theme.
 */
function unusable(reason) {
  return { reason };
}

function finishPlan(plan, text, previous) {
  const next = carryTheme(plan, previous);
  if (asksForLightBackground(text)) {
    const error = new Error(LIGHT_THEME_MESSAGE);
    error.code = 'light';
    throw error;
  }
  if (classifyColor(next.surface) === 'light') next.surface = 'grey';
  for (const field of ['accent', 'grid', 'knobs', 'lettering']) {
    if (next[field] === 'paper') next[field] = 'ivory';
  }
  if (!next.surface) return unusable('no surface');
  const sentence = phraseFromPlan(next);
  if (!themeNameAllowed(sentence)) return unusable('brand name');
  return { sentence, name: next.name || '' };
}

export async function interpretLook(text, env, fetchImpl = fetch, previous = null) {
  const key = env.LLM_API_KEY;
  if (!key) return unusable('missing key');
  const mapped = synthPlanFromRequest(text, previous);
  if (mapped) {
    const checked = validatePlan(mapped);
    if (checked.ok) return finishPlan(checked.plan, text, previous);
  }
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
          { role: 'user', content: userContent(text, previous) },
        ],
      }),
    });
  } catch (error) {
    return unusable(error?.name === 'AbortError' ? 'timeout' : 'request failed');
  }
  if (!response?.ok) return unusable(`http ${response.status}`);
  let payload;
  try { payload = await response.json(); } catch { return unusable('bad json'); }
  let parsed;
  try { parsed = parseJson(messageText(payload)); } catch { return unusable('bad json'); }
  const checked = validatePlan(parsed);
  if (!checked.ok) return unusable('invalid plan');
  return finishPlan(checked.plan, text, previous);
}
