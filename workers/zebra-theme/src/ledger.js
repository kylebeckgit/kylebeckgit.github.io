/** Download counts. Five member themes a calendar month, no rollover. */

import { decideDownload } from '../../../src/tools/zebra-theme/entitlement.js';

export function memoryLedger(initial = new Map()) {
  const map = initial;
  return {
    async take(input) {
      return takeFrom(map, input);
    },
    async get(key) {
      return map.has(key) ? structuredClone(map.get(key)) : null;
    },
  };
}

function takeFrom(map, input) {
  const month = input.month;
  const memberKey = input.customerId ? `m:${input.customerId}:${month}` : '';
  const record = memberKey && map.has(memberKey) ? map.get(memberKey) : null;
  const consumed = new Set();
  const orderIds = input.orderIds || (input.orderId ? [input.orderId] : []);
  for (const orderId of orderIds) {
    if (map.has(`o:${orderId}`)) consumed.add(orderId);
  }
  if (input.plan === 'single') {
    if (!orderIds.length) return { ok: false, reason: 'order' };
    if (orderIds.some((orderId) => consumed.has(orderId))) return { ok: false, reason: 'used' };
    const decision = decideDownload({ ...input, orderId: orderIds[0], record, consumedOrders: consumed });
    if (!decision.ok) return decision;
    for (const orderId of orderIds) map.set(`o:${orderId}`, { used: 1 });
    return { ...decision, orderId: orderIds[0] };
  }
  const decision = decideDownload({ ...input, record, consumedOrders: consumed });
  if (decision.ok && memberKey && decision.record) map.set(memberKey, decision.record);
  return decision;
}

export class DownloadLedger {
  constructor(ctx) {
    this.storage = ctx.storage;
  }

  async fetch(request) {
    const input = await request.json();
    if (input.op === 'get') {
      const value = await this.storage.get(input.key);
      return Response.json({ value: value ?? null });
    }
    const map = new Map();
    const keys = [];
    if (input.customerId) keys.push(`m:${input.customerId}:${input.month}`);
    for (const orderId of input.orderIds || []) keys.push(`o:${orderId}`);
    if (input.orderId) keys.push(`o:${input.orderId}`);
    for (const key of keys) {
      const value = await this.storage.get(key);
      if (value) map.set(key, value);
    }
    const decision = takeFrom(map, input);
    if (decision.ok) {
      for (const [key, value] of map) await this.storage.put(key, value);
    }
    return Response.json(decision);
  }
}

export function durableLedger(stub) {
  return {
    async take(input) {
      const response = await stub.fetch('https://ledger/take', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      return response.json();
    },
    async get(key) {
      const response = await stub.fetch('https://ledger/get', {
        method: 'POST',
        body: JSON.stringify({ op: 'get', key }),
      });
      return (await response.json()).value;
    },
  };
}
