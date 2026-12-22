import { createHash } from 'node:crypto';

/**
 * Verified viewer: who a Bearer token really belongs to, asked of the Propeller API itself.
 * Upstream accepting the token is the signature check; a token that merely parses as an
 * unexpired JWT (`looksLikeValidJwt`) is never enough for a privilege decision.
 *
 * Answers are cached per sha256(token) for a few minutes in a bounded map, concurrent
 * lookups for one token share one upstream call, and any failure is treated as anonymous
 * (fail closed, not cached).
 */

export type VerifiedViewer =
  | {
      type: 'Contact';
      /** contactId; equals `Order.userId` of the orders this contact placed. */
      userId: number;
      /** The contact's default company. */
      companyId: number | null;
      /** Every company the contact belongs to. */
      companyIds: number[];
      /** Companies where the contact is an AUTHORIZATION_MANAGER. */
      managerCompanyIds: number[];
      /** Per company where the contact is a PURCHASER: the authorization limit (0 when unset). Absent when none. */
      purchaserLimits?: { companyId: number; limit: number }[];
    }
  | {
      type: 'Customer';
      /** customerId; equals `Order.userId` of the orders this customer placed. */
      userId: number;
    };

// ponytail: the first 100 companies / authorization configs; a contact in more is not a storefront case.
export const VIEWER_QUERY = `query verifiedViewer {
  viewer {
    __typename
    ... on Contact {
      contactId
      company { companyId }
      companies(input: { page: 1, offset: 100 }) { items { companyId } }
      purchaseAuthorizationConfigs(input: { page: 1, offset: 100 }) { items { purchaseRole authorizationLimit company { companyId } } }
    }
    ... on Customer { customerId }
  }
}`;

const isId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;

type Raw = Record<string, unknown> | null | undefined;
const items = (v: unknown): Raw[] => {
  const list = (v as { items?: unknown } | null | undefined)?.items;
  return Array.isArray(list) ? (list as Raw[]) : [];
};
const companyIdOf = (v: unknown): number | null => {
  const id = (v as { companyId?: unknown } | null | undefined)?.companyId;
  return isId(id) ? id : null;
};

/** A VerifiedViewer from the `viewer` field of VIEWER_QUERY's response; null for anyone else. */
export function toVerifiedViewer(viewer: unknown): VerifiedViewer | null {
  if (!viewer || typeof viewer !== 'object') return null;
  const v = viewer as Record<string, unknown>;
  if (v.__typename === 'Contact' && isId(v.contactId)) {
    const companyId = companyIdOf(v.company);
    const companyIds = items(v.companies).map(companyIdOf).filter(isId);
    if (companyId !== null && !companyIds.includes(companyId)) companyIds.push(companyId);
    const managerCompanyIds = items(v.purchaseAuthorizationConfigs)
      .filter((pac) => pac?.purchaseRole === 'AUTHORIZATION_MANAGER')
      .map((pac) => companyIdOf(pac?.company))
      .filter(isId);
    const purchaserLimits = items(v.purchaseAuthorizationConfigs)
      .filter((pac) => pac?.purchaseRole === 'PURCHASER' && companyIdOf(pac?.company) !== null)
      .map((pac) => {
        const limit = Number(pac?.authorizationLimit);
        return { companyId: companyIdOf(pac?.company) as number, limit: Number.isFinite(limit) ? limit : 0 };
      });
    const viewer = { type: 'Contact' as const, userId: v.contactId, companyId, companyIds, managerCompanyIds };
    return purchaserLimits.length ? { ...viewer, purchaserLimits } : viewer;
  }
  if (v.__typename === 'Customer' && isId(v.customerId)) return { type: 'Customer', userId: v.customerId };
  return null;
}

// A lookup that got no answer (network, upstream 5xx), as opposed to "not a user".
const FAILED = Symbol('viewer lookup failed');

export interface ViewerLookupOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

/**
 * A cached, single-flight lookup around `fetchViewer`, which returns the raw `viewer` object
 * (or null when upstream says the token is not a user) and throws on transient failures.
 */
export function createViewerLookup(
  fetchViewer: (token: string) => Promise<unknown>,
  { ttlMs = 3 * 60_000, maxEntries = 1000, now = Date.now }: ViewerLookupOptions = {},
) {
  const cache = new Map<string, { at: number; viewer: VerifiedViewer | null }>();
  // A page fires several queries at once: they share one lookup per token.
  const inFlight = new Map<string, Promise<VerifiedViewer | null | typeof FAILED>>();

  const lookup = async (key: string, token: string): Promise<VerifiedViewer | null | typeof FAILED> => {
    let viewer: VerifiedViewer | null;
    try {
      viewer = toVerifiedViewer(await fetchViewer(token));
    } catch {
      return FAILED;
    }
    cache.delete(key);
    cache.set(key, { at: now(), viewer });
    // Oldest entry first in a Map: drop it once over the limit.
    while (cache.size > maxEntries) cache.delete(cache.keys().next().value as string);
    return viewer;
  };

  /** `orThrow`: a failed lookup throws instead of answering anonymous, for a caller that must tell the two apart. */
  const verifiedViewer = async (
    raw: string | null | undefined,
    { orThrow = false }: { orThrow?: boolean } = {},
  ): Promise<VerifiedViewer | null> => {
    // A blank token (`access_token=%09`) is no token: no lookup.
    const token = raw?.trim();
    if (!token) return null;
    const key = createHash('sha256').update(token).digest('hex');
    const hit = cache.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.viewer;
    let pending = inFlight.get(key);
    if (!pending) {
      pending = lookup(key, token).finally(() => inFlight.delete(key));
      inFlight.set(key, pending);
    }
    const viewer = await pending;
    if (viewer !== FAILED) return viewer;
    if (orThrow) throw new Error('viewer lookup failed');
    return null;
  };
  verifiedViewer.size = () => cache.size;
  return verifiedViewer;
}

/**
 * Whether VIEWER_QUERY errors may hide the viewer's purchase limits: any error but one under its
 * `companies` list. The limit check needs the viewer, its default company (the fallback for a cart or
 * order without one) and its purchaseAuthorizationConfigs complete; only fetchLimitViewer applies it.
 */
export function viewerErrorsHideLimits(errors: unknown[]): boolean {
  return errors.some((e) => {
    const path = (e as { path?: unknown } | null)?.path;
    return !(Array.isArray(path) && path[0] === 'viewer' && path[1] === 'companies');
  });
}

/** Errors that all say UNAUTHENTICATED: upstream doesn't know the token, like a 401. */
const allUnauthenticated = (errors: unknown[]): boolean =>
  errors.length > 0 && errors.every((e) => (e as { extensions?: { code?: unknown } } | null)?.extensions?.code === 'UNAUTHENTICATED');

/**
 * VIEWER_QUERY upstream with the storefront key and `token` as Bearer: the raw `viewer`, or null for a
 * token upstream doesn't accept (401, or only UNAUTHENTICATED errors and no viewer). A viewer that came
 * back stands despite errors on its sub-fields (who it is is known; a list just comes back short), so
 * a hiccup on one field doesn't make a signed-in user anonymous. `strict` (the purchase-limit check
 * only) throws on an error that may hide the limits (viewerErrorsHideLimits). Throws on any other
 * failure: the 401 for the API key, another non-2xx, an unreadable answer, errors and no viewer.
 */
async function fetchViewerUpstream(token: string, strict = false): Promise<unknown> {
  const res = await fetch(process.env.BOILERPLATE_GRAPHQL_ENDPOINT || '', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: process.env.BOILERPLATE_API_KEY || '',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query: VIEWER_QUERY }),
    signal: AbortSignal.timeout(10_000),
  });
  // Upstream rejects a token it can't verify with 401: a definite "not a user", worth caching. Not the
  // 401 for the API key ("Invalid API key in request"): every lookup fails then, so it throws, uncached.
  if (res.status === 401 && !/invalid api key/i.test(await res.text().catch(() => ''))) return null;
  if (!res.ok) throw new Error(`viewer lookup ${res.status}`);
  const json = (await res.json()) as { data?: { viewer?: unknown } | null; errors?: unknown[] };
  const errors = Array.isArray(json.errors) ? json.errors : [];
  const viewer = json.data?.viewer ?? null;
  if (!viewer) {
    // No viewer and UNAUTHENTICATED only: as the 401 above (a stale or forged token), not a user.
    if (allUnauthenticated(errors)) return null;
    if (errors.length) throw new Error('viewer lookup errors');
    return null;
  }
  if (strict && viewerErrorsHideLimits(errors)) throw new Error('viewer lookup errors');
  return viewer;
}

/**
 * The verified viewer behind a Bearer token, or null (no token, not a Contact/Customer,
 * or the lookup failed). Process-wide cache; safe to call on every request.
 *
 *   const viewer = await getVerifiedViewer(request.cookies.get('access_token')?.value);
 *   if (viewer?.userId === order.userId) …
 */
export const getVerifiedViewer = createViewerLookup(fetchViewerUpstream);

/**
 * Like getVerifiedViewer, but always asks upstream, and a failed lookup throws instead of answering
 * null: for a caller that must tell "not a user" (null) from "no answer" (an attachment download
 * answering 503, not 403). Null without a token or for one upstream doesn't accept.
 */
export async function fetchViewerFresh(raw: string | null | undefined): Promise<VerifiedViewer | null> {
  const token = raw?.trim();
  if (!token) return null;
  return toVerifiedViewer(await fetchViewerUpstream(token));
}

/**
 * Like getVerifiedViewer, but always asks upstream: for a privilege check that must not lag a role
 * change by the cache's minutes (an authorization manager just demoted). Any failure is null.
 */
export async function fetchVerifiedViewer(raw: string | null | undefined): Promise<VerifiedViewer | null> {
  try {
    return await fetchViewerFresh(raw);
  } catch {
    return null;
  }
}

/**
 * The verified viewer for the purchase-limit check: always asked upstream, and a failed lookup throws
 * instead of answering null, an error that may hide the limits included (only one under the
 * `companies` list is tolerated), so the check refuses rather than treating the viewer as someone
 * without a limit. Null without a token or for one upstream doesn't accept.
 */
export async function fetchLimitViewer(raw: string | null | undefined): Promise<VerifiedViewer | null> {
  const token = raw?.trim();
  if (!token) return null;
  return toVerifiedViewer(await fetchViewerUpstream(token, true));
}
