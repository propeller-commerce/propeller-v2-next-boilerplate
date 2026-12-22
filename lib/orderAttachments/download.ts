import type { VerifiedViewer } from '../auth/viewer.ts';
import { toId } from '../graphql/orderEditorRouting.ts';
import { isOwnOrder } from '../graphql/orderReadRouting.ts';

// Order attachment downloads: the order's verified owner only, files from the media hosts only.

export const ORDER_ATTACHMENTS_QUERY =
  'query orderAttachments($orderId: Int) { order(orderId: $orderId) { id userId status media { attachments(input: { page: 1, offset: 100 }) { items { id attachments { language originalUrl mimeType } } } } } }';

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_REDIRECTS = 3;
// Until the file host answers; the body then streams as long as it takes.
const FETCH_TIMEOUT_MS = 60_000;
// $orderId is a GraphQL Int: a larger id fails the query instead of finding no order.
const MAX_ORDER_ID = 2_147_483_647;

/** Downloads per client IP: each one costs a viewer lookup, an order query and up to 25 MB. */
export const DOWNLOAD_RATE_LIMIT = { limit: 30, windowMs: 60_000 };

// Propeller's attachment buckets; ORDER_ATTACHMENT_HOSTS (comma-separated `host[/path-prefix]`) replaces them.
export const DEFAULT_ATTACHMENT_HOSTS = [
  'firebasestorage.googleapis.com/v0/b/attachments.helice.cloud/',
  'firebasestorage.googleapis.com/v0/b/staging.attachments.helice.cloud/',
];

export interface AttachmentSource {
  host: string;
  /** '/' for the whole host, else a prefix ending in '/'. */
  path: string;
}

export interface AttachmentFile {
  url: string;
  mimeType: string;
  fileName: string;
}

export interface Refusal {
  status: 400 | 401 | 403 | 404 | 429 | 502;
  error: string;
  /** Server-log detail; never sent to the caller. */
  reason?: string;
  /** Locale key of the reason for a 502 that retrying won't fix; else `error<status>`. */
  label?: 'errorTooLarge' | 'errorSource';
}

export const isRefusal = (v: unknown): v is Refusal =>
  !!v && typeof v === 'object' && typeof (v as Refusal).status === 'number' && typeof (v as Refusal).error === 'string';

/** The allowed sources: `raw` (comma-separated `host[/path-prefix]`) when set, else DEFAULT_ATTACHMENT_HOSTS. */
export function attachmentHosts(raw: string | undefined): AttachmentSource[] {
  const list = (raw || '')
    .split(',')
    .map((h) => h.trim().replace(/^https:\/\//i, ''))
    .filter(Boolean);
  return (list.length ? list : DEFAULT_ATTACHMENT_HOSTS).map((entry) => {
    const slash = entry.indexOf('/');
    const host = (slash < 0 ? entry : entry.slice(0, slash)).toLowerCase();
    const path = slash < 0 ? '/' : entry.slice(slash).replace(/\/?$/, '/');
    return { host, path };
  });
}

/** Only https on the default port, no credentials, under an allowed host and path prefix. */
export function isAllowedAttachmentUrl(raw: string, sources: readonly AttachmentSource[]): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port !== '') return false;
  const host = url.hostname.toLowerCase();
  return sources.some((s) => s.host === host && url.pathname.startsWith(s.path));
}

/** Host and bucket path of a URL for the server log; never the query (it can carry a token). */
export function sourceOf(raw: string): string {
  try {
    const url = new URL(raw);
    return `${url.host}${url.pathname.split('/').slice(0, 4).join('/')}`;
  } catch {
    return 'unparseable URL';
  }
}

/** The first GraphQL error of a response, else null. */
export function graphqlError(response: unknown): string | null {
  const errors = (response as { errors?: { message?: unknown }[] } | null)?.errors;
  if (!Array.isArray(errors) || !errors.length) return null;
  const message = errors[0]?.message;
  return typeof message === 'string' ? message.slice(0, 200) : 'unknown error';
}

/** A clicked link (not fetch/XHR): it gets a readable error page instead of JSON. */
export function isBrowserNavigation(accept: string | null | undefined, fetchDest: string | null | undefined): boolean {
  return fetchDest === 'document' || /\btext\/html\b/i.test(accept || '');
}

// English wording when no locale has OrderAttachments.downloadFailed.
export const DOWNLOAD_FAILED = 'The attachment could not be downloaded: {error} ({status}).';

/**
 * The refusal as one plain-text line in `language`, else `defaultLanguage`, else English, from the
 * OrderAttachments messages `messagesFor(locale)`: `downloadFailed` with the refusal's label (else
 * `error<status>`) as the reason.
 */
export function refusalText(
  refusal: Refusal,
  language: string | null | undefined,
  defaultLanguage: string | null | undefined,
  messagesFor: (locale: string) => Record<string, unknown> | null | undefined,
): string {
  const lookup = (lang: string | null | undefined) => {
    if (typeof lang !== 'string' || !/^[a-z]{2}$/i.test(lang)) return undefined;
    const messages = messagesFor(lang.toLowerCase());
    return typeof messages?.downloadFailed === 'string' && messages.downloadFailed ? messages : undefined;
  };
  const messages = lookup(language) || lookup(defaultLanguage) || lookup('en');
  const template = (messages?.downloadFailed as string | undefined) || DOWNLOAD_FAILED;
  const label = messages?.[refusal.label ?? `error${refusal.status}`];
  const error = typeof label === 'string' && label ? label : refusal.error;
  return `${template.replace(/\{(error|status)\}/g, (_, key) => (key === 'error' ? error : String(refusal.status)))}\n`;
}

/** The server-log line for a refusal, the same in all three apps. */
export function refusalLogLine(where: string, refusal: Refusal): string {
  return `[api/orders/attachments] ${where}: ${refusal.error}${refusal.reason ? ` (${refusal.reason})` : ''}`;
}

// Last path segment, decoded; Firebase encodes the object path (`o/orders%2F73%2Ffile.pdf`).
function fileNameFromUrl(raw: string): string {
  try {
    const name = decodeURIComponent(new URL(raw).pathname);
    return name.substring(name.lastIndexOf('/') + 1);
  } catch {
    return '';
  }
}

/** The order's attachment file in `language` (else its first file); null when the order has no such attachment. */
export function findAttachmentFile(response: unknown, attachmentId: string, language: string): AttachmentFile | null {
  const order = (response as { data?: { order?: { media?: { attachments?: { items?: unknown } | null } | null } | null } | null } | null)
    ?.data?.order;
  const items = order?.media?.attachments?.items;
  if (!Array.isArray(items)) return null;
  const item = items.find((i) => i && String((i as { id?: unknown }).id) === attachmentId) as
    | { attachments?: { language?: string; originalUrl?: string; mimeType?: string }[] | null }
    | undefined;
  const files = (item?.attachments || []).filter((f) => f && typeof f.originalUrl === 'string' && f.originalUrl);
  if (!files.length) return null;
  const lang = language.toUpperCase();
  const file = files.find((f) => f.language?.toUpperCase() === lang) ?? files[0];
  return {
    url: file.originalUrl as string,
    mimeType: typeof file.mimeType === 'string' ? file.mimeType : '',
    fileName: fileNameFromUrl(file.originalUrl as string),
  };
}

const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;

/** A plain `type/subtype` from the API, else the upstream one, else application/octet-stream. */
export function safeMimeType(...candidates: (string | null | undefined)[]): string {
  for (const c of candidates) {
    const base = (c || '').split(';')[0].trim();
    if (MIME.test(base)) return base.toLowerCase();
  }
  return 'application/octet-stream';
}

/** `attachment` with a quoted ASCII filename and an RFC 5987 UTF-8 one; no path, quotes or controls. */
export function contentDisposition(name: string, fallback: string): string {
  let safe = name.replace(/[\u0000-\u001f\u007f"\\/:*?<>|]+/g, '_').replace(/^[\s.]+|[\s.]+$/g, '');
  if (!safe) safe = fallback;
  safe = safe.slice(0, 150);
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_');
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export interface DownloadRequest {
  orderId: string;
  attachmentId: string;
  language: string | null;
  bearer: string | undefined;
}

export interface DownloadDeps {
  /** Null when the token is no signed-in user; throws when the lookup itself failed. */
  verifiedViewer: (token: string | undefined) => Promise<VerifiedViewer | null>;
  /** ORDER_ATTACHMENTS_QUERY's response for `orderId` (order-editor key, no Bearer); may throw. */
  fetchOrder: (orderId: number) => Promise<unknown>;
  hosts: readonly AttachmentSource[];
}

/** The file to stream for this request, or why not. */
export async function authorizeDownload(req: DownloadRequest, deps: DownloadDeps): Promise<AttachmentFile | Refusal> {
  if (!req.bearer?.trim()) return { status: 401, error: 'login required' };
  const orderId = toId(req.orderId);
  if (!orderId || orderId > MAX_ORDER_ID || !/^[\w-]{1,64}$/.test(req.attachmentId)) return { status: 404, error: 'not found' };
  let viewer: VerifiedViewer | null;
  try {
    viewer = await deps.verifiedViewer(req.bearer);
  } catch (e) {
    return { status: 502, error: 'login check unavailable', reason: `viewer lookup failed: ${e instanceof Error ? e.message : 'unknown'}` };
  }
  if (!viewer) return { status: 401, error: 'login required' };
  let response: unknown;
  try {
    response = await deps.fetchOrder(orderId);
  } catch (e) {
    return { status: 502, error: 'order unavailable', reason: `order query failed: ${e instanceof Error ? e.message : 'unknown'}` };
  }
  // With errors, what the refusals below read (the order, its owner and status, the attachment) may
  // have been nulled by them: that is an upstream failure, not a foreign order or a missing file.
  const error = graphqlError(response);
  const failed: Refusal = { status: 502, error: 'order unavailable', reason: `order query error: ${error}` };
  if (!isOwnOrder(response, viewer)) return error ? failed : { status: 403, error: 'this order is not available to you' };
  const language = req.language && /^[a-z]{2}$/i.test(req.language) ? req.language : '';
  const file = findAttachmentFile(response, req.attachmentId, language);
  if (!file) return error ? failed : { status: 404, error: 'not found' };
  if (!isAllowedAttachmentUrl(file.url, deps.hosts)) return notServed(`not an allowed source: ${sourceOf(file.url)}`);
  return file;
}

export interface FetchedAttachment {
  body: ReadableStream<Uint8Array>;
  contentType: string | null;
  contentLength: number | null;
}

/**
 * A stream that errors once more than `max` bytes have passed, or after `idleMs` without a chunk (a
 * host that stops sending, or a client that stops reading).
 */
export function limitStream(body: ReadableStream<Uint8Array>, max: number, idleMs = FETCH_TIMEOUT_MS): ReadableStream<Uint8Array> {
  let seen = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const idle = (controller: TransformStreamDefaultController<Uint8Array>) => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.error(new Error(`attachment stalled for ${idleMs} ms`)), idleMs);
    // A watchdog, never what keeps the process up. Left armed by a body nobody reads to the end (a
    // cancelled download), it fires into the closed stream: a no-op.
    timer.unref?.();
  };
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      start: idle,
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > max) {
          clearTimeout(timer);
          controller.error(new Error('attachment too large'));
        } else {
          idle(controller);
          controller.enqueue(chunk);
        }
      },
      flush: () => clearTimeout(timer),
    }),
  );
}

/** A file the host won't serve as asked (a 502 that retrying won't fix). */
const notServed = (reason: string): Refusal => ({ status: 502, error: 'attachment unavailable', reason, label: 'errorSource' });

// The only host the caller's ID token goes to: the attachment bucket is private (unsigned URLs answer 403).
export const FIREBASE_STORAGE_HOST = 'firebasestorage.googleapis.com';

/** The caller's Propeller (GCIP) ID token as a Bearer token for Firebase Storage, for its host only. */
export function attachmentAuthHeaders(url: string, idToken: string | undefined): Record<string, string> {
  if (!idToken) return {};
  try {
    return new URL(url).hostname.toLowerCase() === FIREBASE_STORAGE_HOST ? { Authorization: `Bearer ${idToken}` } : {};
  } catch {
    return {};
  }
}

/** GETs an allowed URL; redirects followed by hand, each target re-checked against `hosts`. */
export async function fetchAttachment(
  url: string,
  hosts: readonly AttachmentSource[],
  {
    fetchImpl = fetch,
    maxBytes = MAX_ATTACHMENT_BYTES,
    idToken,
    timeoutMs = FETCH_TIMEOUT_MS,
  }: { fetchImpl?: typeof fetch; maxBytes?: number; idToken?: string; timeoutMs?: number } = {},
): Promise<FetchedAttachment | Refusal> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isAllowedAttachmentUrl(current, hosts)) return notServed(`not an allowed source: ${sourceOf(current)}`);
    // Not AbortSignal.timeout: the signal stays on the body, and would cut off a download still streaming at the deadline.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`no response within ${timeoutMs} ms`)), timeoutMs);
    let res: Response;
    try {
      res = await fetchImpl(current, {
        redirect: 'manual',
        headers: attachmentAuthHeaders(current, idToken),
        signal: controller.signal,
        cache: 'no-store',
      });
    } catch (e) {
      return { status: 502, error: 'attachment unavailable', reason: `fetch failed: ${e instanceof Error ? e.message : 'unknown'}` };
    } finally {
      clearTimeout(timer);
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      await res.body?.cancel();
      if (!location) return notServed(`redirect ${res.status} without location`);
      try {
        current = new URL(location, current).toString();
      } catch {
        return notServed(`redirect ${res.status} to an unparseable location`);
      }
      continue;
    }
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      const reason = `upstream ${res.status} from ${sourceOf(current)}`;
      // A 4xx (gone, refused) stays that way; a 5xx, 408 or 429 may pass.
      const lasting = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
      return lasting ? notServed(reason) : { status: 502, error: 'attachment unavailable', reason };
    }
    const declared = Number(res.headers.get('content-length') ?? '');
    const known = res.headers.has('content-length') && Number.isFinite(declared) ? declared : null;
    if (known !== null && known > maxBytes) {
      await res.body.cancel();
      return { status: 502, error: 'attachment too large', reason: `declared ${known} bytes`, label: 'errorTooLarge' };
    }
    // fetch decodes gzip/br but keeps the encoded length
    const encoding = (res.headers.get('content-encoding') || '').trim().toLowerCase();
    const contentLength = encoding && encoding !== 'identity' ? null : known;
    return { body: limitStream(res.body, maxBytes, timeoutMs), contentType: res.headers.get('content-type'), contentLength };
  }
  return notServed('too many redirects');
}

/** ORDER_ATTACHMENTS_QUERY with the order-editor key, no Bearer, never cached. Throws on failure. */
export async function fetchOrderAttachments(orderId: number): Promise<unknown> {
  const key = process.env.BOILERPLATE_ORDER_EDITOR_API_KEY;
  if (!key) throw new Error('no order-editor key');
  const res = await fetch(process.env.BOILERPLATE_GRAPHQL_ENDPOINT || '', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: key },
    body: JSON.stringify({ query: ORDER_ATTACHMENTS_QUERY, variables: { orderId } }),
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`order attachments ${res.status}`);
  return res.json();
}
