/**
 * Daily rate limits in the UhmLedger Durable Object:
 * - Hive 2 .uhm LLM generator: 50/member, 60/IP per UTC day
 * - Lyria 4 source audio ($0.10/call): 3/member per UTC day, 30/member per UTC month, 15/IP per UTC day
 */

export const UHM_MEMBER_DAILY = 50;
export const UHM_IP_DAILY = 60;
export const LYRIA_MEMBER_DAILY = 3;
export const LYRIA_MEMBER_MONTHLY = 30;
export const LYRIA_IP_DAILY = 15;

export function memoryLedger(initial = new Map()) {
  const map = initial;
  return {
    async takeLlm(input) {
      return takeUhmLlmFrom(map, input);
    },
    async takeLyria(input) {
      return takeLyriaFrom(map, input);
    },
    async refundLyria(input) {
      return refundLyriaFrom(map, input);
    },
    async peekLyria(input) {
      return peekLyriaFrom(map, input);
    },
    async get(key) {
      return map.has(key) ? structuredClone(map.get(key)) : null;
    },
    async rememberLyriaJob(input) {
      return rememberLyriaJobFrom(map, input);
    },
    async refundLyriaJob(input) {
      return refundLyriaJobFrom(map, input);
    },
  };
}

function takeScopedFrom(map, prefix, defaultMemberLimit, defaultIpLimit, input) {
  const ip = String(input.ip || 'local').replace(/[^\w.:]/g, '').slice(0, 80) || 'local';
  const day = String(input.day || '').slice(0, 10);
  const customerId = String(input.customerId || '').replace(/[^\w-]/g, '').slice(0, 80);
  const memberLimit = Number(input.limit) > 0 ? Number(input.limit) : defaultMemberLimit;
  const ipLimit = Number(input.ipLimit) > 0 ? Number(input.ipLimit) : defaultIpLimit;

  const ipKey = `${prefix}:ip:${ip}:${day}`;
  const ipRow = map.get(ipKey) || { used: 0 };
  if (ipRow.used >= ipLimit) return { ok: false, used: ipRow.used, limit: ipLimit, reason: 'ip' };

  let used = ipRow.used + 1;
  let remaining = Math.max(0, ipLimit - used);
  if (customerId) {
    const memberKey = `${prefix}:m:${customerId}:${day}`;
    const row = map.get(memberKey) || { used: 0 };
    if (row.used >= memberLimit) return { ok: false, used: row.used, limit: memberLimit, reason: 'member' };
    used = row.used + 1;
    remaining = Math.max(0, Math.min(memberLimit - used, ipLimit - (ipRow.used + 1)));
    map.set(memberKey, { used });
  }
  map.set(ipKey, { used: ipRow.used + 1 });
  return { ok: true, used, remaining };
}

export function takeUhmLlmFrom(map, input) {
  return takeScopedFrom(map, 'uhm', UHM_MEMBER_DAILY, UHM_IP_DAILY, input);
}

function lyriaIds(input) {
  const ip = String(input.ip || 'local').replace(/[^\w.:]/g, '').slice(0, 80) || 'local';
  const day = String(input.day || '').slice(0, 10);
  const month = String(input.month || day.slice(0, 7)).slice(0, 7);
  const customerId = String(input.customerId || '').replace(/[^\w-]/g, '').slice(0, 80);
  const memberLimit = Number(input.limit) > 0 ? Number(input.limit) : LYRIA_MEMBER_DAILY;
  const monthLimit = Number(input.monthLimit) > 0 ? Number(input.monthLimit) : LYRIA_MEMBER_MONTHLY;
  const ipLimit = Number(input.ipLimit) > 0 ? Number(input.ipLimit) : LYRIA_IP_DAILY;
  return {
    ipKey: `lyria:ip:${ip}:${day}`,
    memberKey: customerId ? `lyria:m:${customerId}:${day}` : '',
    monthKey: customerId ? `lyria:mm:${customerId}:${month}` : '',
    memberLimit, monthLimit, ipLimit,
  };
}

function usedOf(map, key) {
  return key ? (map.get(key) || { used: 0 }).used : 0;
}

// Quota view: remaining is the smallest of the daily member, monthly member and daily IP allowances,
// so existing clients that read `remaining`/`limit` never see more than the member can still use.
export function peekLyriaFrom(map, input) {
  const k = lyriaIds(input);
  const ipUsed = usedOf(map, k.ipKey);
  const ipRemaining = Math.max(0, k.ipLimit - ipUsed);
  if (!k.memberKey) return { used: ipUsed, limit: k.ipLimit, remaining: ipRemaining };
  const dayUsed = usedOf(map, k.memberKey);
  const monthUsed = usedOf(map, k.monthKey);
  const daily = { used: dayUsed, limit: k.memberLimit, remaining: Math.max(0, k.memberLimit - dayUsed) };
  const monthly = { used: monthUsed, limit: k.monthLimit, remaining: Math.max(0, k.monthLimit - monthUsed) };
  const remaining = Math.max(0, Math.min(daily.remaining, monthly.remaining, ipRemaining));
  return { used: dayUsed, limit: k.memberLimit, remaining, daily, monthly };
}

// Takes one Lyria slot: checks IP day, member day (3) and member month (30) before counting anything.
export function takeLyriaFrom(map, input) {
  const k = lyriaIds(input);
  const ipUsed = usedOf(map, k.ipKey);
  if (ipUsed >= k.ipLimit) return { ok: false, reason: 'ip', ...peekLyriaFrom(map, input), used: ipUsed, limit: k.ipLimit };
  if (k.memberKey) {
    const dayUsed = usedOf(map, k.memberKey);
    const monthUsed = usedOf(map, k.monthKey);
    if (dayUsed >= k.memberLimit) return { ok: false, reason: 'member', ...peekLyriaFrom(map, input) };
    if (monthUsed >= k.monthLimit) return { ok: false, reason: 'member_month', ...peekLyriaFrom(map, input) };
    map.set(k.memberKey, { used: dayUsed + 1 });
    map.set(k.monthKey, { used: monthUsed + 1 });
  }
  map.set(k.ipKey, { used: ipUsed + 1 });
  return { ok: true, ...peekLyriaFrom(map, input) };
}

// refundLyria gives back one slot that was taken before Google accepted the job
// (network failure, upstream 4xx/5xx, or an immediate rejection), on the daily and monthly counters alike.
export function refundLyriaFrom(map, input) {
  const k = lyriaIds(input);
  for (const key of [k.ipKey, k.memberKey, k.monthKey]) {
    if (!key) continue;
    const row = map.get(key);
    if (row && row.used > 0) map.set(key, { used: row.used - 1 });
  }
  return { ok: true, ...peekLyriaFrom(map, input) };
}

// A charged Lyria job is remembered by interaction id so a later poll that cannot deliver the
// audio (oversized WAV) can give that one slot back exactly once, on the counters that were charged.
function jobKey(id) {
  return `lyria:job:${String(id || '').replace(/[^\w.-]/g, '').slice(0, 120)}`;
}

export function rememberLyriaJobFrom(map, input) {
  const id = String(input.interactionId || '');
  if (!id) return { ok: false };
  const key = jobKey(id);
  if (!map.has(key)) {
    const day = String(input.day || '').slice(0, 10);
    map.set(key, {
      ip: String(input.ip || 'local').replace(/[^\w.:]/g, '').slice(0, 80) || 'local',
      day,
      month: String(input.month || day.slice(0, 7)).slice(0, 7),
      customerId: String(input.customerId || '').replace(/[^\w-]/g, '').slice(0, 80),
      limit: input.limit,
      monthLimit: input.monthLimit,
      ipLimit: input.ipLimit,
      refunded: false,
    });
  }
  return { ok: true };
}

export function refundLyriaJobFrom(map, input) {
  const key = jobKey(input.interactionId);
  const job = map.get(key);
  if (!job) return { ok: false, refunded: false };
  if (job.refunded) return { ok: true, refunded: false, alreadyRefunded: true, ...peekLyriaFrom(map, job) };
  const back = refundLyriaFrom(map, job);
  map.set(key, { ...job, refunded: true });
  return { ok: true, refunded: true, ...back };
}

export class UhmLedger {
  constructor(ctx) {
    this.ctx = ctx;
    this.storage = ctx.storage;
    this.chain = Promise.resolve();
  }

  // Durable Object requests can interleave at await points, including await request.json().
  // Run every read-modify-write one at a time so takeLyria and job refunds cannot overlap.
  enqueue(fn) {
    if (this.ctx && typeof this.ctx.blockConcurrencyWhile === 'function') {
      return this.ctx.blockConcurrencyWhile(fn);
    }
    const run = this.chain.then(fn, fn);
    this.chain = run.then(() => {}, () => {});
    return run;
  }

  async fetch(request) {
    const input = await request.json();
    return this.enqueue(() => this.handleInput(input));
  }

  async handleInput(input) {
    if (input.op === 'get') {
      const value = await this.storage.get(input.key);
      return Response.json({ value: value ?? null });
    }
    if (input.op === 'lyria-job' || input.op === 'lyria-job-refund') {
      const jKey = jobKey(input.interactionId);
      const job = await this.storage.get(jKey);
      if (input.op === 'lyria-job') {
        const map = new Map();
        if (job) map.set(jKey, job);
        const saved = rememberLyriaJobFrom(map, input);
        if (!job && map.has(jKey)) await this.storage.put(jKey, map.get(jKey));
        return Response.json(saved);
      }
      if (!job) return Response.json({ ok: false, refunded: false });
      const map = new Map();
      map.set(jKey, job);
      const keys = [`lyria:ip:${job.ip}:${job.day}`];
      if (job.customerId) keys.push(`lyria:m:${job.customerId}:${job.day}`, `lyria:mm:${job.customerId}:${job.month}`);
      for (const key of keys) {
        const existing = await this.storage.get(key);
        if (existing) map.set(key, existing);
      }
      // Already refunded: report current counters and do not write the values read above,
      // which could overwrite a later takeLyria.
      if (job.refunded) {
        return Response.json({ ok: true, refunded: false, alreadyRefunded: true, ...peekLyriaFrom(map, job) });
      }
      const refunded = refundLyriaJobFrom(map, input);
      for (const key of [...keys, jKey]) {
        if (map.has(key)) await this.storage.put(key, map.get(key));
      }
      return Response.json(refunded);
    }
    const isLyria = input.op === 'lyria' || input.op === 'lyria-refund' || input.op === 'lyria-peek';
    const prefix = isLyria ? 'lyria' : 'uhm';
    const map = new Map();
    const ip = String(input.ip || 'local').replace(/[^\w.:]/g, '').slice(0, 80) || 'local';
    const day = String(input.day || '').slice(0, 10);
    const customerId = String(input.customerId || '').replace(/[^\w-]/g, '').slice(0, 80);
    const keys = [`${prefix}:ip:${ip}:${day}`];
    if (customerId) keys.push(`${prefix}:m:${customerId}:${day}`);
    if (isLyria && customerId) keys.push(`lyria:mm:${customerId}:${String(input.month || day.slice(0, 7)).slice(0, 7)}`);
    for (const key of keys) {
      const existing = await this.storage.get(key);
      if (existing) map.set(key, existing);
    }
    if (isLyria && (input.op === 'lyria-refund' || input.op === 'lyria-peek')) {
      if (input.op === 'lyria-peek') return Response.json(peekLyriaFrom(map, input));
      const refunded = refundLyriaFrom(map, input);
      for (const key of keys) {
        if (map.has(key)) await this.storage.put(key, map.get(key));
      }
      return Response.json(refunded);
    }
    const decision = isLyria ? takeLyriaFrom(map, input) : takeUhmLlmFrom(map, input);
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
    async takeLyria(input) {
      const response = await stub.fetch('https://uhm-ledger/lyria', {
        method: 'POST',
        body: JSON.stringify({ op: 'lyria', ...input }),
      });
      return response.json();
    },
    async refundLyria(input) {
      const response = await stub.fetch('https://uhm-ledger/lyria-refund', {
        method: 'POST',
        body: JSON.stringify({ op: 'lyria-refund', ...input }),
      });
      return response.json();
    },
    async peekLyria(input) {
      const response = await stub.fetch('https://uhm-ledger/lyria-peek', {
        method: 'POST',
        body: JSON.stringify({ op: 'lyria-peek', ...input }),
      });
      return response.json();
    },
    async rememberLyriaJob(input) {
      const response = await stub.fetch('https://uhm-ledger/lyria-job', {
        method: 'POST',
        body: JSON.stringify({ op: 'lyria-job', ...input }),
      });
      return response.json();
    },
    async refundLyriaJob(input) {
      const response = await stub.fetch('https://uhm-ledger/lyria-job-refund', {
        method: 'POST',
        body: JSON.stringify({ op: 'lyria-job-refund', ...input }),
      });
      return response.json();
    },
  };
}
