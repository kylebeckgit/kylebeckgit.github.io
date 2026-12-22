/**
 * Design your Zebra theme.
 * Previews are free. Downloads need the site membership (5 a month, no rollover).
 */

import { buildThemeZip } from '../../../src/tools/zebra-theme/build-theme.js';
import {
  MEMBER_DOWNLOADS_PER_MONTH,
  SITE_MEMBER_PRODUCT_IDS,
  accessFromState,
  downloadsLeft,
  memberProductIds,
  monthKey,
  signGrant,
  verifyGrant,
  verifyMemberToken,
} from '../../../src/tools/zebra-theme/entitlement.js';
import { buildPalette, LIGHT_THEME_MESSAGE, MEMBER_UNKNOWN_MESSAGE, safeThemeFolderName } from '../../../src/tools/zebra-theme/palette.js';
import { DownloadLedger, durableLedger } from './ledger.js';
import { asksForLightBackground, interpretLook, shortThemeName } from './llm.js';
import { polarFetch } from './polar.js';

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
    grantSecret: env.GRANT_SECRET || '',
    memberTokenSecret: env.MEMBER_TOKEN_SECRET || '',
    allowDev: String(env.ALLOW_DEV_DOWNLOAD || '').toLowerCase() === 'true',
  };
}

export function paymentsReady(cfg) {
  return Boolean(cfg.token) && memberProductIds(cfg).length > 0;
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
    vary: 'Origin',
  };
}

function json(payload, status, origin) {
  return Response.json(payload, { status, headers: corsHeaders(origin) });
}

function burstOk(ip) {
  const now = Date.now();
  const recent = (bursts.get(ip) || []).filter((time) => now - time < 60_000);
  if (recent.length >= 120) return false;
  recent.push(now);
  bursts.set(ip, recent);
  return true;
}

const LLM_MEMBER_DAILY = 50;
const LLM_IP_DAILY = 10;

function utcDay() {
  return new Date().toISOString().slice(0, 10);
}

function cleanIp(ip) {
  return String(ip || 'local').replace(/[^\w.:]/g, '').slice(0, 80) || 'local';
}

async function design(body, env, fetchImpl, ledger, ip, cfg = {}) {
  const text = String(body?.description || '').trim().slice(0, 500);
  if (!text) {
    const error = new Error('description');
    error.status = 400;
    throw error;
  }
  const previous = body.previous && typeof body.previous === 'object' ? body.previous : null;
  const options = {
    previous,
    imageColors: body.imageColors,
    imageFirst: Boolean(body.imageFirst),
  };
  try {
    return { ...buildPalette(text, options), model: false, description: text };
  } catch (error) {
    if (error.code !== 'unknown' || options.imageFirst) throw error;
    if (asksForLightBackground(text)) {
      const light = new Error(LIGHT_THEME_MESSAGE);
      light.code = 'light';
      throw light;
    }
    const guest = new Error(MEMBER_UNKNOWN_MESSAGE);
    guest.code = 'unknown';
    const member = await memberFromToken(body?.memberToken, cfg, fetchImpl);
    if (!member) throw guest;
    const fallback = error;
    if (!env.LLM_API_KEY || !ledger?.takeLlm) throw fallback;
    let slot = { ok: false };
    try {
      slot = await ledger.takeLlm({
        ip: cleanIp(ip),
        day: utcDay(),
        customerId: member.customerId,
        limit: LLM_MEMBER_DAILY,
        ipLimit: LLM_IP_DAILY,
      });
    } catch {
      slot = { ok: false };
    }
    if (!slot?.ok) throw fallback;
    const attempt = async () => {
      const look = await interpretLook(text, env, fetchImpl, previous);
      if (!look?.sentence) return { reason: look?.reason || 'unusable' };
      try {
        const palette = buildPalette(look.sentence, { previous: null });
        return { palette, name: look.name };
      } catch (next) {
        if (next.code === 'light' && asksForLightBackground(text)) throw next;
        if (String(next.message || '').startsWith('Theme would')) throw next;
        return { reason: next.message || 'palette' };
      }
    };
    try {
      let result = await attempt();
      if (!result.palette) {
        console.error('zebra theme model', result.reason);
        result = await attempt();
        if (!result.palette) {
          console.error('zebra theme model retry', result.reason);
          throw fallback;
        }
      }
      const theme_name = result.name || shortThemeName(result.palette.intent);
      return { ...result.palette, theme_name, model: true, description: text };
    } catch (next) {
      if (next.code === 'light' && asksForLightBackground(text)) throw next;
      if (next === fallback) throw fallback;
      if (String(next.message || '').startsWith('Theme would')) throw next;
      throw fallback;
    }
  }
}

const MONTHLY_ASSET = '/monthly/Zebra3-Theme-Moss-Brass.zip';
const MONTHLY_FILENAME = 'Zebra3-Theme-Moss-Brass.zip';

export async function handle(request, deps) {
  const origin = request.headers.get('Origin') || '';
  if (origin && !ORIGINS.has(origin)) return new Response('Forbidden', { status: 403 });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });

  const url = new URL(request.url);
  const cfg = deps.cfg || configFromEnv(deps.env || {});
  const fetchImpl = deps.fetchImpl || fetch;
  const env = deps.env || {};

  if (request.method === 'GET' && url.pathname === '/config') {
    return json({
      paymentsLive: paymentsReady(cfg),
      devDownload: cfg.allowDev === true,
      server: cfg.server,
      membersUrl: MEMBERS_URL,
      downloadsPerMonth: MEMBER_DOWNLOADS_PER_MONTH,
      monthlyTheme: 'Moss Brass',
    }, 200, origin);
  }

  if (request.method === 'POST' && url.pathname === '/palette') {
    const ip = request.headers.get('cf-connecting-ip') || 'local';
    if (!burstOk(ip)) return json({ error: 'busy' }, 429, origin);
    let body;
    try { body = await request.json(); } catch { return json({ error: 'json' }, 400, origin); }
    try {
      return json(await design(body, env, fetchImpl, deps.ledger, ip, cfg), 200, origin);
    } catch (error) {
      const status = error.status || (String(error.message).startsWith('Theme would') ? 422 : 400);
      const kind = error.code === 'polar' ? 'polar' : (status === 422 ? 'contrast' : 'description');
      return json({ error: kind, detail: error.message }, status, origin);
    }
  }

  if (request.method === 'POST' && url.pathname === '/session') {
    if (!cfg.token || !cfg.grantSecret) return json({ error: 'payments_not_configured' }, 503, origin);
    let body;
    try { body = await request.json(); } catch { return json({ error: 'json' }, 400, origin); }
    try {
      if (body.memberToken && !body.grant) {
        const exchanged = await exchangeMemberToken(body.memberToken, cfg, deps, fetchImpl);
        return json(exchanged.body, exchanged.status, origin);
      }
      if (body.grant) {
        const renewed = await renewGrant(body.grant, cfg, deps, fetchImpl);
        return json(renewed.body, renewed.status, origin);
      }
      return json({ isMember: false, reason: 'no_active_membership' }, 200, origin);
    } catch {
      return json({ error: 'polar' }, 502, origin);
    }
  }

  if (request.method === 'POST' && url.pathname === '/download') {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'json' }, 400, origin); }
    const kind = body.kind === 'monthly' ? 'monthly' : 'custom';
    const auth = await authorize(request, cfg, origin, deps);
    if (!auth.ok) return json({ error: auth.reason, paymentsLive: paymentsReady(cfg) }, auth.status, origin);

    let monthlyBytes = null;
    let built = null;
    if (kind === 'monthly') {
      if (!deps.loadMonthly) return json({ error: 'theme', detail: 'Monthly theme is missing.' }, 422, origin);
      try {
        monthlyBytes = await deps.loadMonthly();
      } catch (error) {
        return json({ error: 'theme', detail: error.message }, 422, origin);
      }
    } else {
      const palette = body.palette;
      if (!palette?.colors || !palette.theme_name) return json({ error: 'palette' }, 400, origin);
      palette.theme_name = safeThemeFolderName(palette.theme_name, 'Custom');
      try {
        built = await buildThemeZip(await deps.loadBase(), palette);
      } catch (error) {
        return json({ error: 'theme', detail: error.message }, 422, origin);
      }
    }

    const month = monthKey(new Date());
    const decision = await deps.ledger.take({
      plan: auth.plan,
      kind,
      month,
      customerId: auth.customerId || '',
    });
    if (!decision.ok) {
      const status = decision.reason === 'limit' || decision.reason === 'monthly_taken' ? 402 : 403;
      return json({
        error: decision.reason,
        used: decision.used ?? null,
        limit: MEMBER_DOWNLOADS_PER_MONTH,
      }, status, origin);
    }

    if (kind === 'monthly') {
      return new Response(monthlyBytes, {
        status: 200,
        headers: {
          ...corsHeaders(origin),
          'content-type': 'application/zip',
          'content-disposition': `attachment; filename="${MONTHLY_FILENAME}"`,
          'x-theme-name': 'Moss Brass',
        },
      });
    }

    const filename = built.filename.replace(/[^\w.-]+/g, '-');
    return new Response(built.zip, {
      status: 200,
      headers: {
        ...corsHeaders(origin),
        'content-type': 'application/zip',
        'content-disposition': `attachment; filename="${filename}"`,
        'x-theme-name': built.folder,
        'x-colors-changed': String(built.changes),
      },
    });
  }

  return json({ error: 'not_found' }, 404, origin);
}

async function memberFromToken(token, cfg, fetchImpl) {
  if (!token || !cfg?.memberTokenSecret || !cfg?.token) return null;
  const proof = await verifyMemberToken(token, cfg.memberTokenSecret);
  if (!proof?.sub) return null;
  try {
    const state = await polarFetch(cfg, `/customers/${encodeURIComponent(proof.sub)}/state`, {
      token: cfg.token,
      fetchImpl,
    });
    const access = accessFromState(state, cfg);
    if (!access.member) return null;
    return { customerId: access.customerId || proof.sub };
  } catch (error) {
    if (error.status === 404) return null;
    const polar = new Error('The membership check did not answer. Try again.');
    polar.code = 'polar';
    polar.status = 502;
    throw polar;
  }
}

async function exchangeMemberToken(token, cfg, deps, fetchImpl) {
  if (!cfg.memberTokenSecret) return { status: 503, body: { error: 'member_token' } };
  const proof = await verifyMemberToken(token, cfg.memberTokenSecret);
  if (!proof) return { status: 401, body: { error: 'member_token' } };
  let state;
  try {
    state = await polarFetch(cfg, `/customers/${encodeURIComponent(proof.sub)}/state`, {
      token: cfg.token,
      fetchImpl: deps.fetchImpl || fetchImpl,
    });
  } catch (error) {
    if (error.status === 404) return { status: 402, body: { error: 'free' } };
    throw error;
  }
  const access = accessFromState(state, cfg);
  if (!access.member) return { status: 200, body: { isMember: false, reason: 'no_active_membership' } };
  const grant = await signGrant({
    plan: 'member',
    sub: access.customerId || proof.sub,
    exp: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    periodEnd: access.currentPeriodEnd || null,
  }, cfg.grantSecret);
  const record = await deps.ledger.get(`m:${access.customerId || proof.sub}:${monthKey(new Date())}`);
  return {
    status: 200,
    body: {
      isMember: true,
      plan: 'member',
      grant,
      downloadsRemaining: downloadsLeft(record, monthKey(new Date())),
      monthlyTheme: true,
      currentPeriodEnd: access.currentPeriodEnd || null,
      cancelAtPeriodEnd: Boolean(access.cancelAtPeriodEnd),
    },
  };
}

async function renewGrant(token, cfg, deps, fetchImpl) {
  const payload = await verifyGrant(token, cfg.grantSecret, Date.now(), { ignoreExpiry: true });
  if (!payload?.sub || payload.plan !== 'member') {
    return { status: 401, body: { error: 'grant' } };
  }
  const exp = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
  if (!cfg.token) return { status: 503, body: { error: 'payments_not_configured' } };
  let state;
  try {
    state = await polarFetch(cfg, `/customers/${encodeURIComponent(payload.sub)}/state`, {
      token: cfg.token,
      fetchImpl: deps.fetchImpl || fetchImpl,
    });
  } catch (error) {
    if (error.status === 404) return { status: 402, body: { error: 'free' } };
    throw error;
  }
  const access = accessFromState(state, cfg);
  if (!access.member) return { status: 200, body: { isMember: false, reason: 'membership_ended' } };
  const grant = await signGrant({
    plan: 'member',
    sub: access.customerId || payload.sub,
    exp,
    periodEnd: access.currentPeriodEnd || null,
  }, cfg.grantSecret);
  const record = await deps.ledger.get(`m:${access.customerId || payload.sub}:${monthKey(new Date())}`);
  return {
    status: 200,
    body: {
      isMember: true,
      plan: 'member',
      grant,
      downloadsRemaining: downloadsLeft(record, monthKey(new Date())),
      monthlyTheme: true,
      currentPeriodEnd: access.currentPeriodEnd || null,
      cancelAtPeriodEnd: Boolean(access.cancelAtPeriodEnd),
    },
  };
}

async function authorize(request, cfg, origin, deps) {
  if (cfg.allowDev && localOrigin(origin)) return { ok: true, plan: 'dev' };
  const header = request.headers.get('authorization') || '';
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  if (!token || !cfg.grantSecret) return { ok: false, status: 402, reason: 'free' };
  const grant = await verifyGrant(token, cfg.grantSecret);
  if (!grant) return { ok: false, status: 401, reason: 'grant' };
  if (grant.plan === 'member') {
    if (!cfg.token) return { ok: false, status: 503, reason: 'payments_not_configured' };
    try {
      const state = await polarFetch(cfg, `/customers/${encodeURIComponent(grant.sub)}/state`, {
        token: cfg.token,
        fetchImpl: deps.fetchImpl || fetch,
      });
      const access = accessFromState(state, cfg);
      if (!access.member) return { ok: false, status: 403, reason: 'membership_ended' };
      return { ok: true, plan: 'member', customerId: access.customerId || grant.sub };
    } catch (error) {
      if (error.status === 404) return { ok: false, status: 402, reason: 'free' };
      return { ok: false, status: 502, reason: 'polar' };
    }
  }
  return { ok: false, status: 402, reason: 'free' };
}

export default {
  async fetch(request, env) {
    const ledger = env.LEDGER
      ? durableLedger(env.LEDGER.get(env.LEDGER.idFromName('downloads')))
      : null;
    if (!ledger) return Response.json({ error: 'ledger' }, { status: 500 });
    return handle(request, {
      env,
      cfg: configFromEnv(env),
      ledger,
      loadBase: () => loadBaseFromAssets(env),
      loadMonthly: () => loadMonthlyFromAssets(env),
    });
  },
};

async function loadBaseFromAssets(env) {
  if (!env.ASSETS) throw new Error('Base theme assets are not bound.');
  const manifestUrl = new URL('/manifest.json', 'https://zebra-theme.local');
  const manifestRes = await env.ASSETS.fetch(new Request(manifestUrl));
  if (!manifestRes.ok) throw new Error('Base theme manifest is missing.');
  const paths = await manifestRes.json();
  const files = [];
  for (const rel of paths) {
    const res = await env.ASSETS.fetch(new Request(new URL(`/${rel}`, 'https://zebra-theme.local')));
    if (!res.ok) throw new Error(`Missing base file ${rel}`);
    files.push({ path: rel, data: new Uint8Array(await res.arrayBuffer()) });
  }
  return files;
}

async function loadMonthlyFromAssets(env) {
  if (!env.ASSETS) throw new Error('Base theme assets are not bound.');
  const res = await env.ASSETS.fetch(new Request(new URL(MONTHLY_ASSET, 'https://zebra-theme.local')));
  if (!res.ok) throw new Error('Monthly theme is missing.');
  return new Uint8Array(await res.arrayBuffer());
}

export { DownloadLedger };
