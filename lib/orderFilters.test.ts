import test from 'node:test';
import assert from 'node:assert/strict';
import { OrderSortField } from '@propeller-commerce/propeller-sdk-v2/enum';
import { orderFilterFromParams, orderFilterToQueryString, SORT_FIELDS } from './orderFilters.ts';

// Run with:  npm test

test('the order sort round-trips through the URL', () => {
  const form = orderFilterFromParams(new URLSearchParams('term=x&sort=TOTAL_GROSS&dir=ASC'));
  assert.deepEqual(form.sortInput, { field: 'TOTAL_GROSS', order: 'ASC' });
  assert.equal(orderFilterToQueryString(form), 'term=x&sort=TOTAL_GROSS&dir=ASC');
});

test('a sort field without a direction sorts descending', () => {
  assert.deepEqual(orderFilterFromParams(new URLSearchParams('sort=CREATED_AT')).sortInput, {
    field: 'CREATED_AT',
    order: 'DESC',
  });
});

test('every SDK OrderSortField value can be sorted on from the URL', () => {
  assert.deepEqual(Object.values(OrderSortField).filter((f) => !(SORT_FIELDS as readonly string[]).includes(f)), []);
});

test('malformed or impossible dates in the URL are dropped', () => {
  assert.equal(orderFilterFromParams(new URLSearchParams('dateFrom=garbage&dateTo=2026-02-30')).createdAt, undefined);
  // The order list's own date input takes 1970 up to this year only.
  assert.equal(orderFilterFromParams(new URLSearchParams('dateFrom=0000-01-01&dateTo=1969-12-31')).createdAt, undefined);
  assert.deepEqual(orderFilterFromParams(new URLSearchParams('dateFrom=2026-1-5&dateTo=2024-02-29')).createdAt, {
    lessThan: '2024-02-29T23:59:59Z',
  });
});

test('unknown sort values are ignored', () => {
  assert.equal(orderFilterFromParams(new URLSearchParams('sort=PASSWORD&dir=ASC')).sortInput, undefined);
  assert.deepEqual(orderFilterFromParams(new URLSearchParams('sort=STATUS&dir=sideways')).sortInput, {
    field: 'STATUS',
    order: 'DESC',
  });
});
