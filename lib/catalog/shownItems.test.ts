import test from 'node:test';
import assert from 'node:assert/strict';
import { shownItems } from './shownItems.ts';

const items = [
  { id: 1, names: [{ language: 'NL' }, { language: 'EN' }] },
  { id: 2, names: [{ language: 'nl' }] },
  { id: 3, names: [{ language: 'DE' }] },
  { id: 4, names: [] },
  { id: 5 },
];
const ids = (list: readonly { id: number }[]) => list.map((i) => i.id);

test('a page the grid fetched shows only items named in the language, in order', () => {
  assert.deepEqual(ids(shownItems(items, 'NL', false)), [1, 2, 4, 5]);
  assert.deepEqual(ids(shownItems(items, 'en', false)), [1, 4, 5]);
});

test("the server's seeded page is shown as given", () => {
  assert.equal(shownItems(items, 'EN', true), items);
});

test('no items or no language', () => {
  assert.deepEqual(shownItems(undefined, 'NL', false), []);
  assert.equal(shownItems(items, '', false).length, 5);
});
