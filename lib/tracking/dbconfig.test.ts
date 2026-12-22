import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyDbError, poolOptions, sslOption, STATUS_HINTS } from './dbconfig.ts';

/**
 * Run with:  npm run test:tracking
 *
 * Connection shape, not connectivity — nothing here opens a socket. These cover
 * the cases that fail on a Linux/managed deploy while looking fine locally:
 * a platform-injected URL, a unix socket, and TLS that silently does not engage.
 */

const KEYS = [
  'TRACKING_DB_URL', 'TRACKING_DB_SOCKET', 'TRACKING_DB_HOST', 'TRACKING_DB_PORT',
  'TRACKING_DB_USER', 'TRACKING_DB_PASSWORD', 'TRACKING_DB_NAME', 'TRACKING_DB_SSL',
  'TRACKING_DB_POOL',
  'DATABASE_CLIENT', 'DATABASE_HOST', 'DATABASE_PORT', 'DATABASE_USERNAME', 'DATABASE_PASSWORD',
  'DATABASE_NAME', 'DATABASE_SSL', 'DATABASE_SSL_REJECT_UNAUTHORIZED', 'DATABASE_SSL_CA',
] as const;

/** Set exactly the given vars, clearing the rest — env leaks between cases otherwise. */
function withEnv<T>(vars: Partial<Record<(typeof KEYS)[number], string>>, run: () => T): T {
  const saved = KEYS.map((k) => [k, process.env[k]] as const);
  for (const k of KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(vars)) process.env[k] = v;
  try {
    return run();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

/* ── Shared CMS database (Strapi on MySQL) ──────────────────────────────── */

test("Strapi's MySQL database is used when no TRACKING_DB_* connection is set", () => {
  const out = withEnv(
    { DATABASE_CLIENT: 'mysql', DATABASE_HOST: 'db', DATABASE_PORT: '3310', DATABASE_USERNAME: 'shop', DATABASE_PASSWORD: ' p ', DATABASE_NAME: 'my-shop' },
    poolOptions
  );
  assert.ok(out);
  assert.equal(out.host, 'db');
  assert.equal(out.port, 3310);
  assert.equal(out.user, 'shop');
  assert.equal(out.password, ' p ');
  assert.equal(out.database, 'my-shop');
  assert.equal(out.ssl, undefined);
});

test("the shared database takes Strapi's defaults and TLS settings", () => {
  const out = withEnv({ DATABASE_CLIENT: 'mysql', DATABASE_SSL: 'true', DATABASE_SSL_REJECT_UNAUTHORIZED: 'false' }, poolOptions);
  assert.ok(out);
  assert.equal(out.host, 'localhost');
  assert.equal(out.user, 'strapi');
  assert.equal(out.password, 'strapi');
  assert.equal(out.database, 'strapi');
  assert.deepEqual(out.ssl, { rejectUnauthorized: false });
});

test('TRACKING_DB_* wins as a whole set, even an incomplete one', () => {
  const shared = { DATABASE_CLIENT: 'mysql', DATABASE_HOST: 'db', DATABASE_NAME: 'shop' };
  const own = withEnv({ ...shared, TRACKING_DB_HOST: 't', TRACKING_DB_NAME: 'analytics' }, poolOptions);
  assert.ok(own);
  assert.equal(own.host, 't');
  assert.equal(own.database, 'analytics');
  assert.equal(own.user, 'root');
  // A host without a name is a mistake to surface, not a cue to write into the CMS database.
  assert.equal(withEnv({ ...shared, TRACKING_DB_HOST: 't' }, poolOptions), null);
  // So is a name (or credentials) without a host.
  assert.equal(withEnv({ ...shared, TRACKING_DB_NAME: 'analytics', TRACKING_DB_USER: 'u' }, poolOptions), null);
  assert.equal(withEnv({ ...shared, TRACKING_DB_PASSWORD: 'p' }, poolOptions), null);
});

test("the shared database passes Strapi's CA, and TRACKING_DB_SSL wins over it", () => {
  const shared = { DATABASE_CLIENT: 'mysql', DATABASE_SSL: 'true', DATABASE_SSL_CA: 'PEM' };
  assert.deepEqual(withEnv(shared, poolOptions)?.ssl, { ca: 'PEM', rejectUnauthorized: true });
  assert.deepEqual(withEnv({ ...shared, TRACKING_DB_SSL: 'skip-verify' }, poolOptions)?.ssl, { rejectUnauthorized: false });
});

test('Strapi on sqlite (its default) or postgres leaves tracking unconfigured', () => {
  assert.equal(withEnv({ DATABASE_HOST: 'db', DATABASE_NAME: 'shop' }, poolOptions), null);
  assert.equal(withEnv({ DATABASE_CLIENT: 'postgres', DATABASE_HOST: 'db', DATABASE_NAME: 'shop' }, poolOptions), null);
});

/* ── Nothing configured ─────────────────────────────────────────────────── */

test('no database configured is null, not a throw', () => {
  // A storefront runs fine without analytics; ingest 202s and reads return [].
  assert.equal(withEnv({}, poolOptions), null);
});

test('a host without a database name is not enough to connect', () => {
  assert.equal(withEnv({ TRACKING_DB_HOST: '127.0.0.1' }, poolOptions), null);
});

test('a blank var counts as absent rather than as an empty value', () => {
  // Container platforms inject empty strings for unset vars; treating "" as a
  // hostname produces a connection attempt to nowhere.
  assert.equal(withEnv({ TRACKING_DB_HOST: '   ', TRACKING_DB_NAME: 'a' }, poolOptions), null);
});

/* ── The three connection shapes ────────────────────────────────────────── */

test('a URL wins outright — it is how platforms inject a database', () => {
  const out = withEnv(
    { TRACKING_DB_URL: 'mysql://u:p@db.internal:3306/analytics', TRACKING_DB_HOST: 'ignored' },
    poolOptions
  );
  assert.equal(out?.uri, 'mysql://u:p@db.internal:3306/analytics');
  assert.equal(out?.host, undefined, 'the host vars must not also be sent');
});

test('a URL alone is sufficient — no separate DB name required', () => {
  const out = withEnv({ TRACKING_DB_URL: 'mysql://u:p@h/analytics' }, poolOptions);
  assert.ok(out, 'a URL with no TRACKING_DB_NAME must still connect');
});

test('a unix socket beats TCP, and drops host/port entirely', () => {
  // The normal way to reach MySQL on the same Linux host, and the only way in
  // when the account authenticates via auth_socket.
  const out = withEnv(
    { TRACKING_DB_SOCKET: '/var/run/mysqld/mysqld.sock', TRACKING_DB_HOST: '127.0.0.1', TRACKING_DB_NAME: 'a' },
    poolOptions
  );
  assert.equal(out?.socketPath, '/var/run/mysqld/mysqld.sock');
  assert.equal(out?.host, undefined);
  assert.equal(out?.port, undefined);
});

test('TCP defaults to 3306, the actual MySQL port', () => {
  // 3307 is one dev machine's second instance; defaulting to it means every
  // Linux deploy that omits the port connects nowhere.
  const out = withEnv({ TRACKING_DB_HOST: 'db', TRACKING_DB_NAME: 'a' }, poolOptions);
  assert.equal(out?.port, 3306);
});

/* ── TLS ────────────────────────────────────────────────────────────────── */

test('TLS is off unless asked for, and "false" means off', () => {
  assert.equal(withEnv({}, sslOption), undefined);
  assert.equal(withEnv({ TRACKING_DB_SSL: 'false' }, sslOption), undefined);
});

test('ssl=true verifies the certificate rather than merely encrypting', () => {
  // mysql2 defaults rejectUnauthorized to true for an object profile; returning
  // `{ rejectUnauthorized: false }` here would accept any certificate.
  const out = withEnv({ TRACKING_DB_SSL: 'true' }, sslOption);
  assert.deepEqual(out, {});
});

test('skip-verify is the only way to disable certificate checking', () => {
  assert.deepEqual(withEnv({ TRACKING_DB_SSL: 'skip-verify' }, sslOption), { rejectUnauthorized: false });
});

test('any other value is passed through as a named mysql2 profile', () => {
  assert.equal(withEnv({ TRACKING_DB_SSL: 'Amazon RDS' }, sslOption), 'Amazon RDS');
});

test('TLS applies to the URL shape too', () => {
  // Managed MySQL refuses plaintext; if this dropped, the URL path would fail
  // to connect while the host path worked.
  const out = withEnv({ TRACKING_DB_URL: 'mysql://u:p@h/a', TRACKING_DB_SSL: 'true' }, poolOptions);
  assert.deepEqual(out?.ssl, {});
});

/* ── Credentials ────────────────────────────────────────────────────────── */

test('a password is taken raw — whitespace can be part of it', () => {
  const out = withEnv(
    { TRACKING_DB_HOST: 'db', TRACKING_DB_NAME: 'a', TRACKING_DB_PASSWORD: '  s3cret ' },
    poolOptions
  );
  assert.equal(out?.password, '  s3cret ');
});

/* ── Error classification ───────────────────────────────────────────────── */

test('a missing table is a setup problem, not a server fault', () => {
  // The single most likely state of a fresh install: nobody ran db/*.sql.
  assert.equal(classifyDbError({ code: 'ER_NO_SUCH_TABLE' }), 'schema_missing');
  assert.equal(classifyDbError({ code: 'ER_BAD_DB_ERROR' }), 'schema_missing');
});

test('connection failures are grouped by their fix, not by their layer', () => {
  for (const code of ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST']) {
    assert.equal(classifyDbError({ code }), 'unreachable', code);
  }
});

test('credential and TLS failures are told apart — the fixes are different', () => {
  assert.equal(classifyDbError({ code: 'ER_ACCESS_DENIED_ERROR' }), 'access_denied');
  assert.equal(classifyDbError({ code: 'SELF_SIGNED_CERT_IN_CHAIN' }), 'tls');
});

test('an unrecognised error stays an error rather than becoming a setup hint', () => {
  // A bug in one of our queries must keep surfacing as a 500. Dressing it up as
  // a misconfiguration means nobody ever investigates it.
  assert.equal(classifyDbError({ code: 'ER_PARSE_ERROR' }), null);
  assert.equal(classifyDbError(new Error('boom')), null);
  assert.equal(classifyDbError(null), null);
  assert.equal(classifyDbError({ code: 42 }), null);
});

test('every status carries a hint naming the actual fix', () => {
  // The hint is the whole point — it is what the dashboard shows instead of
  // relaying a driver error code at a shop owner.
  for (const status of ['not_configured', 'unreachable', 'schema_missing', 'access_denied', 'tls'] as const) {
    assert.ok(STATUS_HINTS[status]?.length > 20, `${status} needs a usable hint`);
  }
  assert.match(STATUS_HINTS.schema_missing, /tracking:init/);
});
