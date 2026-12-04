/**
 * Technical SEO helpers for Zebra 3 Themes Vol 1.
 *
 * Every price and name is read from the pack data file, so structured data
 * stays in sync when prices change. The FAQ below is the single source for
 * both the visible FAQ on the pack page and the FAQPage JSON-LD, so the two
 * cannot drift apart. No ratings or reviews are invented.
 */
import { bundle, themes, hull, paidThemes } from '../data/zebra3-themes-vol1.js';

export const SITE = 'https://kyle-beck.com';
export const PACK_PATH = '/packs/zebra3-themes-vol1/';
export const PACK_URL = `${SITE}${PACK_PATH}`;

export function usd(amount) {
  return Number(amount).toFixed(2);
}

// Price of a single paid theme. The copy says "$1 each", so every paid theme
// must share one price; fail the build loudly if that stops being true.
const prices = new Set(paidThemes.map((t) => t.price));
if (prices.size !== 1) {
  throw new Error(`Paid themes have different prices (${[...prices].join(', ')}); the "each" wording needs a single price.`);
}
export const eachPrice = paidThemes[0].price;

export function packTitle() {
  return `Zebra 3 Themes Vol 1: ${themes.length} themes for u-he Zebra 3`;
}

// Same sentence shape as the live description, plus "(skins)" for people who
// search for Zebra skins. Prices come from the data file.
export function packMetaDescription() {
  return (
    `${themes.length} themes (skins) for u-he Zebra 3 by Kyle Beck. ${hull.name} is free. ` +
    `The others are $${eachPrice} each, or $${bundle.price} for all ${themes.length}.`
  );
}

export function packOgAlt() {
  return `One u-he Zebra 3 editor split into ${themes.length} diagonal bands, one per Vol 1 theme`;
}

function offerFor(item) {
  const offer = {
    '@type': 'Offer',
    name: item.name,
    price: usd(item.price),
    priceCurrency: item.currency || 'USD',
    availability: 'https://schema.org/InStock',
    itemCondition: 'https://schema.org/NewCondition',
  };
  if (item.polarCheckoutUrl) offer.url = item.polarCheckoutUrl;
  return offer;
}

// Visible FAQ on the pack page. The page renders this array, and the JSON-LD
// below is built from it. Keep the text plain (no markup).
export const packFaq = [
  {
    question: 'Do I have to buy the whole pack?',
    answer: `No. ${hull.name} is free and the others are $${eachPrice} each. The $${bundle.price} bundle gets you all ${themes.length}.`,
  },
  {
    question: 'Why close the Zebra window after I switch themes?',
    answer:
      "Changing the theme in the menu doesn't redraw everything. Until you close the Zebra window and open it again, some graphics, mostly the filter curves, keep the old theme's colors.",
  },
  {
    question: 'Can I use these in paid work?',
    answer:
      "Yes. Use them on your own computers for any work, paid or not. Please don't sell, share or re-upload the theme files.",
  },
  {
    question: 'Are these official u-he themes?',
    answer:
      "No. I made them, and u-he doesn't make or endorse them. Zebra, Zebra 3, Zebralette and u-he are trademarks of u-he (Heckmann Audio GmbH). The themes only change how Zebra 3 looks. The synth isn't included.",
  },
];

export function packJsonLd() {
  const offers = [offerFor(bundle), ...themes.map(offerFor)];
  const amounts = offers.map((o) => Number(o.price));
  const product = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${PACK_URL}#product`,
    name: 'Zebra 3 Themes Vol 1',
    description: packMetaDescription(),
    image: new URL(bundle.cover, SITE).href,
    sku: bundle.slug,
    brand: { '@type': 'Brand', name: 'Kyle Beck' },
    url: PACK_URL,
    category: 'Zebra 3 themes',
    isAccessoryOrSparePartFor: {
      '@type': 'SoftwareApplication',
      name: 'u-he Zebra 3',
      url: 'https://u-he.com/products/plug-ins/zebra3/',
    },
    offers: {
      '@type': 'AggregateOffer',
      priceCurrency: bundle.currency || 'USD',
      lowPrice: usd(Math.min(...amounts)),
      highPrice: usd(Math.max(...amounts)),
      offerCount: offers.length,
      offers,
    },
  };

  const breadcrumbs = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'Packs', item: `${SITE}/packs/` },
      { '@type': 'ListItem', position: 3, name: 'Zebra 3 Themes Vol 1', item: PACK_URL },
    ],
  };

  const faq = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: packFaq.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: { '@type': 'Answer', text: item.answer },
    })),
  };

  return [product, breadcrumbs, faq];
}

export function packsIndexJsonLd(packs) {
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: 'Packs',
    url: `${SITE}/packs/`,
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: packs.map((p, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: p.title,
        url: `${SITE}/packs/${p.slug}/`,
      })),
    },
  };
}
