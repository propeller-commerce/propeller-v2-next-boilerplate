import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { sessionSetCookieHeaders, setSessionCookies } from './sessionCookies.ts';

// Run with:  npm test

// Through createRequire: node's ESM loader cannot resolve `next/server`.
const { NextResponse } = createRequire(import.meta.url)('next/server');
const withoutExpires = (header: string) => header.replace(/; Expires=[^;]+/, '');

function withNodeEnv(value: string | undefined, run: () => void) {
  const env = process.env as Record<string, string | undefined>;
  const saved = env.NODE_ENV;
  if (value === undefined) delete env.NODE_ENV;
  else env.NODE_ENV = value;
  try {
    run();
  } finally {
    if (saved === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = saved;
  }
}

for (const nodeEnv of [undefined, 'production']) {
  test(`the forwarded session headers are the ones a NextResponse sets (NODE_ENV=${nodeEnv ?? 'unset'})`, () => {
    withNodeEnv(nodeEnv, () => {
      const res = new NextResponse(null);
      setSessionCookies(res, 'a.b+c', 'r/2 ü', 600);
      const ours = sessionSetCookieHeaders('a.b+c', 'r/2 ü', 600);
      assert.deepEqual(ours.map(withoutExpires), res.headers.getSetCookie().map(withoutExpires));
      assert.equal(ours.some((h) => h.includes('; Secure')), nodeEnv === 'production');
    });
  });
}

test('Expires is maxAge from now', () => {
  const [access] = sessionSetCookieHeaders('a.b.c', undefined, 600);
  const expires = Date.parse(access.match(/; Expires=([^;]+)/)?.[1] ?? '');
  assert.ok(Math.abs(expires - (Date.now() + 600_000)) < 2_000);
});

test('without a refresh token only the access token is set', () => {
  const ours = sessionSetCookieHeaders('a.b.c');
  assert.equal(ours.length, 1);
  assert.match(ours[0], /^access_token=a\.b\.c;/);
});
