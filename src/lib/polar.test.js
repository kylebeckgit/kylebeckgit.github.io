import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPolarCheckoutUrl } from './polar.js';

test('accepts Polar checkout links and rejects product IDs', () => {
  assert.equal(
    isPolarCheckoutUrl('https://buy.polar.sh/polar_cl_aOxq0ZoevPXZ4lXQlPNabsZTdSof7WjEyXntH0WEKku'),
    true,
  );
  assert.equal(isPolarCheckoutUrl('https://buy.polar.sh/polar_c_example'), true);
  assert.equal(isPolarCheckoutUrl('606a6b64-5ec4-4a69-8483-007a2348d835'), false);
  assert.equal(isPolarCheckoutUrl('https://polar.sh/kyle-beck'), false);
  assert.equal(isPolarCheckoutUrl('https://kylebeck.gumroad.com/l/gtxnt'), false);
  assert.equal(isPolarCheckoutUrl('POLAR_CHECKOUT_LINK_TODO_chip-pulse-bass'), false);
  assert.equal(isPolarCheckoutUrl(''), false);
});
