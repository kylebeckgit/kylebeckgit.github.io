/** Download counts. Five member themes a calendar month, no rollover. */

import { decideDownload } from '../../../src/tools/zebra-theme/entitlement.js';

export function memoryLedger(initial = new Map()) {
  const map = initial;
  return {
    async take(input) {
      return takeFrom(map, input);
    },
    async takeLlm(input) {
      return takeLlmFrom(map, input);
    },
    async get(key) {
      return map.has(key) ? structuredClone(map.get(key)) : null;
    },
  };
}

export function takeLlmFrom(map, input) {
  const ip = String(input.ip || 'local').replace(/[^\w.:]/g, '').slice(0, 80) || 'local';
  const day = String(input.day || '').slice(0, 10);
  const customerId = String(input.customerId || '').replace(/[^\w-]/g, '').slice(0, 80);
  const memberLimit = Number(input.limit) > 0 ? Number(input.limit) : 50;
  const ipLimit = Number(input.ipLimit) > 0
    ? Number(input.ipLimit)
    : (customerId ? 10 : memberLimit);
  const ipKey = `llm:ip:${ip}:${day}`;
  const ipRow = map.get(ipKey) || { used: 0 };
  if (ipRow.used >= ipLimit) return { ok: false, used: ipRow.used, reason: 'ip' };
  let used = ipRow.used + 1;
  if (customerId) {
    const memberKey = `llm:m:${customerId}:${day}`;
    const row = map.get(memberKey) || { used: 0 };
    if (row.used >= memberLimit) return { ok: false, used: row.used, reason: 'member' };
    used = row.used + 1;
    map.set(memberKey, { used });
  }
  map.set(ipKey, { used: ipRow.used + 1 });
  return { ok: true, used };
}

function takeFrom(map, input) {
  const month = input.month;
  const memberKey = input.customerId ? `m:${input.customerId}:${month}` : '';
  const record = memberKey && map.has(memberKey) ? map.get(memberKey) : null;
  const decision = decideDownload({ ...input, record });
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
    if (input.op === 'llm') {
      const map = new Map();
      const ip = String(input.ip || 'local').replace(/[^\w.:]/g, '').slice(0, 80) || 'local';
      const day = String(input.day || '').slice(0, 10);
      const customerId = String(input.customerId || '').replace(/[^\w-]/g, '').slice(0, 80);
      const keys = [`llm:ip:${ip}:${day}`];
      if (customerId) keys.push(`llm:m:${customerId}:${day}`);
      for (const key of keys) {
        const existing = await this.storage.get(key);
        if (existing) map.set(key, existing);
      }
      const decision = takeLlmFrom(map, input);
      if (decision.ok) {
        for (const key of keys) if (map.has(key)) await this.storage.put(key, map.get(key));
      }
      return Response.json(decision);
    }
    const map = new Map();
    const keys = [];
    if (input.customerId) keys.push(`m:${input.customerId}:${input.month}`);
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
    async takeLlm(input) {
      const response = await stub.fetch('https://ledger/llm', {
        method: 'POST',
        body: JSON.stringify({ op: 'llm', ...input }),
      });
      return response.json();
    },
  };
}
