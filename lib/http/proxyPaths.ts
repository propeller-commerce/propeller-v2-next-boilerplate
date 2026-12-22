// Real static files (public/, metadata routes) by extension.
const STATIC_FILE =
  /\.(ico|png|jpe?g|gif|svg|webp|avif|txt|xml|json|webmanifest|woff2?|ttf|css|js|map|pdf|xlsx|csv|mp4|webm)$/i;

/**
 * How proxy.ts treats a request path:
 * - 'bypass': API routes, untouched. API responses get no CSP on purpose: the
 *   punchout transfer (/api/punchout/transfer) auto-posts the cart to the
 *   buyer's external HOOK_URL, which `form-action 'self'` would block.
 * - 'file': a static-file extension or another Next internal path (the matcher
 *   already skips /_next/static and /_next/image). Security headers only
 *   (harmless on a real file), no visitor cookie, locale rewrite or
 *   personalization. The headers are not optional here: a page renders under
 *   such a path too (/product/1/x.js, /search/a.json, the 404 page under
 *   /_next/x) and needs CSP and frame protection like any page.
 * - 'page': everything else, a dot in the path included (/search/a.b).
 */
export function proxyPathKind(pathname: string): 'bypass' | 'file' | 'page' {
  if (pathname.startsWith('/api/')) return 'bypass';
  return STATIC_FILE.test(pathname) || pathname.startsWith('/_next/') ? 'file' : 'page';
}

type RequestLike = { headers: { get(name: string): string | null } };

/**
 * A browser document load, not a router prefetch or RSC fetch (those must not set cookies).
 * Next strips the RSC/prefetch headers before the proxy runs, so this reads the browser's
 * Fetch Metadata instead; a request without it (curl, old browsers) counts as a document.
 */
export function isDocumentRequest(request: RequestLike): boolean {
  const dest = request.headers.get('sec-fetch-dest');
  if (dest) return dest === 'document';
  const mode = request.headers.get('sec-fetch-mode');
  return !mode || mode === 'navigate';
}

/**
 * A navigation of any frame (a page, a CMS preview iframe), not a fetch such as a router prefetch or
 * RSC request: only these renew a session in the proxy. Without Fetch Metadata it counts as one.
 */
export function isNavigationRequest(request: RequestLike): boolean {
  const mode = request.headers.get('sec-fetch-mode');
  return mode ? mode === 'navigate' : isDocumentRequest(request);
}

// First segments of the app routes that render a page under a file-like path (/product/1/x.js).
// ponytail: hand-kept; a new dynamic app route adds its first segment here.
const PAGE_ROUTES = new Set([
  'account', 'authorization-request-sent', 'blog', 'brand', 'category', 'checkout', 'cluster', 'csr', 'machines',
  'product', 'search', 'tracker',
]);

/**
 * Not a page, so a closed shop lets it through: Next's own assets, /.well-known/ (domain
 * verification, Apple Pay) and a file path under no app route, i.e. a public/ file at any depth.
 * A file path that matches no public/ file lands on the CMS catch-all, which checks the viewer itself.
 */
export function isStaticAsset(pathname: string): boolean {
  if (pathname.startsWith('/_next/') || pathname.startsWith('/.well-known/')) return true;
  return STATIC_FILE.test(pathname) && !PAGE_ROUTES.has(pathname.split('/')[1]);
}
