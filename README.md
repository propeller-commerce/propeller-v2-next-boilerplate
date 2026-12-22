# Propeller Next.js E-commerce

A Next.js e-commerce application powered by propeller-sdk-v2, migrated from the React application.

## Features

- 🛍️ Product catalog with categories
- 🛒 Shopping cart functionality
- 👤 User authentication
- 📱 Responsive design with Tailwind CSS
- 🔥 React Hot Toast notifications
- 🎨 Modern UI components

## Tech Stack

- **Next.js 16** with App Router
- **React 19** (React Compiler enabled — do not hand-write `useMemo`/`useCallback` on props)
- **TypeScript** (strict) for type safety
- **Tailwind CSS 4** for styling
- **propeller-sdk-v2** for GraphQL API integration (proxied via `/api/graphql`)
- **React Hot Toast** for notifications

> **Architecture note:** Components are hand-maintained React in `components/propeller/`,
> business logic in `composables/`. There is **no Mitosis and no code generation** — ignore any
> older reference to `.lite.tsx` or an `output/` directory.

## Getting Started

### Prerequisites

- Node.js 18+ 
- npm or yarn

### Installation

1. Clone the repository
2. Install dependencies:

```bash
npm install
```

3. Create a `.env.local` file with your environment variables (already configured)

4. Run the development server:

```bash
npm run dev
```

5. Open [http://localhost:3000](http://localhost:3000) in your browser

## Project Structure

```
├── app/                    # Next.js app router pages
│   ├── category/          # Category page — hybrid SSR (server shell + CategoryIsland)
│   ├── search/            # Search page — hybrid SSR (server shell + SearchIsland)
│   ├── cluster/           # Cluster page — hybrid SSR (server shell + ClusterDetailIsland)
│   ├── product/           # Product detail page — hybrid SSR (server shell + islands)
│   ├── csr/               # Legacy fully-client copies of the above, for comparison
│   ├── cart/              # Shopping cart page (client)
│   ├── login/             # Authentication pages (client)
│   └── layout.tsx         # Root layout with providers
├── components/            # Host-side components (layout, CMS, UI primitives)
│   ├── layout/           # Layout components (Header, Footer)
│   ├── cms/              # CMS-driven content blocks
│   └── ui/               # Basic UI primitives
│                         # NOTE: the Propeller business components (ProductCard,
│                         # AddToCart, …) and the composables live in the
│                         # propeller-v2-react-ui package, not here.
├── context/              # React context providers (Auth, Cart, Propeller, …)
├── lib/                  # Services, SDK clients, server helpers
│   ├── api.ts            # Client-side GraphQL client (endpoint: /api/graphql proxy)
│   ├── server.ts         # Server-side SDK helpers — getServerInfra / getAnonymousInfra,
│   │                     #   fetchProduct / fetchCategory / fetchSearch / fetchCluster
│   ├── seo.ts            # SEO metadata resolvers (used by generateMetadata)
│   ├── listingParams.ts  # URL-query parser shared by listing pages + islands
│   └── services/         # Service layer (AuthService, MenuService, …)
└── data/                 # config.ts, defaults, countries
```

## Rendering (SSR)

This is a **hybrid SSR app**, not a client SPA. Next.js App Router renders
server-first by default; pages opt into client rendering only where they need
interactivity.

**Server-rendered pages.** Home, blog and CMS pages are Server Components. The
catalog pages — `category`, `search`, `cluster`, `product` — use a *hybrid
SSR* pattern: the `page.tsx` is an async Server Component that fetches data
from the upstream Propeller GraphQL API (via `lib/server.ts`) and renders the
static shell; the interactive parts (filters, grid, configurator, add-to-cart)
live in a `"use client"` **island** seeded with the server-fetched data. The
result: crawlers and a JS-disabled browser see real product content, prices
and SEO metadata in the initial HTML.

- `lib/server.ts` — server-side SDK helpers. `getServerInfra()` reads the auth
  cookie (→ personalised, dynamic render); `getAnonymousInfra()` skips it
  (→ cacheable). `getListingInfra()` picks between them: anonymous requests
  are cacheable (`revalidate`), logged-in requests render fresh.
- `generateMetadata` on the product / category / cluster pages emits per-page
  `<title>`, `<meta description>`, canonical and OpenGraph tags, resolved from
  the backend's localized `metadata*` fields (`lib/seo.ts`).
- `propeller-v2-react-ui/pure` — the package's RSC-safe component entry, used
  to server-render pure display components (`ProductPrice`, `ItemStock`, …)
  without drawing a client boundary.
- **Anonymous SSR data cache.** Catalog GraphQL fetches issued by anonymous
  Server Components carry Next 16 `next: { revalidate: 300, tags: [...] }`
  hints (via the SDK's `GraphQLFetchOptions` slot, v0.11.0+). Logged-in users
  bypass automatically (cookie read → dynamic render). Tag scheme is
  centralised in `tagFor()` (`lib/server.ts`); per-entity busts go through
  `POST /api/revalidate` (gated by `REVALIDATE_SECRET`, body
  `{ "tag": "product:42" }`) so a backend webhook can refresh just the
  affected catalog entries without waiting on the revalidate window. The
  main menu is also pre-fetched server-side (`HeaderServer`) so anonymous
  navigation HTML lands in the initial response.

**Client-rendered pages.** `cart`, `checkout`, `account/*`, and the auth pages
are fully `"use client"` — they are interactive, session-specific surfaces
with no crawl value.

**`/csr` routes.** `app/csr/` holds verbatim fully-client copies of the
category / search / cluster / product pages (the pre-SSR implementation),
reachable at `/csr/...`. They exist purely for side-by-side comparison of
first paint, bundle size and crawlability — not a long-term fixture.

## Environment Variables

Server-side only (read by the `/api/graphql` proxy and route handlers — **never exposed to the
client**, so the API key and GraphQL endpoint stay secret):

- `BOILERPLATE_GRAPHQL_ENDPOINT` - upstream GraphQL API endpoint
- `BOILERPLATE_API_KEY` - API key injected server-side by the proxy
- `BOILERPLATE_ORDER_EDITOR_API_KEY` - order-editor API key
- `ORDER_ATTACHMENT_HOSTS` - comma-separated hosts order attachments may be downloaded from (https
  only; an entry may carry a path prefix, `host/path/`). Default: Propeller's attachment buckets
  `firebasestorage.googleapis.com/v0/b/attachments.helice.cloud/` and `…/staging.attachments.helice.cloud/`
- `COOKIE_SIGNING_SECRET` - HMAC secret for the signed cookies (last order,
  punchout). Empty: derived from the order-editor key, with a warning. Set it in production
- `BOILERPLATE_MENU_DEPTH` - menu nesting depth
- `BOILERPLATE_DEFAULT_LANGUAGE` - default language (NL). Its `NEXT_PUBLIC_`
  twin is derived from this in `next.config.ts` — there is nothing to keep in
  sync (the same holds for the machine source/language, `CMS_PROVIDER`,
  `PAYMENT_PROVIDER` and `ON_ACCOUNT_PAYMENTS`)

### API keys and roles

The two Propeller keys are server-only: neither is ever sent to the browser.

- **`BOILERPLATE_API_KEY` (storefront key): give it the storefront role only.** The `/api/graphql`
  proxy attaches it to every browser request, so anything this key may do, any visitor can do through
  the proxy. Never give it back-office rights.
- **`BOILERPLATE_ORDER_EDITOR_API_KEY` (order-editor key), role `user:owner`.** The server uses it
  only for operations it has checked itself:
  - the checkout mutations (`orderSetStatus`, `triggerQuoteSendRequest`, `triggerOrderSendConfirm`)
    for the order this browser just placed (signed `propeller_last_order` cookie), once each, and quote
    acceptance for the logged-in owner's quotation;
  - `contactRegister` into a company the logged-in contact manages;
  - self-registration (`/api/register`, `lib/account/register.ts`): the form posts once, and the
    server creates the company, its contact and addresses from allowlisted fields, rate-limited per IP
    and in total (`REGISTRATION_LIMIT_PER_IP`, `REGISTRATION_LIMIT_TOTAL`). It signs the new account
    in and sets the session cookies itself, so no token reaches the browser, and a failed step deletes
    what the earlier ones created. The proxy refuses `companyCreate` from anyone, and
    `contactRegister` and `companyAddressCreate` from guests;
  - authorization settings' contact logins (`/api/account/contact-login`): reading the contact,
    `contactCreateAccount` and `contactDeleteAccount`, only when the logged-in contact (checked
    upstream, uncached) manages every company that contact belongs to, and never on their own login;
  - order reads (`order`, `orders`, `orderGetPDF`, `quoteGetPDF`): only the verified owner's own,
    non-draft orders, or a guest's just-placed order. **Required for the account order pages**;
  - order attachment downloads (`/api/orders/<id>/attachments/<attachmentId>`): the order's
    attachment list, after the Bearer is verified, for the owner's own non-draft order only;
    the file itself is fetched with the caller's own session token (Firebase Storage only);
  - the PSP routes (Mollie, MultiSafepay): order lookup, payment and status updates;
  - PunchOut setup: reading the buyer contact's shared secret and minting its magic token.

The proxy forwards these elevated operations only as the installed SDK's own documents, matched by
the sha256 of the printed document (`ELEVATED_MUTATION_DOCUMENT_HASHES` in
`lib/graphql/orderEditorRouting.ts`, `ORDER_READ_DOCUMENT_HASHES` in
`lib/graphql/orderReadRouting.ts`): the order-editor key would otherwise run any selection a
caller adds. An SDK upgrade that changes one of those documents needs its hash updated. `npm test`
fails first and names the document.

The anonymous user is **not** an env var: it comes from
`channel(NEXT_PUBLIC_CHANNEL_ID).anonymousUserId`, resolved server-side and
seeded to the client so both scope catalog queries the same way. `JWT_SECRET`
is gone too — JWTs are issued and verified upstream, and nothing here ever
signed one.

Exposed to the browser:

- `NEXT_PUBLIC_CHANNEL_ID` - channel orders/quotes are placed on; also supplies
  the anonymous user and the catalog root when they aren't set explicitly
- `NEXT_PUBLIC_BASE_CATEGORY_ID` - **optional** root category. Unset, the root
  comes from the channel's `catalogRootId` (`resolveBaseCategoryId` in
  `lib/server.ts`) — the preferred setup. Set it only to override the channel.
  This single variable serves both the storefront and the spare-parts (SPL)
  hotspot lookup; there is no server-side twin.

PunchOut (see the [PunchOut](#punchout-oci--cxml) section):

- `PUNCHOUT_ENABLED` - master switch (`true`/`false`); when off every `/api/punchout/*` route is disabled
- `CXML_CONTACT_ID` - CSV of candidate buyer contact ids (their `CXML_SHARED_SECRET` attribute is matched)
- `PUNCHOUT_DEBUG` - `true` renders a readable OCI/cXML preview instead of auto-posting to the ERP
- `PUNCHOUT_CURRENCY` / `PUNCHOUT_TRANSFER_TARGET` - optional overrides (default `EUR` / `_self`)
- `PUNCHOUT_HOOK_HOSTS` - optional CSV of hostnames the cart may be returned to (`HOOK_URL` / BrowserFormPost); unset = any https host. Return URLs must be https either way

## Key Features Implemented

### Shopping Cart
- Add products to cart
- Update quantities
- Remove items
- Persistent cart in localStorage
- Cart sidebar with slide-in animation
- Full cart page with checkout flow

### Product Catalog
- Category pages with product listings
- Product detail pages with image gallery
- Product cards with add-to-cart functionality
- Responsive grid layouts

### Authentication
- Login/Register pages wired to the Propeller SDK via server route handlers
- Auth token held in an httpOnly cookie (not readable from JS); `/api/graphql` injects the
  Bearer server-side
- User context for authentication state, protected routes, inactivity session timeout

## Migration from React App

This Next.js application is a migration from the existing React application located in `../propeller-react`. Key changes:

1. **Routing**: Migrated from React Router to Next.js App Router
2. **Environment Variables**: Changed from `REACT_APP_*` to `NEXT_PUBLIC_*`
3. **API Calls**: Adapted for Next.js server/client components
4. **State Management**: Maintained React Context for auth and cart
5. **Styling**: Continued with Tailwind CSS

## Development Guidelines

- Keep files under 200-300 lines of code
- Avoid code duplication
- No mocking data for dev/prod environments
- Use TypeScript for type safety
- Follow Next.js best practices for server/client components

## Build for Production

```bash
npm run build
npm start
```

## Translations

UI strings emitted by `propeller-v2-react-ui` components are resolved through `lib/i18n/`. The default provider reads from `locales/<lang>/<Component>.json` (one JSON file per component namespace).

### Editing translations

Edit the relevant `locales/<lang>/<Component>.json`. Keys are slugs the components emit (see existing keys for the slug list). HMR picks up changes immediately during `npm run dev`.

### Adding a new language

1. Create `locales/<new-lang>/` (lowercase ISO 639-1 code, e.g. `de`, `fr`).
2. Copy `locales/en/*.json` into it and translate the values.
3. Run `npm run locales:build` to regenerate `_registry.ts`.
4. The new language is available the next time the app loads.

### Swapping the provider

The file provider is the default. To use a different source (CMS, Tolgee, Lokalise, etc.), implement the `TranslationProvider` interface from `propeller-v2-react-ui` and add a case to `lib/i18n/index.ts`. Set `TRANSLATIONS_PROVIDER=<name>` to activate it.

A provider's `getNamespace(locale, namespace)` returns `Record<string, string>` synchronously. If your source is async (CMS), cache the responses inside the provider and expose a sync `getNamespace` once the cache is warm.

### Reading translations at call sites

- **Server Components** (no `'use client'` directive): `import { getTranslations } from '@/lib/i18n/server'` then `const labels = getTranslations(lang, 'OrderList')`.
- **Client Components**: `import { useTranslations } from '@/lib/i18n/client'` then `const labels = useTranslations('OrderList')`. `<TranslationsProvider>` is mounted at the root layout and reads from `LanguageContext`, so the hook re-renders automatically when language changes.

### Reviewing seeded NL translations

`locales/nl/_review.md` lists slugs translated best-effort during the initial seed. Review and update as needed.

### Package version requirements

- `propeller-v2-react-ui@0.4.2+` — adds `labels?` to several components that previously didn't accept it (`UserDetails`, `OrderItemCard`, `ProductGallery`, `GridFilters`, `ProductGrid`, `GridToolbar`, `PriceToggle`), and adds forwarding props (`productCardLabels?`, `clusterCardLabels?`, `stockLabels?`, `addToCartLabels?`, `priceLabels?`) on `ProductGrid` / `ProductSlider`, plus `loginFormLabels?` on `AccountIconAndMenu`.
- `propeller-v2-core-ui@0.2.2+` — owns the `TranslationProvider` interface (transitively installed via the UI package).

## Behaviour tracking database (`/tracker`)

The `/tracker` dashboard reads a MySQL database the storefront writes to. It is
**optional** — with nothing configured the shop runs normally, `/api/track`
answers 202, and the dashboard says so instead of showing empty charts.

Nothing is created automatically. Not at install, not at first boot: DDL at boot
races across instances and needs production privileges the app account usually
does not have.

### Access

`/tracker` and every `/api/tracker` route sit behind HTTP Basic auth. Set a
server-only secret in `.env.local`:

```ini
TRACKER_ACCESS_SECRET=a-long-random-string
```

Open `/tracker` and sign in with any username and that secret as the password;
the dashboard's own data calls reuse the browser's credentials. Without the
variable the dashboard and its API answer 404. A cron hitting the rollup sends
the same Basic credentials:

```bash
curl -X POST -u "cron:$TRACKER_ACCESS_SECRET" "https://shop.example/api/tracker/rollup?days=3"
```

### Install

Point the `TRACKING_DB_*` variables in `.env.local` at a database (see
`.env.local.example` for the URL / socket / TLS forms), then:

```bash
npm run tracking:init              # create the schema
npm run tracking:init -- --dry-run # report what it would do, change nothing
```

Safe to run repeatedly, so it belongs in a deploy pipeline. It detects the engine
and generates matching DDL — **MariaDB 10+, MySQL 5.6+, MySQL 8 and Cloud SQL**
are all supported from the one command. Where there is no native JSON type
(MySQL < 5.7.8, MariaDB < 10.2) `props` becomes `LONGTEXT`; where the server has
partitioning disabled the table is created unpartitioned, which costs only the
`DROP PARTITION` retention shortcut.

### When it fails

MySQL DDL does not roll back, so the installer is built to be **resumable**
rather than transactional: every statement is `IF NOT EXISTS`, and each completed
migration is recorded in a `schema_migrations` ledger. Fix the problem, run it
again, and it continues from where it stopped.

If it cannot finish — most often because the account may not create databases,
which is normal on Cloud SQL and other managed instances — it writes
`tracking-schema.sql` and prints the grants the account actually holds. You can
also ask for that file up front, from a machine with no route to the database at
all:

```bash
npm run tracking:init -- --print-sql
mysql -h <host> -u <user> -p < tracking-schema.sql
```

That file is the complete schema with the right collation, your configured
database name and partitions dated from today. It writes the same ledger rows the
installer would, so running `tracking:init` afterwards **adopts** the result
rather than repeating it. Drop its first line if your account may only create
tables inside an existing database.

`db/schema.sql` is a checked-in reference copy of the same output.

### Schema changes

`lib/tracking/schema.ts` is the single source of truth; the `.sql` files are
generated from it. Migrations are append-only — an id that has shipped is frozen,
because installs in the field have recorded it. Change an existing table with a
new entry, never by editing an old one. The ledger stores a checksum per
migration and warns if one was applied from different SQL than is now shipped.

## CMS contact form

The CMS contact-form block posts to `POST /api/contact`, which mails the message
through the shared mail layer (`MAIL_PROVIDER` / `SMTP_*`) with the visitor as
reply-to. Set `CONTACT_TO_EMAIL` (comma-separated) to the shop's inbox; the
recipient is never taken from the request. Without it the endpoint answers 503
and the block shows an error instead of a false success.

## Form protection

`POST /api/contact` is a public mail endpoint; `POST /api/price-request` needs
a logged-in session (and sends the shopper at most three confirmations a day).

- **Honeypot (always on).** A filled `website` field gets a normal success
  response but no mail.
- **Rate limit (always on).** Per client IP: 5 contact messages and 10 price
  requests per 10 minutes; over the limit answers 429 with `Retry-After`. The
  counters live in memory, so they are per instance. Behind several instances
  use a shared store (e.g. Redis) or your hosting's WAF / edge rate limiting.
  The client IP is the `X-Forwarded-For` entry your reverse proxy added
  (`TRUSTED_PROXY_HOPS`, default 1 = nginx; 2 with Cloudflare or a load
  balancer in front of it). Only the reverse proxy may reach the app port.
- **reCAPTCHA v3 (opt-in).** Set `RECAPTCHA_SECRET_KEY` and
  `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` (optionally `RECAPTCHA_MIN_SCORE`, default
  0.5). The forms then load Google's script and the server verifies the token,
  score and action; failures answer 400, an unreachable Google 503. Google's
  badge stays visible as its terms require, and the script sets Google cookies,
  so EU shops need cookie consent. The CSP in `proxy.ts` allows Google only
  while it is enabled.

The price-request list form is rendered by the UI package, so it cannot send the
honeypot field yet; the server honours it as soon as it does.

## Content Security Policy

Every page response carries a CSP with a fresh nonce (`proxy.ts`, `lib/http/csp.ts`): a
script runs only with that response's nonce, so HTML injected into a page (CMS text, a
description, a rendering bug) can't run script or inline handlers (`onerror=…`). Next puts the
nonce on its own scripts, the layout on the Prepr and Google tags, and `'strict-dynamic'` trusts
what those load (gtag, reCAPTCHA). Inline styles stay allowed.

Adding a script of your own:

- **A `src` script** works in any component, without a nonce prop: Next nonces its preload during
  the render and its (nonced) runtime adds the script, which `'strict-dynamic'` trusts:
  ```tsx
  <Script src="https://example.com/widget.js" strategy="afterInteractive" />
  ```
- **An inline script** (`<Script id="…">{`…`}</Script>`) belongs in the root layout
  (`app/layout.tsx`), with the `nonce` the layout already reads from `x-nonce`. Don't read
  `x-nonce` for one in a page or nested layout: after a client-side navigation those render in an
  RSC request, which gets a new nonce that the document's CSP doesn't know.
- **From client code**, create a `<script src="…">` element in a component or module of the app:
  code that runs with the nonce may add scripts (`'strict-dynamic'`). Keep the code in a file: an
  inline script created at runtime (`el.textContent = …`) has only `'strict-dynamic'` to trust it,
  and browsers without it (nonce support only) block it, as `https:` covers `src` scripts alone.
- No inline event handlers in markup (`onclick="…"`): they can't carry a nonce. Use React
  handlers.
- **Google Tag Manager** (`NEXT_PUBLIC_GTM_KEY`): the container loader hands the nonce to gtm.js, and
  GTM puts it on the scripts of Custom HTML tags. Custom JavaScript variables need `'unsafe-eval'`,
  which production doesn't allow, so they evaluate to `undefined`: use Custom Templates instead
  ([Google's CSP guide](https://developers.google.com/tag-platform/security/guides/csp)).

Violations are reported to `/api/csp-report` and logged once per kind an hour (`[csp] blocked …`),
with the page path only. `CSP_MODE=report-only` keeps the previous policy (`'unsafe-inline'`) enforced
and only reports the nonce policy: use it while you check a new third-party script, then remove it.

Pages render per request (the layout reads cookies), so a nonce costs no caching. The GraphQL data
cache (`tagFor`) is per fetch and unaffected.

## Strapi preview

With `CMS_PROVIDER=strapi`, the Strapi admin can show pages and blog posts
side by side with the editor. Set the same random value as `PREVIEW_SECRET` in
`cms/.env` and `STRAPI_PREVIEW_SECRET` in `.env.local`, and point `CLIENT_URL`
in `cms/.env` at the storefront (default `http://localhost:3000`). Restart both,
open a page or article in the Strapi admin and click **Preview**: the Draft tab
shows unpublished content via draft mode, the Published tab the live page.
While either secret is unset, preview stays off and the storefront refuses to
be framed.

## Analytics (GA4 / Google Tag Manager)

The storefront emits its own event vocabulary on the tracking bus
(`lib/tracking/`). GA4 is one **subscriber** on that bus: `lib/tracking/ga4.ts`
projects our events onto Google's names and payload shape. Internal event names,
the `propeller_analytics` schema and `/tracker` are unaffected — a tenant who
wants Segment or Snowplow instead writes a different mapper against the same
stream.

Off by default. With `USE_GA4=false` no script is loaded and no `dataLayer` is
created.

```ini
USE_GA4=false   # master switch
GA4_KEY=        # G-XXXXXXXXXX — required when USE_GA4=true
GTM_KEY=        # GTM-XXXXXXX — optional, and it CHANGES THE TRANSPORT
```

`next.config.ts` derives the `NEXT_PUBLIC_` twins from these, and `proxy.ts`
widens the CSP off the same flag — never set the twins by hand.

**The two transports are not interchangeable.** With `GTM_KEY` set we push
`{event, ecommerce}` objects, which is what a container understands; without one
we call `gtag('event', …)`, which is the only thing gtag.js understands. Sending
the wrong one fails silently.

**With a container, events only reach GA4 once a tag exists for them in GTM.**
The property will otherwise show just Google's own automatic events while the
storefront is pushing correctly. Build tags for the names in
`lib/tracking/taxonomy.ts` — the GA4 names are those, with `propeller.` rewritten
to `propeller_` (a dot is illegal in a GA4 event name).

Two payload conventions worth knowing before reading a report:

- **`value` is EX-VAT, with `tax` reported separately.** This SDK inverts the
  usual naming — `gross` excludes VAT and `net` includes it — so the ex-VAT
  figure is `total.gross` / `totalGross`. Matches the WordPress plugin, so
  reports are comparable across Propeller storefronts.
- **Cart quantity edits report the delta**, not the resulting line quantity:
  raising a line 2 → 5 is `add_to_cart` with quantity 3.

Verify with `npm run test:tracking` (mapping unit tests) and the two Playwright
specs — `e2e/tests/anonymous/13-ga4.spec.ts` and
`e2e/tests/contact/09-ga4-funnel.spec.ts` — which assert on the real `dataLayer`
in a browser and skip themselves when `USE_GA4` is off.

## PunchOut (OCI + cXML)

B2B e-procurement PunchOut, built on magic-token login and powered by
[`@propeller-commerce/propeller-v2-punchout`](https://www.npmjs.com/package/@propeller-commerce/propeller-v2-punchout)
(the pure protocol logic). A buyer "punches out" from their ERP (SAP Ariba,
Coupa, SAP OCI), shops in a live session, and transfers the cart back as a
requisition.

**Wiring (thin routes that call the package):**

| Concern | File |
|---|---|
| cXML `PunchOutSetupRequest` | `app/api/punchout/cxml/setup/route.ts` |
| Entry → session cookie → magic-login | `app/api/punchout/enter/route.ts` |
| Cart transfer (OCI fields / cXML OrderMessage) | `app/api/punchout/transfer/route.ts` |
| Server glue (admin client, secret lookup, token mint) | `lib/punchout.ts` |
| Non-secret config + **field-mapping overrides** | `data/config.ts` → `config.punchout` |
| Cart-page transfer button | `components/PunchoutTransfer.tsx` |

**How it works**

- **cXML**: the buyer's system POSTs a `PunchOutSetupRequest` to
  `/api/punchout/cxml/setup`. The route reads the candidate contacts from
  `CXML_CONTACT_ID`, compares each one's `CXML_SHARED_SECRET` **contact track
  attribute** (add it to `config.contactTrackAttributes`) to the request's
  shared secret, mints a **one-time, 1-hour** magic token with the order-editor
  key, and returns a `PunchOutSetupResponse` whose StartPage is
  `/api/punchout/enter`.
- **OCI**: no handshake — the ERP opens `/api/punchout/enter?mode=oci&mtoken=…`
  directly, carrying `HOOK_URL` and the OCI params.
- `enter` stores the session in a signed, 10-minute *pending* cookie bound to
  the magic token and redirects to `/magic-login`. Only when magic-login
  exchanges that same token successfully does the `/api/graphql` proxy turn it
  into the signed `punchout` session cookie (one hour) and the readable
  `punchout_active` flag (`lib/punchout-session/session.ts`). A failed exchange,
  any other login and logout end it. After login the cart page shows **Transfer
  cart to procurement**; that POSTs to `/api/punchout/transfer`, which builds the
  OCI `NEW_ITEM-*` set or the cXML `PunchOutOrderMessage` and hands it back to
  the ERP.
- The return URL (`HOOK_URL`, cXML BrowserFormPost) must be https and, when
  `PUNCHOUT_HOOK_HOSTS` is set, on one of those hosts; it is checked at setup,
  entry and again before the transfer (a refused transfer keeps the cart). The
  cXML BrowserFormPost and echo credentials reach `enter` in one signed `cxml`
  parameter from the setup response, never as plain query parameters.

**Configuring the output fields** — the wire mapping is data. Override any field
in `config.punchout.ociMapping` / `cxmlMapping` (deep-merged over the package
defaults; set a field to `null` to drop it). See the package README for the rule
shape (`source` / `transform` / `static` / `fallback`).

**Local testing**

```bash
# 1. enable + point at a test buyer contact, render previews instead of posting
#    PUNCHOUT_ENABLED=true  CXML_CONTACT_ID=<id>  PUNCHOUT_DEBUG=true

# 2. cXML: POST the setup request, copy the StartPage URL from the response
curl -X POST http://localhost:3000/api/punchout/cxml/setup \
  -H 'Content-Type: application/xml' --data-binary @SetupRequest.xml

# 3. OCI: open the entry URL in a browser (uses a pre-provisioned magic token)
#    http://localhost:3000/api/punchout/enter?mode=oci&mtoken=<token>&HOOK_URL=<url>&~CALLER=CTLG&CLASSIFICATION=44121600
```

With `PUNCHOUT_DEBUG=true` the transfer renders a readable preview of the
converted cart (OCI field table / cXML document) and leaves the cart intact, so
it's re-runnable. Set it to `false` for the real self-submitting form. The magic
token is one-time, so re-POST the setup to mint a fresh StartPage.

## License

Private - Propeller Commerce
