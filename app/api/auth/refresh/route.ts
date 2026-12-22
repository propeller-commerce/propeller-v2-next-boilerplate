import { NextRequest, NextResponse } from 'next/server';
import { isSameOrigin } from '@/lib/http/sameOrigin';
import { sessionRenewer } from '@/lib/auth/renewSession';
import { setSessionCookies } from '@/lib/auth/sessionCookies';

/**
 * Exchanges the httpOnly `refresh_token` cookie for a fresh access+refresh pair
 * via the SDK, and rewrites both cookies. Returns 204 on success, 401 if the
 * refresh token is missing or upstream rejects it, 503 when the exchange failed (try again).
 *
 * The client never sees either token — the proxy will pick up the new
 * `access_token` cookie on the next request automatically. Same cookie
 * attributes as `/api/auth/session` (httpOnly, sameSite=lax, secure in prod).
 *
 * Called from the browser. The `/api/graphql` proxy's 401-retry renews in-process
 * instead (lib/auth/refresh.ts), with the same renewer.
 */

export async function POST(request: NextRequest) {
  // No body to type-check: the Origin, when sent, must be the shop's own.
  if (!isSameOrigin(request, process.env.NEXT_PUBLIC_SITE_URL)) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const refreshToken = request.cookies.get('refresh_token')?.value?.trim();
  if (!refreshToken) {
    return NextResponse.json({ error: 'no refresh token' }, { status: 401 });
  }

  // The renewer proxy.ts uses too: a page load and a GraphQL call carrying the same expired session
  // share one exchange instead of both spending the refresh token.
  const renew = sessionRenewer();
  const renewed = await renew(refreshToken);
  if (!renewed) {
    // Upstream refused the token: 401, the session is over and callers log out. A failed call (logged by
    // the renewer: a timeout, a network or HTTP failure) says nothing about the token: 503, so nobody
    // logs out over it.
    if (renew.refused(refreshToken)) return NextResponse.json({ error: 'refresh failed' }, { status: 401 });
    return NextResponse.json({ error: 'refresh unavailable, try again' }, { status: 503, headers: { 'Retry-After': '5' } });
  }
  const res = new NextResponse(null, { status: 204 });
  setSessionCookies(res, renewed.accessToken, renewed.refreshToken, renewed.accessMaxAge);
  return res;
}
