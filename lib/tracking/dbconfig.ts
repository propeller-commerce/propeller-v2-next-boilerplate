import type { PoolOptions } from 'mysql2/promise';

/**
 * How to reach the analytics database.
 *
 * Split out of `lib/trackingDb.ts` so it can be unit-tested: that module imports
 * `server-only`, which throws by design outside a bundler and so cannot be
 * loaded by `node --test`. Nothing here opens a connection.
 *
 * Three connection shapes, because "MySQL on 127.0.0.1" is a development
 * convenience rather than how this ships:
 *
 *   TRACKING_DB_URL     a platform-injected `mysql://` URL — wins when present
 *   TRACKING_DB_SOCKET  a unix socket, for a database on the same Linux host
 *   TRACKING_DB_HOST    host / port over TCP
 *
 * None of them set: the CMS's MySQL database, when Strapi runs on one (`cmsDatabase`).
 *
 * Reading credentials here is safe despite this file having no `server-only`
 * guard: none of these vars is `NEXT_PUBLIC_`-prefixed, so Next never inlines
 * them into a client bundle — they simply read as `undefined` in the browser.
 */

/** Read an env var, treating blank as absent — an empty var is not a value. */
const env = (key: string): string | undefined => {
  const value = process.env[key];
  return value && value.trim() !== '' ? value.trim() : undefined;
};

/**
 * TLS profile.
 *
 * Every managed MySQL (RDS, Aiven, PlanetScale, DigitalOcean) refuses plaintext
 * connections, so without this the app can only reach a database on its own
 * host — the one deployment shape a container platform does not have.
 *
 *   true         verify against the system CA store; the correct choice
 *   skip-verify  encrypted but unauthenticated — a tunnel, not security
 *   <name>       a built-in mysql2 profile, e.g. "Amazon RDS"
 */
export function sslOption(): object | string | undefined {
  const ssl = env('TRACKING_DB_SSL');
  if (!ssl || ssl === 'false') return undefined;
  if (ssl === 'true') return {};
  if (ssl === 'skip-verify') return { rejectUnauthorized: false };
  return ssl;
}

/**
 * Pool options, or `null` when no database is configured.
 *
 * `null` is a supported state rather than an error: a storefront runs fine with
 * no analytics database, ingest answers 202 and reads degrade to [].
 */
export function poolOptions(): PoolOptions | null {
  const common: PoolOptions = {
    // Low on purpose: each serverless instance holds its own pool, so a high
    // limit multiplied by scale-out exhausts the server's max_connections.
    connectionLimit: Number(env('TRACKING_DB_POOL') || 4),
    waitForConnections: true,
    queueLimit: 0,
    enableKeepAlive: true,
    // DECIMAL/BIGINT come back as strings by default; we want numbers in JSON.
    decimalNumbers: true,
    supportBigNumbers: true,
    bigNumberStrings: false,
    timezone: 'Z',
    ssl: sslOption(),
  };

  // A URL wins: it is how every hosting platform injects a database, and
  // hand-splitting one into five vars is the step people get wrong.
  const url = env('TRACKING_DB_URL');
  if (url) return { uri: url, ...common };

  const socketPath = env('TRACKING_DB_SOCKET');
  const host = env('TRACKING_DB_HOST');
  const database = env('TRACKING_DB_NAME');
  // TRACKING_DB_* is all-or-nothing: any connection var set means this set, and an
  // incomplete one is a mistake to surface, not a cue to write into the CMS database.
  const own = [host, socketPath, database, env('TRACKING_DB_PORT'), env('TRACKING_DB_USER'), process.env.TRACKING_DB_PASSWORD];
  if (!own.some((v) => v !== undefined && v !== '')) return cmsDatabase(common);
  if ((!host && !socketPath) || !database) return null;

  return {
    ...common,
    // A socket beats TCP when both are set — `host` is meaningless then, and a
    // socket is the only way in when the account authenticates via auth_socket.
    ...(socketPath ? { socketPath } : { host, port: Number(env('TRACKING_DB_PORT') || 3306) }),
    user: env('TRACKING_DB_USER') || 'root',
    // Raw, not trimmed: whitespace can be part of a password.
    password: process.env.TRACKING_DB_PASSWORD ?? '',
    database,
  };
}

/**
 * No TRACKING_DB_* connection: share the CMS database when Strapi runs on MySQL
 * (`DATABASE_CLIENT=mysql`), reading Strapi's own variables and defaults
 * (cms/config/database.ts), so one MySQL server needs one set of credentials.
 * The storefront has to see the same DATABASE_* values as cms/.env. The tracking
 * SQL is MySQL dialect, so Strapi on sqlite (its default) or postgres leaves
 * tracking unconfigured rather than misrouted.
 */
function cmsDatabase(common: PoolOptions): PoolOptions | null {
  if (env('DATABASE_CLIENT') !== 'mysql') return null;
  // Strapi's TLS material, as cms/config/database.ts passes it; TRACKING_DB_SSL still wins.
  const ssl =
    env('DATABASE_SSL') === 'true'
      ? Object.fromEntries(
          Object.entries({
            key: env('DATABASE_SSL_KEY'),
            cert: env('DATABASE_SSL_CERT'),
            ca: env('DATABASE_SSL_CA'),
            cipher: env('DATABASE_SSL_CIPHER'),
            rejectUnauthorized: env('DATABASE_SSL_REJECT_UNAUTHORIZED') !== 'false',
          }).filter(([, v]) => v !== undefined)
        )
      : undefined;
  return {
    ...common,
    ssl: common.ssl ?? ssl,
    host: env('DATABASE_HOST') || 'localhost',
    port: Number(env('DATABASE_PORT') || 3306),
    user: env('DATABASE_USERNAME') || 'strapi',
    // Raw, like Strapi reads it.
    password: process.env.DATABASE_PASSWORD ?? 'strapi',
    database: env('DATABASE_NAME') || 'strapi',
  };
}

/* ── Availability ───────────────────────────────────────────────────────── */

/**
 * Why the dashboard has no data.
 *
 * `not_configured` is an ordinary state — a shop that never set up analytics —
 * and must not be presented as a failure. The rest are setup mistakes with one
 * specific fix each, which is the whole point of telling them apart: "query
 * failed: ER_NO_SUCH_TABLE" sends someone reading source, "run db/*.sql" does not.
 */
export type TrackingStatus =
  | 'ok'
  | 'not_configured'
  | 'unreachable'
  | 'schema_missing'
  | 'access_denied'
  | 'tls';

/** What to actually do about it. Shown verbatim in the dashboard banner. */
export const STATUS_HINTS: Record<Exclude<TrackingStatus, 'ok'>, string> = {
  not_configured:
    'No analytics database is configured. Set TRACKING_DB_URL (or TRACKING_DB_HOST and ' +
    'TRACKING_DB_NAME), or share a MySQL Strapi database with DATABASE_CLIENT=mysql and ' +
    'its DATABASE_* values, in your environment — see .env.local.example.',
  unreachable:
    'The analytics database is not reachable. Check that the server is running and that ' +
    'the host, port or socket path is correct.',
  schema_missing:
    'The database is reachable but the analytics schema is not installed. Run ' +
    '`npm run tracking:init` — or, if that account cannot create tables, ' +
    '`npm run tracking:init -- --print-sql` and hand the file to your DBA.',
  access_denied:
    'The database refused these credentials. Check TRACKING_DB_USER / TRACKING_DB_PASSWORD ' +
    "(DATABASE_USERNAME / DATABASE_PASSWORD when sharing Strapi's database) and that the " +
    'account may read this database.',
  tls: 'The TLS handshake failed. Managed databases require TRACKING_DB_SSL=true; a private ' +
    "certificate authority may need TRACKING_DB_SSL=skip-verify. Sharing Strapi's database, " +
    'the DATABASE_SSL_* values apply unless TRACKING_DB_SSL is set.',
};

/** Driver codes, grouped by the fix rather than by the layer that produced them. */
const ERROR_CODES: Record<string, Exclude<TrackingStatus, 'ok' | 'not_configured'>> = {
  ER_NO_SUCH_TABLE: 'schema_missing',
  ER_BAD_DB_ERROR: 'schema_missing',
  ER_BAD_FIELD_ERROR: 'schema_missing',
  ECONNREFUSED: 'unreachable',
  ENOTFOUND: 'unreachable',
  EHOSTUNREACH: 'unreachable',
  ETIMEDOUT: 'unreachable',
  ECONNRESET: 'unreachable',
  PROTOCOL_CONNECTION_LOST: 'unreachable',
  ER_ACCESS_DENIED_ERROR: 'access_denied',
  ER_DBACCESS_DENIED_ERROR: 'access_denied',
  ER_NOT_SUPPORTED_AUTH_MODE: 'access_denied',
  HANDSHAKE_SSL_ERROR: 'tls',
  SELF_SIGNED_CERT_IN_CHAIN: 'tls',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'tls',
  ERR_TLS_CERT_ALTNAME_INVALID: 'tls',
  EPROTO: 'tls',
};

/**
 * Classify a driver error, or `null` when it is not a setup problem.
 *
 * `null` matters as much as a match: a genuine bug in one of our queries must
 * keep surfacing as an error rather than being dressed up as a misconfiguration
 * nobody then investigates.
 */
export function classifyDbError(error: unknown): Exclude<TrackingStatus, 'ok'> | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? ERROR_CODES[code] ?? null : null;
}

