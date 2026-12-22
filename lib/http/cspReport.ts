/**
 * CSP violation reports (PWP-1153), as browsers send them to /api/csp-report: the classic
 * `report-uri` body (`application/csp-report`) and the Reporting API (`application/reports+json`).
 * Each is reduced to directive, blocked source and page path: no query strings (they can carry
 * tokens or personal data), and a URL is cut to its origin.
 */

export interface CspViolation {
  directive: string;
  /** Origin of the blocked resource, or `inline` / `eval` / `data` / … as the browser names it. */
  blocked: string;
  /** Path of the page, without query or hash. */
  page: string;
  /** `enforce` or `report` (report-only). */
  disposition: string;
}

const text = (v: unknown, max = 200): string => (typeof v === 'string' ? v.slice(0, max) : '');
/** A directive name or disposition: `[a-z0-9-]` only, else `?`, so it can't forge a log line. */
const token = (s: string, fallback: string): string => (!s ? fallback : /^[a-z0-9-]+$/.test(s) ? s : '?');
/** Control and line-separator characters replaced, for values that reach the log as sent. */
const printable = (s: string): string => s.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, '?');

function origin(raw: string): string {
  if (!raw) return 'unknown';
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : url.protocol.replace(':', '');
  } catch {
    // `inline`, `eval`, `self` …: keywords, not URLs.
    return raw.slice(0, 40);
  }
}

function path(raw: string): string {
  try {
    return new URL(raw).pathname.slice(0, 200);
  } catch {
    return 'unknown';
  }
}

function violation(r: Record<string, unknown>, keys: { directive: string[]; blocked: string; page: string; disposition: string }): CspViolation {
  const directive = keys.directive.map((k) => text(r[k], 80)).find(Boolean) ?? '';
  return {
    directive: token(directive.split(/\s/)[0], 'unknown'),
    blocked: printable(origin(text(r[keys.blocked], 2000))),
    page: printable(path(text(r[keys.page], 2000))),
    disposition: token(text(r[keys.disposition], 20), 'enforce'),
  };
}

/** The violations in a report body, or [] for anything else. At most 20 per request. */
export function parseCspReports(body: unknown): CspViolation[] {
  if (Array.isArray(body)) {
    return body
      .slice(0, 20)
      .filter((r) => r && typeof r === 'object' && (r as { type?: unknown }).type === 'csp-violation')
      .map((r) => (r as { body?: unknown }).body)
      .filter((b): b is Record<string, unknown> => !!b && typeof b === 'object')
      .map((b) =>
        violation(b, { directive: ['effectiveDirective'], blocked: 'blockedURL', page: 'documentURL', disposition: 'disposition' }),
      );
  }
  const r = (body as { 'csp-report'?: unknown } | null)?.['csp-report'];
  if (!r || typeof r !== 'object') return [];
  return [
    violation(r as Record<string, unknown>, {
      directive: ['effective-directive', 'violated-directive'],
      blocked: 'blocked-uri',
      page: 'document-uri',
      disposition: 'disposition',
    }),
  ];
}

const WINDOW_MS = 60 * 60_000;

/**
 * Logs each kind of violation (disposition, directive, blocked source) once an hour: a page view can
 * fire dozens. The page is in the line, not the key, so one violation across product URLs is one
 * kind. Past `max` kinds in an hour the rest are counted, and the count is logged when the hour rolls
 * over (with the next report): a flood of reports can't silence the log.
 */
export function createViolationLog(log: (line: string) => void, { max = 500, now = Date.now } = {}) {
  const seen = new Set<string>();
  let windowStart = now();
  let suppressed = 0;
  return (v: CspViolation): boolean => {
    if (now() - windowStart >= WINDOW_MS) {
      if (suppressed) log(`[csp] ${suppressed} more violation report(s) not logged in the past hour: over ${max} kinds`);
      seen.clear();
      suppressed = 0;
      windowStart = now();
    }
    const key = `${v.disposition} ${v.directive} ${v.blocked}`;
    if (seen.has(key)) return false;
    if (seen.size >= max) {
      suppressed++;
      return false;
    }
    seen.add(key);
    log(`[csp] ${v.disposition === 'report' ? 'would block' : 'blocked'} ${v.directive} ${v.blocked} on ${v.page}`);
    return true;
  };
}
