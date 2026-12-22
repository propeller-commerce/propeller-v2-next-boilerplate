import test from 'node:test';
import assert from 'node:assert/strict';
import type { Cart } from '@propeller-commerce/propeller-sdk-v2';
import { deserializeCart, serializeCart } from './cartHelpers.ts';

// Run with:  npm test

const incentive = {
  name: '+Event beurscode EVENT2027: 3% korting',
  action: 'GIVE_DISCOUNT_TO_ORDER_TOTAL',
  params: { discountValue: 3 },
};

const cart = {
  cartId: 'c-1',
  items: [{ itemId: 1, productId: 910201, quantity: 2 }],
  actionCode: 'EVENT2027',
  extra3: 'x3',
  extra4: 'x4',
  orderStatus: 'NEW',
  unOrderableItems: [{ productId: 7 }],
  createdBy: 11,
  lastModifiedBy: 12,
  appliedIncentives: [incentive],
  valuePoints: 40,
  shippingMethods: [{ code: 'PICKUP' }],
  purchaseAuthorizationRequired: true,
  contact: { contactId: 5, firstName: 'A', email: 'a@example.com', phone: '0612345678' },
} as unknown as Cart;

test('the stored cart keeps the applied incentives', () => {
  const stored = deserializeCart(serializeCart(cart));
  assert.deepEqual(stored?.appliedIncentives, [incentive]);
});

test('the stored cart keeps every other field the cart query returns', () => {
  const stored = deserializeCart(serializeCart(cart)) as unknown as Record<string, unknown>;
  assert.equal(stored.valuePoints, 40);
  assert.equal(stored.orderStatus, 'NEW');
  assert.equal(stored.purchaseAuthorizationRequired, true);
  assert.deepEqual(stored.shippingMethods, [{ code: 'PICKUP' }]);
  assert.deepEqual(stored.unOrderableItems, [{ productId: 7 }]);
  assert.equal(stored.extra3, 'x3');
  assert.equal(stored.extra4, 'x4');
  assert.equal(stored.createdBy, 11);
  assert.equal(stored.lastModifiedBy, 12);
  assert.equal(stored.actionCode, 'EVENT2027');
});

// localStorage is readable by any script on the page: no name, email or phone.
test('the stored cart leaves out the contact', () => {
  const stored = deserializeCart(serializeCart(cart)) as unknown as Record<string, unknown>;
  assert.equal('contact' in stored, false);
});

test('SDK underscore keys are stripped in nested objects', () => {
  const sdkShaped = { ...cart, appliedIncentives: [{ _name: incentive.name, _action: incentive.action }] } as unknown as Cart;
  const stored = deserializeCart(serializeCart(sdkShaped));
  assert.deepEqual(stored?.appliedIncentives, [{ name: incentive.name, action: incentive.action }]);
});
