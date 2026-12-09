import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import { isPolarCheckoutUrl } from '../lib/polar.js';
import {
  POLAR_CHECKOUT_TAU_CETI_HULL,
  POLAR_CHECKOUT_ZEBRALETTISH,
  POLAR_CHECKOUT_HOLLOW_WING,
  POLAR_CHECKOUT_MOSS,
  POLAR_CHECKOUT_MOSS_BRASS,
  POLAR_CHECKOUT_BURGUNDY_TEAL,
  POLAR_CHECKOUT_BURGUNDY_IVORY,
  POLAR_CHECKOUT_GRAPHITE,
  POLAR_CHECKOUT_GRAPHITE_EMBER,
  POLAR_CHECKOUT_TERRACOTTA,
  POLAR_CHECKOUT_TERRACOTTA_SAGE,
  POLAR_CHECKOUT_MIDNIGHT_PLUM,
  POLAR_CHECKOUT_MIDNIGHT_LILAC,
  POLAR_CHECKOUT_BUNDLE,
  POLAR_CHECKOUT_AI_GUIDE,
  POLAR_CHECKOUT_EVERYTHING,
  themes,
  bundle,
  guide,
  everythingPack,
  hull,
  checkoutLive,
  reopenWindowNote,
} from './zebra3-themes-vol1.js';
import { themeHash, slugFromHash } from '../lib/zebra3-theme-hash.js';

const CONSTANTS = {
  POLAR_CHECKOUT_TAU_CETI_HULL,
  POLAR_CHECKOUT_ZEBRALETTISH,
  POLAR_CHECKOUT_HOLLOW_WING,
  POLAR_CHECKOUT_MOSS,
  POLAR_CHECKOUT_MOSS_BRASS,
  POLAR_CHECKOUT_BURGUNDY_TEAL,
  POLAR_CHECKOUT_BURGUNDY_IVORY,
  POLAR_CHECKOUT_GRAPHITE,
  POLAR_CHECKOUT_GRAPHITE_EMBER,
  POLAR_CHECKOUT_TERRACOTTA,
  POLAR_CHECKOUT_TERRACOTTA_SAGE,
  POLAR_CHECKOUT_MIDNIGHT_PLUM,
  POLAR_CHECKOUT_MIDNIGHT_LILAC,
  POLAR_CHECKOUT_BUNDLE,
  POLAR_CHECKOUT_AI_GUIDE,
  POLAR_CHECKOUT_EVERYTHING,
};

test('Vol 1 has 13 themes, Hull free, the rest $1, a $10 bundle, a $9 AI guide and a $15 pack', () => {
  assert.equal(themes.length, 13);
  assert.equal(hull.name, 'Tau Ceti');
  assert.equal(hull.price, 0);
  assert.equal(themes.filter((t) => t.price === 1).length, 12);
  assert.equal(bundle.name, 'Zebra 3 Themes Vol 1 (all 13)');
  assert.equal(bundle.price, 10);
  assert.equal(guide.name, 'Make Your Own Zebra 3 Theme with AI');
  assert.equal(guide.price, 9);
  assert.equal(everythingPack.name, 'Zebra 3 Themes Vol 1 + AI Theme Guide');
  assert.equal(everythingPack.price, 15);
  assert.match(reopenWindowNote, /close the Zebra window/i);
});

test('each theme, the bundle, the AI guide and the $15 pack has a live Polar checkout URL on its named constant', () => {
  for (const item of [...themes, bundle, guide, everythingPack]) {
    assert.equal(item.polarCheckoutUrl, CONSTANTS[item.polarCheckoutConstant]);
    assert.equal(isPolarCheckoutUrl(item.polarCheckoutUrl), true, item.name);
    assert.match(item.polarCheckoutUrl, /^https:\/\/buy\.polar\.sh\/polar_cl_/);
    assert.equal(item.checkoutLive, true);
  }
  assert.equal(checkoutLive, true);
  assert.equal(Object.keys(CONSTANTS).length, 16);
});

test('preview assets exist in public/ and no theme zips are in the repo', () => {
  for (const t of themes) {
    assert.ok(existsSync(new URL(`../../public${t.previewMp4}`, import.meta.url)), t.previewMp4);
    assert.ok(existsSync(new URL(`../../public${t.previewStill}`, import.meta.url)), t.previewStill);
  }
  assert.ok(existsSync(new URL('../../public/packs/zebra3-themes-vol1/cover.jpg', import.meta.url)));
  assert.ok(existsSync(new URL('../../public/packs/zebra3-themes-vol1/cover-square.jpg', import.meta.url)));
  const source = readFileSync(new URL('./zebra3-themes-vol1.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /KyleBeck-Zebra3-Themes-Vol1\.zip|Zebra3-Theme-/);
  assert.equal(existsSync(new URL('../../public/packs/zebra3-themes-vol1/KyleBeck-Zebra3-Themes-Vol1.zip', import.meta.url)), false);
});

test('theme switcher hashes use the theme- prefix and accept the older slug form', () => {
  const slugs = themes.map((t) => t.slug);
  assert.equal(themes[0].slug, 'tau-ceti-hull');
  assert.equal(themeHash('zebralettish'), '#theme-zebralettish');
  assert.equal(themeHash('tau-ceti-hull'), '#theme-tau-ceti-hull');
  assert.equal(slugFromHash('#theme-zebralettish', slugs), 'zebralettish');
  assert.equal(slugFromHash('#zebralettish', slugs), 'zebralettish');
  assert.equal(slugFromHash('#theme-tau-ceti-hull', slugs), 'tau-ceti-hull');
  assert.equal(slugFromHash('', slugs), null);
  assert.equal(slugFromHash('#themes', slugs), null);
  assert.equal(slugFromHash('#theme-not-a-theme', slugs), null);
});

test('the pack page has a theme switcher, a no-JS list, and unchanged Polar links', () => {
  const page = readFileSync(new URL('../pages/packs/zebra3-themes-vol1.astro', import.meta.url), 'utf8');
  assert.match(page, /id="theme-switcher"/);
  assert.match(page, /id="theme-list"/);
  assert.match(page, /id="theme-switcher"[^>]*hidden/);
  assert.match(page, /role="tablist"/);
  assert.match(page, /id="ts-prev"/);
  assert.match(page, /id="ts-next"/);
  // Full editor is the large view; the cropped clip is a secondary close-up.
  assert.match(page, /class="shot ts-main"/);
  assert.match(page, /data-view="clip"/);
  assert.match(page, /preload="none"/);
  // Stacked hero: one column, image above the text. minmax(0, 1fr) keeps a
  // wider hero image from forcing the grid track to overflow the wrap.
  assert.match(page, /#hero \{ grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(page, /#hero picture \{[^}]*justify-self: center/);
  assert.doesNotMatch(page, /minmax\(0, 1\.8fr\) minmax\(20rem, 1fr\)/);
  const hero = page.slice(page.indexOf('id="hero"'), page.indexOf('id="themes"'));
  assert.ok(hero.includes('<picture>'));
  assert.ok(hero.includes('class="hero-body"'));
  assert.ok(hero.indexOf('<picture>') < hero.indexOf('class="hero-body"'));
  assert.equal(page.includes('id={`theme-${t.slug}`}'), true);
  // Links stay bound to the named Polar constants in the data module.
  assert.match(page, /t\.polarCheckoutUrl/);
  assert.match(page, /hull\.polarCheckoutUrl/);
  assert.match(page, /bundle\.polarCheckoutUrl/);
  assert.doesNotMatch(page, /buy\.polar\.sh/);
  for (const t of themes) {
    assert.equal(t.checkoutLive, true, t.name);
  }
  const switcher = page.slice(page.indexOf('id="theme-switcher"'), page.indexOf('id="theme-list"'));
  assert.match(switcher, /themes\.map\(\(t, i\) =>/);
  assert.match(switcher, /data-slug=\{t\.slug\}/);
  assert.match(switcher, /aria-selected=\{i === 0 \? 'true' : 'false'\}/);
  assert.match(switcher, /aria-labelledby="tab-tau-ceti-hull"/);
  // The main picture uses the full-editor still, not the cropped preview clip.
  assert.match(switcher, /hull\.still/);
  assert.match(switcher, /hull\.full/);
  assert.ok(switcher.indexOf('ts-main') < switcher.indexOf('data-view="clip"'));
  assert.equal(themes[0].slug, 'tau-ceti-hull');
});

test('theme card media tiles use equal columns and a fixed frame, so image files cannot change the size', () => {
  const page = readFileSync(new URL('../pages/packs/zebra3-themes-vol1.astro', import.meta.url), 'utf8');
  const style = page.slice(page.lastIndexOf('<style>'));
  assert.match(style, /\.shots \{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
  assert.doesNotMatch(style, /grid-template-columns:[^;]*1\.1fr/);
  // No later grid-template-columns on .shots or .ts-views that could override the equal tracks.
  const shotsRule = style.match(/\.shots \{[^}]*grid-template-columns: ([^;]+);/);
  assert.equal(shotsRule[1], 'repeat(3, minmax(0, 1fr))');
  const later = style.slice(style.indexOf('.shots {') + 1);
  assert.doesNotMatch(later, /\.(shots|ts-views)[^{]*\{[^}]*grid-template-columns:/);
  assert.match(style, /aspect-ratio: 10 \/ 7/);
  assert.match(style, /object-fit: contain/);
  assert.match(page, /class="shot-frame"/);
  // How to install: three numbered steps; OS paths are a nested list, not steps.
  const works = page.slice(page.indexOf('id="works"'), page.indexOf('id="faq"'));
  assert.match(works, /Copy each theme folder from Themes into Zebra's Themes folder, at the path for your system \(don't rename the folders\):/);
  assert.match(works, /macOS: <code>\/Library\/Application Support\/u-he\/Themes\/<\/code>/);
  assert.match(works, /Windows: <code>Documents\\<wbr \/>u-he\\<wbr \/>Zebra3.data\\<wbr \/>Support\\<wbr \/>Themes\\<\/code>/);
  assert.match(works, /Linux: <code>~\/\.u-he\/Zebra3\/Support\/Themes\/<\/code>/);
  const topSteps = works.slice(works.indexOf('<ol>'), works.indexOf('</ol>') + 5)
    .replace(/<ul>[\s\S]*?<\/ul>/, '');
  assert.equal([...topSteps.matchAll(/<li>/g)].length, 3);
  assert.match(works, /<ul>[\s\S]*<li>macOS:/);
});
