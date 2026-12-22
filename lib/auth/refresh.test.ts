import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { NextRequest } from 'next/server';
import { tryRefresh } from './refresh.ts';
import { sessionRenewer, type Renewer, type RenewedSession } from './renewSession.ts';

// Run with:  npm test

// Behind a proxy that sends X-Forwarded-Proto: https, Next gives route handlers this URL; nothing serves TLS there.
const request = (refreshToken?: string) =>
  ({
    url: 'https://localhost:3000/api/graphql',
    headers: new Headers({ cookie: `access_token=old${refreshToken ? `; refresh_token=${refreshToken}` : ''}` }),
    cookies: { get: (name: string) => (name === 'refresh_token' && refreshToken ? { value: refreshToken } : undefined) },
  }) as unknown as NextRequest;

function fakeRenewer(answer: (token: string) => Promise<RenewedSession | null>, refused = new Set<string>()) {
  let calls = 0;
  const renew = ((token: string) => {
    calls++;
    return answer(token);
  }) as Renewer;
  renew.refused = (token) => refused.has(token);
  renew.forget = () => {};
  return { renew, calls: () => calls };
}

// Renewal must not send an HTTP request: any fetch fails the test that made it.
const realFetch = globalThis.fetch;
before(() => {
  globalThis.fetch = (async () => {
    throw new Error('renewal must not send an HTTP request');
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
});

test('a completed refresh hands back the new token and session cookies, without an HTTP request', async () => {
  const { renew } = fakeRenewer(async () => ({ accessToken: 'new.jwt.sig', refreshToken: 'r2', accessMaxAge: 600 }));
  const result = await tryRefresh(request('r1'), renew);
  assert.equal(result?.newAccessToken, 'new.jwt.sig');
  const [access, refresh] = result?.setCookies ?? [];
  assert.match(access, /^access_token=new\.jwt\.sig;/);
  assert.match(access, /Max-Age=600/);
  assert.match(access, /HttpOnly/);
  assert.match(refresh, /^refresh_token=r2;/);
});

test('concurrent callers with the same refresh token share one renewal', async () => {
  const { renew, calls } = fakeRenewer(async () => ({ accessToken: 'a.b.c', refreshToken: 'r2', accessMaxAge: 600 }));
  const [a, b] = await Promise.all([tryRefresh(request('r1'), renew), tryRefresh(request('r1'), renew)]);
  assert.equal(b, a);
  assert.equal(calls(), 1);
});

test('a refused refresh token is no session (null); a renewal that did not complete rejects', async () => {
  const refused = fakeRenewer(async () => null, new Set(['r3']));
  assert.equal(await tryRefresh(request('r3'), refused.renew), null);
  // The session may be fine: the caller must not answer as if it had ended (PWP-1101).
  const failed = fakeRenewer(async () => null);
  await assert.rejects(tryRefresh(request('r4'), failed.renew), /did not complete/);
});

test('no refresh token is no session, and nothing is renewed', async () => {
  const { renew, calls } = fakeRenewer(async () => ({ accessToken: 'x.y.z', refreshToken: 'r', accessMaxAge: 1 }));
  assert.equal(await tryRefresh(request(), renew), null);
  assert.equal(calls(), 0);
});

test('by default it uses the shared renewer: after a logout the token renews nothing', async () => {
  sessionRenewer().forget('logged-out');
  assert.equal(await tryRefresh(request('logged-out')), null);
});
