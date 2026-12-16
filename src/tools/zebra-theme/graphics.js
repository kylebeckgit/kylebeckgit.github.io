/** Recolor baked-in SVG fills. Leaves fill:none alone. Layout is untouched. */

const HULLS = [
  ['0f1419', 'Hull 0'],
  ['11161c', 'Hull 1'],
  ['11161b', 'Hull 2'],
  ['10161b', 'Hull 3'],
  ['11171c', 'Hull 4'],
  ['13191e', 'Hull 5'],
  ['151b21', 'Hull 6'],
];

function pairsFor(path) {
  const p = path.replaceAll('\\', '/');
  if (p.includes('/responses/')) return [['e59a4f', 'Grp-Filters-100']];
  if (/\/Modulators\/MD-L/i.test(p)) return [['33ffd8', 'ModColour_LFO'], ['2d3638', 'Module Panel BG']];
  if (/\/Modulators\/MD-E/i.test(p)) return [['33c1ff', 'ModColour_Envelope'], ['2d3638', 'Module Panel BG']];
  if (/\/Modulators\/MD-Ma/i.test(p)) return [['c060a0', 'ModColour_ModMath'], ['2d3638', 'Module Panel BG']];
  if (p.includes('/Animations/')) {
    return [
      ['33ffd8', 'ModColour_LFO'],
      ['91cc39', 'ModColour_LFO'],
      ['33c1ff', 'ModColour_Envelope'],
      ['2eb0e8', 'ModColour_Envelope'],
      ['de680e', 'ModColour_MSEG'],
      ['d08a70', 'ModColour_ModMath'],
      ['c060a0', 'Grp-Manglers'],
    ];
  }
  if (p.includes('/Panes/')) return HULLS;
  return [];
}

export function recolorSvg(path, text, colors) {
  const map = new Map();
  for (const [from, name] of pairsFor(path)) {
    const value = colors[name];
    if (!value) continue;
    map.set(from.toLowerCase(), value.slice(0, 6).toLowerCase());
  }
  if (!map.size) return text;
  return text.replace(/#([0-9a-fA-F]{6})(?![0-9a-fA-F])/g, (match, hex) => {
    const next = map.get(hex.toLowerCase());
    return next ? `#${next}` : match;
  });
}
