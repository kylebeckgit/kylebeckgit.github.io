import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPalette, LIGHT_THEME_MESSAGE, UNKNOWN_MESSAGE } from './palette.js';
import { handle } from '../../../workers/zebra-theme/src/index.js';
import { DownloadLedger, durableLedger, memoryLedger } from '../../../workers/zebra-theme/src/ledger.js';
import { phraseFromPlan, validatePlan } from '../../../workers/zebra-theme/src/llm.js';

const GEMINI = {
  LLM_API_KEY: 'test-key',
  LLM_API_URL: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  LLM_MODEL: 'gemini-2.5-flash-lite',
};
const BRAND = /\b(serum|vital|juno)\b/i;

function modelJson(plan, status = 200) {
  return new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify(plan) } }],
  }), { status, headers: { 'content-type': 'application/json' } });
}

async function postPalette(description, { env = {}, fetchImpl, ledger, ip = '203.0.113.8', previous = null } = {}) {
  return handle(new Request('https://zebra-theme.example/palette', {
    method: 'POST',
    headers: {
      origin: 'https://kyle-beck.com',
      'content-type': 'application/json',
      'cf-connecting-ip': ip,
    },
    body: JSON.stringify({ description, previous }),
  }), { env, ledger: ledger || memoryLedger(), fetchImpl });
}

test('a known color never calls the model', async () => {
  let calls = 0;
  const res = await postPalette('dark purple', {
    env: GEMINI,
    fetchImpl: async () => { calls += 1; return modelJson({ surface: 'navy' }); },
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(calls, 0);
  assert.equal(body.model, false);
  assert.match(body.theme_name, /purple/i);
});

test('an unknown look becomes palette JSON, and the name stays a color', async () => {
  let seen;
  const res = await postPalette('serum', {
    env: GEMINI,
    fetchImpl: async (url, init) => {
      seen = { url, headers: init.headers, body: JSON.parse(init.body) };
      return modelJson({ surface: 'grey', knobs: 'cyan', material: 'plain' });
    },
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(seen.url, GEMINI.LLM_API_URL);
  assert.equal(seen.headers.authorization, 'Bearer test-key');
  assert.equal(seen.body.model, 'gemini-2.5-flash-lite');
  assert.deepEqual(seen.body.response_format, { type: 'json_object' });
  assert.match(seen.body.messages[0].content, /colors, materials, lettering, knobs, and panels/i);
  assert.equal(body.model, true);
  assert.equal(body.description, 'serum');
  assert.match(body.theme_name, /grey/i);
  assert.match(body.theme_name, /cyan/i);
  assert.equal(BRAND.test(body.theme_name), false);
});

test('a missing key, a 429, a timeout, and bad JSON use the helpful message', async () => {
  const missing = await postPalette('my old Juno', {
    env: {},
    fetchImpl: async () => { throw new Error('should not be called'); },
  });
  assert.equal(missing.status, 400);
  assert.equal((await missing.json()).detail, UNKNOWN_MESSAGE);

  const limited = await postPalette('like Vital', {
    env: GEMINI,
    fetchImpl: async () => new Response('slow down', { status: 429 }),
  });
  assert.equal((await limited.json()).detail, UNKNOWN_MESSAGE);

  const broken = await postPalette('like Vital', {
    env: GEMINI,
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{ message: { content: 'Sure, here is a theme' } }],
    }), { headers: { 'content-type': 'application/json' } }),
  });
  assert.equal((await broken.json()).detail, UNKNOWN_MESSAGE);

  const timed = await postPalette('like Vital', {
    env: { ...GEMINI, LLM_TIMEOUT_MS: '40' },
    fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('hung')), 200);
      const fail = () => {
        clearTimeout(timer);
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      };
      if (init.signal?.aborted) fail();
      else init.signal?.addEventListener('abort', fail);
    }),
  });
  assert.equal((await timed.json()).detail, UNKNOWN_MESSAGE);
});

test('extra keys and product names are rejected, and a light plan stays refused', async () => {
  const named = await postPalette('serum', {
    env: GEMINI,
    fetchImpl: async () => modelJson({ surface: 'navy', name: 'Serum' }),
  });
  assert.equal((await named.json()).detail, UNKNOWN_MESSAGE);

  const branded = await postPalette('my old Juno', {
    env: GEMINI,
    fetchImpl: async () => modelJson({ surface: 'juno' }),
  });
  assert.equal((await branded.json()).detail, UNKNOWN_MESSAGE);

  const light = await postPalette('like Vital', {
    env: GEMINI,
    fetchImpl: async () => modelJson({ surface: 'white' }),
  });
  const lightBody = await light.json();
  assert.equal(light.status, 400);
  assert.equal(lightBody.detail, LIGHT_THEME_MESSAGE);

  assert.equal(validatePlan({ surface: 'grey', brand: 'Vital' }).ok, false);
  assert.equal(validatePlan({ surface: 'white' }).light, true);
  assert.equal(phraseFromPlan({ surface: 'grey', knobs: 'cyan', grid: '', lettering: '', material: 'plain' }), 'grey with cyan knobs');
  const withAccent = phraseFromPlan({ surface: 'charcoal', accent: 'cyan', grid: 'navy', knobs: '', lettering: '', material: 'plain' });
  assert.equal(withAccent, 'charcoal with cyan and a navy grid');
  const kept = buildPalette(withAccent);
  assert.equal(kept.intent.gridWord, 'navy');
  assert.equal(kept.intent.accentWord, 'cyan');
});

test('a follow-up keeps the colors the model leaves empty', async () => {
  const previous = buildPalette('teal with a brass grid').intent;
  let prompt = '';
  const res = await postPalette('knobs like my old Juno', {
    env: GEMINI,
    previous,
    fetchImpl: async (_url, init) => {
      prompt = JSON.parse(init.body).messages[1].content;
      return modelJson({ surface: '', knobs: 'cyan', accent: '', grid: '', lettering: '', material: '' });
    },
  });
  const body = await res.json();
  assert.match(prompt, /surface teal/);
  assert.match(prompt, /grid brass/);
  assert.equal(res.status, 200);
  assert.equal(body.intent.surfaceWord, 'teal');
  assert.equal(body.intent.gridWord, 'brass');
  assert.equal(body.intent.knobWord, 'cyan');
  assert.equal(BRAND.test(body.theme_name), false);
});

test('each visitor gets 20 model calls per day', async () => {
  const ledger = memoryLedger();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return modelJson({ surface: 'navy', accent: 'cyan' });
  };
  for (let i = 0; i < 20; i += 1) {
    const res = await postPalette('serum', { env: GEMINI, fetchImpl, ledger, ip: '198.51.100.10' });
    assert.equal(res.status, 200);
  }
  const blocked = await postPalette('like Vital', { env: GEMINI, fetchImpl, ledger, ip: '198.51.100.10' });
  assert.equal(blocked.status, 400);
  assert.equal((await blocked.json()).detail, UNKNOWN_MESSAGE);
  assert.equal(calls, 20);

  const other = await postPalette('serum', { env: GEMINI, fetchImpl, ledger, ip: '198.51.100.11' });
  assert.equal(other.status, 200);
  assert.equal(calls, 21);
});

test('the durable object stores the same daily cap', async () => {
  const map = new Map();
  const storage = {
    async get(key) { return map.get(key); },
    async put(key, value) { map.set(key, value); },
  };
  const object = new DownloadLedger({ storage });
  const stub = {
    async fetch(_url, init) {
      return object.fetch(new Request('https://ledger/llm', init));
    },
  };
  const ledger = durableLedger(stub);
  const first = await ledger.takeLlm({ ip: '203.0.113.9', day: '2026-12-16', limit: 1 });
  const second = await ledger.takeLlm({ ip: '203.0.113.9', day: '2026-12-16', limit: 1 });
  assert.equal(first.ok, true);
  assert.equal(second.ok, false);
  assert.equal(map.get('llm:203.0.113.9:2026-12-16').used, 1);
});
