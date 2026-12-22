import { randomBytes } from 'node:crypto';
import type { VerifiedViewer } from '../auth/viewer.ts';

/**
 * An authorization manager gives a company contact a webshop login, or removes one (PWP-1106).
 *
 * The mutations run only under the order-editor key, so everything is checked here first: the
 * verified viewer manages `companyId`, the contact belongs to it, every company the contact is in
 * is one the viewer manages (a login is global: it opens or closes every company of the contact),
 * and it isn't the manager's own row. Only `contactId` is selected from contactCreateAccount: its
 * response also carries a session for the contact, which must never reach the manager's browser.
 */

export type ContactLoginAction = 'create' | 'delete';

/** One GraphQL call upstream. Throws on a transport failure or a non-2xx answer. */
export type GraphQLCall = (
  query: string,
  variables: Record<string, unknown>,
) => Promise<{ data?: Record<string, unknown> | null; errors?: unknown[] }>;

export interface ContactLoginDeps {
  viewer: VerifiedViewer | null;
  /** Order-editor key, no Bearer: the only key the backend accepts for these mutations. */
  editor: GraphQLCall;
  /** Storefront key: sends the set-password mail, as the forgot-password page does. */
  storefront: GraphQLCall;
  /** The shop's locales, lower case: the languages the set-password mail may go out in. */
  languages: readonly string[];
  /** The account's first password. Nobody learns it: the contact sets their own from the mail. */
  password?: () => string;
  warn?: (message: string) => void;
}

export interface ContactLoginResult {
  status: number;
  body: { ok: true; mailSent?: boolean } | { error: string };
}

// ponytail: the first 100 companies of a contact, as in VIEWER_QUERY.
export const CONTACT_QUERY = `query contactLoginTarget($id: Int!) {
  contact(id: $id) {
    contactId
    email
    login
    primaryLanguage
    company { companyId }
    companies(input: { page: 1, offset: 100 }) { items { companyId } }
  }
}`;
export const CREATE_MUTATION = `mutation contactLoginCreate($id: Int!, $input: CreateAccountInput) {
  contactCreateAccount(id: $id, input: $input) { contact { ... on Contact { contactId } } }
}`;
export const DELETE_MUTATION = `mutation contactLoginDelete($id: Int!) { contactDeleteAccount(id: $id) }`;
export const MAIL_MUTATION = `mutation contactLoginMail($input: PasswordRecoveryLinkInput!) {
  triggerPasswordSendResetEmailEvent(input: $input)
}`;

const toId = (raw: unknown): number | null =>
  typeof raw === 'number' && Number.isInteger(raw) && raw > 0 && raw <= Number.MAX_SAFE_INTEGER ? raw : null;

const fail = (status: number, error: string): ContactLoginResult => ({ status, body: { error } });

interface TargetContact {
  email?: unknown;
  login?: unknown;
  primaryLanguage?: unknown;
  company?: { companyId?: unknown } | null;
  companies?: { items?: Array<{ companyId?: unknown } | null> | null } | null;
}

const hasLogin = (contact: TargetContact | null): boolean => typeof contact?.login === 'string' && contact.login !== '';

function companiesOf(contact: TargetContact): unknown[] {
  return [contact.company?.companyId, ...(contact.companies?.items ?? []).map((c) => c?.companyId)].filter(
    (id) => id !== undefined && id !== null,
  );
}

/** The contact, null when it doesn't exist. Throws on any other upstream failure. */
async function readContact(deps: ContactLoginDeps, id: number): Promise<TargetContact | null> {
  const res = await deps.editor(CONTACT_QUERY, { id });
  const contact = (res.data?.contact as TargetContact | null | undefined) ?? null;
  if (contact) return contact;
  const codes = (res.errors ?? []).map((e) => (e as { extensions?: { code?: unknown } } | null)?.extensions?.code);
  if (codes.length && codes.every((c) => c === 'CONTACT_NOT_FOUND_ERROR')) return null;
  throw new Error(`contact read failed: ${codes.join(',') || 'no data'}`);
}

/** A shop language for the mail: the contact's own, else the manager's, else the backend default. */
function mailLanguage(contact: TargetContact, requested: unknown, languages: readonly string[]): string | undefined {
  for (const raw of [contact.primaryLanguage, requested]) {
    const lang = typeof raw === 'string' ? raw.toLowerCase() : '';
    if (languages.includes(lang)) return lang;
  }
  return undefined;
}

export async function contactLogin(
  action: ContactLoginAction,
  body: unknown,
  deps: ContactLoginDeps,
): Promise<ContactLoginResult> {
  const warn = deps.warn ?? console.warn;
  const input = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const companyId = toId(input.companyId);
  const contactId = toId(input.contactId);
  if (!companyId || !contactId) return fail(400, 'companyId and contactId are required');

  const viewer = deps.viewer;
  if (!viewer) return fail(401, 'login required');
  if (viewer.type !== 'Contact' || !viewer.managerCompanyIds.includes(companyId)) return fail(403, 'forbidden');
  // A manager never changes their own login here.
  if (viewer.userId === contactId) return fail(403, 'forbidden');

  let contact: TargetContact | null;
  try {
    contact = await readContact(deps, contactId);
  } catch (e) {
    // A key without the right to read contacts must not look like "not found". No PII in the log.
    warn(`contact login: ${(e as Error).message}`);
    return fail(502, 'upstream error');
  }
  const companies = contact ? companiesOf(contact) : [];
  // Another company's contact gets the same answer as a missing one.
  if (!contact || !companies.includes(companyId)) return fail(404, 'contact not found');
  if (!companies.every((id) => viewer.managerCompanyIds.includes(id as number))) {
    return fail(403, 'contact also belongs to a company you do not manage');
  }

  if (action === 'delete') {
    if (!hasLogin(contact)) return fail(409, 'contact has no login');
    try {
      const res = await deps.editor(DELETE_MUTATION, { id: contactId });
      if (res.data?.contactDeleteAccount !== true) return fail(502, 'upstream error');
    } catch {
      return fail(502, 'upstream error');
    }
    return { status: 200, body: { ok: true } };
  }

  if (hasLogin(contact)) return fail(409, 'contact already has a login');
  const email = typeof contact.email === 'string' ? contact.email.trim() : '';
  if (!email) return fail(422, 'contact has no email address');

  const password = (deps.password ?? (() => randomBytes(24).toString('base64url')))();
  let created = false;
  try {
    const res = await deps.editor(CREATE_MUTATION, { id: contactId, input: { password } });
    const answer = (res.data?.contactCreateAccount as { contact?: { contactId?: unknown } | null } | null)?.contact;
    created = answer?.contactId === contactId;
  } catch {
    created = false;
  }
  if (!created) {
    // The answer can be lost after the account was made (a timeout, a partial error). Look again,
    // or the contact keeps a login nobody knows the password of, and a retry only gets a 409.
    try {
      created = hasLogin(await readContact(deps, contactId));
    } catch {
      created = false;
    }
    if (!created) return fail(502, 'upstream error');
  }

  // The login exists now: a failed mail doesn't undo it. The contact can still use "forgot password".
  const language = mailLanguage(contact, input.language, deps.languages);
  let mailSent = false;
  try {
    const res = await deps.storefront(MAIL_MUTATION, { input: { email, ...(language ? { language } : {}) } });
    mailSent = res.data?.triggerPasswordSendResetEmailEvent === true;
  } catch {
    mailSent = false;
  }
  // No address in the log (PWP-1141).
  if (!mailSent) warn(`contact login: set-password mail for contact ${contactId} not sent`);
  return { status: 200, body: { ok: true, mailSent } };
}
