import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import packs from './packs.json' with { type: 'json' };

const page = readFileSync(new URL('../pages/packs/index.astro', import.meta.url), 'utf8');

test('the packs listing is a catalog of pack page links, with explicit preview & buy labels and no direct checkout', () => {
  assert.match(page, /Preview & buy \(\$10\)/);
  assert.match(page, /Preview & buy \(\$\{p\.price\}\)/);
  assert.match(page, /class="pl-view"/);
  assert.match(page, /background: var\(--accent\)/);
  assert.match(page, /content: "Preview & buy \(\$12\)"/);
  assert.match(page, /justify-items: center/);
  assert.doesNotMatch(page, /class="buy"/);
  assert.doesNotMatch(page, /pl-price/);
  assert.doesNotMatch(page, /Get all 13/);
  assert.doesNotMatch(page, /Download free/);
  assert.doesNotMatch(page, /polar/i);
  assert.doesNotMatch(page, /data-polar-checkout/);
  assert.doesNotMatch(page, /buy\.polar\.sh/);
  assert.doesNotMatch(page, /lemonsqueezy/i);
  assert.doesNotMatch(page, /POLAR_EMBED/);
});

test('each listing control goes to that pack page, not a checkout URL', () => {
  assert.match(page, /href: `\/packs\/\$\{p\.slug\}\//);
  assert.match(page, /zebra3-themes-vol1' \? 'Preview & buy \(\$10\)'/);
  const slugs = packs.map((p) => p.slug);
  assert.ok(slugs.includes('zebra3-themes-vol1'));
  assert.ok(slugs.includes('chordspeak-tonverk'));
});
