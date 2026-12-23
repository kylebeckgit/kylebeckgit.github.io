import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  momentsMeta,
  momentsWaitlistMailto,
  sampleRoles,
  grooveStyles,
  workflowSteps,
  highlights,
  specs,
  faqs,
  momentsJsonLd,
} from './moments.js';

test('moments metadata and TestFlight waitlist mailto are well-formed', () => {
  assert.equal(momentsMeta.name, 'Moments');
  assert.match(momentsWaitlistMailto, /^mailto:kyle@kyle-beck\.com\?subject=Moments/);
  assert.equal(momentsMeta.waitlistHref, momentsWaitlistMailto);
  assert.equal(momentsJsonLd['@type'], 'SoftwareApplication');
  assert.equal(momentsJsonLd.url, 'https://kyle-beck.com/moments/');
});

test('moments sample roles match PocketTheme 6-role taxonomy and hex palette', () => {
  assert.deepEqual(
    sampleRoles.map((r) => r.id),
    ['kick', 'snare', 'hat', 'perc', 'tonal', 'texture'],
  );
  for (const role of sampleRoles) {
    assert.match(role.light, /^#[0-9A-F]{6}$/i);
    assert.match(role.dark, /^#[0-9A-F]{6}$/i);
  }
});

test('moments copy sections are populated and free of bracket placeholders', () => {
  assert.equal(grooveStyles.length, 5);
  assert.equal(workflowSteps.length, 4);
  assert.ok(highlights.length >= 4);
  assert.ok(specs.length >= 6);
  assert.ok(faqs.length >= 3);

  const allText = [
    momentsMeta.tagline,
    momentsMeta.shortPitch,
    ...workflowSteps.flatMap((s) => [s.title, s.summary]),
    ...highlights.flatMap((h) => [h.title, h.body]),
    ...specs.flat(),
    ...faqs.flatMap((f) => [f.q, f.a]),
  ].join('\n');
  assert.doesNotMatch(allText, /\[|\]/);
});
