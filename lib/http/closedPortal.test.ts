import test from 'node:test';
import assert from 'node:assert/strict';
import { closedPortalRedirect, isPublicPath, parsePublicPaths } from './closedPortal.ts';

// Run with:  npm test

test('the login, registration and password pages stay public', () => {
  for (const p of ['/login', '/register', '/forgot-password', '/reset-password', '/magic-login']) {
    assert.equal(isPublicPath(p, []), true, p);
  }
  for (const p of ['/', '/product/1/x', '/account', '/loginx', '/category/1/x']) {
    assert.equal(isPublicPath(p, []), false, p);
  }
});

test('extra public paths match exactly or as a folder', () => {
  const extra = parsePublicPaths(' /terms-conditions, /blog/ ,nope, ');
  assert.deepEqual(extra, ['/terms-conditions', '/blog']);
  assert.equal(isPublicPath('/terms-conditions', extra), true);
  assert.equal(isPublicPath('/blog/post-1', extra), true);
  assert.equal(isPublicPath('/blogroll', extra), false);
});

test('a public path written with non-ASCII text matches its percent-encoded URL', () => {
  const extra = parsePublicPaths('/über-uns');
  assert.equal(isPublicPath('/%C3%BCber-uns', extra), true);
  assert.equal(isPublicPath('/%C3%BCber-uns/team', extra), true);
  assert.equal(closedPortalRedirect('/en/%C3%BCber-uns', '', false, ['en'], extra), null);
  // A malformed escape is compared as is, never thrown.
  assert.equal(isPublicPath('/%E0%A4%A', extra), false);
});

test('a visitor without a session goes to the login page of their language', () => {
  const go = (path: string, search = '') => closedPortalRedirect(path, search, false, ['en', 'de'], ['/blog']);
  assert.deepEqual(go('/product/42/x', '?a=1'), { pathname: '/login', search: '?redirect=%2Fproduct%2F42%2Fx%3Fa%3D1' });
  assert.deepEqual(go('/en/category/1/x'), { pathname: '/en/login', search: '?redirect=%2Fen%2Fcategory%2F1%2Fx' });
  assert.deepEqual(go('/en'), { pathname: '/en/login', search: '?redirect=%2Fen' });
  // The default language has no prefix: /nl is a page, not a locale.
  assert.deepEqual(go('/nl/login'), { pathname: '/login', search: '?redirect=%2Fnl%2Flogin' });
  assert.deepEqual(go('/product/42/x.js'), { pathname: '/login', search: '?redirect=%2Fproduct%2F42%2Fx.js' });
});

test('public pages, extra paths and a session pass', () => {
  const go = (path: string, session = false) => closedPortalRedirect(path, '', session, ['en'], ['/blog']);
  for (const p of ['/login', '/en/login', '/en/register', '/magic-login', '/blog', '/en/blog/post-1']) {
    assert.equal(go(p), null, p);
  }
  assert.equal(go('/product/42/x', true), null);
  assert.equal(go('/', true), null);
});

test('a router fetch the gate turns away reloads as a document instead of a soft redirect', () => {
  // The tab may still think it is signed in; a soft redirect to /login would bounce straight back.
  assert.equal(closedPortalRedirect('/product/42/x', '', false, ['en'], [], false), 'reload');
  assert.equal(closedPortalRedirect('/en/category/1/x', '', false, ['en'], [], false), 'reload');
  // Public pages and a session pass either way.
  assert.equal(closedPortalRedirect('/login', '', false, ['en'], [], false), null);
  assert.equal(closedPortalRedirect('/product/42/x', '', true, ['en'], [], false), null);
  assert.deepEqual(closedPortalRedirect('/product/42/x', '', false, ['en'], [], true), {
    pathname: '/login',
    search: '?redirect=%2Fproduct%2F42%2Fx',
  });
});
