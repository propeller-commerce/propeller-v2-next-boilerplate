import { createHash } from 'node:crypto';
import { GraphQLClient, LoginService } from '@propeller-commerce/propeller-sdk-v2';
import { looksLikeValidJwt } from '../jwt.ts';
import { errorSummary } from '../http/errorSummary.ts';
import { ACCESS_MAX_AGE } from './sessionCookies.ts';

/**
 * Server-side session renewal: the refresh_token cookie exchanged upstream for a new pair.
 * proxy.ts (before a page renders), the /api/graphql retry (lib/auth/refresh.ts) and
 * /api/auth/refresh share one renewer, so they never both spend the same refresh token.
 */

export type RenewedSession = { accessToken: string; refreshToken: string; accessMaxAge: number };

/** The access token is missing or expired while a refresh token is there: renew it before serving. */
export function needsRenewal(accessToken: string | undefined, refreshToken: string | undefined): boolean {
  return !!refreshToken?.trim() && !looksLikeValidJwt(accessToken?.trim());
}

// Upstream's answer to a refresh token it won't exchange (dead, revoked, unknown): HTTP 200 with
// EXCHANGE_REFRESH_TOKEN_ERROR (probed on staging, 2026-12-02). UNAUTHENTICATED and a 401 mean the same.
const REFUSAL_CODES = new Set(['EXCHANGE_REFRESH_TOKEN_ERROR', 'UNAUTHENTICATED']);

/** Whether an exchange error is upstream refusing the token, not a failed call (any other error, a 5xx, a timeout). */
export function refusedByUpstream(error: unknown): boolean {
  const e = error as { message?: unknown; errors?: { extensions?: { code?: unknown } }[] } | null;
  // The SDK wraps a non-2xx answer: "GraphQL request failed: HTTP 401 Unauthorized: ...".
  if (/\bHTTP 401\b/.test(String(e?.message ?? ''))) return true;
  const errors = e?.errors;
  return Array.isArray(errors) && errors.length > 0 && errors.every((x) => REFUSAL_CODES.has(String(x?.extensions?.code)));
}

/**
 * A new access + refresh token pair from upstream; null when upstream refuses the token. Throws on
 * anything else (network, upstream 5xx, another GraphQL error, an answer without tokens).
 */
export async function exchangeRefreshToken(refreshToken: string): Promise<RenewedSession | null> {
  // Direct to upstream, never through our own /api/graphql proxy.
  const client = new GraphQLClient({
    endpoint: process.env.BOILERPLATE_GRAPHQL_ENDPOINT || '',
    apiKey: process.env.BOILERPLATE_API_KEY || '',
    securityMode: 'direct',
    headers: {},
  });
  let result;
  try {
    result = await new LoginService(client).exchangeRefreshToken({ input: { refreshToken } });
  } catch (e) {
    if (refusedByUpstream(e)) return null;
    throw e;
  }
  if (!result?.access_token || !result?.refresh_token) throw new Error('refresh token exchange returned no tokens');
  // expires_in (seconds) when shorter than our cap, so the cookie never outlives a tightened policy.
  const accessMaxAge =
    typeof result.expires_in === 'number' && result.expires_in > 0 ? Math.min(result.expires_in, ACCESS_MAX_AGE) : ACCESS_MAX_AGE;
  return { accessToken: result.access_token, refreshToken: result.refresh_token, accessMaxAge };
}

export interface Renewer {
  (refreshToken: string): Promise<RenewedSession | null>;
  /** Upstream refused this token within the reuse window (or it was logged out): renewing is pointless. */
  refused(refreshToken: string): boolean;
  /** Logout: the token renews nothing within the reuse window, not even the pair it already got. */
  forget(refreshToken: string): void;
}

type Entry = { promise: Promise<RenewedSession | null>; settledAt?: number; refused?: boolean };

/**
 * `renew(refreshToken)`: one exchange per refresh token; never rejects (a failure is null).
 * Concurrent requests share it while it runs, and its answer is kept for `reuseMs` after it settles,
 * so a request that left the browser before the new cookie arrived gets the same pair instead of
 * spending the rotated token (logout's `forget` ends that early). A refusal is kept the same way (a
 * dead token isn't retried on every request); a failed call is logged and not kept.
 */
export function createRenewer(
  exchange: (refreshToken: string) => Promise<RenewedSession | null>,
  {
    reuseMs = 30_000,
    deadlineMs = 10_000,
    maxEntries = 1000,
    now = Date.now,
  }: { reuseMs?: number; deadlineMs?: number; maxEntries?: number; now?: () => number } = {},
): Renewer {
  const recent = new Map<string, Entry>();
  const keyOf = (token: string) => createHash('sha256').update(token).digest('hex');
  const remember = (key: string, entry: Entry) => {
    recent.delete(key);
    recent.set(key, entry);
    // Oldest entry first in a Map: drop it once over the limit.
    while (recent.size > maxEntries) recent.delete(recent.keys().next().value as string);
  };
  // In flight (no settledAt yet), or settled within the window.
  const live = (key: string): Entry | undefined => {
    const hit = recent.get(key);
    return hit && (hit.settledAt === undefined || now() - hit.settledAt < reuseMs) ? hit : undefined;
  };
  const renew = (refreshToken: string): Promise<RenewedSession | null> => {
    const key = keyOf(refreshToken);
    const hit = live(key);
    if (hit) return hit.promise;
    const entry: Entry = { promise: Promise.resolve(null) };
    // A deadline: the SDK's timeout ends at the response headers, and a stalled body would hold every
    // request of this buyer that shares the exchange. Past it, the exchange counts as failed.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('refresh token exchange timed out')), deadlineMs);
    });
    entry.promise = Promise.race([Promise.resolve().then(() => exchange(refreshToken)), deadline])
      .finally(() => clearTimeout(timer))
      .then(
        (pair) => {
          entry.settledAt = now();
          entry.refused = pair === null;
          return pair;
        },
        (e) => {
          console.error('[session] refresh token exchange failed:', errorSummary(e));
          if (recent.get(key) === entry) recent.delete(key);
          return null;
        },
      );
    remember(key, entry);
    return entry.promise;
  };
  renew.refused = (refreshToken: string) => live(keyOf(refreshToken))?.refused === true;
  renew.forget = (refreshToken: string) =>
    remember(keyOf(refreshToken), { promise: Promise.resolve(null), settledAt: now(), refused: true });
  return renew;
}

/**
 * The process-wide renewer. proxy.ts and the route handlers are separate bundles (their own module
 * state), but `next start` and `next dev` run the Node proxy in-process (next-server.js
 * loadNodeMiddleware), so they share it through globalThis.
 * ponytail: a deployment that runs the proxy outside the app process loses only this dedupe.
 */
export function sessionRenewer(): Renewer {
  const g = globalThis as { __propellerSessionRenewer?: Renewer };
  return (g.__propellerSessionRenewer ??= createRenewer(exchangeRefreshToken));
}
