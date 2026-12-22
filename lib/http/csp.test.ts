import test from 'node:test';
import assert from 'node:assert/strict';
import { cspHeaders, cspMode, legacyCsp, newNonce, nonceCsp, nonceOf, type CspSources } from './csp.ts';

const SOURCES: CspSources = {
  scriptHosts: ['https://www.googletagmanager.com'],
  frameHosts: ['https://www.youtube.com'],
  frameAncestors: "frame-ancestors 'none'",
  isProd: true,
};
const directive = (policy: string, name: string) => policy.split('; ').find((d) => d.startsWith(`${name} `)) ?? '';

test('a fresh 128-bit nonce per call', () => {
  const nonces = new Set(Array.from({ length: 200 }, newNonce));
  assert.equal(nonces.size, 200);
  for (const n of nonces) assert.equal(Buffer.from(n, 'base64').length, 16);
});

test('scripts run only with the nonce: unsafe-inline is only a fallback next to it', () => {
  const policy = nonceCsp('abc123', SOURCES);
  const scripts = directive(policy, 'script-src');
  assert.match(scripts, /'nonce-abc123'/);
  assert.match(scripts, /'strict-dynamic'/);
  assert.doesNotMatch(scripts, /'unsafe-eval'/);
  assert.equal(nonceOf(policy), 'abc123');
  assert.equal(directive(policy, 'object-src'), "object-src 'none'");
  assert.equal(directive(policy, 'report-uri'), 'report-uri /api/csp-report');
  assert.equal(directive(policy, 'frame-ancestors'), "frame-ancestors 'none'");
});

test('product videos from other hosts may play: media-src, in both policies', () => {
  assert.equal(directive(nonceCsp('n', SOURCES), 'media-src'), "media-src 'self' https:");
  assert.equal(directive(legacyCsp(SOURCES), 'media-src'), "media-src 'self' https:");
});

test('development adds eval and plain http for the dev runtime only', () => {
  const dev = nonceCsp('n', { ...SOURCES, isProd: false });
  assert.match(directive(dev, 'script-src'), /'unsafe-eval'/);
  assert.match(directive(dev, 'connect-src'), /ws:/);
});

test('enforce sends the nonce policy; report-only keeps the old one enforced and reports the new one', () => {
  const enforce = cspHeaders('n1', 'enforce', SOURCES);
  assert.equal(enforce['Content-Security-Policy'], nonceCsp('n1', SOURCES));
  assert.equal(enforce['Content-Security-Policy-Report-Only'], undefined);
  assert.equal(enforce['Reporting-Endpoints'], 'csp="/api/csp-report"');

  const report = cspHeaders('n1', 'report-only', SOURCES);
  assert.equal(report['Content-Security-Policy'], legacyCsp(SOURCES));
  assert.equal(report['Content-Security-Policy-Report-Only'], nonceCsp('n1', SOURCES));
  assert.doesNotMatch(legacyCsp(SOURCES), /nonce/);
});

test('CSP_MODE is enforce unless it says report-only', () => {
  assert.equal(cspMode(undefined), 'enforce');
  assert.equal(cspMode(''), 'enforce');
  assert.equal(cspMode(' Report-Only '), 'report-only');
  assert.equal(cspMode('off'), 'enforce');
});
