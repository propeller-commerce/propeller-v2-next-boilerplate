import { NextResponse, type NextRequest } from 'next/server';
import { fetchVerifiedViewer } from '@/lib/auth/viewer';
import { isSameOriginJson } from '@/lib/http/sameOrigin';
import { contactLogin, type ContactLoginAction, type GraphQLCall } from '@/lib/account/contactLogin';
import { LOCALES } from '@/locales/_locales';

// Authorization settings: a manager creates (POST) or removes (DELETE) a contact's login.
// Body { companyId, contactId, language? }. Checks and tests: lib/account/contactLogin.ts.

const upstream =
  (apikey: string): GraphQLCall =>
  async (query, variables) => {
    const res = await fetch(process.env.BOILERPLATE_GRAPHQL_ENDPOINT || '', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`upstream ${res.status}`);
    return res.json();
  };

async function handle(req: NextRequest, action: ContactLoginAction): Promise<Response> {
  if (!isSameOriginJson(req, process.env.NEXT_PUBLIC_SITE_URL)) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const editorKey = process.env.BOILERPLATE_ORDER_EDITOR_API_KEY;
  if (!editorKey) return NextResponse.json({ error: 'not configured' }, { status: 503 });
  const body = await req.json().catch(() => null);
  const result = await contactLogin(action, body, {
    // Uncached: a manager demoted a minute ago must not still run the elevated mutations.
    viewer: await fetchVerifiedViewer(req.cookies.get('access_token')?.value),
    editor: upstream(editorKey),
    storefront: upstream(process.env.BOILERPLATE_API_KEY || ''),
    languages: LOCALES,
  });
  return NextResponse.json(result.body, { status: result.status });
}

export const POST = (req: NextRequest) => handle(req, 'create');
export const DELETE = (req: NextRequest) => handle(req, 'delete');
