import assert from 'node:assert/strict';
import test from 'node:test';
import { signMemberToken, SITE_MEMBER_PRODUCT_IDS } from './entitlement.js';
import { buildPalette, LIGHT_THEME_MESSAGE, MEMBER_UNKNOWN_MESSAGE, UNKNOWN_MESSAGE } from './palette.js';
import { handle } from '../../../workers/zebra-theme/src/index.js';
import { DownloadLedger, durableLedger, memoryLedger } from '../../../workers/zebra-theme/src/ledger.js';
import { acceptThemeName, asksForLightBackground, phraseFromPlan, shortThemeName, synthPlanFromRequest, validatePlan } from '../../../workers/zebra-theme/src/llm.js';
import { safeThemeFolderName, themeNameAllowed } from './palette.js';

const GEMINI = {
  LLM_API_KEY: 'test-key',
  LLM_API_URL: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  LLM_MODEL: 'gemini-3.5-flash-lite',
};
const BRAND = /\b(serum|vital|juno)\b/i;

function modelJson(plan, status = 200) {
  return new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify(plan) } }],
  }), { status, headers: { 'content-type': 'application/json' } });
}

const CFG = {
  server: 'sandbox',
  memberProductIds: SITE_MEMBER_PRODUCT_IDS,
  token: 'polar-token',
  grantSecret: 'grant-secret',
  memberTokenSecret: 'member-secret',
  allowDev: false,
};

function memberState(active = true) {
  return Response.json({
    id: 'cus_9',
    active_subscriptions: active ? [{ id: 'sub_1', product_id: SITE_MEMBER_PRODUCT_IDS[0], status: 'active' }] : [],
  });
}

async function postPalette(description, {
  env = {}, fetchImpl, ledger, ip = '203.0.113.8', previous = null, member, memberToken, active = true, polarStatus = 0,
} = {}) {
  const asMember = member ?? Boolean(env.LLM_API_KEY);
  const token = memberToken !== undefined
    ? memberToken
    : (asMember ? await signMemberToken({ sub: 'cus_9', exp: new Date(Date.now() + 5 * 60 * 1000).toISOString() }, CFG.memberTokenSecret) : '');
  const impl = async (url, init) => {
    if (String(url).includes('polar.sh')) {
      if (polarStatus) return new Response('down', { status: polarStatus });
      return memberState(active);
    }
    if (!fetchImpl) throw new Error(`unexpected ${url}`);
    return fetchImpl(url, init);
  };
  return handle(new Request('https://zebra-theme.example/palette', {
    method: 'POST',
    headers: {
      origin: 'https://kyle-beck.com',
      'content-type': 'application/json',
      'cf-connecting-ip': ip,
    },
    body: JSON.stringify({ description, previous, memberToken: token || undefined }),
  }), { env, ledger: ledger || memoryLedger(), fetchImpl: token ? impl : fetchImpl, cfg: CFG });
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
  const res = await postPalette('like a spaceship console', {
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
  assert.equal(seen.body.model, 'gemini-3.5-flash-lite');
  assert.deepEqual(seen.body.response_format, { type: 'json_object' });
  assert.match(seen.body.messages[0].content, /colors, materials, lettering, knobs, and panels/i);
  assert.match(seen.body.messages[0].content, /Serum is charcoal panels, cyan knobs/i);
  assert.match(seen.body.messages[0].content, /Phase Plant is black panels, orange knobs/i);
  assert.doesNotMatch(seen.body.messages[0].content, /dark grey panels with bright accent knobs/i);
  assert.equal(body.model, true);
  assert.equal(body.description, 'like a spaceship console');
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
  assert.equal((await missing.json()).detail, MEMBER_UNKNOWN_MESSAGE);

  const limited = await postPalette('like a spaceship console', {
    env: GEMINI,
    fetchImpl: async () => new Response('slow down', { status: 429 }),
  });
  assert.equal((await limited.json()).detail, UNKNOWN_MESSAGE);

  const broken = await postPalette('like a spaceship console', {
    env: GEMINI,
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{ message: { content: 'Sure, here is a theme' } }],
    }), { headers: { 'content-type': 'application/json' } }),
  });
  assert.equal((await broken.json()).detail, UNKNOWN_MESSAGE);

  const timed = await postPalette('like a spaceship console', {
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

test('extra keys and product names are rejected, and a light background stays refused', async () => {
  const named = await postPalette('like a spaceship console', {
    env: GEMINI,
    fetchImpl: async () => modelJson({ surface: 'navy', name: 'Serum' }),
  });
  const namedBody = await named.json();
  assert.equal(named.status, 200);
  assert.equal(namedBody.theme_name, 'Navy');

  const branded = await postPalette('my old analog synth', {
    env: GEMINI,
    fetchImpl: async () => modelJson({ surface: 'juno' }),
  });
  assert.equal((await branded.json()).detail, UNKNOWN_MESSAGE);

  let calls = 0;
  const panels = await postPalette('white panels', {
    env: GEMINI,
    fetchImpl: async () => { calls += 1; return modelJson({ surface: 'charcoal' }); },
  });
  assert.equal((await panels.json()).detail, LIGHT_THEME_MESSAGE);
  assert.equal(calls, 0);

  const bright = await postPalette('bright white background', {
    env: GEMINI,
    fetchImpl: async () => modelJson({ surface: 'white', knobs: 'orange' }),
  });
  assert.equal((await bright.json()).detail, LIGHT_THEME_MESSAGE);

  assert.equal(validatePlan({ surface: 'grey', brand: 'Vital' }).ok, false);
  assert.equal(phraseFromPlan({ surface: 'grey', knobs: 'cyan', grid: '', lettering: '', material: 'plain' }), 'grey with cyan knobs');
  const withAccent = phraseFromPlan({ surface: 'charcoal', accent: 'cyan', grid: 'navy', knobs: '', lettering: '', material: 'plain' });
  assert.equal(withAccent, 'charcoal with cyan and a navy grid');
  const kept = buildPalette(withAccent);
  assert.equal(kept.intent.gridWord, 'navy');
  assert.equal(kept.intent.accentWord, 'cyan');
});

test('fallback names are one or two plain words', async () => {
  assert.equal(acceptThemeName('Vapor Pink'), 'Vapor Pink');
  assert.equal(acceptThemeName('Night Steel'), 'Night Steel');
  for (const blocked of ['Serum', 'Vital', 'Juno', 'Massive', 'Diva', 'Zebra', 'Black Steel Charcoal Grid']) {
    assert.equal(acceptThemeName(blocked), '', blocked);
  }
  assert.equal(shortThemeName({ surfaceWord: 'black', knobWord: 'steel', gridWord: 'charcoal' }), 'Night Steel');
  assert.equal(shortThemeName({ surfaceWord: 'purple', knobWord: 'hotpink', gridWord: 'magenta' }), 'Hot Pink');
  assert.doesNotMatch(shortThemeName({ surfaceWord: 'charcoal', knobWord: 'steel', gridWord: 'black' }), /grid/i);

  const named = await postPalette('vaporwave', {
    env: GEMINI,
    fetchImpl: async () => modelJson({ surface: 'purple', knobs: 'hotpink', grid: 'magenta', name: 'Vapor Pink' }),
  });
  const namedBody = await named.json();
  assert.equal(named.status, 200);
  assert.equal(namedBody.theme_name, 'Vapor Pink');

  const stacked = await postPalette('like a spaceship console', {
    env: GEMINI,
    fetchImpl: async () => modelJson({ surface: 'black', knobs: 'steel', grid: 'charcoal', name: 'Black Steel Charcoal Grid' }),
  });
  const stackedBody = await stacked.json();
  assert.equal(stacked.status, 200);
  assert.equal(stackedBody.theme_name, 'Night Steel');
  assert.equal(stackedBody.theme_name.split(/\s+/).length <= 2, true);
});

test('white knobs and paper lettering stay on a dark theme', async () => {
  assert.equal(asksForLightBackground('white knobs on dark panels'), false);
  assert.equal(asksForLightBackground('paper lettering'), false);
  assert.equal(asksForLightBackground('white panels'), true);
  assert.equal(asksForLightBackground('bright white background'), true);
  assert.equal(asksForLightBackground('panels should be white'), true);
  assert.equal(asksForLightBackground('white metal panels'), true);
  assert.equal(asksForLightBackground('panels with white knobs'), false);
  assert.equal(asksForLightBackground('dark grey panels with white knobs'), false);
  assert.equal(asksForLightBackground('white panels with a dark grid'), true);
  assert.equal(asksForLightBackground('dark knobs and white panels'), true);
  assert.equal(asksForLightBackground('cream panels in a dark room'), true);
  assert.equal(asksForLightBackground('dark blue panels with pale cyan knobs like a juno'), false);
  assert.equal(asksForLightBackground('dark charcoal panels'), false);
  assert.equal(asksForLightBackground('panels with white highlights'), false);
  assert.equal(asksForLightBackground('white highlights on the panels'), false);

  let lightCalls = 0;
  const asked = await postPalette('panels should be white like a juno', {
    env: GEMINI,
    fetchImpl: async () => {
      lightCalls += 1;
      return modelJson({ surface: 'white' });
    },
  });
  assert.equal((await asked.json()).detail, LIGHT_THEME_MESSAGE);
  assert.equal(lightCalls, 0);

  const metal = await postPalette('white metal panels like a juno', {
    env: GEMINI,
    fetchImpl: async () => {
      lightCalls += 1;
      return modelJson({ surface: 'white', knobs: 'orange' });
    },
  });
  assert.equal((await metal.json()).detail, LIGHT_THEME_MESSAGE);
  assert.equal(lightCalls, 0);

  const knobs = await postPalette('like a juno with white knobs on dark panels', {
    env: GEMINI,
    fetchImpl: async () => modelJson({ surface: 'charcoal', knobs: 'white' }),
  });
  const knobBody = await knobs.json();
  assert.equal(knobs.status, 200);
  assert.equal(knobBody.intent.light, false);
  assert.equal(knobBody.intent.surfaceWord, 'charcoal');
  assert.equal(knobBody.intent.knobWord, 'white');

  const paper = await postPalette('like a juno with paper lettering', {
    env: GEMINI,
    fetchImpl: async () => modelJson({ surface: 'charcoal', lettering: 'paper' }),
  });
  const paperBody = await paper.json();
  assert.equal(paper.status, 200);
  assert.equal(paperBody.intent.light, false);
  assert.equal(paperBody.intent.letterWord, 'ivory');

  const previous = buildPalette('charcoal with white knobs').intent;
  const kept = await postPalette('lettering like my old juno', {
    env: GEMINI,
    previous,
    fetchImpl: async () => modelJson({ surface: '', knobs: '', lettering: 'cyan' }),
  });
  const keptBody = await kept.json();
  assert.equal(kept.status, 200);
  assert.equal(keptBody.intent.surfaceWord, 'charcoal');
  assert.equal(keptBody.intent.knobWord, 'white');
  assert.equal(keptBody.intent.letterWord, 'cyan');
  assert.equal(keptBody.intent.light, false);
});

test('a synth name stays on a dark background', async () => {
  const juno = await postPalette('like a juno', {
    env: GEMINI,
    fetchImpl: async () => modelJson({ surface: 'white', knobs: 'orange' }),
  });
  const body = await juno.json();
  assert.equal(juno.status, 200);
  assert.notEqual(body.detail, LIGHT_THEME_MESSAGE);
  assert.equal(body.intent.surfaceWord, 'charcoal');
  assert.equal(body.intent.knobWord, 'orange');
  assert.equal(body.intent.light, false);
  assert.equal(body.theme_name.split(/\s+/).length <= 2, true);
  assert.doesNotMatch(body.theme_name, /juno|grid/i);
});

test('serum and phase plant map to their own dark palettes', async () => {
  assert.equal(synthPlanFromRequest('make it look like serum').knobs, 'cyan');
  assert.equal(synthPlanFromRequest('make it look like phase plant').surface, 'black');
  assert.equal(synthPlanFromRequest('make it look like phase plant').knobs, 'orange');
  assert.equal(acceptThemeName('Serum'), '');
  assert.equal(acceptThemeName('Phase Plant'), '');
  assert.equal(themeNameAllowed('Serum'), false);
  assert.equal(themeNameAllowed('Phase Plant'), false);
  assert.equal(safeThemeFolderName('Serum', 'Charcoal Copper'), 'Charcoal Copper');
  assert.equal(safeThemeFolderName('Phase Plant', 'Night Orange'), 'Night Orange');

  let serumCalls = 0;
  const serum = await postPalette('make it look like serum', {
    env: GEMINI,
    fetchImpl: async () => {
      serumCalls += 1;
      return modelJson({ surface: 'navy', knobs: 'blue', name: 'Night Blue' });
    },
  });
  const serumBody = await serum.json();
  assert.equal(serum.status, 200);
  assert.equal(serumCalls, 0);
  assert.equal(serumBody.intent.surfaceWord, 'charcoal');
  assert.equal(serumBody.intent.knobWord, 'cyan');
  assert.equal(serumBody.intent.letterWord, 'ivory');
  assert.equal(serumBody.intent.light, false);
  assert.equal(BRAND.test(serumBody.theme_name), false);
  assert.doesNotMatch(serumBody.theme_name, /serum|phase plant|vital/i);
  assert.notEqual(serumBody.theme_name, 'Night Blue');

  let plantCalls = 0;
  const plant = await postPalette('make it look like phase plant', {
    env: GEMINI,
    fetchImpl: async () => {
      plantCalls += 1;
      return modelJson({ surface: 'navy', knobs: 'blue', name: 'Night Blue' });
    },
  });
  const plantBody = await plant.json();
  assert.equal(plant.status, 200);
  assert.equal(plantCalls, 0);
  assert.equal(plantBody.intent.surfaceWord, 'black');
  assert.equal(plantBody.intent.knobWord, 'orange');
  assert.equal(plantBody.intent.letterWord, 'ivory');
  assert.equal(plantBody.intent.light, false);
  assert.doesNotMatch(plantBody.theme_name, /serum|phase plant|vital/i);
  assert.notEqual(plantBody.intent.knobWord, serumBody.intent.knobWord);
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

test('a member gets 50 model calls a day, and one IP gets 10', async () => {
  const ledger = memoryLedger();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return modelJson({ surface: 'navy', accent: 'cyan' });
  };
  for (let i = 0; i < 10; i += 1) {
    const res = await postPalette('like a spaceship console', { env: GEMINI, fetchImpl, ledger, ip: '198.51.100.10' });
    assert.equal(res.status, 200);
  }
  const blocked = await postPalette('like a spaceship console', { env: GEMINI, fetchImpl, ledger, ip: '198.51.100.10' });
  assert.equal(blocked.status, 400);
  assert.equal((await blocked.json()).detail, UNKNOWN_MESSAGE);
  assert.equal(calls, 10);

  const other = await postPalette('like a spaceship console', { env: GEMINI, fetchImpl, ledger, ip: '198.51.100.11' });
  assert.equal(other.status, 200);
  assert.equal(calls, 11);
});

test('an unusable model reply is tried once more, as one call', async () => {
  let calls = 0;
  let takes = 0;
  const ledger = memoryLedger();
  const take = ledger.takeLlm.bind(ledger);
  ledger.takeLlm = async (input) => { takes += 1; return take(input); };
  const errors = [];
  const write = console.error;
  console.error = (...args) => { errors.push(args.join(' ')); };
  try {
    const res = await postPalette('like a spaceship console', {
      env: GEMINI,
      ledger,
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) {
          return new Response(JSON.stringify({ choices: [{ message: { content: 'not json' } }] }), {
            headers: { 'content-type': 'application/json' },
          });
        }
        return modelJson({ surface: 'grey', knobs: 'cyan' });
      },
    });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.model, true);
    assert.match(body.theme_name, /cyan/i);
  } finally {
    console.error = write;
  }
  assert.equal(calls, 2);
  assert.equal(takes, 1);
  assert.match(errors.join('\n'), /bad json/);
});

test('a non-member never calls the model', async () => {
  let calls = 0;
  const guest = await postPalette('serum', {
    env: GEMINI,
    member: false,
    fetchImpl: async () => { calls += 1; return modelJson({ surface: 'navy' }); },
  });
  assert.equal((await guest.json()).detail, MEMBER_UNKNOWN_MESSAGE);
  assert.equal(calls, 0);

  const expired = await signMemberToken({ sub: 'cus_9', exp: '2020-01-01T00:00:00Z' }, CFG.memberTokenSecret);
  const old = await postPalette('serum', {
    env: GEMINI,
    member: false,
    memberToken: expired,
    fetchImpl: async () => { calls += 1; return modelJson({ surface: 'navy' }); },
  });
  assert.equal((await old.json()).detail, MEMBER_UNKNOWN_MESSAGE);

  const bad = await postPalette('like Vital', {
    env: GEMINI,
    member: false,
    memberToken: 'not-a-token',
    fetchImpl: async () => { calls += 1; return modelJson({ surface: 'navy' }); },
  });
  assert.equal((await bad.json()).detail, MEMBER_UNKNOWN_MESSAGE);

  const idle = await postPalette('my old Juno', {
    env: GEMINI,
    active: false,
    fetchImpl: async () => { calls += 1; return modelJson({ surface: 'navy' }); },
  });
  assert.equal((await idle.json()).detail, MEMBER_UNKNOWN_MESSAGE);
  assert.equal(calls, 0);

  const outage = await postPalette('serum', {
    env: GEMINI,
    polarStatus: 503,
    fetchImpl: async () => { calls += 1; return modelJson({ surface: 'navy' }); },
  });
  const outageBody = await outage.json();
  assert.equal(outage.status, 502);
  assert.equal(outageBody.detail, 'The membership check did not answer. Try again.');
  assert.equal(calls, 0);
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
  const first = await ledger.takeLlm({ ip: '203.0.113.9', customerId: 'cus_9', day: '2026-12-16', limit: 50, ipLimit: 1 });
  const second = await ledger.takeLlm({ ip: '203.0.113.9', customerId: 'cus_9', day: '2026-12-16', limit: 50, ipLimit: 1 });
  assert.equal(first.ok, true);
  assert.equal(second.ok, false);
  assert.equal(map.get('llm:ip:203.0.113.9:2026-12-16').used, 1);
  assert.equal(map.get('llm:m:cus_9:2026-12-16').used, 1);
});
