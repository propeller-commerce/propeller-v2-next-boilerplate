import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isHomeSlug } from '@/lib/cms/core';
import { LOCALES } from '@/locales/_locales';
import { isTrackerPath, trackerGate } from '@/lib/tracker/access';
import { frameAncestors, strapiPreviewOrigin } from '@/lib/cms/preview';
import { recaptchaConfig } from '@/lib/recaptcha/verify';
import { recaptchaCspSources } from '@/lib/recaptcha/csp';
import { clientIp } from '@/lib/http/clientIp';
import { isDocumentRequest, isNavigationRequest, isStaticAsset, proxyPathKind } from '@/lib/http/proxyPaths';
import { closedPortalRedirect, parsePublicPaths } from '@/lib/http/closedPortal';
import { looksLikeValidJwt } from '@/lib/jwt';
import { needsRenewal, sessionRenewer } from '@/lib/auth/renewSession';
import { setSessionCookies } from '@/lib/auth/sessionCookies';
import { cspHeaders, cspMode, newNonce, nonceCsp, type CspSources } from '@/lib/http/csp';

const DEFAULT_LANGUAGE = (process.env.NEXT_PUBLIC_DEFAULT_LANGUAGE || 'NL').toUpperCase();

/**
 * Locale codes that get a URL prefix (everything except the default).
 *
 * Derived from the locale folders the shop actually ships, NOT a hardcoded
 * list. The previous `['en', 'de', 'fr']` silently assumed a Dutch-default
 * shop: any storefront whose prefixed locale was outside that set never
 * matched the rewrite below, so every prefixed URL 404'd while the language
 * switcher still "worked" client-side — the site looked bilingual right up
 * until the visitor's next click. `data/config.ts`'s
 * `localizeHref()` prefixes every internal link, so that is the whole site.
 */
// `string[]`, not the generated literal union: these are compared against
// whatever two-letter segment the URL happens to carry.
const LOCALE_PREFIXES: string[] = LOCALES.filter((c) => c.toUpperCase() !== DEFAULT_LANGUAGE);
// Same lifetime as the client's own write (LanguageContext): a session cookie here replaced the
// one-year choice on the next page load, and the language was gone after a browser restart.
const LANGUAGE_COOKIE = { path: '/', maxAge: 31536000, sameSite: 'lax' } as const;

// Closed shop: only the public pages for a visitor without a session (lib/http/closedPortal.ts).
const CLOSED_PORTAL = (process.env.NEXT_PUBLIC_PORTAL_MODE || '').trim().toLowerCase() === 'closed';
const PORTAL_PUBLIC_PATHS = parsePublicPaths(process.env.PORTAL_PUBLIC_PATHS);

/**
 * An empty, non-RSC answer to a router prefetch or RSC navigation: the router then loads the page as a
 * document (fetch-server-response: doMpaNavigation), which renews or redirects with full effect; a
 * prefetch just fails.
 */
function reloadAsDocument(): NextResponse {
  return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

// Next's draft-mode cookie. Only present means "maybe": a CMS page checks it against the preview id (draftMode()).
const DRAFT_MODE_COOKIE = '__prerender_bypass';

/**
 * Redirect to the login page, with the page asked for, unless the path is public or a session (or a
 * CMS preview) exists. A cookie check only: CMS pages verify the viewer themselves
 * (requireClosedShopViewer in lib/server.ts) and catalog data is gated on the verified viewer.
 */
function closedPortalGate(request: NextRequest, renewed: boolean): NextResponse | null {
  const { pathname, search } = request.nextUrl;
  // An expired access token was renewed above (`renewed`); a refresh token that failed to renew is no session.
  const hasSession =
    renewed ||
    looksLikeValidJwt(request.cookies.get('access_token')?.value?.trim()) ||
    request.cookies.has(DRAFT_MODE_COOKIE);
  const target = closedPortalRedirect(
    pathname,
    search,
    hasSession,
    LOCALE_PREFIXES,
    PORTAL_PUBLIC_PATHS,
    isNavigationRequest(request),
  );
  if (!target) return null;
  if (target === 'reload') return reloadAsDocument();
  const url = request.nextUrl.clone();
  url.pathname = target.pathname;
  url.search = target.search;
  return NextResponse.redirect(url);
}

// Prepr-specific behavior (personalization bridge, tracking-pixel CSP allowlist,
// preview iframe framing) is gated on Prepr being the active CMS. On any other
// provider this file behaves exactly as before: plain locale rewrite + strict
// CSP. `NEXT_PUBLIC_CMS_PROVIDER` is inlined at build time.
const IS_PREPR =
  (process.env.NEXT_PUBLIC_CMS_PROVIDER || process.env.CMS_PROVIDER) === 'prepr';

// ── Prepr personalization bridge (Prepr only) ───────────────────────────────
// The Prepr access token is server-only, so the browser can't fetch
// personalized content itself. This middleware forwards the visitor's identity
// and first-load context to the server render as request headers, which
// `readForwardedPreprHeaders()` (lib/preprHeaders.ts) picks up and passes to the
// CMS fetch. `__prepr_uid` is the SAME cookie the tracking pixel uses, so the
// visitor being tracked is the visitor being personalized — if these diverged,
// none of it would line up.
const PREPR_UID_COOKIE = '__prepr_uid';

// ── Behaviour-tracking visitor id ─────────────────────────────────
// A first-party, CMS-independent visitor id. Deliberately NOT the Prepr cookie:
// reusing `__prepr_uid` would make behaviour tracking silently stop working on
// any shop that picks a different CMS. Minted here rather than client-side so
// it exists on the very first render and survives login/logout, which is what
// makes anonymous-then-identified stitching possible at all.
const VISITOR_COOKIE = 'pr_vid';
const VISITOR_MAX_AGE = 365 * 24 * 60 * 60;
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];

/**
 * Build the forwarded request headers carrying Prepr personalization signals,
 * plus the resolved visitor id and whether it was freshly minted (so the caller
 * can persist the cookie on the response).
 */
function buildPreprHeaders(request: NextRequest): { headers: Headers; uid: string; isNew: boolean } {
  const existing = request.cookies.get(PREPR_UID_COOKIE)?.value;
  const uid = existing || crypto.randomUUID();

  const headers = new Headers(request.headers);
  headers.set('Prepr-Customer-Id', uid);

  // Prepr preview bar segment / A-B switch: the editor's preview appends
  // ?prepr_preview_segment=<segment _id> and ?prepr_preview_ab=A|B so editors can
  // preview each variant. Honor them (segment overrides the cookie), and pass the
  // A/B selection through as Prepr-ABTesting.
  const previewSegment = request.nextUrl.searchParams.get('prepr_preview_segment');
  const previewAb = request.nextUrl.searchParams.get('prepr_preview_ab');

  // Group segments (e.g. "premium-customers") derived from the logged-in user's
  // company and stored in the `prepr-segments` cookie by PreprSegmentsSync —
  // forward them so group-based personalization resolves server-side.
  const segments = previewSegment || request.cookies.get('prepr-segments')?.value;
  if (segments) {
    const sorted = segments.split(',').map((s) => s.trim()).filter(Boolean).sort().join(',');
    if (sorted) headers.set('Prepr-Segments', sorted);
  }
  if (previewAb) headers.set('Prepr-ABTesting', previewAb);

  // Same address the rate limits use (right-most trusted x-forwarded-for hop). cf-connecting-ip is
  // not read: without Cloudflare in front any client can set it; behind Cloudflare, count it in
  // TRUSTED_PROXY_HOPS instead.
  const ip = clientIp(request.headers);
  if (ip !== 'unknown') headers.set('Prepr-Visitor-IP', ip);

  for (const key of UTM_KEYS) {
    const value = request.nextUrl.searchParams.get(key);
    if (value) headers.set(`Prepr-Context-${key}`, value);
  }

  return { headers, uid, isNew: !existing };
}

/** Persist a freshly-minted `__prepr_uid` so the pixel and future renders share it. */
function persistPreprUid(response: NextResponse, uid: string, isNew: boolean): NextResponse {
  if (isNew) {
    response.cookies.set(PREPR_UID_COOKIE, uid, {
      path: '/',
      maxAge: 365 * 24 * 60 * 60,
      sameSite: 'lax',
    });
  }
  return response;
}

// ── Security headers (defense-in-depth) ─────────────────────────────────────
// Applied to every non-API response. Skipped for `/api/*`: those routes are
// JSON-only and not framed/rendered, so CSP/X-Frame-Options are not
// applicable; they have their own concerns (rate limit + auth) at the route
// level. CSP differs in dev vs prod because Next's dev runtime (HMR) requires
// 'unsafe-eval' and a websocket; production runs without either.
const isProd = process.env.NODE_ENV === 'production';

// The Prepr tracking pixel (prepr_v2.min.js) is served from
// cdn.tracking.prepr.io — it must be allowlisted in script-src or CSP blocks
// the script and no tracking/personalization runs. Added only when Prepr is the
// CMS. ('https:' in connect-src already permits the pixel's event beacons.)
const PREPR_SCRIPT_SRC = IS_PREPR ? ' https://cdn.tracking.prepr.io' : '';
// gtag.js and the GTM container are both served from googletagmanager.com — it
// must be in script-src or the browser blocks them and nothing is collected.
// ('https:' in connect-src already permits the beacons to google-analytics.com.)
// Kept on the same flag as the loader so the allowlist cannot drift from it.
const GA_SCRIPT_SRC =
  (process.env.NEXT_PUBLIC_USE_GA4 || '').toLowerCase() === 'true'
    ? ' https://www.googletagmanager.com'
    : '';
// Allow the CMS's in-editor preview to frame the storefront: Prepr's editor, or
// the Strapi admin when its preview is enabled. Otherwise keep the strict
// `'none'` + X-Frame-Options: DENY below.
const STRAPI_PREVIEW_ORIGIN = strapiPreviewOrigin({
  NEXT_PUBLIC_CMS_PROVIDER: process.env.NEXT_PUBLIC_CMS_PROVIDER,
  CMS_PROVIDER: process.env.CMS_PROVIDER,
  STRAPI_PREVIEW_SECRET: process.env.STRAPI_PREVIEW_SECRET,
  NEXT_PUBLIC_STRAPI_API_URL: process.env.NEXT_PUBLIC_STRAPI_API_URL,
  STRAPI_API_URL: process.env.STRAPI_API_URL,
});
const CMS_FRAMES = IS_PREPR || !!STRAPI_PREVIEW_ORIGIN;
// reCAPTCHA v3 (opt-in): Google script + challenge iframe only when both keys are set.
const RECAPTCHA_CSP = recaptchaCspSources(
  !!recaptchaConfig({
    RECAPTCHA_SECRET_KEY: process.env.RECAPTCHA_SECRET_KEY,
    NEXT_PUBLIC_RECAPTCHA_SITE_KEY: process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY,
  }),
);
const FRAME_ANCESTORS = frameAncestors(IS_PREPR, STRAPI_PREVIEW_ORIGIN);

// The page CSP is nonce-based (lib/http/csp.ts); these are its host allowlists.
const CSP_SOURCES: CspSources = {
  scriptHosts: `${PREPR_SCRIPT_SRC}${GA_SCRIPT_SRC}${RECAPTCHA_CSP.script}`.split(' ').filter(Boolean),
  // Embedded product videos (ProductVideos iframes) and the reCAPTCHA challenge.
  frameHosts: [
    'https://www.youtube.com',
    'https://www.youtube-nocookie.com',
    'https://player.vimeo.com',
    ...RECAPTCHA_CSP.frame.split(' ').filter(Boolean),
  ],
  frameAncestors: FRAME_ANCESTORS,
  isProd,
};
const CSP_MODE = cspMode(process.env.CSP_MODE);

/** This request's nonce and the headers forwarded to the render: Next reads the nonce from them. */
interface PageCsp {
  nonce: string;
  forward(base?: Headers): Headers;
}

function pageCsp(request: NextRequest): PageCsp {
  const nonce = newNonce();
  return {
    nonce,
    forward(base = new Headers(request.headers)) {
      base.set('x-nonce', nonce);
      base.set('Content-Security-Policy', nonceCsp(nonce, CSP_SOURCES));
      return base;
    },
  };
}

function applySecurityHeaders(response: NextResponse, csp: PageCsp, request?: NextRequest): NextResponse {
  // Mint the tracking visitor id here because every non-API response returns
  // through this function — adding it per return path would guarantee one gets
  // missed the next time a branch is added.
  if (request && !request.cookies.get(VISITOR_COOKIE)) {
    response.cookies.set(VISITOR_COOKIE, crypto.randomUUID(), {
      path: '/',
      maxAge: VISITOR_MAX_AGE,
      sameSite: 'lax',
    });
  }
  for (const [name, value] of Object.entries(cspHeaders(csp.nonce, CSP_MODE, CSP_SOURCES))) {
    response.headers.set(name, value);
  }
  // X-Frame-Options is all-or-nothing and can't allow a CMS preview iframe, so
  // then framing is controlled by CSP `frame-ancestors` alone (scoped to self +
  // the CMS origin). Otherwise keep the belt-and-suspenders DENY.
  if (!CMS_FRAMES) {
    response.headers.set('X-Frame-Options', 'DENY');
  }
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (isProd) {
    // HSTS only in prod; dev runs on http://localhost.
    response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  return response;
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // A page, not an API route (/api/graphql renews in-process, with the same renewer) or a
  // static file: renew an expired access token before the gate and the server render read it.
  // cookies() in the render sees cookies set on this response, so the page renders for the buyer.
  const refresh = request.cookies.get('refresh_token')?.value?.trim() ?? '';
  const renewable =
    proxyPathKind(pathname) !== 'bypass' &&
    !isStaticAsset(pathname) &&
    needsRenewal(request.cookies.get('access_token')?.value, refresh);
  const navigation = isNavigationRequest(request);
  const renewer = sessionRenewer();
  if (renewable && !navigation && !renewer.refused(refresh)) {
    // A router prefetch or RSC navigation renews nothing: its Set-Cookie could land after a logout and
    // bring the session back. The document load it turns into renews. A token upstream refused within
    // the reuse window gets no reload: the request goes on without a session (a closed shop's gate
    // then reloads it once, to the login page). The cookie is kept: a refusal is not proof enough.
    return reloadAsDocument();
  }
  const renewed = renewable && navigation ? await renewer(refresh) : null;
  const response = route(request, !!renewed);
  if (renewed && response instanceof NextResponse) {
    setSessionCookies(response, renewed.accessToken, renewed.refreshToken, renewed.accessMaxAge);
  }
  return response;
}

function route(request: NextRequest, renewed: boolean): Response {
  const { pathname } = request.nextUrl;

  // Basic-auth gate for the tracker dashboard and its API, ahead of the API skip.
  if (isTrackerPath(pathname, LOCALE_PREFIXES)) {
    const denied = trackerGate(request);
    if (denied) return denied;
  }

  // API routes pass untouched (no CSP on API responses: the punchout transfer
  // posts off-site). A static-file extension or a /_next/ path gets the security
  // headers but no locale rewrite or personalization: a page also renders under
  // /product/1/x.js or /search/a.json. See lib/http/proxyPaths.ts. (There is no
  // /admin skip: no Next route lives there, and a CMS page such as
  // /administratie needs the headers like any other page.)
  const kind = proxyPathKind(pathname);
  if (kind === 'bypass') return NextResponse.next();
  // One nonce per response, on everything the render forwards and in the response's CSP.
  const csp = pageCsp(request);
  if (kind === 'file') {
    // A page renders under /product/1/x.js too, so a closed shop gates all but real static files.
    const gated = CLOSED_PORTAL && !isStaticAsset(pathname) && !isTrackerPath(pathname, LOCALE_PREFIXES);
    const denied = gated ? closedPortalGate(request, renewed) : null;
    return denied
      ? applySecurityHeaders(denied, csp, request)
      : applySecurityHeaders(NextResponse.next({ request: { headers: csp.forward() } }), csp);
  }

  // /.well-known/ (no file extension, so a 'page' here) is never a page of the shop.
  if (CLOSED_PORTAL && !isStaticAsset(pathname) && !isTrackerPath(pathname, LOCALE_PREFIXES)) {
    const denied = closedPortalGate(request, renewed);
    if (denied) return applySecurityHeaders(denied, csp, request);
  }

  // ── Non-Prepr path: unchanged from the original (plain locale rewrite). ──
  if (!IS_PREPR) {
    const match = pathname.match(/^\/([a-z]{2})(\/|$)/);
    if (match && LOCALE_PREFIXES.includes(match[1])) {
      const locale = match[1];
      const strippedPath = pathname.slice(3) || '/';
      const url = request.nextUrl.clone();
      url.pathname = strippedPath;

      // The URL's locale wins over the cookie for this request — forwarded as a
      // header because the prefix is stripped before the server render sees it.
      const localeHeaders = csp.forward();
      localeHeaders.set('x-cms-locale', locale.toUpperCase());
      const response = NextResponse.rewrite(url, { request: { headers: localeHeaders } });
      if (isDocumentRequest(request)) response.cookies.set('preferred_language', locale.toUpperCase(), LANGUAGE_COOKIE);
      return applySecurityHeaders(response, csp, request);
    }
    return applySecurityHeaders(NextResponse.next({ request: { headers: csp.forward() } }), csp, request);
  }

  // ── Prepr path: personalization bridge + home-slug rewrite. ──
  // Prepr visitor identity + first-load context, forwarded to the server render.
  // Built once and threaded onto every response path below via
  // `{ request: { headers } }`, then the (possibly new) __prepr_uid persisted.
  const { headers: preprHeaders, uid, isNew } = buildPreprHeaders(request);
  const headers = csp.forward(preprHeaders);

  // Check if the URL starts with a non-default locale prefix
  const match = pathname.match(/^\/([a-z]{2})(\/|$)/);
  const hasLocalePrefix = !!match && LOCALE_PREFIXES.includes(match[1]);
  // Path with any locale prefix stripped — what we match home slugs against.
  const barePath = hasLocalePrefix ? pathname.slice(3) || '/' : pathname;

  // The personalized home is served at `/`. A request to a home slug
  // (e.g. /home-personalized — Prepr's preview URL for the home page) must land
  // on `/` WITH its query string, so the segment / A-B switch survives. We
  // rewrite (not redirect) so the browser stays on the CSP-allowed URL while `/`
  // renders with the forwarded Prepr-Segments header. Done here because the
  // catch-all page can't read searchParams (it has generateStaticParams).
  if (barePath !== '/' && isHomeSlug(barePath)) {
    const url = request.nextUrl.clone();
    url.pathname = '/';
    const response = NextResponse.rewrite(url, { request: { headers } });
    if (isDocumentRequest(request)) response.cookies.set('preferred_language', DEFAULT_LANGUAGE, LANGUAGE_COOKIE);
    return persistPreprUid(applySecurityHeaders(response, csp, request), uid, isNew);
  }

  if (hasLocalePrefix && match) {
    const locale = match[1];
    // Strip the locale prefix and rewrite to the actual route
    const strippedPath = pathname.slice(3) || '/';
    const url = request.nextUrl.clone();
    url.pathname = strippedPath;

    // The URL's locale wins over the cookie for this request — forwarded as a
    // header because the prefix is stripped before the server render sees it.
    headers.set('x-cms-locale', locale.toUpperCase());
    const response = NextResponse.rewrite(url, { request: { headers } });
    // Cookie on document loads only: a late /en prefetch must not undo a language switch
    if (isDocumentRequest(request)) response.cookies.set('preferred_language', locale.toUpperCase(), LANGUAGE_COOKIE);
    return persistPreprUid(applySecurityHeaders(response, csp, request), uid, isNew);
  }

  // No locale prefix → default locale for THIS request. The cookie is left
  // alone: it carries the user's choice across navigations, and overwriting it
  // here reset every unprefixed page back to the default.
  const response = NextResponse.next({ request: { headers } });
  return persistPreprUid(applySecurityHeaders(response, csp, request), uid, isNew);
}

export const config = {
  matcher: [
    // Everything except Next's static assets and /cms (Strapi, when a reverse
    // proxy serves it on the shop's origin: its uploads must not pass through here).
    '/((?!_next/static|_next/image|favicon.ico|cms/|cms$).*)',
  ],
};
