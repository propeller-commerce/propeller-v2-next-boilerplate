import test from 'node:test';
import assert from 'node:assert/strict';
import { isDocumentRequest, isNavigationRequest, isStaticAsset, proxyPathKind } from './proxyPaths.ts';

// Run with:  npm test

test('a page under a file-like path is never passed through without security headers', () => {
  for (const path of [
    '/product/123/x.js',
    '/search/a.json',
    '/category/1/x.css',
    '/robots.txt',
    '/favicon.ico',
  ]) {
    assert.equal(proxyPathKind(path), 'file', path);
  }
  for (const path of ['/', '/product/123/some.name', '/search/a.b', '/administratie']) {
    assert.equal(proxyPathKind(path), 'page', path);
  }
});

test('only API routes bypass the proxy; other Next internal paths get the headers', () => {
  for (const path of ['/api/graphql', '/api/punchout/transfer', '/api/x.json']) {
    assert.equal(proxyPathKind(path), 'bypass', path);
  }
  for (const path of ['/_next/x.js', '/_next/data/x.json', '/_next/x', '/apiary.js']) {
    assert.equal(proxyPathKind(path), 'file', path);
  }
});

test('only a document load may set the language cookie, never a router prefetch or RSC fetch', () => {
  // Next strips rsc / next-router-prefetch / _rsc before the proxy, so only Fetch Metadata is left.
  const req = (headers: Record<string, string> = {}) => ({ headers: new Headers(headers) });
  assert.equal(isDocumentRequest(req({ 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate' })), true);
  assert.equal(isDocumentRequest(req({ 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors' })), false);
  assert.equal(isDocumentRequest(req({ 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'same-origin' })), false);
  assert.equal(isDocumentRequest(req({ 'sec-fetch-mode': 'navigate' })), true);
  assert.equal(isDocumentRequest(req({ 'sec-fetch-mode': 'cors' })), false);
  assert.equal(isDocumentRequest(req()), true);
});

test('a navigation of any frame renews a session; a router prefetch or RSC fetch does not', () => {
  const req = (headers: Record<string, string> = {}) => ({ headers: new Headers(headers) });
  assert.equal(isNavigationRequest(req({ 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate' })), true);
  // A CMS preview iframe: its own navigation, not a fetch.
  assert.equal(isNavigationRequest(req({ 'sec-fetch-dest': 'iframe', 'sec-fetch-mode': 'navigate' })), true);
  assert.equal(isNavigationRequest(req({ 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors' })), false);
  assert.equal(isNavigationRequest(req({ 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'same-origin' })), false);
  assert.equal(isNavigationRequest(req()), true);
});

test('real static files are told apart from pages under a file-like path', () => {
  for (const p of [
    '/_next/static/a.js',
    '/favicon.ico',
    '/robots.txt',
    '/no-image.webp',
    '/files/sheet.xlsx',
    '/images/logo.svg',
    '/fonts/x.woff2',
    '/.well-known/apple-developer-merchantid-domain-association',
  ]) {
    assert.equal(isStaticAsset(p), true, p);
  }
  for (const p of ['/product/42/x.js', '/search/a.json', '/category/1/x.png', '/blog/a.json', '/', '/login', '/images']) {
    assert.equal(isStaticAsset(p), false, p);
  }
});
