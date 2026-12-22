import test from 'node:test';
import assert from 'node:assert/strict';
import { ProductSortField } from '@propeller-commerce/propeller-sdk-v2';
import { MAX_STOCK_THRESHOLD, parseAvailability, parseListingParams, queryForLanguageSwitch } from './listingParams.ts';

// Run with:  npm test

test('a stock quantity in range is kept', () => {
  assert.deepEqual(parseAvailability('in-stock:5'), { availability: 'in-stock', minStock: 5 });
  assert.deepEqual(parseAvailability('in-stock:99999'), { availability: 'in-stock', minStock: 99999 });
});

// The API's stock filter is a GraphQL Int: past 2147483647 the whole product query fails.
test('a stock quantity past the cap is clamped', () => {
  for (const raw of ['in-stock:100000', 'in-stock:2147483648', 'in-stock:99999999999999999999']) {
    assert.deepEqual(parseAvailability(raw), { availability: 'in-stock', minStock: MAX_STOCK_THRESHOLD }, raw);
  }
});

test('an empty or non-numeric price bound is no bound', () => {
  for (const q of ['minPrice=abc&maxPrice=', 'minPrice=&maxPrice=xyz']) {
    const p = parseListingParams(new URLSearchParams(q), ProductSortField.RELEVANCE);
    assert.equal(p.minPrice, undefined, q);
    assert.equal(p.maxPrice, undefined, q);
  }
  const p = parseListingParams(new URLSearchParams('minPrice=0&maxPrice=12.5'), ProductSortField.RELEVANCE);
  assert.equal(p.minPrice, 0);
  assert.equal(p.maxPrice, 12.5);
});

// Attribute values are per language: "Op wand" (NL) matches nothing in EN.
test('a language switch drops the attribute filters and the page', () => {
  const q = new URLSearchParams({
    PWP_LANG_TEST_MOUNTING: '["Op wand"]',
    page: '2',
    minPrice: '5',
    maxPrice: '50',
    sortField: 'PRICE',
    sortOrder: 'ASC',
    offset: '24',
    availability: 'in-stock',
    utm_source: 'mail',
  });
  assert.equal(
    queryForLanguageSwitch(`?${q}`),
    '?minPrice=5&maxPrice=50&sortField=PRICE&sortOrder=ASC&offset=24&availability=in-stock&utm_source=mail',
  );
});

test('a language switch without attribute filters keeps the query', () => {
  assert.equal(queryForLanguageSwitch('?page=3&sortField=PRICE'), '?page=3&sortField=PRICE');
  assert.equal(queryForLanguageSwitch('?term=boor&dateFrom=2026-01-01&sort=DATE&dir=ASC'), '?term=boor&dateFrom=2026-01-01&sort=DATE&dir=ASC');
  assert.equal(queryForLanguageSwitch(''), '');
});

test('a language switch with only attribute filters leaves no query', () => {
  assert.equal(queryForLanguageSwitch('?BRAND=%5B%22acme%22%5D&page=2'), '');
});
