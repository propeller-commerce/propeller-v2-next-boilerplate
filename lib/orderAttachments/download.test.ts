import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { VerifiedViewer } from '../auth/viewer.ts';
import {
  attachmentAuthHeaders,
  attachmentHosts,
  authorizeDownload,
  contentDisposition,
  fetchAttachment,
  findAttachmentFile,
  isAllowedAttachmentUrl,
  isBrowserNavigation,
  isRefusal,
  limitStream,
  refusalLogLine,
  refusalText,
  safeMimeType,
  type DownloadDeps,
} from './download.ts';

const HOSTS = attachmentHosts(undefined);
const BUCKET = 'https://firebasestorage.googleapis.com/v0/b/staging.attachments.helice.cloud/o';
const FILE_URL = `${BUCKET}/orders%2F42%2Ffactuur%2042.pdf?alt=media`;
const response = (over: Record<string, unknown> = {}) => ({
  data: {
    order: {
      id: 42,
      userId: 7,
      status: 'NEW',
      media: {
        attachments: {
          items: [
            {
              id: 'att-1',
              attachments: [
                { language: 'nl', originalUrl: FILE_URL, mimeType: 'application/pdf' },
                { language: 'en', originalUrl: `${BUCKET}/orders%2F42%2Finvoice-42.pdf?alt=media`, mimeType: 'application/pdf' },
              ],
            },
          ],
        },
      },
      ...over,
    },
  },
});
const customer = (userId: number): VerifiedViewer => ({ type: 'Customer', userId });
const deps = (over: Partial<DownloadDeps> = {}): DownloadDeps => ({
  verifiedViewer: async (t) => (t === 'owner' ? customer(7) : t === 'other' ? customer(8) : null),
  fetchOrder: async () => response(),
  hosts: HOSTS,
  ...over,
});
const req = (over: Record<string, unknown> = {}) => ({
  orderId: '42',
  attachmentId: 'att-1',
  language: 'NL',
  bearer: 'owner' as string | undefined,
  ...over,
});
const status = (v: unknown) => (isRefusal(v) ? v.status : 200);

test('the owner gets the file in the requested language', async () => {
  assert.deepEqual(await authorizeDownload(req(), deps()), { url: FILE_URL, mimeType: 'application/pdf', fileName: 'factuur 42.pdf' });
  const en = await authorizeDownload(req({ language: 'en' }), deps());
  assert.equal(!isRefusal(en) && en.fileName, 'invoice-42.pdf');
});

test('anonymous, an unverified token and another account are refused', async () => {
  assert.equal(status(await authorizeDownload(req({ bearer: undefined }), deps())), 401);
  assert.equal(status(await authorizeDownload(req({ bearer: '  ' }), deps())), 401);
  assert.equal(status(await authorizeDownload(req({ bearer: 'forged' }), deps())), 401);
  assert.equal(status(await authorizeDownload(req({ bearer: 'other' }), deps())), 403);
});

test('a draft, a failed lookup and an unknown attachment are refused', async () => {
  assert.equal(status(await authorizeDownload(req(), deps({ fetchOrder: async () => response({ status: 'DRAFT_ORDER' }) }))), 403);
  assert.equal(status(await authorizeDownload(req(), deps({ fetchOrder: async () => ({ data: { order: null } }) }))), 403);
  const broken = deps({
    fetchOrder: async () => {
      throw new Error('upstream');
    },
  });
  assert.equal(status(await authorizeDownload(req(), broken)), 502);
  assert.equal(status(await authorizeDownload(req({ attachmentId: 'att-2' }), deps())), 404);
  assert.equal(status(await authorizeDownload(req({ attachmentId: '../x' }), deps())), 404);
  assert.equal(status(await authorizeDownload(req({ orderId: 'abc' }), deps())), 404);
});

test('a file outside the media hosts is never fetched', async () => {
  const refused = [
    'http://firebasestorage.googleapis.com/v0/b/staging.attachments.helice.cloud/o/a.pdf',
    'https://firebasestorage.googleapis.com/v0/b/someone-else/o/a.pdf',
    'https://firebasestorage.googleapis.com/v0/b/staging.attachments.helice.cloud.evil/o/a.pdf',
    'https://firebasestorage.googleapis.com/v0/b/staging.attachments.helice.cloud/../other/o/a.pdf',
    'https://169.254.169.254/latest',
    'https://evil.example/a.pdf',
    'https://u:p@firebasestorage.googleapis.com/v0/b/staging.attachments.helice.cloud/o/a',
    'https://firebasestorage.googleapis.com:8443/v0/b/staging.attachments.helice.cloud/o/a',
    'not a url',
  ];
  for (const url of refused) assert.equal(isAllowedAttachmentUrl(url, HOSTS), false, url);
  const evil = response();
  evil.data.order.media.attachments.items[0].attachments = [
    { language: 'nl', originalUrl: 'https://evil.example/a.pdf', mimeType: 'application/pdf' },
  ];
  assert.deepEqual(await authorizeDownload(req(), deps({ fetchOrder: async () => evil })), {
    status: 502,
    error: 'attachment unavailable',
    reason: 'not an allowed source: evil.example/a.pdf',
    label: 'errorSource',
  });
  const custom = attachmentHosts(' cdn.shop.example ,https://x.example/files');
  assert.equal(isAllowedAttachmentUrl('https://cdn.shop.example/a', custom), true);
  assert.equal(isAllowedAttachmentUrl('https://x.example/files/a', custom), true);
  assert.equal(isAllowedAttachmentUrl('https://x.example/filesystem', custom), false);
});

test('a GraphQL error is an upstream failure, not a foreign order', async () => {
  const errored = deps({ fetchOrder: async () => ({ errors: [{ message: 'apikey rejected' }], data: { order: null } }) });
  assert.deepEqual(await authorizeDownload(req(), errored), {
    status: 502,
    error: 'order unavailable',
    reason: 'order query error: apikey rejected',
  });
  const thrown = deps({
    fetchOrder: async () => {
      throw new Error('order attachments 500');
    },
  });
  assert.equal((await authorizeDownload(req(), thrown) as { reason?: string }).reason, 'order query failed: order attachments 500');
  // The order came back but a partial error nulled its media: not "no such attachment".
  const partial = response({ media: null }) as Record<string, unknown>;
  partial.errors = [{ message: 'media service down' }];
  assert.deepEqual(await authorizeDownload(req(), deps({ fetchOrder: async () => partial })), {
    status: 502,
    error: 'order unavailable',
    reason: 'order query error: media service down',
  });
  // Without errors a null media list is just no attachments.
  assert.equal(status(await authorizeDownload(req(), deps({ fetchOrder: async () => response({ media: { attachments: null } }) }))), 404);
});

test('a failed viewer lookup is an upstream failure, not a missing login', async () => {
  const down = deps({
    verifiedViewer: async () => {
      throw new Error('viewer lookup 503');
    },
  });
  assert.deepEqual(await authorizeDownload(req(), down), {
    status: 502,
    error: 'login check unavailable',
    reason: 'viewer lookup failed: viewer lookup 503',
  });
});

test('an order id past the GraphQL Int range is not found, without a lookup', async () => {
  let asked = false;
  const watched = deps({
    verifiedViewer: async () => {
      asked = true;
      return customer(7);
    },
  });
  assert.equal(status(await authorizeDownload(req({ orderId: '2147483648' }), watched)), 404);
  assert.equal(asked, false);
  assert.equal(status(await authorizeDownload(req({ orderId: '2147483647' }), deps({ fetchOrder: async () => response({ id: 2147483647 }) }))), 200);
});

// The OrderAttachments messages from the app's locale files; templateOnly drops the error<status> labels.
const localeMessages = (locale: string): Record<string, unknown> | undefined => {
  try {
    return JSON.parse(readFileSync(new URL(`../../locales/${locale}/OrderAttachments.json`, import.meta.url), 'utf8'));
  } catch {
    return undefined;
  }
};
const templateOnly = (locale: string) => {
  const messages = localeMessages(locale);
  return messages && { downloadFailed: messages.downloadFailed };
};

test('the browser error is in the page language, else the default, else English', () => {
  const refusal = { status: 401, error: 'login required' } as const;
  assert.equal(refusalText(refusal, 'en', 'NL', templateOnly), 'The attachment could not be downloaded: login required (401).\n');
  assert.equal(refusalText(refusal, 'NL', 'EN', templateOnly), 'De bijlage kon niet worden gedownload: login required (401).\n');
  assert.equal(refusalText(refusal, 'xx', 'NL', templateOnly), 'De bijlage kon niet worden gedownload: login required (401).\n');
  assert.equal(refusalText(refusal, '../en', 'DE', templateOnly), 'The attachment could not be downloaded: login required (401).\n');
  assert.equal(refusalText(refusal, null, null, () => undefined), 'The attachment could not be downloaded: login required (401).\n');
  assert.equal(refusalText({ status: 502, error: '$& {status}' }, 'en', null, templateOnly), 'The attachment could not be downloaded: $& {status} (502).\n');
});

test('the reason is the error<status> label of the same language', () => {
  for (const key of ['error401', 'error403', 'error404', 'error429', 'error502', 'errorTooLarge', 'errorSource']) {
    for (const locale of ['en', 'nl']) assert.equal(typeof localeMessages(locale)?.[key], 'string', `${locale} ${key}`);
  }
  // A 502 retrying won't fix reads as what it is, not "temporarily unavailable".
  const tooLarge = { status: 502, error: 'attachment too large', label: 'errorTooLarge' } as const;
  assert.equal(refusalText(tooLarge, 'en', 'NL', localeMessages), 'The attachment could not be downloaded: the file is too large to download here (502).\n');
  assert.equal(refusalText({ status: 502, error: 'order unavailable' }, 'en', 'NL', localeMessages), 'The attachment could not be downloaded: the file is temporarily unavailable, try again later (502).\n');
  assert.equal(refusalText(tooLarge, 'en', 'NL', templateOnly), 'The attachment could not be downloaded: attachment too large (502).\n');
  assert.equal(refusalText({ status: 401, error: 'login required' }, 'nl', 'EN', localeMessages), 'De bijlage kon niet worden gedownload: log opnieuw in (401).\n');
  assert.equal(refusalText({ status: 401, error: 'login required' }, 'en', 'NL', localeMessages), 'The attachment could not be downloaded: please sign in again (401).\n');
});

test('a browser navigation gets a readable error, API callers JSON', () => {
  assert.equal(isBrowserNavigation('text/html,application/xhtml+xml,*/*;q=0.8', null), true);
  assert.equal(isBrowserNavigation('*/*', 'document'), true);
  assert.equal(isBrowserNavigation('application/json', 'empty'), false);
  assert.equal(isBrowserNavigation(null, null), false);
  const refusal = { status: 403, error: 'this order is not available to you' } as const;
  assert.equal(
    refusalText(refusal, 'EN', 'NL', localeMessages),
    'The attachment could not be downloaded: this order is not available to you (403).\n',
  );
  assert.equal(refusalLogLine('42/att-1', refusal), '[api/orders/attachments] 42/att-1: this order is not available to you');
  assert.equal(
    refusalLogLine('42/att-1', { status: 502, error: 'attachment unavailable', reason: 'too many redirects' }),
    '[api/orders/attachments] 42/att-1: attachment unavailable (too many redirects)',
  );
});

test('findAttachmentFile ignores items without a file', () => {
  const empty = { data: { order: { media: { attachments: { items: [{ id: 'a', attachments: [] }] } } } } };
  assert.equal(findAttachmentFile(empty, 'a', 'NL'), null);
  assert.equal(findAttachmentFile({ data: { order: null } }, 'a', 'NL'), null);
});

test('content headers are sanitised', () => {
  assert.equal(contentDisposition('../"evil"\r\n.pdf', 'x'), `attachment; filename="_evil_.pdf"; filename*=UTF-8''_evil_.pdf`);
  assert.equal(contentDisposition('', 'attachment-1'), `attachment; filename="attachment-1"; filename*=UTF-8''attachment-1`);
  assert.equal(contentDisposition('factuur é.pdf', 'x'), `attachment; filename="factuur _.pdf"; filename*=UTF-8''factuur%20%C3%A9.pdf`);
  assert.equal(safeMimeType('application/pdf'), 'application/pdf');
  assert.equal(safeMimeType('text/html\r\nX: y', 'image/png; charset=x'), 'image/png');
  assert.equal(safeMimeType('', null), 'application/octet-stream');
});

const bytes = (n: number) => new Response(new Uint8Array(n)).body;

test('fetchAttachment follows redirects only to allowed hosts', async () => {
  const calls: string[] = [];
  const fetchImpl = (async (url: string) => {
    calls.push(url);
    if (url.endsWith('/one')) return new Response(null, { status: 302, headers: { location: 'two' } });
    if (url.endsWith('/two')) return new Response(null, { status: 302, headers: { location: 'https://evil.example/x' } });
    return new Response(bytes(4), { status: 200 });
  }) as unknown as typeof fetch;
  assert.equal(status(await fetchAttachment(`${BUCKET}/ok`, HOSTS, { fetchImpl })), 200);
  assert.equal(status(await fetchAttachment(`${BUCKET}/one`, HOSTS, { fetchImpl })), 502);
  assert.deepEqual(calls, [`${BUCKET}/ok`, `${BUCKET}/one`, `${BUCKET}/two`]);
});

test('fetchAttachment refuses an unparseable redirect location', async () => {
  const fetchImpl = (async () => new Response(null, { status: 302, headers: { location: 'https://[bad' } })) as unknown as typeof fetch;
  assert.deepEqual(await fetchAttachment(`${BUCKET}/a`, HOSTS, { fetchImpl }), {
    status: 502,
    error: 'attachment unavailable',
    reason: 'redirect 302 to an unparseable location',
    label: 'errorSource',
  });
});

test('fetchAttachment drops the length of an encoded body', async () => {
  const gzip = (async () =>
    new Response(bytes(4), { status: 200, headers: { 'content-length': '2', 'content-encoding': 'gzip' } })) as unknown as typeof fetch;
  const got = await fetchAttachment(`${BUCKET}/a`, HOSTS, { fetchImpl: gzip });
  assert.ok(!isRefusal(got));
  assert.equal(got.contentLength, null);
  await got.body.cancel();
  const plain = (async () => new Response(bytes(4), { status: 200, headers: { 'content-length': '4' } })) as unknown as typeof fetch;
  const kept = await fetchAttachment(`${BUCKET}/a`, HOSTS, { fetchImpl: plain });
  assert.ok(!isRefusal(kept));
  assert.equal(kept.contentLength, 4);
  await kept.body.cancel();
});

test('fetchAttachment refuses or cuts off files over the limit', async () => {
  const declared = (async () => new Response(bytes(10), { status: 200, headers: { 'content-length': '10' } })) as unknown as typeof fetch;
  assert.equal(status(await fetchAttachment(`${BUCKET}/a`, HOSTS, { fetchImpl: declared, maxBytes: 5 })), 502);
  const undeclared = (async () => new Response(bytes(10), { status: 200 })) as unknown as typeof fetch;
  const got = await fetchAttachment(`${BUCKET}/a`, HOSTS, { fetchImpl: undeclared, maxBytes: 5 });
  assert.ok(!isRefusal(got));
  await assert.rejects(new Response(got.body).arrayBuffer());
  const failed = (async () => new Response('no', { status: 404 })) as unknown as typeof fetch;
  assert.equal(status(await fetchAttachment(`${BUCKET}/a`, HOSTS, { fetchImpl: failed })), 502);
});

test('the caller ID token goes to Firebase Storage only', async () => {
  assert.deepEqual(attachmentAuthHeaders(`${BUCKET}/a`, 'tok'), { Authorization: 'Bearer tok' });
  assert.deepEqual(attachmentAuthHeaders('https://cdn.shop.example/a', 'tok'), {});
  assert.deepEqual(attachmentAuthHeaders(`${BUCKET}/a`, undefined), {});
  const seen: unknown[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    seen.push(init.headers);
    return new Response(bytes(1), { status: 200 });
  }) as unknown as typeof fetch;
  await fetchAttachment(`${BUCKET}/a`, HOSTS, { fetchImpl, idToken: 'tok' });
  assert.deepEqual(seen, [{ Authorization: 'Bearer tok' }]);
});

test('fetchAttachment times out the wait for headers, never the body still streaming', async () => {
  let signal: AbortSignal | null | undefined;
  const answers = (async (_url: string, init: RequestInit) => {
    signal = init.signal;
    return new Response(bytes(1), { status: 200 });
  }) as unknown as typeof fetch;
  const got = await fetchAttachment(`${BUCKET}/a`, HOSTS, { fetchImpl: answers, timeoutMs: 10 });
  assert.ok(!isRefusal(got));
  assert.equal((await new Response(got.body).arrayBuffer()).byteLength, 1);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(signal?.aborted, false);
  const hangs = ((_url: string, init: RequestInit) =>
    new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason)))) as unknown as typeof fetch;
  assert.deepEqual(await fetchAttachment(`${BUCKET}/a`, HOSTS, { fetchImpl: hangs, timeoutMs: 10 }), {
    status: 502,
    error: 'attachment unavailable',
    reason: 'fetch failed: no response within 10 ms',
  });
});

test('with GraphQL errors, a refusal that may stem from a nulled field is an upstream failure', async () => {
  const withErrors = (over: Record<string, unknown>) => {
    const r = response(over) as Record<string, unknown>;
    r.errors = [{ message: 'field failed' }];
    return r;
  };
  const failed = { status: 502, error: 'order unavailable', reason: 'order query error: field failed' };
  // The owner or status nulled: not "someone else's order".
  assert.deepEqual(await authorizeDownload(req(), deps({ fetchOrder: async () => withErrors({ userId: null }) })), failed);
  assert.deepEqual(await authorizeDownload(req(), deps({ fetchOrder: async () => withErrors({ status: null }) })), failed);
  // The requested item or its files nulled: not "no such attachment".
  const itemGone = withErrors({ media: { attachments: { items: [null] } } });
  assert.deepEqual(await authorizeDownload(req(), deps({ fetchOrder: async () => itemGone })), failed);
  const filesGone = withErrors({ media: { attachments: { items: [{ id: 'att-1', attachments: null }] } } });
  assert.deepEqual(await authorizeDownload(req(), deps({ fetchOrder: async () => filesGone })), failed);
  // An error elsewhere doesn't stop a file that is there.
  assert.equal(status(await authorizeDownload(req(), deps({ fetchOrder: async () => withErrors({}) }))), 200);
});

test('fetchAttachment labels the 502s retrying will not fix', async () => {
  const answer = (code: number) => (async () => new Response('x', { status: code })) as unknown as typeof fetch;
  assert.equal((await fetchAttachment(`${BUCKET}/a`, HOSTS, { fetchImpl: answer(404) }) as { label?: string }).label, 'errorSource');
  assert.equal((await fetchAttachment(`${BUCKET}/a`, HOSTS, { fetchImpl: answer(503) }) as { label?: string }).label, undefined);
  assert.equal((await fetchAttachment(`${BUCKET}/a`, HOSTS, { fetchImpl: answer(429) }) as { label?: string }).label, undefined);
  const declared = (async () => new Response(bytes(10), { status: 200, headers: { 'content-length': '10' } })) as unknown as typeof fetch;
  assert.equal((await fetchAttachment(`${BUCKET}/a`, HOSTS, { fetchImpl: declared, maxBytes: 5 }) as { label?: string }).label, 'errorTooLarge');
});

test('limitStream errors when no chunk comes for idleMs, and keeps a steady stream going', async () => {
  let cancelled = false;
  const stalls = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(1));
    },
    cancel() {
      cancelled = true;
    },
  });
  // The idle timer doesn't hold the process: a ref'd one keeps this test alive until it fires.
  const alive = setTimeout(() => {}, 1000);
  await assert.rejects(new Response(limitStream(stalls, 100, 20)).arrayBuffer(), /attachment stalled/);
  clearTimeout(alive);
  assert.equal(cancelled, true);
  let sent = 0;
  const steady = new ReadableStream<Uint8Array>({
    async pull(controller) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (++sent > 8) controller.close();
      else controller.enqueue(new Uint8Array(1));
    },
  });
  assert.equal((await new Response(limitStream(steady, 100, 40)).arrayBuffer()).byteLength, 8);
});
