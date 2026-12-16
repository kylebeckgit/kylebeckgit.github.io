import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MEMBER_DOWNLOADS_PER_MONTH,
  SITE_MEMBER_PRODUCT_IDS,
  accessFromCheckout,
  accessFromState,
  decideDownload,
  downloadsLeft,
  isPlaceholderProductId,
  monthKey,
  paidSingleOrderIds,
  signGrant,
  signMemberToken,
  verifyGrant,
} from './entitlement.js';
import { memoryLedger } from '../../../workers/zebra-theme/src/ledger.js';
import { handle, paymentsReady } from '../../../workers/zebra-theme/src/index.js';
import { buildPalette } from './palette.js';
import base from './base-colours.json' with { type: 'json' };

const MEMBER = '11111111-1111-4111-8111-111111111111';
const SINGLE = '22222222-2222-4222-8222-222222222222';
const cfg = { memberProductId: MEMBER, singleProductId: SINGLE };

test('placeholder product ids never count as live', () => {
  assert.equal(isPlaceholderProductId('placeholder_sandbox_zebra_theme_member'), true);
  assert.equal(isPlaceholderProductId(''), true);
  assert.equal(isPlaceholderProductId(MEMBER), false);
  assert.equal(paymentsReady({ token: 'x', memberProductId: 'placeholder_sandbox_zebra_theme_member', singleProductId: SINGLE }), false);
  assert.equal(paymentsReady({ token: 'x', memberProductIds: SITE_MEMBER_PRODUCT_IDS, singleProductId: 'placeholder_sandbox_zebra_theme_single' }), true);
});

test('a placeholder id in a Polar payload does not grant membership', () => {
  const access = accessFromState({
    id: 'cus_1',
    active_subscriptions: [{ id: 'sub_1', product_id: 'placeholder_sandbox_zebra_theme_member', status: 'active' }],
  }, { memberProductId: 'placeholder_sandbox_zebra_theme_member', singleProductId: 'placeholder_sandbox_zebra_theme_single' });
  assert.equal(access.member, false);
});

test('active membership and a paid single order are read from Polar shapes', () => {
  const access = accessFromState({
    id: 'cus_1',
    email: 'a@example.com',
    active_subscriptions: [
      { id: 'sub_1', product_id: MEMBER, status: 'active', current_period_end: '2099-01-01T00:00:00Z', cancel_at_period_end: false },
      { id: 'sub_old', product_id: MEMBER, status: 'canceled' },
    ],
  }, cfg, Date.parse('2026-06-01T00:00:00Z'));
  assert.equal(access.member, true);
  assert.equal(access.customerId, 'cus_1');
  const yearly = accessFromState({
    id: 'cus_year',
    active_subscriptions: [{ id: 'sub_y', product_id: SITE_MEMBER_PRODUCT_IDS[1], status: 'active' }],
  }, { memberProductIds: SITE_MEMBER_PRODUCT_IDS });
  assert.equal(yearly.member, true);
  assert.equal(yearly.customerId, 'cus_year');
  const ended = accessFromState({
    id: 'cus_1',
    active_subscriptions: [{ id: 'sub_1', product_id: MEMBER, status: 'active', current_period_end: '2020-01-01T00:00:00Z' }],
  }, cfg, Date.parse('2026-06-01T00:00:00Z'));
  assert.equal(ended.member, false);
  const orders = paidSingleOrderIds({
    items: [
      { id: 'ord_1', product_id: SINGLE, status: 'paid' },
      { id: 'ord_2', product_id: SINGLE, status: 'refunded' },
      { id: 'ord_3', product: { id: SINGLE }, status: 'paid', subscription_id: 'sub_x' },
      { id: 'ord_4', product_id: MEMBER, status: 'paid' },
    ],
  }, SINGLE);
  assert.deepEqual(orders, ['ord_1']);
  const checkout = accessFromCheckout({ id: 'chk_1', status: 'succeeded', product_id: SINGLE, customer_id: 'cus_9' }, cfg);
  assert.equal(checkout.plan, 'single');
  assert.deepEqual(checkout.orderIds, ['checkout:chk_1']);
  const linked = accessFromCheckout({
    id: 'chk_1', status: 'succeeded', product_id: SINGLE, customer_id: 'cus_9', order_id: 'ord_9',
  }, cfg);
  assert.deepEqual(linked.orderIds, ['ord_9', 'checkout:chk_1']);
  assert.equal(accessFromCheckout({ id: 'chk_2', status: 'open', product_id: SINGLE }, cfg), null);
});

test('members get 5 downloads a month and nothing rolls over', async () => {
  const ledger = memoryLedger();
  const month = '2026-12';
  for (let i = 0; i < 5; i++) {
    const decision = await ledger.take({ plan: 'member', kind: 'custom', month, customerId: 'cus_1' });
    assert.equal(decision.ok, true, i);
  }
  const blocked = await ledger.take({ plan: 'member', kind: 'custom', month, customerId: 'cus_1' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'limit');
  const monthly = await ledger.take({ plan: 'member', kind: 'monthly', month, customerId: 'cus_1' });
  assert.equal(monthly.ok, true);
  const monthlyAgain = await ledger.take({ plan: 'member', kind: 'monthly', month, customerId: 'cus_1' });
  assert.equal(monthlyAgain.reason, 'monthly_taken');
  const next = await ledger.take({ plan: 'member', kind: 'custom', month: '2027-01', customerId: 'cus_1' });
  assert.equal(next.ok, true);
  const record = await ledger.get('m:cus_1:2027-01');
  assert.equal(record.used, 1);
  assert.equal(downloadsLeft(record, '2027-01'), MEMBER_DOWNLOADS_PER_MONTH - 1);
  assert.equal(downloadsLeft(await ledger.get('m:cus_1:2026-12'), '2026-12'), 0);
});

test('a single purchase downloads once', async () => {
  const ledger = memoryLedger();
  const first = await ledger.take({ plan: 'single', kind: 'custom', month: '2026-12', orderIds: ['ord_1', 'checkout:chk_1'] });
  assert.equal(first.ok, true);
  const second = await ledger.take({ plan: 'single', kind: 'custom', month: '2026-12', orderIds: ['ord_1'] });
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'used');
  const byCheckout = await ledger.take({ plan: 'single', kind: 'custom', month: '2027-01', orderIds: ['checkout:chk_1'] });
  assert.equal(byCheckout.reason, 'used');
});

test('free cannot download and a signed grant expires', async () => {
  const free = decideDownload({ plan: 'free', kind: 'custom', month: '2026-12' });
  assert.equal(free.reason, 'free');
  const secret = 'test-secret';
  const token = await signGrant({ plan: 'member', sub: 'cus_1', exp: '2020-01-01T00:00:00Z' }, secret);
  assert.equal(await verifyGrant(token, secret, Date.parse('2026-01-01T00:00:00Z')), null);
  const live = await signGrant({ plan: 'member', sub: 'cus_1', exp: '2099-01-01T00:00:00Z' }, secret);
  const payload = await verifyGrant(live, secret, Date.parse('2026-01-01T00:00:00Z'));
  assert.equal(payload.sub, 'cus_1');
  assert.equal(await verifyGrant(live, 'other-secret'), null);
});

test('month keys are UTC calendar months', () => {
  assert.equal(monthKey('2026-12-31T23:30:00Z'), '2026-12');
  assert.equal(monthKey('2027-01-01T00:30:00Z'), '2027-01');
});

function tinyBase() {
  const script = Object.entries(base).map(([name, hex]) => `COLOUR name='${name}' rgba='${hex}'`).join('\n') + '\n';
  const svg = '<svg><path style="fill:#e59a4f"/><rect style="fill:none"/></svg>';
  return [
    { path: 'Scripts/Zebra3.txt', data: new TextEncoder().encode(script) },
    { path: 'Images/Animations/responses/001-Linear_LP_6dB.svg', data: new TextEncoder().encode(svg) },
  ];
}

test('the API keeps free visitors on the preview and unlocks a local download', async () => {
  const palette = buildPalette('dark purple');
  const ledger = memoryLedger();
  const loadBase = async () => tinyBase();
  const cfgLive = {
    server: 'sandbox',
    memberProductId: 'placeholder_sandbox_zebra_theme_member',
    singleProductId: 'placeholder_sandbox_zebra_theme_single',
    memberCheckoutUrl: '',
    singleCheckoutUrl: '',
    token: '',
    grantSecret: 'dev-secret',
    allowDev: false,
  };
  const blocked = await handle(new Request('http://127.0.0.1:8788/download', {
    method: 'POST',
    headers: { origin: 'http://127.0.0.1:4321', 'content-type': 'application/json' },
    body: JSON.stringify({ palette }),
  }), { cfg: cfgLive, ledger, loadBase });
  assert.equal(blocked.status, 402);
  assert.equal((await blocked.json()).error, 'free');

  const opened = await handle(new Request('http://127.0.0.1:8788/download', {
    method: 'POST',
    headers: { origin: 'http://127.0.0.1:4321', 'content-type': 'application/json' },
    body: JSON.stringify({ palette }),
  }), { cfg: { ...cfgLive, allowDev: true }, ledger, loadBase });
  assert.equal(opened.status, 200);
  assert.match(opened.headers.get('content-type'), /zip/);
  const bytes = new Uint8Array(await opened.arrayBuffer());
  assert.ok(bytes.length > 100);

  const remote = await handle(new Request('https://zebra-theme.example/download', {
    method: 'POST',
    headers: { origin: 'https://kyle-beck.com', 'content-type': 'application/json' },
    body: JSON.stringify({ palette }),
  }), { cfg: { ...cfgLive, allowDev: true }, ledger, loadBase });
  assert.equal(remote.status, 402);

  const config = await handle(new Request('http://127.0.0.1:8788/config', {
    headers: { origin: 'http://127.0.0.1:4321' },
  }), { cfg: cfgLive, ledger, loadBase });
  const body = await config.json();
  assert.equal(body.paymentsLive, false);
  assert.equal(body.downloadsPerMonth, 5);
  assert.equal(body.memberCheckoutUrl, '');
});

test('a client member flag does not unlock a download', async () => {
  const palette = buildPalette('dark purple');
  const res = await handle(new Request('https://zebra-theme.example/download', {
    method: 'POST',
    headers: { origin: 'https://kyle-beck.com', 'content-type': 'application/json' },
    body: JSON.stringify({ palette, isMember: true }),
  }), {
    cfg: { token: 'polar-token', memberProductIds: SITE_MEMBER_PRODUCT_IDS, singleProductId: SINGLE, grantSecret: 'dev-secret', allowDev: false },
    ledger: memoryLedger(),
    loadBase: async () => tinyBase(),
  });
  assert.equal(res.status, 402);
  assert.equal((await res.json()).error, 'free');
});

test('membership checkout is the members page, and a member token is checked with Polar', async () => {
  const secret = 'member-secret';
  const grantSecret = 'dev-secret';
  const cfgLive = {
    server: 'sandbox',
    memberProductIds: SITE_MEMBER_PRODUCT_IDS,
    singleProductId: 'placeholder_sandbox_zebra_theme_single',
    token: 'polar-token',
    grantSecret,
    memberTokenSecret: secret,
    allowDev: false,
  };
  let polarCalls = 0;
  const checkout = await handle(new Request('http://127.0.0.1:8788/checkout', {
    method: 'POST',
    headers: { origin: 'http://127.0.0.1:4321', 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'member' }),
  }), {
    cfg: cfgLive,
    ledger: memoryLedger(),
    loadBase: async () => [],
    fetchImpl: async () => { polarCalls += 1; return new Response('{}', { status: 200 }); },
  });
  assert.equal(polarCalls, 0);
  assert.equal((await checkout.json()).url, 'https://kyle-beck.com/members/');

  const token = await signMemberToken({ sub: 'cus_9', exp: '2099-01-01T00:00:00Z' }, secret);
  const yearly = SITE_MEMBER_PRODUCT_IDS[1];
  const ok = await handle(new Request('http://127.0.0.1:8788/session', {
    method: 'POST',
    headers: { origin: 'http://127.0.0.1:4321', 'content-type': 'application/json' },
    body: JSON.stringify({ memberToken: token, isMember: false }),
  }), {
    cfg: cfgLive,
    ledger: memoryLedger(),
    loadBase: async () => [],
    fetchImpl: async () => new Response(JSON.stringify({
      id: 'cus_9',
      active_subscriptions: [{ id: 'sub_y', product_id: yearly, status: 'active' }],
    }), { status: 200 }),
  });
  const body = await ok.json();
  assert.equal(body.isMember, true);
  assert.equal((await verifyGrant(body.grant, grantSecret)).sub, 'cus_9');

  const forged = await handle(new Request('http://127.0.0.1:8788/session', {
    method: 'POST',
    headers: { origin: 'http://127.0.0.1:4321', 'content-type': 'application/json' },
    body: JSON.stringify({ memberToken: token.slice(0, -4) + 'xxxx' }),
  }), {
    cfg: cfgLive,
    ledger: memoryLedger(),
    loadBase: async () => [],
    fetchImpl: async () => { throw new Error('polar should not be called'); },
  });
  assert.equal(forged.status, 401);
});

test('an expired grant renews while the purchase is still good', async () => {
  const secret = 'dev-secret';
  const cfgLive = {
    server: 'sandbox',
    memberProductId: MEMBER,
    singleProductId: SINGLE,
    token: 'polar-token',
    grantSecret: secret,
    allowDev: false,
  };
  const member = await signGrant({ plan: 'member', sub: 'cus_9', exp: '2020-01-01T00:00:00Z' }, secret);
  const active = await handle(new Request('http://127.0.0.1:8788/session', {
    method: 'POST',
    headers: { origin: 'http://127.0.0.1:4321', 'content-type': 'application/json' },
    body: JSON.stringify({ grant: member }),
  }), {
    cfg: cfgLive,
    ledger: memoryLedger(),
    loadBase: async () => [],
    fetchImpl: async () => new Response(JSON.stringify({
      id: 'cus_9',
      active_subscriptions: [{ id: 'sub_9', product_id: MEMBER, status: 'active' }],
    }), { status: 200 }),
  });
  assert.equal(active.status, 200);
  const renewed = await active.json();
  assert.equal(renewed.plan, 'member');
  assert.equal((await verifyGrant(renewed.grant, secret)).sub, 'cus_9');

  const ended = await handle(new Request('http://127.0.0.1:8788/session', {
    method: 'POST',
    headers: { origin: 'http://127.0.0.1:4321', 'content-type': 'application/json' },
    body: JSON.stringify({ grant: member }),
  }), {
    cfg: cfgLive,
    ledger: memoryLedger(),
    loadBase: async () => [],
    fetchImpl: async () => new Response(JSON.stringify({ id: 'cus_9', active_subscriptions: [] }), { status: 200 }),
  });
  assert.equal((await ended.json()).reason, 'membership_ended');

  const single = await signGrant({ plan: 'single', sub: 'cus_3', orderIds: ['ord_3'], exp: '2020-01-01T00:00:00Z' }, secret);
  const again = await handle(new Request('http://127.0.0.1:8788/session', {
    method: 'POST',
    headers: { origin: 'http://127.0.0.1:4321', 'content-type': 'application/json' },
    body: JSON.stringify({ grant: single }),
  }), { cfg: cfgLive, ledger: memoryLedger(), loadBase: async () => [] });
  const body = await again.json();
  assert.equal(body.plan, 'single');
  assert.deepEqual((await verifyGrant(body.grant, secret)).orderIds, ['ord_3']);
});
