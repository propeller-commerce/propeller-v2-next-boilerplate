import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogHidden, menuForViewer } from './priceVisibility.ts';

// Run with:  npm test

test('a closed shop hides the catalog from anyone but a real contact or customer', () => {
  assert.equal(catalogHidden('closed', null), true);
  assert.equal(catalogHidden('closed', { userId: 0 }), true);
  assert.equal(catalogHidden('closed', { __typename: 'User' }), true);
  assert.equal(catalogHidden('closed', { contactId: 7 }), false);
  assert.equal(catalogHidden('closed', { customerId: 9 }), false);
});

test('open and semi-closed shops never hide the catalog', () => {
  for (const mode of ['open', 'semi-closed', undefined]) {
    assert.equal(catalogHidden(mode, null), false, String(mode));
  }
});

test('a logged-in viewer of a closed shop gets the menu, a visitor none', async () => {
  const tree = [{ categoryId: 1, name: 'Tools' }];
  const load = async () => tree;
  assert.deepEqual(await menuForViewer('closed', { contactId: 7 }, load), tree);
  assert.deepEqual(await menuForViewer('closed', { customerId: 9 }, load), tree);
  assert.equal(await menuForViewer('closed', null, load), undefined);
  assert.equal(await menuForViewer('closed', { userId: 0 }, load), undefined);
  assert.deepEqual(await menuForViewer('open', null, load), tree);
});
