import test from 'node:test';
import assert from 'node:assert/strict';
import { createViewerLookup, fetchLimitViewer, fetchVerifiedViewer, fetchViewerFresh, getVerifiedViewer, toVerifiedViewer } from './viewer.ts';

// Run with:  npm test

const contact = {
  __typename: 'Contact',
  contactId: 73,
  company: { companyId: 37 },
  companies: { items: [{ companyId: 36 }, { companyId: 39 }] },
  purchaseAuthorizationConfigs: {
    items: [
      { purchaseRole: 'AUTHORIZATION_MANAGER', company: { companyId: 37 } },
      { purchaseRole: 'PURCHASER', company: { companyId: 39 } },
    ],
  },
};

test('contacts and customers are verified viewers; anyone else is not', () => {
  assert.deepEqual(toVerifiedViewer(contact), {
    type: 'Contact',
    userId: 73,
    companyId: 37,
    companyIds: [36, 39, 37],
    managerCompanyIds: [37],
    purchaserLimits: [{ companyId: 39, limit: 0 }],
  });
  assert.deepEqual(toVerifiedViewer({ __typename: 'Customer', customerId: 210 }), { type: 'Customer', userId: 210 });
  // The anonymous viewer, a missing id, a string id, nothing.
  assert.equal(toVerifiedViewer({ __typename: 'User' }), null);
  assert.equal(toVerifiedViewer({ __typename: 'Contact' }), null);
  assert.equal(toVerifiedViewer({ __typename: 'Contact', contactId: '73' }), null);
  assert.equal(toVerifiedViewer({ contactId: 73 }), null);
  assert.equal(toVerifiedViewer(null), null);
  // Lists that failed upstream come back empty, not as a crash.
  assert.deepEqual(toVerifiedViewer({ __typename: 'Contact', contactId: 1, companies: null }), {
    type: 'Contact',
    userId: 1,
    companyId: null,
    companyIds: [],
    managerCompanyIds: [],
  });
});

test('no token is anonymous and costs no lookup', async () => {
  let calls = 0;
  const viewer = createViewerLookup(async () => (calls++, contact));
  assert.equal(await viewer(undefined), null);
  assert.equal(await viewer(''), null);
  assert.equal(await viewer(null), null);
  // A blank cookie (`access_token=%09`) or header is no token either.
  for (const blank of ['\t', ' ', '\n\t ']) assert.equal(await viewer(blank), null);
  assert.equal(calls, 0);
});

test('the answer is cached per token until the ttl passes, anonymous answers too', async () => {
  let now = 0;
  const calls: string[] = [];
  const viewer = createViewerLookup(async (token) => (calls.push(token), token === 'c' ? contact : null), {
    ttlMs: 1000,
    now: () => now,
  });
  assert.equal((await viewer('c'))?.userId, 73);
  assert.equal(await viewer('forged'), null);
  await viewer('c');
  await viewer('forged');
  assert.deepEqual(calls, ['c', 'forged']);
  now = 1001;
  await viewer('c');
  assert.deepEqual(calls, ['c', 'forged', 'c']);
});

test('a failed lookup is anonymous (fail closed) and not cached', async () => {
  let fail = true;
  let calls = 0;
  const viewer = createViewerLookup(async () => {
    calls++;
    if (fail) throw new Error('upstream down');
    return contact;
  });
  assert.equal(await viewer('t'), null);
  fail = false;
  assert.equal((await viewer('t'))?.type, 'Contact');
  assert.equal(calls, 2);
});

test('orThrow tells a failed lookup apart from a token that is not a user', async () => {
  let answer: () => unknown = () => {
    throw new Error('upstream down');
  };
  const viewer = createViewerLookup(async () => answer());
  await assert.rejects(viewer('t', { orThrow: true }));
  answer = () => null;
  assert.equal(await viewer('t', { orThrow: true }), null);
  assert.equal(await viewer(undefined, { orThrow: true }), null);
});

test('the cache stays bounded', async () => {
  const viewer = createViewerLookup(async () => contact, { maxEntries: 2 });
  await viewer('a');
  await viewer('b');
  await viewer('c');
  assert.equal(viewer.size(), 2);
});

test('parallel requests for one token share a single lookup', async () => {
  let calls = 0;
  let release: () => void = () => {};
  const viewer = createViewerLookup(() => {
    calls++;
    return new Promise((resolve) => {
      release = () => resolve(contact);
    });
  });
  const pending = Array.from({ length: 8 }, () => viewer('t'));
  release();
  const results = await Promise.all(pending);
  assert.ok(results.every((v) => v?.userId === 73));
  assert.equal(calls, 1);
});

test('a purchaser contact carries its limit per company', () => {
  const v = toVerifiedViewer({
    __typename: 'Contact',
    contactId: 5,
    company: { companyId: 11 },
    purchaseAuthorizationConfigs: {
      items: [
        { purchaseRole: 'PURCHASER', authorizationLimit: 500, company: { companyId: 11 } },
        { purchaseRole: 'PURCHASER', company: { companyId: 12 } },
        { purchaseRole: 'AUTHORIZATION_MANAGER', authorizationLimit: 9, company: { companyId: 13 } },
      ],
    },
  });
  assert.deepEqual(v && 'purchaserLimits' in v ? v.purchaserLimits : null, [
    { companyId: 11, limit: 500 },
    { companyId: 12, limit: 0 },
  ]);
});

test('identity lookups keep a viewer despite sub-field errors; only the limit check is strict', async () => {
  const real = globalThis.fetch;
  const answer = (body: unknown, status = 200) => {
    globalThis.fetch = async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  try {
    // An error on the default company or the purchase configs: who it is is known, so the identity
    // lookups (getVerifiedViewer's cache shares this fetcher) keep the viewer; the limit check refuses.
    for (const path of [['viewer', 'purchaseAuthorizationConfigs'], ['viewer', 'company', 'companyId'], undefined]) {
      answer({ data: { viewer: contact }, errors: [{ message: 'failed', path }] });
      assert.equal((await fetchViewerFresh('t'))?.userId, 73, JSON.stringify(path));
      assert.equal((await fetchVerifiedViewer('t'))?.userId, 73, JSON.stringify(path));
      await assert.rejects(fetchLimitViewer('t'), JSON.stringify(path));
    }
    // UNAUTHENTICATED on a sub-field of a viewer that is there: not "no viewer", and strict for the limit.
    answer({ data: { viewer: contact }, errors: [{ message: 'no', path: ['viewer', 'purchaseAuthorizationConfigs'], extensions: { code: 'UNAUTHENTICATED' } }] });
    assert.equal((await fetchViewerFresh('t'))?.userId, 73);
    await assert.rejects(fetchLimitViewer('t'));
    // The companies list can't hide a limit: the viewer stands for everyone.
    answer({ data: { viewer: contact }, errors: [{ message: 'failed', path: ['viewer', 'companies', 'items'] }] });
    assert.equal((await fetchLimitViewer('t'))?.userId, 73);
    answer({ data: { viewer: contact } });
    assert.equal((await fetchLimitViewer('t'))?.userId, 73);
    // No answer: the fresh and the limit lookups throw, the others answer null.
    for (const [body, status] of [[{ errors: [{ message: 'down' }] }, 502], [{ message: 'Invalid API key in request' }, 401], ['<html>gateway</html>', 200], [{ errors: [{ message: 'boom' }] }, 200]] as const) {
      answer(body, status);
      await assert.rejects(fetchViewerFresh('t'), `${status}`);
      await assert.rejects(fetchLimitViewer('t'), `${status}`);
      assert.equal(await fetchVerifiedViewer('t'), null);
    }
    // No token, or one upstream refuses (401, or UNAUTHENTICATED errors only and no viewer): no viewer.
    for (const [body, status] of [[{ errors: [{ message: 'not a valid identity token' }] }, 401], [{ data: { viewer: null }, errors: [{ message: 'expired', extensions: { code: 'UNAUTHENTICATED' } }] }, 200]] as const) {
      answer(body, status);
      assert.equal(await fetchViewerFresh('t'), null);
      assert.equal(await fetchLimitViewer('t'), null);
      assert.equal(await fetchVerifiedViewer('t'), null);
    }
    assert.equal(await fetchLimitViewer(' '), null);
    assert.equal(await fetchViewerFresh(undefined), null);
    // The cached lookup behind the closed-shop gate (PWP-1094) tells the same cases apart: a refused token
    // is no viewer (the gate redirects), no answer throws with orThrow (an error page), a viewer with
    // sub-field errors stays signed in. Distinct tokens: the cache keeps answers.
    answer({ errors: [{ message: 'not a valid identity token' }] }, 401);
    assert.equal(await getVerifiedViewer('refused-1105', { orThrow: true }), null);
    answer({ message: 'Invalid API key in request' }, 401);
    await assert.rejects(getVerifiedViewer('apikey-1105', { orThrow: true }));
    assert.equal(await getVerifiedViewer('apikey-1105'), null);
    answer({ data: { viewer: contact }, errors: [{ message: 'failed', path: ['viewer', 'purchaseAuthorizationConfigs'] }] });
    assert.equal((await getVerifiedViewer('partial-1105', { orThrow: true }))?.userId, 73);
  } finally {
    globalThis.fetch = real;
  }
});
