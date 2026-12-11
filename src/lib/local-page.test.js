import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../pages/local.astro', import.meta.url), 'utf8');
const base = await readFile(new URL('../layouts/Base.astro', import.meta.url), 'utf8');
// Rendered source: no frontmatter, no JSX comments (the hidden case study block lives in one), no style or script.
const rendered = page.replace(/^---[\s\S]*?---/, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/<style[\s\S]*?<\/style>/g, '');

test('local page has a title, a description, the four service areas and noindex', () => {
  assert.match(page, /title="Web and AI help for Riverton businesses"/);
  assert.match(page, /robots="noindex, nofollow"/);
  for (const town of ['Riverton', 'Herriman', 'South Jordan', 'Bluffdale']) {
    assert.match(page, new RegExp("'" + town + "'"));
    assert.match(rendered, new RegExp(town));
  }
  assert.doesNotMatch(page, /Salt Lake County/);
});

test('local page has no form, no script, no network call and no endpoint', () => {
  assert.doesNotMatch(rendered, /<form|<input|<textarea|<select|<script|<iframe/);
  assert.doesNotMatch(page, /fetch\(|XMLHttpRequest|sendBeacon|WebSocket|turnstile|<form/i);
  assert.doesNotMatch(page, /formspree|web3forms|workers\.dev|members\.kyle-beck\.com|contact\.kyle-beck\.com/i);
  const urls = [...rendered.matchAll(/(?:href|src|action)="([^"#][^"]*)"/g)].map((m) => m[1]);
  for (const url of urls) assert.ok(url === '/' || url.startsWith('mailto:kyle@kyle-beck.com'), 'unexpected link ' + url);
});

test('local page contact is a mailto button to kyle@kyle-beck.com', () => {
  assert.match(rendered, /<a class="btn solid" href="mailto:kyle@kyle-beck\.com[^"]*">Email Kyle<\/a>/);
});

test('local page renders no case studies until one is approved', () => {
  assert.doesNotMatch(rendered, /case stud|data-case-studies-slot|testimonial|blockquote/i);
});

test('local page uses no banned fonts, no emoji and no bracket text', () => {
  assert.doesNotMatch(page, /Inter\b|Geist|Space Grotesk|Poppins|DM Sans|Manrope|Plus Jakarta|JetBrains Mono|system-ui/);
  assert.doesNotMatch(page, /\p{Extended_Pictographic}/u);
  assert.doesNotMatch(rendered, /\[/);
  assert.doesNotMatch(page, /\b(colour|favourite|organisation)\b/i);
});

test('local page is not in the main nav', () => {
  assert.doesNotMatch(base, /\/local\//);
});
