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

const PREV = '/packs/zebra3-themes-vol1/previews';

function theme(fields) {
  const live = isPolarCheckoutUrl(fields.polarCheckoutUrl);
  return {
    kind: 'theme',
    currency: 'USD',
    previewMp4: `${PREV}/${fields.slug}.mp4`,
    previewStill: `${PREV}/${fields.slug}.jpg`,
    checkoutLive: live,
    ...fields,
  };
}

export const themes = [
  theme({
    name: 'Tau Ceti Hull',
    slug: 'tau-ceti-hull',
    price: 0,
    buyLabel: 'Download free',
    polarCheckoutUrl: POLAR_CHECKOUT_TAU_CETI_HULL,
    polarCheckoutConstant: 'POLAR_CHECKOUT_TAU_CETI_HULL',
    description: 'A dark, quiet Zebra 3 skin in cool charcoal, with pale graph lines that stay easy to read. This is the free theme from Vol 1.',
  }),
  theme({
    name: 'Zebralettish',
    slug: 'zebralettish',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_ZEBRALETTISH,
    polarCheckoutConstant: 'POLAR_CHECKOUT_ZEBRALETTISH',
    description: 'A charcoal Zebra 3 skin with a faint stripe texture and lime-green highlights, in the spirit of Zebralette.',
  }),
  theme({
    name: 'Hollow Wing',
    slug: 'hollow-wing',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_HOLLOW_WING,
    polarCheckoutConstant: 'POLAR_CHECKOUT_HOLLOW_WING',
    description: 'A dark Zebra 3 skin with a bold graphic grain and pale traces, kept high-contrast so the controls stay clear.',
  }),
  theme({
    name: 'Moss',
    slug: 'moss',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_MOSS,
    polarCheckoutConstant: 'POLAR_CHECKOUT_MOSS',
    description: 'A deep forest-green Zebra 3 skin, calm and even, made for long sessions.',
  }),
  theme({
    name: 'Moss Brass',
    slug: 'moss-brass',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_MOSS_BRASS,
    polarCheckoutConstant: 'POLAR_CHECKOUT_MOSS_BRASS',
    description: 'The warmer Moss variant, with brass-coloured highlights on the same green base.',
  }),
  theme({
    name: 'Burgundy Teal',
    slug: 'burgundy-teal',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_BURGUNDY_TEAL,
    polarCheckoutConstant: 'POLAR_CHECKOUT_BURGUNDY_TEAL',
    description: 'A wine-red Zebra 3 skin with teal accents on the graphs and controls.',
  }),
  theme({
    name: 'Burgundy Ivory',
    slug: 'burgundy-ivory',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_BURGUNDY_IVORY,
    polarCheckoutConstant: 'POLAR_CHECKOUT_BURGUNDY_IVORY',
    description: 'The lighter Burgundy variant, with ivory highlights on the same wine-red base.',
  }),
  theme({
    name: 'Graphite',
    slug: 'graphite',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_GRAPHITE,
    polarCheckoutConstant: 'POLAR_CHECKOUT_GRAPHITE',
    description: 'A cool grey Zebra 3 skin, like a well-lit workbench, without extra colour getting in the way.',
  }),
  theme({
    name: 'Graphite Ember',
    slug: 'graphite-ember',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_GRAPHITE_EMBER,
    polarCheckoutConstant: 'POLAR_CHECKOUT_GRAPHITE_EMBER',
    description: 'Graphite with a little ember-orange in the highlights, for a warmer grey skin.',
  }),
  theme({
    name: 'Terracotta',
    slug: 'terracotta',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_TERRACOTTA,
    polarCheckoutConstant: 'POLAR_CHECKOUT_TERRACOTTA',
    description: 'A warm clay and rust Zebra 3 skin, like working under a studio lamp.',
  }),
  theme({
    name: 'Terracotta Sage',
    slug: 'terracotta-sage',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_TERRACOTTA_SAGE,
    polarCheckoutConstant: 'POLAR_CHECKOUT_TERRACOTTA_SAGE',
    description: 'Terracotta with sage-green highlights, a softer take on the same warm base.',
  }),
  theme({
    name: 'Midnight Plum',
    slug: 'midnight-plum',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_MIDNIGHT_PLUM,
    polarCheckoutConstant: 'POLAR_CHECKOUT_MIDNIGHT_PLUM',
    description: 'A dark purple Zebra 3 skin for late-night patching.',
  }),
  theme({
    name: 'Midnight Lilac',
    slug: 'midnight-lilac',
    price: 1,
    buyLabel: 'Get for $1',
    polarCheckoutUrl: POLAR_CHECKOUT_MIDNIGHT_LILAC,
    polarCheckoutConstant: 'POLAR_CHECKOUT_MIDNIGHT_LILAC',
    description: 'The lighter Midnight variant, with lilac highlights on the same plum base.',
  }),
];

export const hull = themes[0];

export const bundle = {
  kind: 'bundle',
  name: 'Zebra 3 Themes Vol 1 (all 13)',
  slug: 'zebra3-themes-vol1',
  price: 7,
  currency: 'USD',
  buyLabel: 'Get all 13 for $7',
  polarCheckoutUrl: POLAR_CHECKOUT_BUNDLE,
  polarCheckoutConstant: 'POLAR_CHECKOUT_BUNDLE',
  checkoutLive: isPolarCheckoutUrl(POLAR_CHECKOUT_BUNDLE),
  cover: '/packs/zebra3-themes-vol1/cover.jpg',
  coverSquare: '/packs/zebra3-themes-vol1/cover-square.jpg',
  description:
    'All thirteen Zebra 3 colour themes in one download: Tau Ceti Hull (also free on its own), Zebralettish, Hollow Wing, Moss and Moss Brass, Burgundy Teal and Burgundy Ivory, Graphite and Graphite Ember, Terracotta and Terracotta Sage, and Midnight Plum and Midnight Lilac. After you switch themes, close the Zebra window and open it again so the filter curves pick up the new colours.',
};

export const paidThemes = themes.filter((t) => t.price > 0);

export const checkoutLive = bundle.checkoutLive || themes.some((t) => t.checkoutLive);

export const reopenWindowNote =
  'After you switch themes, close the Zebra window and open it again. Until you do, a few graphics (the filter curves, mostly) can keep the old theme\'s colours.';
