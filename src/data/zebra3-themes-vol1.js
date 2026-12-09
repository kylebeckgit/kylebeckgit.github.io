/**
 * Zebra 3 Themes Vol 1 — pack data and Polar checkout URLs.
 *
 * Replace each empty POLAR_CHECKOUT_* constant with a live Polar checkout URL
 * from the kyle-beck org dashboard, typically:
 *   https://buy.polar.sh/polar_cl_...
 *   or https://buy.polar.sh/polar_c_...
 *
 * A Polar product ID is not a checkout URL. Leave a constant as '' (or any
 * non-URL / TODO) and the site will keep showing "Coming soon".
 *
 * Do not put paid zip files in this repository. Polar hosts and delivers them.
 */
import { isPolarCheckoutUrl } from '../lib/polar.js';
import swatchMap from './zebra3-themes-vol1-swatches.js';

export const POLAR_CHECKOUT_TAU_CETI_HULL = 'https://buy.polar.sh/polar_cl_8K2atf7zpNmyCkAetoTB1aYWd1yi65xbXpcks1j8zHK';
export const POLAR_CHECKOUT_ZEBRALETTISH = 'https://buy.polar.sh/polar_cl_o2KzZYv2VKMiPVCWD3wwlmwCfnjMYmKwXJXcD04r5PA';
export const POLAR_CHECKOUT_HOLLOW_WING = 'https://buy.polar.sh/polar_cl_J9SZUWni5mKxHGwgY2lSzvjtvn1xXd96WkUQ83I8wAn';
export const POLAR_CHECKOUT_MOSS = 'https://buy.polar.sh/polar_cl_KfVa85saI7bcNVNrrmWv4zTRI0CTnKDIIMy164TyCxl';
export const POLAR_CHECKOUT_MOSS_BRASS = 'https://buy.polar.sh/polar_cl_3AwzZUX1tbzURl6uhiQXVM9Bg4e8q5jaie8yd4A8SS3';
export const POLAR_CHECKOUT_BURGUNDY_TEAL = 'https://buy.polar.sh/polar_cl_EfpzPV8RpZWRXrVlBKHA6rO9M3yuFameXxQwr0KoEjr';
export const POLAR_CHECKOUT_BURGUNDY_IVORY = 'https://buy.polar.sh/polar_cl_UbJOIfBcpjHdExoj7gyiREE6StJK5nP7t7aAO1tjdnH';
export const POLAR_CHECKOUT_GRAPHITE = 'https://buy.polar.sh/polar_cl_LrdVBdvmrXcIVNgW22h22uE0Wq6CoA5gcQhb03Q5bKq';
export const POLAR_CHECKOUT_GRAPHITE_EMBER = 'https://buy.polar.sh/polar_cl_K5HiUgVBqXiX47gXMB1wB1OXcgVaeXty3XqO21YQoL4';
export const POLAR_CHECKOUT_TERRACOTTA = 'https://buy.polar.sh/polar_cl_nYzzZ68I7pYPno5lKQdp7marEF3zvKTs2dsH50xqwMe';
export const POLAR_CHECKOUT_TERRACOTTA_SAGE = 'https://buy.polar.sh/polar_cl_rubt2lvWg6OyNI82W3ZhYTCHz5W5ij6B1oPn41abT09';
export const POLAR_CHECKOUT_MIDNIGHT_PLUM = 'https://buy.polar.sh/polar_cl_5nlvpCZqQH1RBh9M9xtiZOThDM3Kw4cOGPs1H1Isc7O';
export const POLAR_CHECKOUT_MIDNIGHT_LILAC = 'https://buy.polar.sh/polar_cl_pgRDUyaRbsMagY02oYie0IpfUtmyAMm1NsKde4V8819';
export const POLAR_CHECKOUT_BUNDLE = 'https://buy.polar.sh/polar_cl_VYc6jTzTxjShxXbiistYUODGuhpASLR4Ia76T0qAkVj';
export const POLAR_CHECKOUT_AI_GUIDE = 'https://buy.polar.sh/polar_cl_HTLagLd5DEuP64fxvTC9TngDmshdv9qYK43W10ONXfg';
export const POLAR_CHECKOUT_EVERYTHING = 'https://buy.polar.sh/polar_cl_RdlzSTLw4Gbae53CeedTwRZveJPc3okwoMxsr3RHWe3';

const PREV = '/packs/zebra3-themes-vol1/previews';
const GAL = '/packs/zebra3-themes-vol1/gallery';

function theme(fields) {
  const live = isPolarCheckoutUrl(fields.polarCheckoutUrl);
  return {
    kind: 'theme',
    currency: 'USD',
    previewMp4: `${PREV}/${fields.slug}.mp4`,
    previewStill: `${PREV}/${fields.slug}.jpg`,
    // Stills captured from the Zebra 3 editor at 200% (2600x1820). Base paths: add .avif, .webp or .jpg.
    frame: `${GAL}/${fields.slug}-1600`,
    still: `${GAL}/${fields.slug}-800`,
    full: `${GAL}/${fields.slug}-full.webp`,
    oscThumb: `${GAL}/${fields.slug}-osc-thumb`,
    oscFull: `${GAL}/${fields.slug}-osc-full.webp`,
    filterThumb: `${GAL}/${fields.slug}-filter-thumb`,
    filterFull: `${GAL}/${fields.slug}-filter-full.webp`,
    swatches: swatchMap[fields.slug] || [],
    checkoutLive: live,
    ...fields,
  };
}

export const themes = [
  theme({
    name: 'Tau Ceti',
    slug: 'tau-ceti-hull',
    price: 0,
    buyLabel: 'Download free',
    polarCheckoutUrl: POLAR_CHECKOUT_TAU_CETI_HULL,
    polarCheckoutConstant: 'POLAR_CHECKOUT_TAU_CETI_HULL',
    description: 'One of my personal favorites. Cool charcoal with pale graph lines that are easy to read. This one is free.',
  }),
  theme({
    name: 'Zebralettish',
    slug: 'zebralettish',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_ZEBRALETTISH,
    polarCheckoutConstant: 'POLAR_CHECKOUT_ZEBRALETTISH',
    description: 'Charcoal with a faint stripe texture and lime green highlights. A nod to Zebralette.',
  }),
  theme({
    name: 'Hollow Wing',
    slug: 'hollow-wing',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_HOLLOW_WING,
    polarCheckoutConstant: 'POLAR_CHECKOUT_HOLLOW_WING',
    description: 'Dark, with a bold grain texture and pale traces.',
  }),
  theme({
    name: 'Moss',
    slug: 'moss',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_MOSS,
    polarCheckoutConstant: 'POLAR_CHECKOUT_MOSS',
    description: 'Deep forest green all the way through.',
  }),
  theme({
    name: 'Moss Brass',
    slug: 'moss-brass',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_MOSS_BRASS,
    polarCheckoutConstant: 'POLAR_CHECKOUT_MOSS_BRASS',
    description: 'Moss with brass highlights.',
  }),
  theme({
    name: 'Burgundy Teal',
    slug: 'burgundy-teal',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_BURGUNDY_TEAL,
    polarCheckoutConstant: 'POLAR_CHECKOUT_BURGUNDY_TEAL',
    description: 'Wine red, with teal on the graphs and controls.',
  }),
  theme({
    name: 'Burgundy Ivory',
    slug: 'burgundy-ivory',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_BURGUNDY_IVORY,
    polarCheckoutConstant: 'POLAR_CHECKOUT_BURGUNDY_IVORY',
    description: 'Burgundy with ivory highlights.',
  }),
  theme({
    name: 'Graphite',
    slug: 'graphite',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_GRAPHITE,
    polarCheckoutConstant: 'POLAR_CHECKOUT_GRAPHITE',
    description: 'Cool grey, with very little extra color.',
  }),
  theme({
    name: 'Graphite Ember',
    slug: 'graphite-ember',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_GRAPHITE_EMBER,
    polarCheckoutConstant: 'POLAR_CHECKOUT_GRAPHITE_EMBER',
    description: 'Graphite with ember orange highlights.',
  }),
  theme({
    name: 'Terracotta',
    slug: 'terracotta',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_TERRACOTTA,
    polarCheckoutConstant: 'POLAR_CHECKOUT_TERRACOTTA',
    description: 'Warm clay and rust.',
  }),
  theme({
    name: 'Terracotta Sage',
    slug: 'terracotta-sage',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_TERRACOTTA_SAGE,
    polarCheckoutConstant: 'POLAR_CHECKOUT_TERRACOTTA_SAGE',
    description: 'Terracotta with sage green highlights.',
  }),
  theme({
    name: 'Midnight Plum',
    slug: 'midnight-plum',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_MIDNIGHT_PLUM,
    polarCheckoutConstant: 'POLAR_CHECKOUT_MIDNIGHT_PLUM',
    description: 'Dark purple.',
  }),
  theme({
    name: 'Midnight Lilac',
    slug: 'midnight-lilac',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_MIDNIGHT_LILAC,
    polarCheckoutConstant: 'POLAR_CHECKOUT_MIDNIGHT_LILAC',
    description: 'Midnight Plum with lilac highlights.',
  }),
];

export const hull = themes[0];

// Base colour and its variant, shown next to each other.
export const groups = [
  ['tau-ceti-hull'], ['zebralettish'], ['hollow-wing'],
  ['moss', 'moss-brass'], ['burgundy-teal', 'burgundy-ivory'], ['graphite', 'graphite-ember'],
  ['terracotta', 'terracotta-sage'], ['midnight-plum', 'midnight-lilac'],
].map((g) => g.map((slug) => themes.find((t) => t.slug === slug)));

export const bundle = {
  kind: 'bundle',
  name: 'Zebra 3 Themes Vol 1 (all 13)',
  slug: 'zebra3-themes-vol1',
  price: 10,
  currency: 'USD',
  buyLabel: 'Get all 13 for $10',
  polarCheckoutUrl: POLAR_CHECKOUT_BUNDLE,
  polarCheckoutConstant: 'POLAR_CHECKOUT_BUNDLE',
  checkoutLive: isPolarCheckoutUrl(POLAR_CHECKOUT_BUNDLE),
  cover: '/packs/zebra3-themes-vol1/cover.jpg',
  coverSquare: '/packs/zebra3-themes-vol1/cover-square.jpg',
  description:
    'One download with all 13 themes: Tau Ceti, Zebralettish, Hollow Wing, Moss, Moss Brass, Burgundy Teal, Burgundy Ivory, Graphite, Graphite Ember, Terracotta, Terracotta Sage, Midnight Plum and Midnight Lilac. Tau Ceti is also free on its own.',
};

export const guide = {
  kind: 'guide',
  name: 'Make Your Own Zebra 3 Theme with AI',
  slug: 'zebra3-ai-theme-guide',
  price: 9,
  currency: 'USD',
  buyLabel: 'Get the AI guide for $9',
  polarCheckoutUrl: POLAR_CHECKOUT_AI_GUIDE,
  polarCheckoutConstant: 'POLAR_CHECKOUT_AI_GUIDE',
  checkoutLive: isPolarCheckoutUrl(POLAR_CHECKOUT_AI_GUIDE),
  description: 'A $9 guide to making your own Zebra 3 theme with AI.',
};

export const everythingPack = {
  kind: 'bundle',
  name: 'Zebra 3 Themes Vol 1 + AI Theme Guide',
  slug: 'zebra3-themes-vol1-ai-guide',
  price: 15,
  currency: 'USD',
  buyLabel: 'Get all 13 and the AI guide for $15',
  polarCheckoutUrl: POLAR_CHECKOUT_EVERYTHING,
  polarCheckoutConstant: 'POLAR_CHECKOUT_EVERYTHING',
  checkoutLive: isPolarCheckoutUrl(POLAR_CHECKOUT_EVERYTHING),
  description: 'All 13 themes plus the AI theme guide, $15.',
};

export const paidThemes = themes.filter((t) => t.price > 0);

export const checkoutLive =
  bundle.checkoutLive || guide.checkoutLive || everythingPack.checkoutLive || themes.some((t) => t.checkoutLive);

export const reopenWindowNote =
  'After you switch themes, close the Zebra window and open it again. Until you do, some graphics, mostly the filter curves, keep the old theme\'s colors.';
