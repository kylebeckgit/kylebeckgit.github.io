/**
 * Polar checkout helpers.
 * A product ID is not a checkout link. Only a real Polar checkout URL
 * (typically https://buy.polar.sh/polar_cl_... or https://buy.polar.sh/polar_c_...)
 * should open checkout. Empty values, TODOs, and bare product UUIDs are not links.
 */
import { isLiveUrl } from './links.js';

export const POLAR_EMBED_SCRIPT =
  'https://cdn.jsdelivr.net/npm/@polar-sh/checkout@latest/dist/embed.global.js';

export function isPolarCheckoutUrl(url) {
  if (!isLiveUrl(url)) return false;
  try {
    const host = new URL(url.trim()).hostname;
    return host === 'buy.polar.sh';
  } catch {
    return false;
  }
}
