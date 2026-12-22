import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPANY_ADDRESS_CREATE,
  COMPANY_CONTACTS,
  COMPANY_CREATE,
  COMPANY_DELETE,
  CONTACT_DELETE,
  CONTACT_DELETE_ACCOUNT,
  CONTACT_REGISTER,
  CONTACT_WELCOME,
  CUSTOMER_ADDRESS_CREATE,
  CUSTOMER_DELETE,
  CUSTOMER_DELETE_ACCOUNT,
  CUSTOMER_REGISTER,
  CUSTOMER_WELCOME,
  LOGIN,
  proxyRegistrationRefusal,
  register,
  type GraphQLCall,
} from './register.ts';

type Call = { key: string; query: string; variables: Record<string, unknown> };
type Answer = { data?: Record<string, unknown> | null; errors?: unknown[] } | Error;

const SESSION = { accessToken: 'REG-AT', refreshToken: 'REG-RT' };
const LOGIN_SESSION = { accessToken: 'LOGIN-AT', refreshToken: 'LOGIN-RT' };

const DEFAULTS: Record<string, Answer> = {
  [COMPANY_CREATE]: { data: { companyCreate: { companyId: 11 } } },
  [CONTACT_REGISTER]: { data: { contactRegister: { contact: { contactId: 21 }, session: SESSION } } },
  [CUSTOMER_REGISTER]: { data: { customerRegister: { customer: { customerId: 31 }, session: SESSION } } },
  [COMPANY_ADDRESS_CREATE]: { data: { companyAddressCreate: { id: 1 } } },
  [CUSTOMER_ADDRESS_CREATE]: { data: { customerAddressCreate: { id: 2 } } },
  [LOGIN]: { data: { login: { session: LOGIN_SESSION } } },
  [CONTACT_WELCOME]: { data: { triggerContactSendWelcomeEmailEvent: true } },
  [CUSTOMER_WELCOME]: { data: { triggerCustomerSendWelcomeEmailEvent: true } },
  [COMPANY_DELETE]: { data: { companyDelete: true } },
  [CONTACT_DELETE]: { data: { contactDelete: true } },
  [CUSTOMER_DELETE]: { data: { customerDelete: true } },
  [CONTACT_DELETE_ACCOUNT]: { data: { contactDeleteAccount: true } },
  [CUSTOMER_DELETE_ACCOUNT]: { data: { customerDeleteAccount: true } },
  [COMPANY_CONTACTS]: { data: { company: { contacts: { items: [] } } } },
};

function setup(answers: Record<string, Answer> = {}) {
  const calls: Call[] = [];
  const warnings: string[] = [];
  const call =
    (key: string): GraphQLCall =>
    async (query, variables) => {
      calls.push({ key, query, variables });
      const answer = answers[query] ?? DEFAULTS[query];
      if (answer instanceof Error) throw answer;
      return answer ?? { data: null };
    };
  const deps = {
    editor: call('editor'),
    storefront: (bearer?: string) => call(bearer ? `storefront+${bearer}` : 'storefront'),
    languages: ['en', 'nl'] as const,
    warn: (m: string) => warnings.push(m),
  };
  const steps = () => calls.map((c) => [c.key, c.query]);
  return { calls, warnings, deps, steps };
}

const PERSON = { email: 'new@example.com', firstName: 'New', lastName: 'User', password: 'secret-pw' };
const ADDRESS = { street: 'Main', number: '1', postalCode: '1000AA', city: 'Amsterdam', country: 'nl' };
const contactBody = (input: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  userType: 'Contact',
  input: { ...PERSON, companyName: 'Acme', ...input },
  preferredLanguage: 'EN',
  ...extra,
});

test('a contact: company, contact and addresses with the order-editor key, then mail and sign-in', async () => {
  const s = setup();
  const res = await register(contactBody({ ...ADDRESS, sameDeliveryAsBilling: true }), s.deps);

  assert.deepEqual(res, { status: 200, body: { ok: true, signedIn: true }, session: LOGIN_SESSION });
  assert.deepEqual(s.steps(), [
    ['editor', COMPANY_CREATE],
    ['editor', CONTACT_REGISTER],
    ['editor', COMPANY_ADDRESS_CREATE],
    ['editor', COMPANY_ADDRESS_CREATE],
    ['storefront+REG-AT', CONTACT_WELCOME],
    ['storefront', LOGIN],
  ]);
  const contact = s.calls[1].variables.input as Record<string, unknown>;
  assert.equal(contact.parentId, 11);
  assert.equal(contact.primaryLanguage, 'EN');
  const [invoice, delivery] = [s.calls[2], s.calls[3]].map((c) => c.variables.input as Record<string, unknown>);
  assert.equal(invoice.type, 'invoice');
  assert.equal(invoice.country, 'NL');
  assert.equal(invoice.companyId, 11);
  assert.deepEqual({ ...delivery, type: 'invoice' }, invoice);
});

test('only the allowlisted fields reach the company: nothing ties it to an existing one', async () => {
  const s = setup();
  await register(contactBody({ debtorId: 'D1', parentId: 5, vatNumber: 'NL1', notes: 'x' }), s.deps);
  assert.deepEqual(s.calls[0].variables.input, { name: 'Acme', taxNumber: 'NL1', email: 'new@example.com' });
  assert.equal((s.calls[1].variables.input as Record<string, unknown>).parentId, 11);
});

test('a customer registers with the storefront key and adds the addresses as the new customer', async () => {
  const s = setup();
  const res = await register(
    { userType: 'Customer', input: { ...PERSON, ...ADDRESS, deliveryStreet: 'Side', deliveryPostalCode: '2000BB', deliveryCity: 'Utrecht' } },
    s.deps,
  );
  assert.deepEqual(res.body, { ok: true, signedIn: true });
  assert.deepEqual(s.steps(), [
    ['storefront', CUSTOMER_REGISTER],
    ['storefront+REG-AT', CUSTOMER_ADDRESS_CREATE],
    ['storefront+REG-AT', CUSTOMER_ADDRESS_CREATE],
    ['storefront+REG-AT', CUSTOMER_WELCOME],
    ['storefront', LOGIN],
  ]);
  const delivery = s.calls[2].variables.input as Record<string, unknown>;
  assert.equal(delivery.street, 'Side');
  assert.equal(delivery.country, 'NL');
  assert.equal(delivery.customerId, 31);
});

test('a failed address undoes the login, the contact and the company, so a retry can use the same email', async () => {
  const s = setup({ [COMPANY_ADDRESS_CREATE]: { data: null, errors: [{ message: 'Forbidden resource' }] } });
  const res = await register(contactBody(ADDRESS), s.deps);

  assert.deepEqual(res, { status: 502, body: { error: 'Registration failed' } });
  assert.deepEqual(
    s.calls.slice(-3).map((c) => [c.key, c.query, c.variables]),
    [
      ['editor', CONTACT_DELETE_ACCOUNT, { id: 21 }],
      ['editor', CONTACT_DELETE, { id: 21 }],
      ['editor', COMPANY_DELETE, { id: 11 }],
    ],
  );
  assert.ok(!s.steps().some(([, q]) => q === LOGIN || q === CONTACT_WELCOME || q === COMPANY_CONTACTS));
});

test('a contact created without its id coming back is found in the new company and undone', async () => {
  const s = setup({
    [CONTACT_REGISTER]: new Error('timeout'),
    [COMPANY_CONTACTS]: { data: { company: { contacts: { items: [{ contactId: 22 }] } } } },
  });
  const res = await register(contactBody(), s.deps);

  assert.deepEqual(res, { status: 502, body: { error: 'Registration failed' } });
  assert.deepEqual(
    s.calls.slice(2).map((c) => [c.key, c.query, c.variables]),
    [
      ['editor', COMPANY_CONTACTS, { id: 11 }],
      ['editor', CONTACT_DELETE_ACCOUNT, { id: 22 }],
      ['editor', CONTACT_DELETE, { id: 22 }],
      ['editor', COMPANY_DELETE, { id: 11 }],
    ],
  );
});

test('a failed customer address undoes the login and the customer', async () => {
  const s = setup({ [CUSTOMER_ADDRESS_CREATE]: new Error('upstream 500') });
  await register({ userType: 'Customer', input: { ...PERSON, ...ADDRESS } }, s.deps);
  assert.deepEqual(
    s.calls.slice(-2).map((c) => [c.key, c.query, c.variables]),
    [
      ['editor', CUSTOMER_DELETE_ACCOUNT, { id: 31 }],
      ['editor', CUSTOMER_DELETE, { id: 31 }],
    ],
  );
  assert.deepEqual(s.warnings, ['register: customer registration failed at invoice address']);
});

test('without the order-editor key a customer registers and a contact gets 503', async () => {
  const s = setup();
  const res = await register({ userType: 'Customer', input: PERSON }, { ...s.deps, editor: undefined });
  assert.deepEqual(res.body, { ok: true, signedIn: true });

  const failing = setup({ [CUSTOMER_ADDRESS_CREATE]: new Error('upstream 500') });
  await register({ userType: 'Customer', input: { ...PERSON, ...ADDRESS } }, { ...failing.deps, editor: undefined });
  assert.ok(failing.warnings.includes('register: could not undo customer account 31'));
  assert.ok(failing.warnings.includes('register: could not undo customer 31'));

  const contact = setup();
  let admitted = false;
  const refused = await register(contactBody(), { ...contact.deps, editor: undefined, admit: () => (admitted = true) });
  assert.deepEqual(refused, { status: 503, body: { error: 'Registration is not available' } });
  assert.equal(contact.calls.length, 0);
  assert.equal(admitted, false);
});

test('only a valid registration counts against the limits', async () => {
  const s = setup();
  let hits = 0;
  const admit = () => ++hits <= 1;
  assert.equal((await register(contactBody({ email: 'junk' }), { ...s.deps, admit })).status, 400);
  assert.equal(hits, 0);
  assert.equal((await register(contactBody(), { ...s.deps, admit })).status, 200);
  const calls = s.calls.length;
  assert.deepEqual(await register(contactBody(), { ...s.deps, admit }), {
    status: 429,
    body: { error: 'Too many registrations, try again later' },
  });
  assert.equal(s.calls.length, calls);
});

test('a refused contact shows the API answer and removes the new company', async () => {
  const s = setup({ [CONTACT_REGISTER]: { data: null, errors: [{ message: 'Email already exists' }] } });
  const res = await register(contactBody(), s.deps);

  assert.deepEqual(res, { status: 422, body: { error: 'Email already exists' } });
  assert.deepEqual(s.steps().at(-1), ['editor', COMPANY_DELETE]);
});

test('what cannot be undone is logged by id, never by address', async () => {
  const s = setup({
    [COMPANY_ADDRESS_CREATE]: new Error('upstream 500'),
    [COMPANY_DELETE]: { data: { companyDelete: false } },
  });
  await register(contactBody(ADDRESS), s.deps);
  assert.ok(s.warnings.includes('register: could not undo company 11'));
  assert.ok(s.warnings.every((w) => !w.includes('@')));
});

test('without a password or auto-login nobody is signed in', async () => {
  for (const body of [contactBody({ password: '' }), contactBody({}, { autoLogin: false })]) {
    const s = setup();
    const res = await register(body, s.deps);
    assert.deepEqual(res, { status: 200, body: { ok: true, signedIn: false } });
    assert.ok(!s.steps().some(([, q]) => q === LOGIN));
  }
});

test('an account the API will not sign in yet stays registered', async () => {
  const s = setup({ [LOGIN]: { data: null, errors: [{ message: 'Account not approved' }] } });
  const res = await register(contactBody(), s.deps);
  assert.deepEqual(res, { status: 200, body: { ok: true, signedIn: false } });
  assert.ok(!s.steps().some(([, q]) => q === COMPANY_DELETE));
});

test('the welcome mail is optional and its failure keeps the account', async () => {
  const off = setup();
  await register(contactBody({}, { sendWelcomeEmail: false }), off.deps);
  assert.ok(!off.steps().some(([, q]) => q === CONTACT_WELCOME));

  const failing = setup({ [CONTACT_WELCOME]: new Error('timeout') });
  const res = await register(contactBody(), failing.deps);
  assert.deepEqual(res.body, { ok: true, signedIn: true });
  assert.deepEqual(failing.warnings, ['register: welcome mail for contact 21 not sent']);
});

test('the language is a shop locale, else the first one', async () => {
  const s = setup();
  await register(contactBody({}, { preferredLanguage: 'xx' }), s.deps);
  assert.equal((s.calls[1].variables.input as Record<string, unknown>).primaryLanguage, 'EN');
});

test('bad input is refused before anything is created', async () => {
  const cases: Array<[unknown, string]> = [
    [null, 'userType must be Contact or Customer'],
    [{ userType: 'Admin', input: PERSON }, 'userType must be Contact or Customer'],
    [contactBody({ companyName: ' ' }), 'companyName is required'],
    [contactBody({ email: 'not-an-email' }), 'A valid email address is required'],
    [contactBody({ gender: 'X' }), 'gender is invalid'],
    [contactBody({ firstName: 'x'.repeat(256) }), 'firstName is too long'],
    [contactBody({ lastName: 42 }), 'lastName must be text'],
    [contactBody({ ...ADDRESS, country: 'Netherlands' }), 'country must be a country code'],
    [contactBody({ password: 'x'.repeat(129) }), 'password is invalid'],
  ];
  for (const [body, error] of cases) {
    const s = setup();
    assert.deepEqual(await register(body, s.deps), { status: 400, body: { error } }, error);
    assert.equal(s.calls.length, 0);
  }
});

test('the proxy refuses company and customer registration from anyone, and a guest adding an address', () => {
  for (const field of ['companyCreate', 'customerRegister']) {
    assert.ok(proxyRegistrationRefusal(new Set([field]), false), field);
  }
  for (const field of ['companyAddressCreate', 'customerAddressCreate']) {
    assert.ok(proxyRegistrationRefusal(new Set([field]), true), field);
    assert.equal(proxyRegistrationRefusal(new Set([field]), false), null, field);
  }
  assert.equal(proxyRegistrationRefusal(new Set(['login', 'contactRegister']), true), null);
});
