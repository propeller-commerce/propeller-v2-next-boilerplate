/** Pages a closed shop shows to anyone: logging in, registering, resetting a password, magic links. */
const PUBLIC_PATHS = ['/login', '/register', '/forgot-password', '/reset-password', '/magic-login'];

/** Parse `PORTAL_PUBLIC_PATHS` (comma-separated paths) into clean absolute paths. */
export function parsePublicPaths(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((p) => p.trim().replace(/\/+$/, ''))
    .filter((p) => p.startsWith('/') && p.length > 1);
}

/** Whether an unprefixed path is public in a closed shop: a listed path or anything below it. */
export function isPublicPath(path: string, extra: readonly string[]): boolean {
  // A URL path arrives percent-encoded (/%C3%BCber); the configured paths are written as text (/über).
  let decoded = path;
  try {
    decoded = decodeURI(path);
  } catch {
    // Malformed escapes: compare as is.
  }
  return [...PUBLIC_PATHS, ...extra].some((p) => decoded === p || decoded.startsWith(p + '/'));
}

/**
 * Where a closed shop sends this request (login, with the page asked for), or null when it may pass.
 * `'reload'` for a router fetch (prefetch, RSC navigation; `navigation` false): the tab may still
 * believe it is signed in (a session lost or refused since), and a soft redirect to the login page
 * would bounce straight back. An empty answer makes the router load the page as a document instead.
 */
export function closedPortalRedirect(
  pathname: string,
  search: string,
  hasSession: boolean,
  localePrefixes: readonly string[],
  extra: readonly string[],
  navigation = true,
): { pathname: string; search: string } | 'reload' | null {
  const m = pathname.match(/^\/([a-z]{2})(\/|$)/);
  const prefix = m && localePrefixes.includes(m[1]) ? `/${m[1]}` : '';
  const bare = prefix ? pathname.slice(3) || '/' : pathname;
  if (hasSession || isPublicPath(bare, extra)) return null;
  if (!navigation) return 'reload';
  return { pathname: `${prefix}/login`, search: `?redirect=${encodeURIComponent(pathname + search)}` };
}
