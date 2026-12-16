/**
 * Membership and download limits for Design your Zebra theme.
 * Polar product ids here are placeholders. Kyle creates the real sandbox
 * products before anything can charge a card.
 */

export const MEMBER_DOWNLOADS_PER_MONTH = 5;

export const PLACEHOLDER_MEMBER_PRODUCT_ID = 'placeholder_sandbox_zebra_theme_member';
export const PLACEHOLDER_SINGLE_PRODUCT_ID = 'placeholder_sandbox_zebra_theme_single';

/** Live site memberships. Monthly is $6, yearly is $48. Either one includes theme downloads. */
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

export function isPolarCheckoutUrl(url) {
  if (typeof url !== 'string') return false;
  const value = url.trim();
  if (!/^https:\/\/\S+$/.test(value)) return false;
  if (/TODO|PLACEHOLDER/i.test(value)) return false;
  try {
    return new URL(value).hostname === 'buy.polar.sh';
  } catch {
    return false;
  }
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

/** Every id that names one single-theme purchase: the Polar order and its checkout. */
export function singlePurchaseKeys(record) {
  const keys = [];
  if (record?.id) keys.push(String(record.id));
  const checkoutId = record?.checkout_id || record?.checkout?.id || record?.checkoutId;
  if (checkoutId) keys.push(`checkout:${checkoutId}`);
  return [...new Set(keys)];
}

/** Paid one-time orders for the single-theme product. Subscription renewals are a different product. */
export function paidSingleOrderIds(orders, singleProductId) {
  if (isPlaceholderProductId(singleProductId)) return [];
  const list = Array.isArray(orders) ? orders : orders?.items || [];
  const ids = [];
  for (const order of list) {
    if (productIdOf(order) !== singleProductId) continue;
    if (order.status !== 'paid') continue;
    if (order.subscription_id) continue;
    if (order.id) ids.push(String(order.id));
  }
  return ids;
}

/** Order ids plus checkout ids, so a checkout grant and a later portal sign-in name the same purchase. */
export function keysForPaidSingles(orders, singleProductId) {
  const ids = new Set(paidSingleOrderIds(orders, singleProductId));
  const list = Array.isArray(orders) ? orders : orders?.items || [];
  const keys = [];
  for (const order of list) {
    if (!ids.has(String(order?.id || ''))) continue;
    keys.push(...singlePurchaseKeys(order));
  }
  return [...new Set(keys)];
}

/**
 * A succeeded checkout is not proof by itself for a membership (that can be
 * canceled). It is proof of one single-theme purchase when the product matches
 * and the status is succeeded.
 */
export function accessFromCheckout(checkout, cfg) {
  if (!checkout || checkout.status !== 'succeeded') return null;
  const pid = productIdOf(checkout);
  if (!isPlaceholderProductId(cfg.singleProductId) && pid === cfg.singleProductId) {
    const orderId = String(checkout.order_id || checkout.order?.id || '');
    const orderIds = singlePurchaseKeys({
      id: orderId || (checkout.id ? `checkout:${checkout.id}` : ''),
      checkout_id: checkout.id,
    });
    return {
      plan: 'single',
      customerId: String(checkout.customer_id || checkout.customer?.id || ''),
      orderId: orderId || orderIds[0] || '',
      orderIds,
    };
  }
  return null;
}

/**
 * Decide one download.
 * Member custom downloads: 5 per calendar month, no rollover.
 * The monthly member theme does not use one of those 5.
 * A single purchase downloads once.
 */
export function decideDownload({
  plan,
  kind = 'custom',
  month,
  record,
  orderId,
  consumedOrders,
  limit = MEMBER_DOWNLOADS_PER_MONTH,
}) {
  const sameMonth = record && record.month === month;
  const used = sameMonth ? record.used || 0 : 0;
  const monthly = sameMonth ? Boolean(record.monthly) : false;
  const consumed = consumedOrders || new Set();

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
  if (plan === 'single') {
    if (!orderId) return { ok: false, reason: 'order', used, limit };
    if (consumed.has(orderId)) return { ok: false, reason: 'used', used, limit };
    return { ok: true, record: { month, used, monthly }, consumeOrder: orderId };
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

export async function verifyMemberToken(token, secret, now = Date.now()) {
  const payload = await verifyGrant(token, secret, now);
  if (!payload || payload.aud !== MEMBER_TOKEN_AUDIENCE || !payload.sub) return null;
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

export function sessionToken(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  try {
    const url = new URL(value);
    return new URLSearchParams(url.hash.replace(/^#/, '')).get('customer_session_token')
      || url.searchParams.get('customer_session_token')
      || '';
  } catch {
    return value;
  }
}
