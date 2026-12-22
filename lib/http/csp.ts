/**
 * The page Content-Security-Policy (PWP-1153).
 *
 * Scripts run only with this response's nonce: Next puts it on its own scripts (it reads the nonce
 * from the forwarded request's CSP header), the layout on the Prepr and Google tags, and
 * 'strict-dynamic' extends trust to what those load (reCAPTCHA, gtag). An injected `<script>` or
 * `onerror=` handler has no nonce and does not run. `https:` and 'unsafe-inline' are fallbacks for
 * browsers without nonce / strict-dynamic support; browsers that have it ignore both.
 *
 * `CSP_MODE=report-only` keeps the previous policy enforced and only reports this one: the escape
 * hatch while a project checks its own scripts. Violations go to /api/csp-report in both modes.
 */

export type CspMode = 'enforce' | 'report-only';

export interface CspSources {
  /** Extra hosts for browsers without 'strict-dynamic' (Prepr pixel, Google tags, reCAPTCHA). */
  scriptHosts: string[];
  /** iframes the shop embeds (videos, reCAPTCHA). */
  frameHosts: string[];
  /** The full `frame-ancestors` directive (CMS preview may frame the shop). */
  frameAncestors: string;
  isProd: boolean;
}

export const CSP_REPORT_PATH = '/api/csp-report';
/** Reporting API group name, declared in the Reporting-Endpoints header. */
export const CSP_REPORT_GROUP = 'csp';

export function cspMode(raw: string | undefined): CspMode {
  return (raw ?? '').trim().toLowerCase() === 'report-only' ? 'report-only' : 'enforce';
}

/** 128 random bits, base64: a fresh one per response. */
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function common(s: CspSources): string[] {
  return [
    "default-src 'self'",
    `img-src 'self' data: https:${s.isProd ? '' : ' http:'}`,
    // Product videos (`<video><source>`) from the PIM or a CDN; without it they fall back to default-src.
    "media-src 'self' https:",
    "font-src 'self' data:",
    // Inline styles come from the UI packages and Tailwind; style injection can't run script.
    "style-src 'self' 'unsafe-inline'",
    s.isProd ? "connect-src 'self' https:" : "connect-src 'self' ws: wss: https: http:",
    `frame-src 'self' ${s.frameHosts.join(' ')}`.trim(),
    s.frameAncestors,
    "base-uri 'self'",
    "form-action 'self'",
  ];
}

const hosts = (s: CspSources) => (s.scriptHosts.length ? ` ${s.scriptHosts.join(' ')}` : '');
// Next's dev runtime (HMR, error overlay) needs eval; production never does.
const evalSource = (s: CspSources) => (s.isProd ? '' : " 'unsafe-eval'");

/** The nonce policy, with its report directives. */
export function nonceCsp(nonce: string, s: CspSources): string {
  return [
    ...common(s),
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https: 'unsafe-inline'${evalSource(s)}${hosts(s)}`,
    "object-src 'none'",
    `report-uri ${CSP_REPORT_PATH}`,
    `report-to ${CSP_REPORT_GROUP}`,
  ].join('; ');
}

/** The policy before nonces, enforced only in report-only mode. */
export function legacyCsp(s: CspSources): string {
  return [...common(s), `script-src 'self' 'unsafe-inline'${evalSource(s)}${hosts(s)}`].join('; ');
}

/** Response headers for a page: the enforced policy, and the reported one in report-only mode. */
export function cspHeaders(nonce: string, mode: CspMode, s: CspSources): Record<string, string> {
  const policy = nonceCsp(nonce, s);
  return {
    ...(mode === 'enforce'
      ? { 'Content-Security-Policy': policy }
      : { 'Content-Security-Policy': legacyCsp(s), 'Content-Security-Policy-Report-Only': policy }),
    'Reporting-Endpoints': `${CSP_REPORT_GROUP}="${CSP_REPORT_PATH}"`,
  };
}

/** The nonce in a CSP header value, as Next reads it. */
export function nonceOf(policy: string): string | undefined {
  return /'nonce-([^']+)'/.exec(policy)?.[1];
}
