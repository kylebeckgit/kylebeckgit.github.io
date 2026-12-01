/** Hash helpers for the Zebra 3 Themes Vol 1 theme switcher. */

export function themeHash(slug) {
  return `#theme-${slug}`;
}

/**
 * Read a theme slug from a location hash.
 * Accepts `#theme-zebralettish` and the older `#zebralettish` form.
 * Returns null when the hash is empty or not a known slug.
 */
export function slugFromHash(hash, slugs) {
  const raw = String(hash || '').replace(/^#/, '');
  if (!raw || !Array.isArray(slugs)) return null;
  const candidate = raw.startsWith('theme-') ? raw.slice('theme-'.length) : raw;
  return slugs.includes(candidate) ? candidate : null;
}
