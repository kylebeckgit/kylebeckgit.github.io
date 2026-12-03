// In-page destinations for the public Tonverk instruments list.
// Slugs come only from the instrument name already on /tonverk/.

export function instrumentAnchorId(name) {
  if (typeof name !== 'string') return '';
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function instrumentPagePath(name) {
  const id = instrumentAnchorId(name);
  return id ? `/tonverk/#${id}` : '';
}
