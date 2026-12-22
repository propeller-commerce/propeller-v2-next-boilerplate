import test from 'node:test';
import assert from 'node:assert/strict';
import { createRenewer, exchangeRefreshToken, needsRenewal, refusedByUpstream, type RenewedSession } from './renewSession.ts';

// Run with:  npm test

const jwt = (exp: number) => `x.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.y`;
const future = Math.floor(Date.now() / 1000) + 3600;
const past = Math.floor(Date.now() / 1000) - 60;

test('renew only a missing or expired access token, and only with a refresh token', () => {
  assert.equal(needsRenewal(undefined, 'r'), true);
  assert.equal(needsRenewal(jwt(past), 'r'), true);
  assert.equal(needsRenewal('garbage', 'r'), true);
  assert.equal(needsRenewal(jwt(future), 'r'), false);
  assert.equal(needsRenewal(undefined, undefined), false);
  assert.equal(needsRenewal(jwt(past), ' '), false);
});

test('one exchange per refresh token, shared by concurrent and just-later requests', async () => {
  let t = 0;
  let calls = 0;
  const pair: RenewedSession = { accessToken: 'a2', refreshToken: 'r2', accessMaxAge: 3600 };
  const renew = createRenewer(async () => {
    calls++;
    return pair;
  }, { reuseMs: 1000, now: () => t });
  const [a, b] = await Promise.all([renew('r1'), renew('r1')]);
  assert.equal(a, pair);
  assert.equal(b, pair);
  t = 999;
  assert.equal(await renew('r1'), pair);
  assert.equal(calls, 1);
  await renew('other');
  assert.equal(calls, 2);
  t = 1000;
  await renew('r1');
  assert.equal(calls, 3);
});

test('a slow exchange is shared however long it runs; the window starts when it settles', async () => {
  let t = 0;
  let calls = 0;
  let finish: (pair: RenewedSession) => void = () => {};
  const renew = createRenewer(
    () => {
      calls++;
      return new Promise<RenewedSession>((resolve) => (finish = resolve));
    },
    { reuseMs: 1000, now: () => t },
  );
  const first = renew('r1');
  await Promise.resolve();
  t = 5000; // the exchange and the render take longer than the window
  const second = renew('r1');
  finish({ accessToken: 'a2', refreshToken: 'r2', accessMaxAge: 3600 });
  assert.equal(await first, await second);
  t = 5999;
  await renew('r1');
  assert.equal(calls, 1);
});

test('a refusal is kept for the window; a failed call is not kept, so the next request retries', async () => {
  let calls = 0;
  let down = true;
  const renew = createRenewer(async (token) => {
    calls++;
    if (token === 'dead') return null;
    if (down) throw new Error('upstream down');
    return { accessToken: 'a2', refreshToken: 'r2', accessMaxAge: 3600 };
  });
  const error = console.error;
  console.error = () => {};
  try {
    assert.equal(await renew('dead'), null);
    assert.equal(renew.refused('dead'), true);
    assert.equal(await renew('dead'), null);
    assert.equal(calls, 1);
    assert.equal(await renew('r1'), null);
    assert.equal(renew.refused('r1'), false);
    down = false;
    assert.equal((await renew('r1'))?.accessToken, 'a2');
    assert.equal(calls, 3);
  } finally {
    console.error = error;
  }
});

test('after a logout the refresh token renews nothing, not even the pair it already got', async () => {
  let calls = 0;
  const renew = createRenewer(async () => {
    calls++;
    return { accessToken: 'a2', refreshToken: 'r2', accessMaxAge: 3600 };
  });
  assert.equal((await renew('r1'))?.accessToken, 'a2');
  assert.equal(renew.refused('r1'), false);
  renew.forget('r1');
  assert.equal(renew.refused('r1'), true);
  assert.equal(await renew('r1'), null);
  assert.equal(calls, 1);
});

test('only a token rejection is a refusal; any other upstream error is a failed call', () => {
  const gql = (code: string) => Object.assign(new Error('GraphQL operation failed'), { errors: [{ extensions: { code } }] });
  assert.equal(refusedByUpstream(gql('EXCHANGE_REFRESH_TOKEN_ERROR')), true);
  assert.equal(refusedByUpstream(gql('UNAUTHENTICATED')), true);
  assert.equal(refusedByUpstream(new Error('GraphQL request failed: HTTP 401 Unauthorized: {}')), true);
  assert.equal(refusedByUpstream(gql('INTERNAL_SERVER_ERROR')), false);
  assert.equal(refusedByUpstream(new Error('GraphQL request failed: HTTP 502 Bad Gateway')), false);
  assert.equal(refusedByUpstream(new Error('GraphQL request timeout after 30000ms')), false);
  assert.equal(refusedByUpstream(null), false);
});

test('the exchange: a refused token is null; an upstream error or an answer without tokens throws', async () => {
  const realFetch = globalThis.fetch;
  process.env.BOILERPLATE_GRAPHQL_ENDPOINT = 'http://upstream.test/graphql';
  const answer = (status: number, body: unknown) => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })) as typeof fetch;
  };
  try {
    // What staging answers for a dead refresh token.
    answer(200, { data: null, errors: [{ message: 'Failed to exchange refresh token', extensions: { code: 'EXCHANGE_REFRESH_TOKEN_ERROR' } }] });
    assert.equal(await exchangeRefreshToken('dead'), null);
    answer(401, { message: 'Unauthorized' });
    assert.equal(await exchangeRefreshToken('dead'), null);
    answer(200, { data: null, errors: [{ message: 'boom', extensions: { code: 'INTERNAL_SERVER_ERROR' } }] });
    await assert.rejects(exchangeRefreshToken('r1'));
    answer(200, { data: { exchangeRefreshToken: null } });
    await assert.rejects(exchangeRefreshToken('r1'));
    answer(502, {});
    await assert.rejects(exchangeRefreshToken('r1'));
    answer(200, { data: { exchangeRefreshToken: { access_token: 'a2', refresh_token: 'r2', expires_in: 3600 } } });
    assert.deepEqual(await exchangeRefreshToken('r1'), { accessToken: 'a2', refreshToken: 'r2', accessMaxAge: 3600 });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('an exchange past its deadline is a failed call: null, not kept, the next request retries', async () => {
  let calls = 0;
  const renew = createRenewer(
    () => {
      calls++;
      return calls === 1 ? new Promise<RenewedSession>(() => {}) : Promise.resolve({ accessToken: 'a2', refreshToken: 'r2', accessMaxAge: 3600 });
    },
    { deadlineMs: 20 },
  );
  const error = console.error;
  console.error = () => {};
  try {
    assert.equal(await renew('r1'), null);
    assert.equal(renew.refused('r1'), false);
    assert.equal((await renew('r1'))?.accessToken, 'a2');
    assert.equal(calls, 2);
  } finally {
    console.error = error;
  }
});
