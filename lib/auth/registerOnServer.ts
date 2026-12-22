import { Contact, Customer, UserService, type ViewerVariables } from '@propeller-commerce/propeller-sdk-v2';
import { toPlain, type RegisterSubmitRequest } from '@propeller-commerce/propeller-v2-react-ui';
import { graphqlClient } from '@/lib/api';
import { config } from '@/data/config';

/**
 * RegisterForm `onRegisterSubmit`: one POST to /api/register, which registers server-side and sets the
 * session cookies. Resolves to the signed-in viewer (as AuthContext loads it), or null when the
 * account is not signed in; throws the route's message on failure. Signed in but the viewer can't be
 * read: loads `accountHref` (the cookies are set) and never resolves.
 */
export async function registerOnServer(
  request: RegisterSubmitRequest,
  accountHref: string,
): Promise<Contact | Customer | null> {
  const res = await fetch('/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  const body = (await res.json().catch(() => ({}))) as { signedIn?: boolean; error?: unknown };
  if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Registration failed');
  if (!body.signedIn) return null;

  const viewer = await new UserService(graphqlClient).getViewer({
    companyAttributesInput: { attributeDescription: { names: config.companyTrackAttributes } },
    customerAttributesInput: { attributeDescription: { names: config.customerTrackAttributes } },
    contactPAConfigInput: config.contactPAConfigInput,
    contactCompaniesSearchInput: config.contactCompaniesSearchInput,
  } as ViewerVariables).catch(() => null);
  if (viewer) return toPlain(viewer) as Contact | Customer;
  // The account exists and is signed in: a form error or the login page would invite a retry (409).
  window.location.assign(accountHref);
  return new Promise<never>(() => {});
}
