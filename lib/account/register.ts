/**
 * Self-registration on the server (PWP-1151): RegisterForm posts the form once to /api/register.
 *
 * A contact needs a company, its contact and its addresses: mutations a storefront key limited to
 * its role may not run, so they run here with the order-editor key, on input built from an
 * allowlist. The new account is signed in here too; the route keeps the tokens in httpOnly cookies
 * and none of them reaches the browser. A step that fails undoes the steps before it, so a retry
 * with the same email works and no half-registered company is left behind.
 */

/** One GraphQL call upstream. Throws on a transport failure or a non-2xx answer. */
export type GraphQLCall = (
  query: string,
  variables: Record<string, unknown>,
) => Promise<{ data?: Record<string, unknown> | null; errors?: unknown[] }>;

export interface RegisterDeps {
  /**
   * Order-editor key, no Bearer: company, contact, company addresses and the undo calls. Unset, a
   * contact can't register (503); a customer can, and a failed one's undo is only logged.
   */
  editor?: GraphQLCall;
  /** Storefront key, with the new account's Bearer when given: customer, login, welcome mail. */
  storefront: (bearer?: string) => GraphQLCall;
  /** The shop's locales, lower case. */
  languages: readonly string[];
  /** Counts a valid registration against the limits; false refuses it (429). */
  admit?: () => boolean;
  warn?: (message: string) => void;
}

export interface RegisterSession {
  accessToken: string;
  refreshToken?: string;
}

export interface RegisterResult {
  status: number;
  body: { ok: true; signedIn: boolean } | { error: string };
  /** Set when the new account is signed in: the route stores it in the session cookies. */
  session?: RegisterSession;
}

export const COMPANY_CREATE = `mutation registerCompany($input: CreateCompanyInput!) {
  companyCreate(input: $input) { companyId }
}`;
export const CONTACT_REGISTER = `mutation registerContact($input: RegisterContactInput!) {
  contactRegister(input: $input) { contact { ... on Contact { contactId } } session { accessToken refreshToken } }
}`;
export const CUSTOMER_REGISTER = `mutation registerCustomer($input: RegisterCustomerInput!) {
  customerRegister(input: $input) { customer { ... on Customer { customerId } } session { accessToken refreshToken } }
}`;
export const COMPANY_ADDRESS_CREATE = `mutation registerCompanyAddress($input: CompanyAddressCreateInput!) {
  companyAddressCreate(input: $input) { id }
}`;
export const CUSTOMER_ADDRESS_CREATE = `mutation registerCustomerAddress($input: CustomerAddressCreateInput!) {
  customerAddressCreate(input: $input) { id }
}`;
export const LOGIN = `mutation registerLogin($input: LoginInput!) {
  login(input: $input) { session { accessToken refreshToken } }
}`;
export const CONTACT_WELCOME = `mutation registerContactWelcome($input: TriggerContactSendWelcomeEmailEventInput!) {
  triggerContactSendWelcomeEmailEvent(input: $input)
}`;
export const CUSTOMER_WELCOME = `mutation registerCustomerWelcome($input: TriggerCustomerSendWelcomeEmailEventInput!) {
  triggerCustomerSendWelcomeEmailEvent(input: $input)
}`;
export const COMPANY_DELETE = `mutation registerUndoCompany($id: Int!) { companyDelete(id: $id) }`;
export const CONTACT_DELETE = `mutation registerUndoContact($id: Int!) { contactDelete(id: $id) }`;
export const CUSTOMER_DELETE = `mutation registerUndoCustomer($id: Int!) { customerDelete(id: $id) }`;
// The login: contactDelete / customerDelete alone leave the email taken in the auth system.
export const CONTACT_DELETE_ACCOUNT = `mutation registerUndoContactAccount($id: Int!) { contactDeleteAccount(id: $id) }`;
export const CUSTOMER_DELETE_ACCOUNT = `mutation registerUndoCustomerAccount($id: Int!) { customerDeleteAccount(id: $id) }`;
export const COMPANY_CONTACTS = `query registerUndoContacts($id: Int!) { company(id: $id) { contacts { items { contactId } } } }`;

/**
 * Why /api/graphql refuses a document, or null. Registration runs only in /api/register: through the
 * proxy nobody creates a company or registers a customer (that would skip the registration limits)
 * and a guest adds no address. contactRegister is a manager's elevated call, checked in the proxy.
 */
export function proxyRegistrationRefusal(fields: ReadonlySet<string>, anonymous: boolean): string | null {
  if (fields.has('companyCreate') || fields.has('customerRegister')) return 'Forbidden: registration is not allowed here';
  if (anonymous && (fields.has('companyAddressCreate') || fields.has('customerAddressCreate'))) {
    return 'Forbidden: sign in to add an address';
  }
  return null;
}

// ── Input ────────────────────────────────────────────────────────────────────

const MAX_TEXT = 255;
const PERSON_FIELDS = ['firstName', 'middleName', 'lastName', 'phone'] as const;
const COMPANY_FIELDS = ['companyName', 'vatNumber', 'cocNumber'] as const;
const ADDRESS_FIELDS = ['street', 'number', 'numberExtension', 'postalCode', 'city'] as const;
const GENDERS = new Set(['M', 'F', 'U']);

export interface AddressFields {
  street: string;
  number?: string;
  numberExtension?: string;
  postalCode?: string;
  city?: string;
  country?: string;
}

export interface Registration {
  userType: 'Contact' | 'Customer';
  email: string;
  password?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  phone?: string;
  gender?: string;
  companyName?: string;
  vatNumber?: string;
  cocNumber?: string;
  invoice?: AddressFields;
  delivery?: AddressFields;
  language: string;
  autoLogin: boolean;
  sendWelcomeEmail: boolean;
}

class InputError extends Error {}

function text(raw: unknown, field: string): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') throw new InputError(`${field} must be text`);
  const value = raw.trim();
  if (value.length > MAX_TEXT) throw new InputError(`${field} is too long`);
  return value || undefined;
}

function address(input: Record<string, unknown>, prefix: '' | 'delivery'): AddressFields | undefined {
  const key = (f: string) => (prefix ? `${prefix}${f[0].toUpperCase()}${f.slice(1)}` : f);
  const fields: Record<string, string | undefined> = {};
  for (const f of ADDRESS_FIELDS) fields[f] = text(input[key(f)], key(f));
  const country = text(input[key('country')], key('country'))?.toUpperCase();
  if (country && !/^[A-Z]{2}$/.test(country)) throw new InputError(`${key('country')} must be a country code`);
  if (!fields.street) return undefined;
  return { ...(fields as Omit<AddressFields, 'street'>), street: fields.street, country };
}

/** The registration from a request body; throws InputError with a message for the visitor. */
export function parseRegistration(body: unknown, languages: readonly string[]): Registration {
  const req = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const input = req.input && typeof req.input === 'object' ? (req.input as Record<string, unknown>) : {};
  const userType = req.userType;
  if (userType !== 'Contact' && userType !== 'Customer') throw new InputError('userType must be Contact or Customer');

  const email = text(input.email, 'email');
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new InputError('A valid email address is required');
  }
  let password: string | undefined;
  if (input.password !== undefined && input.password !== null && input.password !== '') {
    if (typeof input.password !== 'string' || input.password.length > 128) throw new InputError('password is invalid');
    password = input.password;
  }
  const gender = text(input.gender, 'gender');
  if (gender && !GENDERS.has(gender)) throw new InputError('gender is invalid');

  const reg: Registration = {
    userType,
    email,
    password,
    gender,
    language: '',
    autoLogin: req.autoLogin !== false,
    sendWelcomeEmail: req.sendWelcomeEmail !== false,
  };
  for (const f of PERSON_FIELDS) reg[f] = text(input[f], f);
  if (userType === 'Contact') {
    for (const f of COMPANY_FIELDS) reg[f] = text(input[f], f);
    if (!reg.companyName) throw new InputError('companyName is required');
  }
  reg.invoice = address(input, '');
  if (reg.invoice) {
    reg.delivery = input.sameDeliveryAsBilling === true ? { ...reg.invoice } : address(input, 'delivery');
  }

  const lang = typeof req.preferredLanguage === 'string' ? req.preferredLanguage.toLowerCase() : '';
  reg.language = (languages.includes(lang) ? lang : languages[0] ?? 'nl').toUpperCase();
  return reg;
}

// ── Steps ────────────────────────────────────────────────────────────────────

/** A step that failed upstream; `message` is safe to show (the API's own answer to the input). */
class StepError extends Error {
  readonly step: string;
  readonly visitorMessage?: string;
  constructor(step: string, visitorMessage?: string) {
    super(step);
    this.step = step;
    this.visitorMessage = visitorMessage;
  }
}

function firstErrorMessage(errors: unknown[] | undefined): string | undefined {
  const message = (errors?.[0] as { message?: unknown } | undefined)?.message;
  return typeof message === 'string' && message ? message.slice(0, 200) : undefined;
}

/** Runs one call; returns `pick(data)` or throws StepError (with the API's message when `showError`). */
async function run<T>(
  step: string,
  call: GraphQLCall,
  query: string,
  variables: Record<string, unknown>,
  pick: (data: Record<string, unknown>) => T | undefined,
  showError = false,
): Promise<T> {
  let res: Awaited<ReturnType<GraphQLCall>>;
  try {
    res = await call(query, variables);
  } catch {
    throw new StepError(step);
  }
  const value = res.data ? pick(res.data) : undefined;
  if (value === undefined || value === null) throw new StepError(step, showError ? firstErrorMessage(res.errors) : undefined);
  return value;
}

const positiveId = (raw: unknown): number | undefined =>
  typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : undefined;

function addressInput(reg: Registration, fields: AddressFields, type: 'invoice' | 'delivery') {
  return {
    firstName: reg.firstName,
    lastName: reg.lastName,
    ...(reg.gender && { gender: reg.gender }),
    street: fields.street,
    number: fields.number,
    numberExtension: fields.numberExtension,
    postalCode: fields.postalCode ?? '',
    city: fields.city ?? '',
    country: fields.country ?? 'NL',
    type,
    isDefault: 'Y',
  };
}

function person(reg: Registration) {
  return {
    email: reg.email,
    ...(reg.password && { password: reg.password }),
    firstName: reg.firstName,
    ...(reg.middleName && { middleName: reg.middleName }),
    lastName: reg.lastName,
    ...(reg.phone && { phone: reg.phone }),
    ...(reg.gender && { gender: reg.gender }),
    primaryLanguage: reg.language,
  };
}

interface Created {
  companyId?: number;
  contactId?: number;
  customerId?: number;
  session?: RegisterSession;
}

const sessionOf = (raw: unknown): RegisterSession | undefined => {
  const s = raw as { accessToken?: unknown; refreshToken?: unknown } | null | undefined;
  if (typeof s?.accessToken !== 'string' || !s.accessToken) return undefined;
  return { accessToken: s.accessToken, ...(typeof s.refreshToken === 'string' && { refreshToken: s.refreshToken }) };
};

async function createContact(reg: Registration, editor: GraphQLCall, created: Created): Promise<void> {
  created.companyId = await run(
    'company',
    editor,
    COMPANY_CREATE,
    {
      input: {
        name: reg.companyName,
        ...(reg.vatNumber && { taxNumber: reg.vatNumber }),
        ...(reg.cocNumber && { cocNumber: reg.cocNumber }),
        email: reg.email,
        ...(reg.phone && { phone: reg.phone }),
      },
    },
    (d) => positiveId((d.companyCreate as { companyId?: unknown } | null)?.companyId),
    true,
  );
  const registered = await run(
    'contact',
    editor,
    CONTACT_REGISTER,
    { input: { ...person(reg), parentId: created.companyId } },
    (d) => d.contactRegister as { contact?: { contactId?: unknown } | null; session?: unknown } | undefined,
    true,
  );
  created.contactId = positiveId(registered.contact?.contactId);
  if (!created.contactId) throw new StepError('contact');
  created.session = sessionOf(registered.session);

  for (const [fields, type] of [
    [reg.invoice, 'invoice'],
    [reg.delivery, 'delivery'],
  ] as const) {
    if (!fields) continue;
    await run(
      `${type} address`,
      editor,
      COMPANY_ADDRESS_CREATE,
      { input: { ...addressInput(reg, fields, type), companyId: created.companyId } },
      (d) => d.companyAddressCreate,
    );
  }
}

async function createCustomer(reg: Registration, deps: RegisterDeps, created: Created): Promise<void> {
  const registered = await run(
    'customer',
    deps.storefront(),
    CUSTOMER_REGISTER,
    { input: person(reg) },
    (d) => d.customerRegister as { customer?: { customerId?: unknown } | null; session?: unknown } | undefined,
    true,
  );
  created.customerId = positiveId(registered.customer?.customerId);
  if (!created.customerId) throw new StepError('customer');
  created.session = sessionOf(registered.session);

  if (!reg.invoice) return;
  // Customer addresses are the customer's own: created as the new customer.
  if (!created.session) throw new StepError('customer session');
  for (const [fields, type] of [
    [reg.invoice, 'invoice'],
    [reg.delivery, 'delivery'],
  ] as const) {
    if (!fields) continue;
    await run(
      `${type} address`,
      deps.storefront(created.session.accessToken),
      CUSTOMER_ADDRESS_CREATE,
      { input: { ...addressInput(reg, fields, type), customerId: created.customerId } },
      (d) => d.customerAddressCreate,
    );
  }
}

/** The contacts of a company this registration created; [] (logged) when they can't be read. */
async function companyContactIds(
  companyId: number,
  editor: GraphQLCall | undefined,
  warn: (m: string) => void,
): Promise<number[]> {
  try {
    const res = await editor?.(COMPANY_CONTACTS, { id: companyId });
    const items = (res?.data?.company as { contacts?: { items?: unknown } } | null | undefined)?.contacts?.items;
    if (Array.isArray(items)) {
      return items
        .map((c) => positiveId((c as { contactId?: unknown } | null)?.contactId))
        .filter((id): id is number => id !== undefined);
    }
  } catch {
    // logged below
  }
  warn(`register: could not read the contacts of company ${companyId}`);
  return [];
}

type UndoStep = [what: string, query: string, id: number | undefined, field: string];

/** Deletes what a failed registration created, newest first. Logs what it could not delete. */
async function undo(created: Created, deps: RegisterDeps, warn: (m: string) => void): Promise<void> {
  // A new company but no contact id (a timeout after the API created the contact, or a null
  // contactRegister): the contact may exist all the same. Only this new company's contacts are read.
  const contactIds = created.contactId
    ? [created.contactId]
    : created.companyId
      ? await companyContactIds(created.companyId, deps.editor, warn)
      : [];
  // Each login before its record, or the email stays taken.
  const steps: UndoStep[] = [
    ...contactIds.flatMap((id): UndoStep[] => [
      ['contact account', CONTACT_DELETE_ACCOUNT, id, 'contactDeleteAccount'],
      ['contact', CONTACT_DELETE, id, 'contactDelete'],
    ]),
    ['customer account', CUSTOMER_DELETE_ACCOUNT, created.customerId, 'customerDeleteAccount'],
    ['customer', CUSTOMER_DELETE, created.customerId, 'customerDelete'],
    ['company', COMPANY_DELETE, created.companyId, 'companyDelete'],
  ];
  for (const [what, query, id, field] of steps) {
    if (!id) continue;
    let deleted: boolean;
    try {
      // No order-editor key (a customer may register without it): nothing is deleted, all is logged.
      deleted = (await deps.editor?.(query, { id }))?.data?.[field] === true;
    } catch {
      deleted = false;
    }
    // Ids only, no PII: an operator removes what is left.
    if (!deleted) warn(`register: could not undo ${what} ${id}`);
  }
}

// ── Registration ─────────────────────────────────────────────────────────────

export async function register(body: unknown, deps: RegisterDeps): Promise<RegisterResult> {
  const warn = deps.warn ?? console.warn;
  let reg: Registration;
  try {
    reg = parseRegistration(body, deps.languages);
  } catch (e) {
    if (e instanceof InputError) return { status: 400, body: { error: e.message } };
    throw e;
  }
  // A customer registers on the storefront key alone; a contact's company needs the order-editor key.
  const { editor } = deps;
  if (reg.userType === 'Contact' && !editor) return { status: 503, body: { error: 'Registration is not available' } };
  // Only a valid request counts against the limits.
  if (deps.admit && !deps.admit()) return { status: 429, body: { error: 'Too many registrations, try again later' } };

  const created: Created = {};
  try {
    if (reg.userType === 'Customer') await createCustomer(reg, deps, created);
    else if (editor) await createContact(reg, editor, created);
  } catch (e) {
    const step = e instanceof StepError ? e : new StepError('unknown');
    warn(`register: ${reg.userType.toLowerCase()} registration failed at ${step.step}`);
    await undo(created, deps, warn);
    return { status: step.visitorMessage ? 422 : 502, body: { error: step.visitorMessage ?? 'Registration failed' } };
  }

  // The account exists from here on: a failed mail or login doesn't undo it.
  const userId = created.contactId ?? created.customerId;
  if (reg.sendWelcomeEmail) {
    const contact = reg.userType === 'Contact';
    try {
      const res = await deps.storefront(created.session?.accessToken)(contact ? CONTACT_WELCOME : CUSTOMER_WELCOME, {
        input: { [contact ? 'contactId' : 'customerId']: userId, language: reg.language },
      });
      const field = contact ? 'triggerContactSendWelcomeEmailEvent' : 'triggerCustomerSendWelcomeEmailEvent';
      if (res.data?.[field] !== true) warn(`register: welcome mail for ${reg.userType.toLowerCase()} ${userId} not sent`);
    } catch {
      warn(`register: welcome mail for ${reg.userType.toLowerCase()} ${userId} not sent`);
    }
  }

  if (!reg.autoLogin || !reg.password) return { status: 200, body: { ok: true, signedIn: false } };
  let session: RegisterSession | undefined;
  try {
    const res = await deps.storefront()(LOGIN, { input: { email: reg.email, password: reg.password } });
    session = sessionOf((res.data?.login as { session?: unknown } | null)?.session);
  } catch {
    session = undefined;
  }
  // Registered, but the API won't sign the account in yet (e.g. it awaits approval): the visitor logs in later.
  if (!session) return { status: 200, body: { ok: true, signedIn: false } };
  return { status: 200, body: { ok: true, signedIn: true }, session };
}
