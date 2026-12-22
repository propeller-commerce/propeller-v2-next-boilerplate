/**
 * Listing-page URL-param parsing — shared by the category and search pages.
 *
 * Runtime-agnostic (no `server-only`, no `next/headers`): the Server
 * Component parses Next's `searchParams` with `parseListingParams` so it can
 * server-render the *filtered* first page, and the client island parses the
 * same shape from the live URL — both via this one module, so the server and
 * client always agree on what the URL means.
 *
 * URL encoding contract (matches the rest of the app — see project memory):
 *   - Attribute filters: `?BRAND=["acme","globex"]` — the value is a
 *     `JSON.stringify`'d string array. URLSearchParams encodes/decodes once.
 *   - Reserved keys: `page`, `minPrice`, `maxPrice`, `offset`, `sortField`,
 *     `sortOrder`. Every other key is treated as an attribute filter.
 */

import {
  AttributeType,
  ProductSortField,
  SortOrder,
  type ProductTextFilterInput,
} from '@propeller-commerce/propeller-sdk-v2';
import { type Availability, MIN_STOCK_THRESHOLD } from '@propeller-commerce/propeller-v2-core-ui';

/** Reserved query keys — handled explicitly, never treated as a filter. */
const RESERVED_KEYS = [
  'page',
  'minPrice',
  'maxPrice',
  'offset',
  'sortField',
  'sortOrder',
  'availability',
] as const;

/**
 * Marketing / tracking query params that ad, email and social platforms append
 * to landing URLs. They are NOT facet filters and must be ignored, or the
 * listing filters on a non-existent attribute and returns zero products (every
 * paid/email/social click would land on an empty page). Matched by exact key or
 * by the `utm_` prefix. This is a defensive belt on top of the structural check
 * below (a real facet value is always a JSON array); either alone fixes the bug.
 */
const TRACKING_KEYS = new Set([
  'gclid',    // Google Ads auto-tagging
  'fbclid',   // Facebook / Meta
  'msclkid',  // Microsoft Ads
  'mc_cid',   // Mailchimp campaign id
  'mc_eid',   // Mailchimp recipient id
]);

function isTrackingKey(key: string): boolean {
  return TRACKING_KEYS.has(key) || key.toLowerCase().startsWith('utm_');
}

/** The parsed, typed listing state derived from a URL query string. */
export interface ListingParams {
  /** 1-based page number. */
  page: number;
  /** Items per page. */
  offset: number;
  /** Active sort field. */
  sortField: ProductSortField;
  /** Active sort direction. */
  sortOrder: SortOrder;
  /** Price-range lower bound, or `undefined` when not filtered. */
  minPrice: number | undefined;
  /** Price-range upper bound, or `undefined` when not filtered. */
  maxPrice: number | undefined;
  /** Attribute filters: `{ [attributeName]: selectedValues }`. */
  filters: Record<string, string[]>;
  /** Active stock-availability selection. `'all'` when not filtered. */
  availability: Availability;
  /** Minimum quantity for the `'in-stock'` selection. */
  minStock: number;
}

/**
 * Accepts anything URL-query-shaped: a `URLSearchParams`, the plain object
 * Next.js hands a Server Component as `searchParams`, or `undefined`.
 */
export type RawSearchParams =
  | URLSearchParams
  | Record<string, string | string[] | undefined>
  | undefined;

/**
 * Largest quantity a URL can ask for. The API's stock filter is a GraphQL
 * Int, so a bigger N failed the whole query; the cap also bounds the
 * anonymous cache keys. Same value as core-ui's `MAX_STOCK_THRESHOLD`.
 */
export const MAX_STOCK_THRESHOLD = 99999;

/**
 * Parse the `availability` query param: bare `in-stock` or `in-stock:N`.
 * Anything else (missing, unrecognised, garbage/sub-1 `N`) falls back to
 * `'all'` / the minimum threshold rather than manufacturing bad state;
 * N above `MAX_STOCK_THRESHOLD` is clamped to it.
 */
export function parseAvailability(
  raw: string | string[] | undefined
): { availability: Availability; minStock: number } {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return { availability: 'all', minStock: MIN_STOCK_THRESHOLD };
  const [selection, qty] = value.split(':');
  if (selection !== 'in-stock') return { availability: 'all', minStock: MIN_STOCK_THRESHOLD };
  const parsedQty = qty !== undefined ? parseInt(qty, 10) : NaN;
  const minStock = Number.isFinite(parsedQty) && parsedQty >= MIN_STOCK_THRESHOLD
    ? Math.min(parsedQty, MAX_STOCK_THRESHOLD)
    : MIN_STOCK_THRESHOLD;
  return { availability: 'in-stock', minStock };
}

/**
 * Inverse of `parseAvailability` — `'all'` omits the param; `'in-stock'` at
 * the default threshold serialises bare; a raised quantity appends `:N`.
 * Never emits `:1` so existing shared links stay valid.
 */
export function serializeAvailability(
  availability: Availability,
  minStock: number
): string | undefined {
  if (availability !== 'in-stock') return undefined;
  return minStock > MIN_STOCK_THRESHOLD ? `in-stock:${minStock}` : 'in-stock';
}

/** A price bound from the URL; empty or non-numeric (`?minPrice=abc`) is no bound. */
function parsePrice(raw: string | undefined): number | undefined {
  const n = raw ? parseFloat(raw) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

/** Normalise the various `searchParams` shapes into a flat string map. */
function toEntries(raw: RawSearchParams): Array<[string, string]> {
  if (!raw) return [];
  if (raw instanceof URLSearchParams) return Array.from(raw.entries());
  const out: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    // A repeated query key arrives as string[]; take the first occurrence,
    // matching URLSearchParams.get() semantics.
    out.push([key, Array.isArray(value) ? (value[0] ?? '') : value]);
  }
  return out;
}

/** An attribute filter's values: a JSON string array under a key that is not reserved or tracking (utm_*, gclid). */
function filterValues(key: string, value: string): string[] | undefined {
  if ((RESERVED_KEYS as readonly string[]).includes(key) || isTrackingKey(key)) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  return parsed.map(String).filter((v) => v.length > 0);
}

/** The query to keep on a language switch: attribute values are per language, so filters and the page go. */
export function queryForLanguageSwitch(search: string): string {
  const params = new URLSearchParams(search);
  const filterKeys = Array.from(params.entries())
    .filter(([key, value]) => filterValues(key, value) !== undefined)
    .map(([key]) => key);
  if (filterKeys.length === 0) return search;
  for (const key of filterKeys) params.delete(key);
  params.delete('page');
  const query = params.toString();
  return query ? `?${query}` : '';
}

/**
 * Parse a URL query into typed listing state.
 *
 * @param raw - `URLSearchParams`, Next's `searchParams` object, or undefined.
 * @param defaultSortField - Sort field when the URL has none (categories use
 *   `CATEGORY_ORDER`, search uses `RELEVANCE`).
 * @param defaultSortOrder - Sort order when the URL has none. Must match the
 *   `defaultSortOrder` given to `buildListingSearchParams`: the writer omits
 *   the param when it equals the default, so a reader defaulting to something
 *   else parses the written URL back as the wrong order — with DESC hardcoded
 *   here, an ASC-defaulted listing could never be sorted ascending.
 */
export function parseListingParams(
  raw: RawSearchParams,
  defaultSortField: ProductSortField,
  defaultSortOrder: SortOrder = SortOrder.DESC
): ListingParams {
  const entries = toEntries(raw);
  const get = (key: string): string | undefined =>
    entries.find(([k]) => k === key)?.[1];

  const filters: Record<string, string[]> = {};
  for (const [key, value] of entries) {
    const values = filterValues(key, value);
    if (values?.length) filters[key] = values;
  }

  const { availability, minStock } = parseAvailability(get('availability'));

  return {
    page: Math.max(1, parseInt(get('page') || '1', 10) || 1),
    offset: parseInt(get('offset') || '12', 10) || 12,
    sortField: (get('sortField') as ProductSortField) || defaultSortField,
    sortOrder: (get('sortOrder') as SortOrder) || defaultSortOrder,
    minPrice: parsePrice(get('minPrice')),
    maxPrice: parsePrice(get('maxPrice')),
    filters,
    availability,
    minStock,
  };
}

/**
 * Encode listing state back into a URL query string — the inverse of
 * `parseListingParams`, omitting anything at its default so URLs stay clean
 * (`page` only when > 1, `sortField`/`sortOrder`/`offset` only when non-default).
 * Accepts the widened `sortField`/`sortOrder` string unions so both
 * `ListingParams` (category) and `MachineListingState` (machines) can be encoded.
 *
 * `term` is optional — machine parts have an in-node search; category/search
 * carry it in their own routes.
 */
export function buildListingSearchParams(
  listing: {
    page: number;
    offset: number;
    sortField: ProductSortField | string;
    sortOrder: SortOrder | string;
    filters: Record<string, string[]>;
    minPrice?: number;
    maxPrice?: number;
    term?: string;
  },
  opts: {
    defaultSortField: ProductSortField | string;
    defaultSortOrder?: SortOrder | string;
    defaultOffset?: number;
  }
): string {
  const { defaultSortField, defaultSortOrder = SortOrder.DESC, defaultOffset = 12 } = opts;
  const sp = new URLSearchParams();

  if (listing.page > 1) sp.set('page', String(listing.page));
  for (const [key, values] of Object.entries(listing.filters)) {
    if (values.length > 0) sp.set(key, JSON.stringify(values));
  }
  if (listing.minPrice !== undefined) sp.set('minPrice', String(listing.minPrice));
  if (listing.maxPrice !== undefined) sp.set('maxPrice', String(listing.maxPrice));
  if (listing.offset !== defaultOffset) sp.set('offset', String(listing.offset));
  if (listing.sortField !== defaultSortField) sp.set('sortField', String(listing.sortField));
  if (listing.sortOrder !== defaultSortOrder) sp.set('sortOrder', String(listing.sortOrder));
  if (listing.term) sp.set('term', listing.term);

  return sp.toString();
}

/**
 * Convert the parsed `filters` map into the SDK's `ProductTextFilterInput[]`
 * — the shape `fetchCategory` / `fetchSearch` need for the server-side
 * filtered fetch. Empty selections are dropped.
 *
 * `type` starts as `AttributeType.TEXT` because server-side we don't have the
 * facet list yet — it arrives in the response we're about to make. It is only
 * a starting guess: the backend matches nothing when the type is wrong (an
 * ENUM facet filtered as TEXT returns zero products, not an error), so
 * `fetchCategory` / `fetchSearch` correct it via `retypeTextFilters` below
 * and re-issue the query. Range attributes go through the separate
 * price/`minPrice`/`maxPrice` path.
 */
export function buildTextFilters(
  filters: Record<string, string[]>
): ProductTextFilterInput[] {
  return Object.entries(filters)
    .filter(([, values]) => values.length > 0)
    .map(([name, values]) => ({
      name,
      values,
      exclude: false,
      type: AttributeType.TEXT,
    }));
}

/** The facet-list shape `retypeTextFilters` reads — a structural subset of the
 * SDK's `AttributeFilter`, so callers can pass the response array as-is. */
interface FacetTypeSource {
  type?: AttributeType | null;
  attributeDescription?: { name?: string | null; type?: AttributeType | null } | null;
}

/**
 * Correct the `type` on already-applied text filters against the facet list
 * the backend returned, and hand back the corrected array — or `undefined`
 * when every type already matched (the common case: nothing to redo).
 *
 * Why this exists: attribute filters are typed (TEXT / ENUM / …) and the
 * backend silently matches NOTHING when the type is wrong. The server builds
 * its filters straight from the URL, which carries names and values but no
 * types, so ENUM-backed facets — season, colour, EU labels — server-rendered
 * an empty listing on any refreshed, pasted or shared filtered URL. The client
 * island never hit this: it resolves each type from the facet list it already
 * holds.
 *
 * The facets come back correctly typed even on a zero-result response, so one
 * corrected retry is enough and no extra round-trip is paid when the guess was
 * right.
 */
export function retypeTextFilters(
  applied: ProductTextFilterInput[] | undefined,
  facets: readonly FacetTypeSource[] | undefined
): ProductTextFilterInput[] | undefined {
  if (!applied?.length || !facets?.length) return undefined;

  let changed = false;
  const corrected = applied.map((filter) => {
    const facet = facets.find((f) => f?.attributeDescription?.name === filter.name);
    const real = facet?.type ?? facet?.attributeDescription?.type;
    if (!real || real === filter.type) return filter;
    changed = true;
    return { ...filter, type: real };
  });

  return changed ? corrected : undefined;
}
