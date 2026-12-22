import { NextResponse, type NextRequest } from 'next/server';
import { clientIp } from '@/lib/http/clientIp';
import { createRateLimiter } from '@/lib/form-protection/rateLimit';
import { createViolationLog, parseCspReports } from '@/lib/http/cspReport';

// CSP violation reports from the page policy (lib/http/csp.ts). Parsing and logging: lib/http/cspReport.ts.

const MAX_BODY_BYTES = 16 * 1024;
const limiter = createRateLimiter();
const RULE = { limit: 30, windowMs: 60_000 };
const logViolation = createViolationLog((line) => console.warn(line));

export async function POST(req: NextRequest): Promise<Response> {
  // Browsers send reports without credentials; nothing here is read back, so a 204 always.
  const done = new NextResponse(null, { status: 204 });
  // Size before the body is read, as in /api/track: a report always declares its length; without
  // one (or over the cap) it is dropped.
  const declared = Number(req.headers.get('content-length') || NaN);
  if (!Number.isFinite(declared) || declared > MAX_BODY_BYTES) return done;
  if (!limiter.hit(`csp:${clientIp(req.headers)}`, RULE).ok) return done;
  const raw = await req.text().catch(() => '');
  if (!raw || raw.length > MAX_BODY_BYTES) return done;
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return done;
  }
  for (const v of parseCspReports(body)) logViolation(v);
  return done;
}
