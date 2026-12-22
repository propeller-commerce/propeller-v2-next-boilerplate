type CookieWriter = {
  cookies: { set(name: string, value: string, options: Record<string, unknown>): unknown };
};

// Access token: refreshed on every sign-in. Refresh token: kept by /api/auth/refresh.
export const ACCESS_MAX_AGE = 60 * 60 * 8;
export const REFRESH_MAX_AGE = 60 * 60 * 24 * 30;

/** Stores a session in the httpOnly cookies the /api/graphql proxy reads; client JS never sees them. */
export function setSessionCookies(res: CookieWriter, accessToken: string, refreshToken?: string, accessMaxAge = ACCESS_MAX_AGE): void {
  const base = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' };
  res.cookies.set('access_token', accessToken, { ...base, maxAge: accessMaxAge });
  if (refreshToken) res.cookies.set('refresh_token', refreshToken, { ...base, maxAge: REFRESH_MAX_AGE });
}

/** The Set-Cookie headers setSessionCookies writes, in Next's format, for code that forwards headers. */
export function sessionSetCookieHeaders(accessToken: string, refreshToken?: string, accessMaxAge = ACCESS_MAX_AGE): string[] {
  const headers: string[] = [];
  const set = (name: string, value: string, o: Record<string, unknown>) => {
    const maxAge = o.maxAge as number;
    const attrs = [
      `Path=${o.path}`,
      `Expires=${new Date(Date.now() + maxAge * 1000).toUTCString()}`,
      `Max-Age=${maxAge}`,
      o.secure && 'Secure',
      o.httpOnly && 'HttpOnly',
      `SameSite=${o.sameSite}`,
    ];
    headers.push([`${name}=${encodeURIComponent(value)}`, ...attrs.filter(Boolean)].join('; '));
  };
  setSessionCookies({ cookies: { set } }, accessToken, refreshToken, accessMaxAge);
  return headers;
}
