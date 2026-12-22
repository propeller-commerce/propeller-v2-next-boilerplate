import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTACT_QUERY,
  CREATE_MUTATION,
  DELETE_MUTATION,
  MAIL_MUTATION,
  contactLogin,
  type ContactLoginDeps,
  type GraphQLCall,
} from './contactLogin.ts';

// Run with:  npm test

const manager = { type: 'Contact' as const, userId: 1, companyId: 37, companyIds: [37], managerCompanyIds: [37] };
const target = (over: Record<string, unknown> = {}) => ({
  contactId: 5,
  email: 'five@shop.test',
  login: null,
  primaryLanguage: null,
  company: { companyId: 37 },
  companies: { items: [{ companyId: 37 }] },
  ...over,
});

type Answers = {
  read?: { data?: unknown; errors?: unknown[] };
  // 'lost': the account is made upstream, but the call throws (a timeout).
  create?: unknown;
  delete?: unknown;
  mail?: unknown;
};

function setup(contact: Record<string, unknown> | null = target(), answers: Answers = {}) {
  const state = { contact };
  const calls: Array<{ key: string; query: string; variables: Record<string, unknown> }> = [];
  const call =
    (key: string): GraphQLCall =>
    async (query, variables) => {
      calls.push({ key, query, variables });
      const answer = (name: keyof Answers, fallback: unknown) => (name in answers ? answers[name] : fallback);
      if (query === CONTACT_QUERY) {
        if (answers.read) return answers.read as never;
        return state.contact
          ? { data: { contact: state.contact } }
          : { data: null, errors: [{ message: 'not found', extensions: { code: 'CONTACT_NOT_FOUND_ERROR' } }] };
      }
      if (query === CREATE_MUTATION) {
        const made = () => (state.contact = { ...state.contact, login: state.contact?.email });
        if (answers.create === 'lost') {
          made();
          throw new Error('timeout');
        }
        const result = answer('create', { contact: { contactId: variables.id } });
        if (result) made();
        return { data: { contactCreateAccount: result } };
      }
      if (query === DELETE_MUTATION) return { data: { contactDeleteAccount: answer('delete', true) } };
      if (query === MAIL_MUTATION) return { data: { triggerPasswordSendResetEmailEvent: answer('mail', true) } };
      throw new Error('unexpected query');
    };
  const warnings: string[] = [];
  const deps: ContactLoginDeps = {
    viewer: manager,
    editor: call('editor'),
    storefront: call('storefront'),
    languages: ['en', 'nl'],
    password: () => 'secret',
    warn: (m) => warnings.push(m),
  };
  return { calls, deps, warnings };
}

const body = { companyId: 37, contactId: 5 };

test('a manager creates a login for a contact of their company; the contact gets the set-password mail', async () => {
  const { calls, deps } = setup();
  const res = await contactLogin('create', { ...body, language: 'EN' }, deps);
  assert.deepEqual(res, { status: 200, body: { ok: true, mailSent: true } });
  assert.deepEqual(
    calls.map((c) => [c.key, c.query]),
    [
      ['editor', CONTACT_QUERY],
      ['editor', CREATE_MUTATION],
      ['storefront', MAIL_MUTATION],
    ],
  );
  assert.deepEqual(calls[1].variables, { id: 5, input: { password: 'secret' } });
  assert.deepEqual(calls[2].variables, { input: { email: 'five@shop.test', language: 'en' } });
});

test('the mail goes out in the contact’s own language when the shop has it', async () => {
  let s = setup(target({ primaryLanguage: 'NL' }));
  await contactLogin('create', { ...body, language: 'en' }, s.deps);
  assert.deepEqual(s.calls[2].variables, { input: { email: 'five@shop.test', language: 'nl' } });
  // Not a shop language, and neither is the manager's: the backend default.
  s = setup(target({ primaryLanguage: 'DE' }));
  await contactLogin('create', { ...body, language: 'xx' }, s.deps);
  assert.deepEqual(s.calls[2].variables, { input: { email: 'five@shop.test' } });
});

test('the create response selects only the contact id, never the session', () => {
  assert.doesNotMatch(CREATE_MUTATION, /session|accessToken|refreshToken/);
});

test('a manager removes another contact login', async () => {
  const { calls, deps } = setup(target({ login: 'five@shop.test' }));
  assert.deepEqual(await contactLogin('delete', body, deps), { status: 200, body: { ok: true } });
  assert.deepEqual(calls.map((c) => c.query), [CONTACT_QUERY, DELETE_MUTATION]);
});

test('nobody but the active company manager reaches the elevated key', async () => {
  for (const viewer of [
    null,
    { type: 'Customer' as const, userId: 9 },
    { ...manager, managerCompanyIds: [] },
    { ...manager, managerCompanyIds: [38] },
  ]) {
    const { calls, deps } = setup();
    const res = await contactLogin('create', body, { ...deps, viewer });
    assert.equal(res.status, viewer ? 403 : 401);
    assert.equal(calls.length, 0);
  }
});

test('a manager cannot create or remove their own login', async () => {
  for (const action of ['create', 'delete'] as const) {
    const { calls, deps } = setup(target({ contactId: 1 }));
    assert.equal((await contactLogin(action, { companyId: 37, contactId: 1 }, deps)).status, 403);
    assert.equal(calls.length, 0);
  }
});

test('a contact of another company is not found, and nothing is changed', async () => {
  const other = target({ company: { companyId: 99 }, companies: { items: [{ companyId: 99 }] } });
  for (const contact of [other, null]) {
    const { calls, deps } = setup(contact);
    assert.equal((await contactLogin('delete', body, deps)).status, 404);
    assert.deepEqual(calls.map((c) => c.query), [CONTACT_QUERY]);
  }
});

test('a contact who is also in a company the manager does not manage is refused: a login is global', async () => {
  const shared = target({ login: 'five@shop.test', companies: { items: [{ companyId: 37 }, { companyId: 99 }] } });
  for (const action of ['create', 'delete'] as const) {
    const { calls, deps } = setup(action === 'create' ? { ...shared, login: null } : shared);
    assert.equal((await contactLogin(action, body, deps)).status, 403);
    assert.deepEqual(calls.map((c) => c.query), [CONTACT_QUERY]);
  }
  // Every company of the contact managed by the viewer: allowed.
  const { deps } = setup({ ...shared, login: null });
  const both = { ...manager, managerCompanyIds: [37, 99] };
  assert.equal((await contactLogin('create', body, { ...deps, viewer: both })).status, 200);
});

test('ids must be positive integers', async () => {
  for (const bad of [null, {}, { companyId: '37', contactId: 5 }, { companyId: 37, contactId: 0 }, { companyId: 37, contactId: 1.5 }]) {
    const { calls, deps } = setup();
    assert.equal((await contactLogin('create', bad, deps)).status, 400);
    assert.equal(calls.length, 0);
  }
});

test('create needs a contact without a login and with an email; delete needs a login', async () => {
  let s = setup(target({ login: 'five@shop.test' }));
  assert.equal((await contactLogin('create', body, s.deps)).status, 409);
  s = setup(target({ email: '  ' }));
  assert.equal((await contactLogin('create', body, s.deps)).status, 422);
  s = setup(target());
  assert.equal((await contactLogin('delete', body, s.deps)).status, 409);
  assert.deepEqual(s.calls.map((c) => c.query), [CONTACT_QUERY]);
});

test('a create whose answer was lost after the account was made still sends the mail', async () => {
  const { calls, deps } = setup(target(), { create: 'lost' });
  assert.deepEqual(await contactLogin('create', body, deps), { status: 200, body: { ok: true, mailSent: true } });
  assert.deepEqual(calls.map((c) => c.query), [CONTACT_QUERY, CREATE_MUTATION, CONTACT_QUERY, MAIL_MUTATION]);
});

test('a failed mutation is an upstream error; a failed mail keeps the login and is logged without the address', async () => {
  // Nothing was made: the second look finds no login either.
  let s = setup(target(), { create: null });
  assert.equal((await contactLogin('create', body, s.deps)).status, 502);
  assert.ok(!s.calls.some((c) => c.query === MAIL_MUTATION));
  s = setup(target({ login: 'x' }), { delete: false });
  assert.equal((await contactLogin('delete', body, s.deps)).status, 502);

  s = setup(target(), { mail: false });
  assert.deepEqual(await contactLogin('create', body, s.deps), { status: 200, body: { ok: true, mailSent: false } });
  assert.equal(s.warnings.length, 1);
  assert.doesNotMatch(s.warnings[0], /@/);
});

test('a contact read that fails for any reason but "not found" is a 502, not a 404', async () => {
  const s = setup(target(), { read: { data: null, errors: [{ message: 'Forbidden resource', extensions: { code: 'FORBIDDEN' } }] } });
  assert.equal((await contactLogin('delete', body, s.deps)).status, 502);
  assert.equal(s.warnings.length, 1);
});

test('an upstream that throws is a 502, not a crash', async () => {
  const { deps } = setup();
  const res = await contactLogin('create', body, {
    ...deps,
    editor: async () => {
      throw new Error('down');
    },
  });
  assert.equal(res.status, 502);
});
