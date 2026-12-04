import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { bundle, themes, hull, paidThemes } from '../data/zebra3-themes-vol1.js';
import {
  eachPrice,
  packFaq,
  packJsonLd,
  packMetaDescription,
  packOgAlt,
  packTitle,
  usd,
} from './zebra3-themes-seo.js';

const PAGE_SRC = new URL('../pages/packs/zebra3-themes-vol1.astro', import.meta.url);
const BUILT = new URL('../../packs/zebra3-themes-vol1/index.html', import.meta.url);

function decode(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function stripTags(html) {
  return decode(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
}

test('pack title and description use the live pack prices and names', () => {
  assert.match(packTitle(), /^Zebra 3 Themes Vol 1: 13 themes for u-he Zebra 3$/);
  const desc = packMetaDescription();
  assert.match(desc, new RegExp(`${hull.name} is free`));
  assert.match(desc, new RegExp(`\\$${eachPrice} each`));
  assert.match(desc, new RegExp(`\\$${bundle.price} for all ${themes.length}`));
  assert.ok(desc.length <= 160, `description is ${desc.length} characters`);
  assert.doesNotMatch(`${packTitle()} ${desc} ${packOgAlt()}`, /colou?r theme/i);
});

test('only one price for paid themes, so "each" copy is true', () => {
  assert.equal(new Set(paidThemes.map((t) => t.price)).size, 1);
  assert.equal(eachPrice, paidThemes[0].price);
});

test('structured data prices match pack data and omit reviews', () => {
  const [product, crumbs, faq] = packJsonLd();
  const blob = JSON.stringify([product, crumbs, faq]);
  assert.doesNotMatch(blob, /aggregateRating|reviewRating|"review"/i);
  assert.doesNotMatch(blob, /colou?r theme/i);
  assert.equal(product['@type'], 'Product');
  assert.equal(product.offers['@type'], 'AggregateOffer');
  assert.equal(product.offers.highPrice, usd(bundle.price));
  assert.equal(product.offers.lowPrice, usd(Math.min(...themes.map((t) => t.price), bundle.price)));
  assert.equal(product.offers.offerCount, themes.length + 1);
  const bundleOffer = product.offers.offers.find((o) => o.name === bundle.name);
  assert.equal(bundleOffer.price, usd(bundle.price));
  const freeOffer = product.offers.offers.find((o) => o.name === hull.name);
  assert.equal(freeOffer.price, usd(0));
  assert.equal(product.offers.offers.filter((o) => o.price === usd(eachPrice)).length, paidThemes.length);
  assert.equal(crumbs['@type'], 'BreadcrumbList');
  assert.equal(faq['@type'], 'FAQPage');
  assert.equal(faq.mainEntity.length, packFaq.length);
});

test('the pack page renders the FAQ from the same array as the JSON-LD', () => {
  const page = readFileSync(PAGE_SRC, 'utf8');
  assert.match(page, /packFaq\.map/);
  assert.match(page, /jsonLd=\{packJsonLd\(\)\}/);
  assert.match(page, /description=\{packMetaDescription\(\)\}/);
  // No second, hand-typed copy of the FAQ in the page.
  for (const item of packFaq) assert.ok(!page.includes(item.question), `hard-coded: ${item.question}`);
});

test('built pack page: visible FAQ text equals FAQPage JSON-LD text, exactly', { skip: !existsSync(BUILT) && 'built page not present' }, () => {
  const html = readFileSync(BUILT, 'utf8');
  const faqBlock = html.match(/<section[^>]*id="faq"[\s\S]*?<\/section>/)[0];
  const visible = [...faqBlock.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g)].map((m) => ({
    question: stripTags(m[1]),
    answer: stripTags(m[2]),
  }));
  const nodes = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  const faq = nodes.find((n) => n['@type'] === 'FAQPage');
  assert.ok(faq, 'FAQPage JSON-LD missing from built page');
  const structured = faq.mainEntity.map((q) => ({ question: q.name, answer: q.acceptedAnswer.text }));
  assert.ok(visible.length > 0);
  assert.deepEqual(structured, visible);
  assert.deepEqual(structured, packFaq);
});

test('built pack page: title, description, canonical, og and twitter tags are in sync', { skip: !existsSync(BUILT) && 'built page not present' }, () => {
  const html = readFileSync(BUILT, 'utf8');
  const meta = (attr, name) => decode((html.match(new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`)) || [])[1] || '');
  const title = decode(html.match(/<title>([^<]*)<\/title>/)[1]);
  assert.equal(title, `${packTitle()} | Kyle Beck`);
  assert.equal(meta('name', 'description'), packMetaDescription());
  assert.equal(meta('property', 'og:description'), packMetaDescription());
  assert.equal(meta('name', 'twitter:description'), packMetaDescription());
  assert.equal(meta('property', 'og:title'), title);
  assert.equal(meta('name', 'twitter:title'), title);
  assert.match(html, /<link rel="canonical" href="https:\/\/kyle-beck\.com\/packs\/zebra3-themes-vol1\/">/);
  assert.match(meta('property', 'og:image'), /^https:\/\/kyle-beck\.com\//);
  assert.equal(meta('property', 'og:image:alt'), packOgAlt());
  assert.equal(meta('name', 'twitter:image:alt'), packOgAlt());
});

test('built pack page: images have descriptive alt text', { skip: !existsSync(BUILT) && 'built page not present' }, () => {
  const html = readFileSync(BUILT, 'utf8');
  const alts = [...html.matchAll(/<img\b[^>]*\balt="([^"]*)"/g)].map((m) => decode(m[1])).filter(Boolean);
  assert.ok(alts.length >= 3 * themes.length);
  for (const t of themes) {
    assert.ok(alts.includes(`${t.name} theme, full u-he Zebra 3 editor`), t.name);
  }
  assert.ok(alts.every((a) => !/colou?r theme/i.test(a)));
});
