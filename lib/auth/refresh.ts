import type { NextRequest } from 'next/server';
import { sessionRenewer, type Renewer } from './renewSession.ts';
import { sessionSetCookieHeaders } from './sessionCookies.ts';

// Session renewal for the server routes that read the access_token cookie (/api/graphql, attachment downloads).

export type RefreshResult = { newAccessToken: string; setCookies: string[] } | null;

// Concurrent callers with one refresh token share one result; the renewer keeps the token from being spent twice.
const inflightRefreshes = new Map<string, Promise<RefreshResult>>();

// In-process, not a request to /api/auth/refresh: behind an https proxy that URL is https on a plain-HTTP port.
async function doRefresh(refreshToken: string, renew: Renewer): Promise<RefreshResult> {
  const renewed = await renew(refreshToken);
  // Refused upstream: the session is over. Any other failure leaves the session possibly fine: throw.
  if (!renewed) {
    if (renew.refused(refreshToken)) return null;
    throw new Error('refresh did not complete');
  }
  // The same cookies /api/auth/refresh sets, for the caller to forward.
  const setCookies = sessionSetCookieHeaders(renewed.accessToken, renewed.refreshToken, renewed.accessMaxAge);
  return { newAccessToken: renewed.accessToken, setCookies };
}

/** New token + cookies; null when there is no session to renew; rejects when renewal failed but the session may live. */
export async function tryRefresh(request: NextRequest, renew: Renewer = sessionRenewer()): Promise<RefreshResult> {
  const refreshToken = request.cookies.get('refresh_token')?.value?.trim();
  if (!refreshToken) return null;

  const existing = inflightRefreshes.get(refreshToken);
  if (existing) return existing;

  const promise = doRefresh(refreshToken, renew).finally(() => {
    inflightRefreshes.delete(refreshToken);
  });
  inflightRefreshes.set(refreshToken, promise);
  return promise;
}
