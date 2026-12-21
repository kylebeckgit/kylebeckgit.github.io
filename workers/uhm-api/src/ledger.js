/** Daily rate limits for the Hive 2 .uhm LLM generator (50/member, 60/IP per UTC day). */

export const UHM_MEMBER_DAILY = 50;
export const UHM_IP_DAILY = 60;

export function memoryLedger(initial = new Map()) {
  const map = initial;
  return {
    async takeLlm(input) {
      return takeUhmLlmFrom(map, input);
    },
    async get(key) {
      return map.has(key) ? structuredClone(map.get(key)) : null;
    },
  };
}

export function takeUhmLlmFrom(map, input) {
  const ip = String(input.ip || 'local').replace(/[^\w.:]/g, '').slice(0, 80) || 'local';
  const day = String(input.day || '').slice(0, 10);
  const customerId = String(input.customerId || '').replace(/[^\w-]/g, '').slice(0, 80);
  const memberLimit = Number(input.limit) > 0 ? Number(input.limit) : UHM_MEMBER_DAILY;
  const ipLimit = Number(input.ipLimit) > 0 ? Number(input.ipLimit) : UHM_IP_DAILY;

  const ipKey = `uhm:ip:${ip}:${day}`;
  const ipRow = map.get(ipKey) || { used: 0 };
  if (ipRow.used >= ipLimit) return { ok: false, used: ipRow.used, limit: ipLimit, reason: 'ip' };

  let used = ipRow.used + 1;
  let remaining = Math.max(0, ipLimit - used);
  if (customerId) {
    const memberKey = `uhm:m:${customerId}:${day}`;
    const row = map.get(memberKey) || { used: 0 };
    if (row.used >= memberLimit) return { ok: false, used: row.used, limit: memberLimit, reason: 'member' };
    used = row.used + 1;
    remaining = Math.max(0, memberLimit - used);
    map.set(memberKey, { used });
  }
  map.set(ipKey, { used: ipRow.used + 1 });
  return { ok: true, used, remaining };
}

export class UhmLedger {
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
    const ip = String(input.ip || 'local').replace(/[^\w.:]/g, '').slice(0, 80) || 'local';
    const day = String(input.day || '').slice(0, 10);
    const customerId = String(input.customerId || '').replace(/[^\w-]/g, '').slice(0, 80);
    const keys = [`uhm:ip:${ip}:${day}`];
    if (customerId) keys.push(`uhm:m:${customerId}:${day}`);
    for (const key of keys) {
      const existing = await this.storage.get(key);
      if (existing) map.set(key, existing);
    }
    const decision = takeUhmLlmFrom(map, input);
    if (decision.ok) {
      for (const key of keys) {
        if (map.has(key)) await this.storage.put(key, map.get(key));
      }
    }
    return Response.json(decision);
  }
}

export function durableLedger(stub) {
  return {
    async get(key) {
      const response = await stub.fetch('https://uhm-ledger/get', {
        method: 'POST',
        body: JSON.stringify({ op: 'get', key }),
      });
      return (await response.json()).value;
    },
    async takeLlm(input) {
      const response = await stub.fetch('https://uhm-ledger/llm', {
        method: 'POST',
        body: JSON.stringify({ op: 'llm', ...input }),
      });
      return response.json();
    },
  };
}
