import test from 'node:test';
import assert from 'node:assert/strict';
import { createViolationLog, parseCspReports } from './cspReport.ts';

test('a report-uri body is reduced to directive, origin and path: no query string', () => {
  const [v] = parseCspReports({
    'csp-report': {
      'document-uri': 'https://shop.example/account/orders?token=secret',
      'violated-directive': 'script-src-elem',
      'effective-directive': 'script-src-elem',
      'blocked-uri': 'https://evil.example/x.js?id=1',
      disposition: 'report',
    },
  });
  assert.deepEqual(v, { directive: 'script-src-elem', blocked: 'https://evil.example', page: '/account/orders', disposition: 'report' });
});

test('Reporting API bodies: only csp-violation entries, at most 20', () => {
  const entry = (i: number) => ({
    type: 'csp-violation',
    body: { documentURL: `https://shop.example/p/${i}`, effectiveDirective: 'script-src-elem', blockedURL: 'inline', disposition: 'enforce' },
  });
  const list = parseCspReports([{ type: 'deprecation', body: {} }, ...Array.from({ length: 30 }, (_, i) => entry(i))]);
  assert.equal(list.length, 19);
  assert.deepEqual(list[0], { directive: 'script-src-elem', blocked: 'inline', page: '/p/0', disposition: 'enforce' });
});

test('anything else is ignored', () => {
  for (const body of [null, 'x', {}, { 'csp-report': 'x' }, [1, 2]]) assert.deepEqual(parseCspReports(body), []);
});

test('report values cannot forge a log line', () => {
  const lines: string[] = [];
  const log = createViolationLog((l) => lines.push(l));
  const forged = '\r\n[csp] blocked script-src-elem https://ok.example on /';
  const reports = [
    { 'document-uri': `https://shop.example/a${forged}`, 'effective-directive': `script-src${forged}`, 'blocked-uri': `inline${forged}`, disposition: `report${forged}` },
    { 'document-uri': 'https://shop.example/b', 'effective-directive': 'script-src\u0007x', 'blocked-uri': 'eval\u2028x', disposition: 'enforce' },
  ];
  for (const r of reports) for (const v of parseCspReports({ 'csp-report': r })) log(v);
  assert.equal(lines.length, 2);
  for (const line of lines) assert.doesNotMatch(line, /[\r\n\u2028\u2029]/);
  assert.match(lines[0], /^\[csp\] blocked script-src inline\?\?\[csp\] blocked/);
  assert.match(lines[1], /^\[csp\] blocked \? eval\?x on \/b$/);
});

test('each kind of violation is logged once an hour, whatever the page', () => {
  const lines: string[] = [];
  let t = 0;
  const log = createViolationLog((l) => lines.push(l), { now: () => t });
  const v = { directive: 'script-src-elem', blocked: 'inline', page: '/', disposition: 'enforce' };
  assert.equal(log(v), true);
  assert.equal(log(v), false);
  assert.equal(log({ ...v, page: '/a' }), false);
  t = 60 * 60_000;
  assert.equal(log({ ...v, page: '/b' }), true);
  assert.deepEqual(lines, ['[csp] blocked script-src-elem inline on /', '[csp] blocked script-src-elem inline on /b']);
});

test('past the cap, violations are counted and the count is logged when the hour rolls over', () => {
  const lines: string[] = [];
  let t = 0;
  const log = createViolationLog((l) => lines.push(l), { max: 2, now: () => t });
  const v = (blocked: string) => ({ directive: 'script-src-elem', blocked, page: '/', disposition: 'enforce' });
  for (const b of ['https://a.example', 'https://b.example', 'https://c.example', 'https://d.example', 'https://c.example']) log(v(b));
  assert.equal(lines.length, 2);
  t = 60 * 60_000;
  assert.equal(log(v('https://c.example')), true);
  assert.deepEqual(lines.slice(2), [
    '[csp] 3 more violation report(s) not logged in the past hour: over 2 kinds',
    '[csp] blocked script-src-elem https://c.example on /',
  ]);
  t = 2 * 60 * 60_000;
  log(v('https://e.example'));
  assert.equal(lines.length, 5, 'nothing suppressed in the second hour: no count line');
});
