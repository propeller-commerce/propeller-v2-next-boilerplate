// GET ?lang=: streams one order attachment to the order's verified owner.
import { NextRequest, NextResponse } from 'next/server';
import { tryRefresh } from '@/lib/auth/refresh';
import { fetchViewerFresh } from '@/lib/auth/viewer';
import { createRateLimiter } from '@/lib/form-protection/rateLimit';
import { clientIp } from '@/lib/http/clientIp';
import { looksLikeValidJwt } from '@/lib/jwt';
import {
  attachmentHosts,
  authorizeDownload,
  contentDisposition,
  DOWNLOAD_RATE_LIMIT,
  fetchAttachment,
  fetchOrderAttachments,
  isBrowserNavigation,
  isRefusal,
  refusalLogLine,
  refusalText,
  safeMimeType,
  type Refusal,
} from '@/lib/orderAttachments/download';
import { registry } from '@/locales/_registry';

export const dynamic = 'force-dynamic';

const DEFAULT_LANGUAGE = process.env.BOILERPLATE_DEFAULT_LANGUAGE || process.env.NEXT_PUBLIC_DEFAULT_LANGUAGE || 'NL';

const limiter = createRateLimiter();

// Marks the redirect that hands over renewed session cookies, so it happens once per download.
const RENEWED_PARAM = '_r';

const messages = (locale: string) =>
  (registry as Record<string, { OrderAttachments?: Record<string, unknown> }>)[locale]?.OrderAttachments;

function refuse(request: NextRequest, where: string, refusal: Refusal): Response {
  if (refusal.status >= 500 || refusal.reason) console.error(refusalLogLine(where, refusal));
  if (isBrowserNavigation(request.headers.get('accept'), request.headers.get('sec-fetch-dest'))) {
    const text = refusalText(refusal, request.nextUrl.searchParams.get('lang'), DEFAULT_LANGUAGE, messages);
    return new Response(text, {
      status: refusal.status,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  }
  return NextResponse.json({ error: refusal.error }, { status: refusal.status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ orderId: string; attachmentId: string }> }) {
  const { orderId, attachmentId } = await params;
  const where = `${orderId}/${attachmentId}`;
  const hit = limiter.hit(clientIp(request.headers), DOWNLOAD_RATE_LIMIT);
  if (!hit.ok) {
    const res = refuse(request, where, { status: 429, error: 'too many downloads' });
    res.headers.set('Retry-After', String(hit.retryAfter));
    return res;
  }
  const hosts = attachmentHosts(process.env.ORDER_ATTACHMENT_HOSTS);
  let bearer =
    request.cookies.get('access_token')?.value?.trim() ||
    /^\s*Bearer\s+(\S+)\s*$/i.exec(request.headers.get('authorization') || '')?.[1];
  // The access token lasts an hour, the session longer: renew it as /api/graphql does. The refresh
  // rotated the refresh token, so the new cookies go out at once, on a redirect to this same URL
  // (marked `_r=1`) that the browser follows with them; held back for the download, a cancelled one
  // would end the session.
  let setCookies: string[] = [];
  if (!looksLikeValidJwt(bearer) && request.cookies.get('refresh_token')?.value) {
    // A refresh that didn't complete: go on with the old token (its refusal is a localized 401/502).
    const refreshed = await tryRefresh(request).catch(() => null);
    const redirected = request.nextUrl.searchParams.get(RENEWED_PARAM) === '1';
    if (refreshed && !redirected) {
      const query = new URLSearchParams(request.nextUrl.search);
      query.set(RENEWED_PARAM, '1');
      const res = new Response(null, {
        status: 307,
        headers: { Location: `${request.nextUrl.pathname}?${query}`, 'Cache-Control': 'private, no-store' },
      });
      for (const c of refreshed.setCookies) res.headers.append('set-cookie', c);
      return res;
    }
    // Back from that redirect without a fresh token: the browser didn't keep the cookies (a Secure
    // cookie over http, another cookie shadowing it). No second redirect: this request uses the token.
    if (refreshed) ({ newAccessToken: bearer, setCookies } = refreshed);
  }
  const withCookies = (res: Response) => {
    for (const c of setCookies) res.headers.append('set-cookie', c);
    return res;
  };
  const file = await authorizeDownload(
    {
      orderId,
      attachmentId,
      language: request.nextUrl.searchParams.get('lang'),
      bearer,
    },
    // Uncached and throwing on no answer: an upstream failure is a 502, not "login required".
    { verifiedViewer: fetchViewerFresh, fetchOrder: fetchOrderAttachments, hosts },
  );
  if (isRefusal(file)) return withCookies(refuse(request, where, file));
  const fetched = await fetchAttachment(file.url, hosts, { idToken: bearer });
  if (isRefusal(fetched)) return withCookies(refuse(request, where, fetched));
  const headers = new Headers({
    'Content-Type': safeMimeType(file.mimeType, fetched.contentType),
    'Content-Disposition': contentDisposition(file.fileName, `attachment-${attachmentId}`),
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  });
  if (fetched.contentLength !== null) headers.set('Content-Length', String(fetched.contentLength));
  return withCookies(new Response(fetched.body, { status: 200, headers }));
}
