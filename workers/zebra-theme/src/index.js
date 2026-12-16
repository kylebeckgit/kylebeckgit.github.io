/**
 * Design your Zebra theme.
 * Previews are free. Downloads need a Polar membership (5 a month, no rollover)
 * or a paid single theme. Product ids ship as sandbox placeholders.
 */

import { buildThemeZip } from '../../../src/tools/zebra-theme/build-theme.js';
import {
  MEMBER_DOWNLOADS_PER_MONTH,
  PLACEHOLDER_SINGLE_PRODUCT_ID,
  SITE_MEMBER_PRODUCT_IDS,
  accessFromCheckout,
  accessFromState,
  downloadsLeft,
  isPlaceholderProductId,
  isPolarCheckoutUrl,
  memberProductIds,
  monthKey,
  keysForPaidSingles,
  sessionToken,
  signGrant,
  verifyGrant,
  verifyMemberToken,
} from '../../../src/tools/zebra-theme/entitlement.js';
import { buildPalette } from '../../../src/tools/zebra-theme/palette.js';
import { DownloadLedger, durableLedger } from './ledger.js';
import { rewriteDescription } from './llm.js';
import { listItems, polarFetch } from './polar.js';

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
    singleProductId: env.POLAR_SINGLE_PRODUCT_ID || PLACEHOLDER_SINGLE_PRODUCT_ID,
    singleCheckoutUrl: env.POLAR_SINGLE_CHECKOUT_URL || '',
    token: env.POLAR_ACCESS_TOKEN || '',
    grantSecret: env.GRANT_SECRET || '',
    memberTokenSecret: env.MEMBER_TOKEN_SECRET || '',
    allowDev: String(env.ALLOW_DEV_DOWNLOAD || '').toLowerCase() === 'true',
  };
}

export function paymentsReady(cfg) {
  return Boolean(cfg.token) && memberProductIds(cfg).length > 0;
}

export function singleReady(cfg) {
  return Boolean(cfg.token) && !isPlaceholderProductId(cfg.singleProductId);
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

async function design(body, env, fetchImpl) {
  const text = String(body?.description || '').trim().slice(0, 500);
  if (!text) {
    const error = new Error('description');
    error.status = 400;
    throw error;
  }
  const previous = body.previous && typeof body.previous === 'object' ? body.previous : null;
  const relative = /\b(warmer|cooler|colder|darker|lighter|brighter|dimmer|more|less|instead)\b/i.test(text);
  let sentence = text;
  let model = false;
  if (!relative && env.LLM_API_KEY) {
    try {
      const rewritten = await rewriteDescription(text, previous, env, fetchImpl);
      if (rewritten) {
        sentence = rewritten;
        model = true;
      }
    } catch {
      sentence = text;
    }
  }
  const palette = buildPalette(sentence, {
    previous,
    imageColors: body.imageColors,
    imageFirst: Boolean(body.imageFirst),
  });
  return { ...palette, model, description: text };
}

function monthlyPalette() {
  const palette = buildPalette('deep green with a brass grid');
  palette.theme_name = 'Moss Brass';
  palette.description = 'Deep green with brass highlights.';
  palette.mood = palette.description;
  return palette;
}

async function customerAccess(cfg, token, fetchImpl) {
  const me = await polarFetch(cfg, '/customer-portal/customers/me', { token, fetchImpl }).catch(() => null);
  const subsPayload = await polarFetch(cfg, '/customer-portal/subscriptions/?active=true&limit=50', { token, fetchImpl });
  const ordersPayload = await polarFetch(cfg, '/customer-portal/orders/?limit=50', { token, fetchImpl });
  const subs = listItems(subsPayload);
  const orders = listItems(ordersPayload);
  const customerId = String(me?.id || subs[0]?.customer_id || orders[0]?.customer_id || '');
  const state = accessFromState({
    id: customerId,
    email: me?.email || '',
    active_subscriptions: subs,
  }, cfg);
  const singleOrderIds = keysForPaidSingles(orders, cfg.singleProductId);
  return { ...state, customerId, singleOrderIds };
}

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
      singleLive: singleReady(cfg),
      devDownload: cfg.allowDev === true,
      server: cfg.server,
      membersUrl: MEMBERS_URL,
      memberCheckoutUrl: '',
      singleCheckoutUrl: isPolarCheckoutUrl(cfg.singleCheckoutUrl) ? cfg.singleCheckoutUrl : '',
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
      return json(await design(body, env, fetchImpl), 200, origin);
    } catch (error) {
      const status = error.status || (String(error.message).startsWith('Theme would') ? 422 : 400);
      return json({ error: status === 422 ? 'contrast' : 'description', detail: error.message }, status, origin);
    }
  }

  if (request.method === 'POST' && url.pathname === '/checkout') {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'json' }, 400, origin); }
    const kind = body.kind === 'single' ? 'single' : 'member';
    if (kind === 'member') return json({ live: false, url: MEMBERS_URL }, 200, origin);
    if (!singleReady(cfg)) return json({ live: false, error: 'placeholder' }, 409, origin);
    const productId = cfg.singleProductId;
    const staticUrl = cfg.singleCheckoutUrl;
    if (isPolarCheckoutUrl(staticUrl)) return json({ live: true, url: staticUrl }, 200, origin);
    try {
      const session = await polarFetch(cfg, '/checkouts/', {
        token: cfg.token,
        method: 'POST',
        fetchImpl,
        body: {
          products: [productId],
          success_url: body.successUrl || 'https://kyle-beck.com/design-zebra-theme/?checkout_id={CHECKOUT_ID}',
        },
      });
      return json({ live: true, url: session.url, id: session.id }, 200, origin);
    } catch {
      return json({ live: false, error: 'polar' }, 502, origin);
    }
  }

  if (request.method === 'POST' && url.pathname === '/session') {
    if (!cfg.token || !cfg.grantSecret) return json({ error: 'payments_not_configured' }, 503, origin);
    let body;
    try { body = await request.json(); } catch { return json({ error: 'json' }, 400, origin); }
    try {
      if (body.memberToken && !body.token && !body.checkoutId && !body.grant) {
        const exchanged = await exchangeMemberToken(body.memberToken, cfg, deps, fetchImpl);
        return json(exchanged.body, exchanged.status, origin);
      }
      if (body.grant && !body.token && !body.checkoutId) {
        const renewed = await renewGrant(body.grant, cfg, deps, fetchImpl);
        return json(renewed.body, renewed.status, origin);
      }
      const access = body.checkoutId
        ? await accessFromCheckoutId(cfg, body.checkoutId, fetchImpl)
        : await customerAccess(cfg, sessionToken(body.token), fetchImpl);
      if (!access?.customerId || (!access.member && !access.singleOrderIds?.length && access.plan !== 'single')) {
        return json({ isMember: false, reason: 'no_active_membership' }, 200, origin);
      }
      const plan = access.member ? 'member' : 'single';
      const grant = await signGrant({
        plan,
        sub: access.customerId,
        orderIds: access.singleOrderIds || (access.orderId ? [access.orderId] : []),
        exp: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
        periodEnd: access.currentPeriodEnd || null,
      }, cfg.grantSecret);
      const record = plan === 'member' ? await deps.ledger.get(`m:${access.customerId}:${monthKey(new Date())}`) : null;
      return json({
        isMember: plan === 'member',
        plan,
        grant,
        downloadsRemaining: plan === 'member' ? downloadsLeft(record, monthKey(new Date())) : access.singleOrderIds?.length || 1,
        monthlyTheme: plan === 'member',
        currentPeriodEnd: access.currentPeriodEnd || null,
        cancelAtPeriodEnd: Boolean(access.cancelAtPeriodEnd),
      }, 200, origin);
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

    const palette = kind === 'monthly' ? monthlyPalette() : body.palette;
    if (!palette?.colors || !palette.theme_name) return json({ error: 'palette' }, 400, origin);
    let built;
    try {
      built = await buildThemeZip(await deps.loadBase(), palette);
    } catch (error) {
      return json({ error: 'theme', detail: error.message }, 422, origin);
    }

    const month = monthKey(new Date());
    const decision = await deps.ledger.take({
      plan: auth.plan,
      kind,
      month,
      customerId: auth.customerId || '',
      orderIds: auth.orderIds || [],
    });
    if (!decision.ok) {
      const status = decision.reason === 'limit' || decision.reason === 'used' || decision.reason === 'monthly_taken' ? 402 : 403;
      return json({
        error: decision.reason,
        used: decision.used ?? null,
        limit: MEMBER_DOWNLOADS_PER_MONTH,
      }, status, origin);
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

async function exchangeMemberToken(token, cfg, deps, fetchImpl) {
  if (!cfg.memberTokenSecret) return { status: 503, body: { error: 'member_token' } };
  const proof = await verifyMemberToken(token, cfg.memberTokenSecret);
  if (!proof) return { status: 401, body: { error: 'member_token' } };
  const state = await polarFetch(cfg, `/customers/${encodeURIComponent(proof.sub)}/state`, {
    token: cfg.token,
    fetchImpl: deps.fetchImpl || fetchImpl,
  });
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
  if (!payload?.sub || (payload.plan !== 'member' && payload.plan !== 'single')) {
    return { status: 401, body: { error: 'grant' } };
  }
  const exp = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
  if (payload.plan === 'single') {
    const grant = await signGrant({
      plan: 'single',
      sub: payload.sub,
      orderIds: payload.orderIds || [],
      exp,
    }, cfg.grantSecret);
    return { status: 200, body: { isMember: false, plan: 'single', grant, downloadsRemaining: 1 } };
  }
  if (!cfg.token) return { status: 503, body: { error: 'payments_not_configured' } };
  const state = await polarFetch(cfg, `/customers/${encodeURIComponent(payload.sub)}/state`, {
    token: cfg.token,
    fetchImpl: deps.fetchImpl || fetchImpl,
  });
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

async function accessFromCheckoutId(cfg, checkoutId, fetchImpl) {
  if (!/^[A-Za-z0-9_-]{8,}$/.test(String(checkoutId))) return null;
  const checkout = await polarFetch(cfg, `/checkouts/${encodeURIComponent(checkoutId)}`, { token: cfg.token, fetchImpl });
  const single = accessFromCheckout(checkout, cfg);
  if (single) return { ...single, member: false, singleOrderIds: single.orderIds?.length ? single.orderIds : [single.orderId] };
  if (checkout?.status === 'succeeded' && checkout.customer_id && !isPlaceholderProductId(cfg.memberProductId)) {
    const state = await polarFetch(cfg, `/customers/${checkout.customer_id}/state`, { token: cfg.token, fetchImpl });
    const access = accessFromState(state, cfg);
    return { ...access, singleOrderIds: [] };
  }
  return null;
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
    } catch {
      return { ok: false, status: 502, reason: 'polar' };
    }
  }
  if (grant.plan === 'single') {
    return { ok: true, plan: 'single', customerId: grant.sub || '', orderIds: grant.orderIds || [] };
  }
  return { ok: false, status: 402, reason: 'free' };
}

export default {
  async fetch(request, env) {
    const ledger = env.LEDGER
      ? durableLedger(env.LEDGER.get(env.LEDGER.idFromName('downloads')))
      : null;
    if (!ledger) return Response.json({ error: 'ledger' }, { status: 500 });
    return handle(request, { env, cfg: configFromEnv(env), ledger, loadBase: () => loadBaseFromAssets(env) });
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

export { DownloadLedger };
