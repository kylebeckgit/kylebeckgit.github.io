/**
 * Membership and download limits for Design your Zebra theme.
 * Polar product ids here are placeholders. Kyle creates the real sandbox
 * products before anything can charge a card.
 */

export const MEMBER_DOWNLOADS_PER_MONTH = 5;

export const PLACEHOLDER_MEMBER_PRODUCT_ID = 'placeholder_sandbox_zebra_theme_member';

/** Live site memberships. Monthly is $10, yearly is $79 (grandfathered $6/$48 share the same product IDs). Either one includes theme downloads. */
export const SITE_MEMBER_PRODUCT_IDS = [
  '404f0f0a-b563-412a-b4d3-042bb7ef2c07',
  'f92799dc-4fef-4192-998a-21a00c175f36',
];

export const MEMBER_TOKEN_AUDIENCE = 'zebra-theme';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPlaceholderProductId(id) {
  const value = String(id ?? '').trim();
  if (!value) return true;
  if (/placeholder|todo/i.test(value)) return true;
  return !UUID.test(value);
}

export function polarApiBase(server) {
  return server === 'production' ? 'https://api.polar.sh/v1' : 'https://sandbox-api.polar.sh/v1';
}

export function monthKey(date) {
  return new Date(date).toISOString().slice(0, 7);
}

export function productIdOf(record) {
  if (!record) return '';
  return String(record.product_id || record.product?.id || '');
}

function activeSubscription(sub, now) {
  if (!sub) return false;
  const status = sub.status || 'active';
  if (status !== 'active' && status !== 'trialing') return false;
  if (sub.current_period_end && Date.parse(sub.current_period_end) < now) return false;
  return true;
}

/** Real membership product ids. A single id and a list are both accepted. Placeholders are dropped. */
export function memberProductIds(cfg) {
  const listed = Array.isArray(cfg?.memberProductIds) ? cfg.memberProductIds : [];
  const one = cfg?.memberProductId ? [cfg.memberProductId] : [];
  return [...listed, ...one].map((id) => String(id).trim()).filter((id) => !isPlaceholderProductId(id));
}

/**
 * Read a Polar customer state (GET /v1/customers/{id}/state).
 * Placeholder product ids never grant access, even if a payload names them.
 */
export function accessFromState(state, cfg, now = Date.now()) {
  const subs = state?.active_subscriptions || [];
  const ids = new Set(memberProductIds(cfg));
  const memberSub = ids.size
    ? subs.find((sub) => ids.has(productIdOf(sub)) && activeSubscription(sub, now))
    : null;
  return {
    customerId: String(state?.id || state?.customer_id || ''),
    email: String(state?.email || ''),
    member: Boolean(memberSub),
    subscriptionId: memberSub?.id ? String(memberSub.id) : '',
    currentPeriodEnd: memberSub?.current_period_end || null,
    cancelAtPeriodEnd: Boolean(memberSub?.cancel_at_period_end),
  };
}

/**
 * Decide one download.
 * Member custom downloads: 5 per calendar month, no rollover.
 * The monthly member theme does not use one of those 5.
 */
export function decideDownload({
  plan,
  kind = 'custom',
  month,
  record,
  limit = MEMBER_DOWNLOADS_PER_MONTH,
}) {
  const sameMonth = record && record.month === month;
  const used = sameMonth ? record.used || 0 : 0;
  const monthly = sameMonth ? Boolean(record.monthly) : false;

  if (kind === 'monthly') {
    if (plan !== 'member' && plan !== 'dev') return { ok: false, reason: 'member' };
    if (plan === 'dev') return { ok: true, record: { month, used, monthly } };
    if (monthly) return { ok: false, reason: 'monthly_taken', used, limit };
    return { ok: true, record: { month, used, monthly: true } };
  }

  if (plan === 'member') {
    if (used >= limit) return { ok: false, reason: 'limit', used, limit };
    return { ok: true, record: { month, used: used + 1, monthly } };
  }
  if (plan === 'dev') return { ok: true, record: { month, used, monthly } };
  return { ok: false, reason: 'free', used, limit };
}

export function downloadsLeft(record, month, limit = MEMBER_DOWNLOADS_PER_MONTH) {
  const used = record && record.month === month ? record.used || 0 : 0;
  return Math.max(0, limit - used);
}

function b64url(bytes) {
  const text = typeof bytes === 'string' ? bytes : String.fromCharCode(...new Uint8Array(bytes));
  return btoa(text).replace(/=+$/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function b64urlDecode(value) {
  const pad = value.length % 4 === 0 ? '' : '='.repeat(4 - (value.length % 4));
  const bin = atob(value.replace(/-/g, '+').replace(/_/g, '/') + pad);
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

async function hmac(secret, body) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
}

function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signGrant(payload, secret) {
  if (!secret) throw new Error('missing grant secret');
  const body = b64url(JSON.stringify(payload));
  const mac = b64url(await hmac(secret, body));
  return `${body}.${mac}`;
}

/** A short-lived proof from the members site. The Polar customer id is `sub`. */
export async function signMemberToken(payload, secret) {
  return signGrant({ ...payload, aud: MEMBER_TOKEN_AUDIENCE }, secret);
}

const MEMBER_TOKEN_MAX_MS = 10 * 60 * 1000;

export async function verifyMemberToken(token, secret, now = Date.now()) {
  const payload = await verifyGrant(token, secret, now);
  if (!payload || payload.aud !== MEMBER_TOKEN_AUDIENCE || !payload.sub) return null;
  const exp = Date.parse(payload.exp);
  if (!Number.isFinite(exp) || exp - now > MEMBER_TOKEN_MAX_MS) return null;
  return payload;
}

export async function verifyGrant(token, secret, now = Date.now(), options = {}) {
  if (!secret || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const expected = b64url(await hmac(secret, body));
  if (!same(expected, mac)) return null;
  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(body)));
  } catch {
    return null;
  }
  if (!payload || typeof payload !== 'object') return null;
  if (!options.ignoreExpiry && payload.exp && Date.parse(payload.exp) < now) return null;
  return payload;
}
