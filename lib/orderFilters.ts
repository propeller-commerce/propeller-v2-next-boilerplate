/**
 * Serialize/deserialize the OrderList filter form to and from URL query params,
 * so a filtered order/quote view can be bookmarked, shared, and restored on
 * reload — mirroring how the PLP persists its filters. Kept app-side: the package component is router-agnostic and only
 * exposes `initialSearchForm` (seed) + `onSearchApply` (change) seams.
 *
 * URL shape (all optional): ?term=foo&dateFrom=2026-01-01&dateTo=2026-03-31&priceMin=500&priceMax=1000&sort=TOTAL_GROSS&dir=ASC
 */

import type { OrderSortField, SortOrder } from '@propeller-commerce/propeller-sdk-v2';

/** The subset of OrderList's search form these pages expose as filters. */
export interface OrderFilterForm {
  term?: string;
  createdAt?: { greaterThan?: string; lessThan?: string };
  price?: { greaterThan?: number; lessThan?: number };
  sortInput?: { field?: OrderSortField; order?: SortOrder };
}

// The API's OrderSortField values as literals; orderFilters.test.ts checks them against the SDK.
export const SORT_FIELDS = ['CREATED_AT', 'LAST_MODIFIED_AT', 'TOTAL_GROSS', 'STATUS', 'ID', 'COMPANY', 'COMPANY_NAME'] as const;

/** A real YYYY-MM-DD date, else undefined: a malformed date fails the whole order query. */
function urlDate(value: string | null): string | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  // The order list's own date input takes 1970 up to this year only.
  const year = Number(value.slice(0, 4));
  if (year < 1970 || year > new Date().getUTCFullYear()) return undefined;
  // Date.parse rolls 2026-02-30 over to March 2: the round trip catches it.
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value) ? value : undefined;
}

/** Read the filter form from a URLSearchParams (or query string). */
export function orderFilterFromParams(
  params: URLSearchParams,
): OrderFilterForm {
  const form: OrderFilterForm = {};

  const term = params.get('term');
  if (term) form.term = term;

  const dateFrom = urlDate(params.get('dateFrom'));
  const dateTo = urlDate(params.get('dateTo'));
  if (dateFrom || dateTo) {
    form.createdAt = {
      ...(dateFrom && { greaterThan: `${dateFrom}T00:00:00Z` }),
      ...(dateTo && { lessThan: `${dateTo}T23:59:59Z` }),
    };
  }

  const priceMin = params.get('priceMin');
  const priceMax = params.get('priceMax');
  if (priceMin || priceMax) {
    const min = priceMin !== null ? Number.parseFloat(priceMin) : NaN;
    const max = priceMax !== null ? Number.parseFloat(priceMax) : NaN;
    form.price = {
      ...(Number.isFinite(min) && { greaterThan: min }),
      ...(Number.isFinite(max) && { lessThan: max }),
    };
  }

  const sort = params.get('sort');
  if (sort && (SORT_FIELDS as readonly string[]).includes(sort)) {
    const order = params.get('dir') === 'ASC' ? 'ASC' : 'DESC';
    form.sortInput = { field: sort as OrderSortField, order: order as SortOrder };
  }

  return form;
}

/** Serialize the filter form back to a query string (no leading '?'). */
export function orderFilterToQueryString(form: OrderFilterForm): string {
  const params = new URLSearchParams();

  if (form.term) params.set('term', form.term);

  // Dates are stored as full ISO instants internally; expose the date part.
  const from = form.createdAt?.greaterThan;
  const to = form.createdAt?.lessThan;
  if (from) params.set('dateFrom', String(from).split('T')[0]);
  if (to) params.set('dateTo', String(to).split('T')[0]);

  const min = form.price?.greaterThan;
  const max = form.price?.lessThan;
  if (min !== undefined && Number.isFinite(min)) params.set('priceMin', String(min));
  if (max !== undefined && Number.isFinite(max)) params.set('priceMax', String(max));

  if (form.sortInput?.field) {
    params.set('sort', form.sortInput.field);
    params.set('dir', form.sortInput.order === 'ASC' ? 'ASC' : 'DESC');
  }

  return params.toString();
}
