/** Polar HTTP calls. Sandbox unless POLAR_SERVER=production. */

import { polarApiBase } from '../../../src/tools/zebra-theme/entitlement.js';

const VERSION = '2026-10';

export async function polarFetch(cfg, path, { token, method = 'GET', body, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(`${polarApiBase(cfg.server)}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      'polar-version': VERSION,
      accept: 'application/json',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  if (!response.ok) {
    const error = new Error(`polar ${response.status}`);
    error.status = response.status;
    error.body = json;
    throw error;
  }
  return json;
}

export function listItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.items)) return payload.items;
  if (Array.isArray(payload?.result?.items)) return payload.result.items;
  return [];
}
