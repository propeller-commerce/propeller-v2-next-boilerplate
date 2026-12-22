import { NextResponse, type NextRequest } from 'next/server';
import { register, type GraphQLCall } from '@/lib/account/register';
import { setSessionCookies } from '@/lib/auth/sessionCookies';
import { clientIp } from '@/lib/http/clientIp';
import { isSameOriginJson } from '@/lib/http/sameOrigin';
import { createRateLimiter, hourlyLimit } from '@/lib/form-protection/rateLimit';
import {
  PUNCHOUT_COOKIE,
  PUNCHOUT_FLAG_COOKIE,
  PUNCHOUT_PENDING_COOKIE,
  clearPunchoutCookies,
} from '@/lib/punchout-session/session';
import { LOCALES } from '@/locales/_locales';

// Self-registration (RegisterForm onRegisterSubmit): one request, run server-side. Checks and tests:
// lib/account/register.ts.

const MAX_BODY_BYTES = 16 * 1024;

// Each registration creates an account (and a company) in Propeller: per IP, and in total on a
// limiter of its own so a flood of per-IP keys can't evict the total.
const perIpLimiter = createRateLimiter();
const totalLimiter = createRateLimiter({ maxKeys: 10 });
const PER_IP = hourlyLimit(process.env.REGISTRATION_LIMIT_PER_IP, 5);
const TOTAL = hourlyLimit(process.env.REGISTRATION_LIMIT_TOTAL, 30);

const upstream =
  (apikey: string, bearer?: string): GraphQLCall =>
  async (query, variables) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', apikey };
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    const res = await fetch(process.env.BOILERPLATE_GRAPHQL_ENDPOINT || '', {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(15_000),
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`upstream ${res.status}`);
    return res.json();
  };

export async function POST(req: NextRequest): Promise<Response> {
  if (!isSameOriginJson(req, process.env.NEXT_PUBLIC_SITE_URL)) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  // Guests only: a signed-in visitor registering would silently switch accounts.
  if (req.cookies.get('access_token')?.value?.trim()) {
    return NextResponse.json({ error: 'You are already signed in' }, { status: 409 });
  }
  // In bytes; a declared length over the cap is refused before the body is read.
  if (Number(req.headers.get('content-length') ?? '') > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'payload too large' }, { status: 413 });
  }
  const raw = await req.text();
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return NextResponse.json({ error: 'payload too large' }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'invalid JSON body' }, { status: 400 });
  }

  const ip = clientIp(req.headers);
  const editorKey = process.env.BOILERPLATE_ORDER_EDITOR_API_KEY;
  const storefrontKey = process.env.BOILERPLATE_API_KEY || '';
  const result = await register(body, {
    // Without it a contact gets 503; a customer runs on the storefront key alone.
    editor: editorKey ? upstream(editorKey) : undefined,
    storefront: (bearer) => upstream(storefrontKey, bearer),
    languages: LOCALES,
    // Called once the input is valid: junk posts don't use up the quota.
    admit: () => perIpLimiter.hit(`register:${ip}`, PER_IP).ok && totalLimiter.hit('register', TOTAL).ok,
  });
  const res = NextResponse.json(result.body, { status: result.status });
  if (result.session) {
    setSessionCookies(res, result.session.accessToken, result.session.refreshToken);
    // A new account ends any punchout session in this browser, as any other sign-in does.
    if ([PUNCHOUT_COOKIE, PUNCHOUT_FLAG_COOKIE, PUNCHOUT_PENDING_COOKIE].some((n) => req.cookies.has(n))) {
      clearPunchoutCookies(res);
    }
  }
  return res;
}
