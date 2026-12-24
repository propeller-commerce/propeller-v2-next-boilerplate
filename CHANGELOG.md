# Changelog

All notable changes to the propeller-next boilerplate are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.25.1] - 2026-12-24

### Dependencies

- `@propeller-commerce/propeller-v2-react-ui` ^0.35.1, with core-ui 0.13.4: both fixes below need it.

### Fixed

- **Checking out again after leaving the payment page works.** It ended in "This operation is not allowed", because
  the API answered with the first order. Checkout now places a new order from the cart as it is at that moment, also
  when only the address, payment method or reference changed.
- **Cart calls no longer overlap.** The API refuses a write to a cart while another one is running
  (`CART_CONCURRENT_WRITE_ERROR`); core-ui now sends them one after the other. Checkout step 3 with one payment method
  and at most one carrier saves both in one call instead of up to three.

## [1.25.0] - 2026-12-22

### Dependencies

- `@propeller-commerce/propeller-sdk-v2` ^0.21.0 (PWP-1165): the storefront queries and types follow the production API of
  December 2026. Code of your own that uses the SDK: see the breaking changes in its CHANGELOG.

### Security

- **Nonce-based Content Security Policy** (PWP-1153). Every page response gets a fresh 128-bit nonce;
  `script-src` is `'nonce-…' 'strict-dynamic'` (with `https:` and `'unsafe-inline'` only as fallbacks that
  nonce-capable browsers ignore), plus `object-src 'none'`. Next applies the nonce to its own scripts, the
  layout to the Prepr pixel and the Google tags, and `'strict-dynamic'` trusts what they load. HTML injected
  into a page, such as an `<img onerror>` in CMS text, no longer runs. Violations are reported to the new
  `/api/csp-report` (rate-limited, logged once per kind, page path only). `CSP_MODE=report-only` keeps the
  previous policy enforced and only reports the new one. Pages already render per request, so caching is
  unchanged. README: Content Security Policy.
- **CSP review fixes** (PWP-1153). In GTM mode the container loader hands the page nonce to gtm.js, which
  passes it on to Custom HTML tags. `media-src 'self' https:` lets product videos from other hosts play.
  `/api/csp-report` drops a report without `Content-Length` (or over 16 KB) before reading it, strips
  control characters from what it logs, and logs each kind (directive, source, disposition; no longer per
  page) once an hour, counting what it drops past the cap instead of going silent. README: inline scripts
  only in the root layout.
- **Self-registration runs on the server** (PWP-1151). The register page posts the form once to the
  new `/api/register` route instead of running `companyCreate`, `contactRegister` and
  `companyAddressCreate` from the browser through `/api/graphql`. The route takes only allowlisted
  fields, keeps the registration rate limits (`REGISTRATION_LIMIT_PER_IP`, `REGISTRATION_LIMIT_TOTAL`,
  now counting every registration, customers included), runs the steps with the order-editor key,
  signs the new account in and sets the httpOnly session cookies itself: no access or refresh token
  reaches the browser. When a step fails, the contact and company created before it are deleted, so
  no half-registered company is left and the visitor can retry with the same email. The proxy no
  longer lets the order-editor key near anonymous traffic: it refuses `companyCreate` from anyone and
  `contactRegister` and `companyAddressCreate` from guests, whatever the cookies. The signed
  `propeller_registration` cookie and its pinned SDK document hashes are gone. Needs react-ui with
  `RegisterForm` `onRegisterSubmit`.

### Added

- **The cart shows its promotions** (PWP-1156). A cart line that a promotion discounted shows a
  "Promotion" badge with its name, the discount per piece and the line total before it; the cart summary
  names the promotions behind the order-total discount under "Discount". New labels in `CartItem`
  (`promotion`, `promotionDiscountPerPiece`, `originalPrice`) and `CartSummary` (`appliedPromotions`), en and nl.
  Needs `@propeller-commerce/propeller-v2-react-ui` with the cart promotions.

- **An authorization manager can give a company contact a webshop login, or remove one** (PWP-1106,
  plugin parity). Contacts that come from the ERP often have no login. On Account → Authorization settings,
  a row without a login gets "Create login" and other contacts' rows get "Remove login", with a
  confirmation; neither appears on the manager's own row. The new route `/api/account/contact-login`
  (POST create, DELETE remove) runs `contactCreateAccount` / `contactDeleteAccount`, which the backend
  allows only under the order-editor key. Before it uses that key, the route checks that the verified
  viewer is an authorization manager of the company and that the contact belongs to that company. Only
  the contact id is read back: the create response also carries a session for the contact. A new login
  gets a random password nobody sees, and the contact gets the password-reset mail to set their own,
  in their own language when the shop has it. A contact who is also in a company the manager does not
  manage is refused: a login opens every company of the contact. The route checks the manager role
  upstream on each call (not from the 3-minute viewer cache), and a create whose answer is lost after
  the account was made still sends the mail.
  Needs `@propeller-commerce/propeller-v2-react-ui` with `onContactLoginCreate` / `onContactLoginDelete`
  on `PurchaseAuthorizationConfigurator`. New labels in `PurchaseAuthorizationConfigurator`.
- **Order history sorting.** The orders, quotes and quote-requests pages offer the sort controls (date,
  total, status, both directions), and the sort is kept in the URL with the other filters (`sort`, `dir`), so
  it survives a reload and returning from an order.
- **Bundles on cluster pages.** A cluster page shows the combo deals of the selected variant, like the
  product page, and follows the variant when the shopper picks other options.
- **Closed shops are closed.** With `NEXT_PUBLIC_PORTAL_MODE=closed`, every page sends a visitor without a
  session to `/login?redirect=<page>` (`proxy.ts`), and login returns there. Login, register, password reset
  and magic login stay open, plus any paths in `PORTAL_PUBLIC_PATHS`. `/api/graphql` refuses catalog
  queries from anyone the API does not know, the server sends no catalog data to such a viewer (a forged
  cookie included), and logout goes to the login page.
- **Closed shops: no catalog parts in the header for visitors.** Search, cart and the categories menu are
  hidden until the visitor logs in, so the login and register pages send no refused requests.
- **Closed shops: tighter gate, menu for buyers.** `/api/graphql` answers a visitor the API does not know
  only for sign-in, registration and password reset (an allowlist of root fields, mutations included), and
  `/api/spl/drawing(s)` and `/api/cms/page` refuse them too. A signed-in buyer gets the header menu, the
  home category grid and category titles again, and a file-like page path (`/product/1/x.js`) is gated.
- **Brand pages.** `/brand/<name>` (and `/en/brand/<name>`) lists every product whose manufacturer is
  exactly `<name>`, URL-decoded: server-rendered first page, filters, sort and paging as on the search page,
  heading `Brand "<name>"`, and an empty state for a brand without products. The product page shows
  "Brand: <name>" under the SKU, linked to its brand page. Brand URLs come from
  `config.urls.getBrandUrl(name, language)` (`/brand/` + `encodeURIComponent(name)`). `fetchSearch` takes a
  `manufacturers` option (absent from the request unless set, so search cache keys are unchanged); brand
  listings are cached under the `brand` tag. New labels `Search.brandTitle`, `Search.brandEmptyTitle`,
  `Search.brandEmptyBrowse`, `PageTitles.brand`, `ProductDetail.brand`; tracking page and source type
  `brand`. No brand sitemap: the API has no brand list, so it would need a full catalog scan.
- **An unknown brand answers 404.** A brand without products (and no filters set) returns a real 404 with
  the same heading and empty state (`app/brand/[name]/not-found.tsx`), as does a blank name; the route has
  no `loading.tsx`, so the status isn't committed as 200 before the lookup. Nothing is cached by URL; the
  empty data-cache entry ages out with the 300 s window. Brand page views carry a stable `entity_id`
  (FNV-1a of the name), so the tracker dashboard and the daily rollup count each brand on its own row.
- **Recently viewed on the product and cluster pages.** Product and cluster pages (also `/csr/product` and
  `/csr/cluster`) record the view in the browser (`localStorage` `propeller_recently_viewed`, newest first,
  at most 12, a revisit moves to the front), and show a "Recently viewed" slider below the cross-sells with the
  earlier items, never the current one, priced for the signed-in user and company. A new visitor sees no strip and no query is sent.
  New label namespace `RecentlyViewed` (en, nl). Needs react-ui's `RecentlyViewed`.
- **Order attachments can be downloaded.** The order details page lists the files the back office
  attached to the order (invoices, delivery notes) with react-ui's `OrderAttachments`, below the
  shipments. Each download goes through `GET /api/orders/<id>/attachments/<attachmentId>?lang=`, which
  verifies the session's Bearer, reads the order's attachments with the order-editor key, refuses
  anyone but the order's owner (401 anonymous, 403 another account or a draft, 404 an unknown
  attachment), and streams the file with `Content-Disposition: attachment` and its MIME type. Only
  https files under `ORDER_ATTACHMENT_HOSTS` (default: Propeller's attachment buckets) are fetched,
  redirects are re-checked against that list, and files over 25 MB are refused. The attachment bucket
  is private, so the caller's own session token goes along as Firebase Storage auth, to
  `firebasestorage.googleapis.com` only. A refused download opened in the browser shows a one-line
  plain-text error in the page language (`?lang=`, else the shop default, else English; new label
  `OrderAttachments.downloadFailed`, en and nl) (API callers still get JSON); a GraphQL error reading the order answers 502, not
  403. Every 5xx refusal is logged with its reason (`[api/orders/attachments] <order>/<attachment>:
  <error> (<reason>)`), so a file outside `ORDER_ATTACHMENT_HOSTS` shows up in the log. An encoded
  upstream body is sent without its `Content-Length`. New labels
  `OrderAttachments.*` (en, nl). Needs react-ui with `OrderAttachments`.

### Fixed

- **Ready for SDK 0.21** (PWP-1165). The server runs the order reads (`orders`, `order`, the order and quote PDF) and an
  authorization manager's `contactRegister` only as the SDK's own documents, checked by hash. SDK 0.21 changed those
  documents, so the order pages were refused with it. It now accepts the documents of SDK 0.21 and of 0.19. The order
  list can also be sorted by company name (label `COMPANY_NAME` in `OrderList`). A shop that upgrades to SDK 0.21 needs
  this change first.
- **Product and cluster pages load for visitors who are not logged in** (PWP-1162). The shop asked for them
  with the channel's guest account as `userId`, which the API now refuses for a storefront key ("Unauthorized
  use of userId"). A guest's product and cluster request no longer names a user; the API applies the guest
  account's order lists by itself. Listings still name it, which the API accepts.

- **An expired session renews behind an HTTPS reverse proxy** (PWP-1156). When the access token had
  expired, `/api/graphql` and order attachment downloads renewed it by calling the shop's own
  `/api/auth/refresh` at `request.url`. Behind a proxy that sends `X-Forwarded-Proto: https` that URL
  is `https://` on the plain-HTTP port, so renewal failed: `/api/graphql` answered 503 "session
  renewal unavailable" until a full page load renewed the session, and an attachment download went on
  with the expired token. Renewal now runs in-process with
  the renewer `proxy.ts` and `/api/auth/refresh` already share, and sets the same cookies.
  `/api/auth/refresh` stays for browser calls.

- **Deployment: locale-prefixed pages answer 500 behind a reverse proxy that sends
  `X-Forwarded-Proto: https`** (PWP-1156). When Next is started on a loopback address
  (`next start -H 127.0.0.1`, or `::1`), `proxy.ts`'s locale rewrite (`/en/...`) gets the host
  `localhost` while Next's own base URL keeps the literal address. Next then treats the rewrite as
  external and forwards it over the network, which fails over TLS against the plain-HTTP port
  (`EPROTO wrong version number`). Start Next with `-H localhost` instead, so the rewrite stays
  in-process, and set `NODE_OPTIONS=--dns-result-order=ipv4first`, so `localhost` binds `127.0.0.1`
  rather than only `::1`.

- **The shop's cart keeps its applied incentives** (PWP-1156). The cart stored in `localStorage`
  (and read by `useCart()`) was copied field by field and left out `appliedIncentives`, `valuePoints`,
  `orderStatus`, `shippingMethods`, `purchaseAuthorizationRequired`, `unOrderableItems`, `extra3`,
  `extra4`, `createdBy` and `lastModifiedBy`, although the cart query returns them. It now keeps every
  field the cart query returns except `contact`, which holds the contact's name, email and phone.

- **A language switch drops the listing's attribute filters** (PWP-1159). Filter values are per
  language, so a value ticked in NL ("Op wand") kept filtering the EN listing, which showed the Dutch
  chip and "No products found". Switching language now leaves out the attribute filters and the page
  number; sort, price range and availability stay.

- **Language switch, after review** (PWP-1159). `setLanguage` decided whether to reload by comparing
  the picked language with `localStorage`, not with the language on screen (URL prefix, else the
  `preferred_language` cookie). When the two disagreed, for example after the cookie was reset or
  expired, picking a language only relabelled the page: the URL kept its prefix (or lack of one) and the
  filters, and a login that switched to the contact's language skipped its redirect. It now compares
  with the language on screen.

- **Signing in from the header opens the account dashboard** (PWP-1157). When the viewer query
  answered more slowly than the cart query, the header sent the visitor to `/account` before the app
  knew they were signed in; the account guard reloaded the page on `/login`, which showed "Already
  logged in" (since PWP-1110 it went on to `/account` after a second wait). The header's login now
  runs the shared `useAfterLogin`, which marks the visitor signed in as soon as the session cookie is
  set, so `/account` opens directly from the header, the login page and magic-token login. The header
  also no longer stores the full contact in `localStorage`, only the thin user hint.

- **Self-registration, after review** (PWP-1151). A failed registration now also deletes the new
  login (`contactDeleteAccount` / `customerDeleteAccount`), so the email can be used again, and finds a
  contact the API created without returning its id through the new company. A customer registers
  without the order-editor key (a contact still needs it). Invalid input no longer counts against the
  registration limits, and the body cap is in bytes. Accounts get the shop's language instead of NL. A
  signed-in account whose profile can't be read opens the account page instead of a form error. The
  proxy refuses `customerRegister` from anyone and `customerAddressCreate` from guests.

- **Order attachment downloads, after review** (PWP-1101). A file still streaming after 60 s was cut
  off after its 200: the timeout now covers only the wait for the file host's answer, and a body that
  sends nothing for 60 s is stopped. A download an hour or more into a session answered "login
  required": the route renews an expired access token through `/api/auth/refresh` (the shared
  renewer; single-flight `tryRefresh` now in `lib/auth/refresh.ts`), and answers at once with a 307 to
  the same URL plus `_r=1`, carrying the new cookies, so a cancelled download can't lose the rotated
  refresh token. Back on that marked URL still without a fresh token (the browser didn't keep the
  cookies), it uses the renewed token directly instead of redirecting again. A refresh that didn't
  complete (deadline, network, upstream 5xx) no longer reads as an ended session: `/api/auth/refresh`
  answers 503 for it (401 only when upstream refused the token), `/api/graphql` answers a retryable
  503 instead of going on as anonymous (which signed the visitor out), and the server-side caller
  waits up to 35 s. Downloads are rate-limited per IP (30 a minute, 429 with `Retry-After`). The
  download's login check is the uncached identity lookup that throws on no answer
  (`fetchViewerFresh`): a failed lookup answers 502 with a logged reason instead of 401. With GraphQL
  errors in the order query, a refusal that may come from a nulled field (owner, status, the
  attachment) is 502, not 403 / 404. An order id beyond the GraphQL Int range is 404. The route also
  takes an `Authorization: Bearer` header when there is no cookie. The error page gives the reason in
  the page language: new labels `OrderAttachments.error401`, `error403`, `error404`, `error429`,
  `error502` (temporary failures), `errorTooLarge` and `errorSource` (a file the shop can't deliver).
  The order details page lists up to 100 attachments, not 12, once the app runs the SDK whose `order`
  document asks for them: the order-read allowlist accepts that document and, until every app has it,
  the previous one.
- **Closed shops: review fixes** (PWP-1094). The home page, CMS pages and the blog now render only for a
  Contact or Customer the API verifies (the rule the catalog uses): a forged `access_token` or
  `refresh_token` cookie got past the proxy's cookie check and was served the CMS content in full; such a
  visitor now lands on the login page. The proxy renews an expired access token from the refresh token
  before the page renders (the same exchange as `/api/auth/refresh`, shared by concurrent requests), so a
  buyer back after an hour gets their catalog instead of a 404; a refresh token that does not renew no
  longer counts as a session. A CMS editor's draft preview passes the gate and `/api/cms/page`. Public
  files at any depth (`/images/logo.svg`, fonts) and `/.well-known/` are no longer sent to the login page.
  `PORTAL_PUBLIC_PATHS` entries with non-ASCII characters now match their percent-encoded URLs.
- **Closed shops: session renewal follow-ups** (PWP-1094). The proxy and `/api/auth/refresh` (the
  `/api/graphql` retry) share one renewer, so a page load and a GraphQL call with the same expired
  session spend the refresh token once. A failed exchange (network, upstream 5xx) is logged and retried
  on the next request instead of being kept for 30 s; a refusal is kept for 5 s. Router prefetches and
  RSC navigations renew nothing (their cookies could land after a logout); the router loads such a page
  as a document, which renews. Logout stops the old refresh token from renewing. A viewer lookup that
  gets no answer is an error page, not the login page that sent a signed-in buyer straight back. The
  login redirect keeps the query string. A renewed pair is reused for 30 s after the exchange settles
  (one still running is shared, up to a 10 s deadline that counts as a failed call), so a slow exchange
  is never spent twice and a stalled one holds no page. Any navigation renews, a CMS preview iframe
  included. Only a token rejection (`EXCHANGE_REFRESH_TOKEN_ERROR`, `UNAUTHENTICATED`, a 401) counts as
  a refusal; any other upstream error is a failed call, retried and never signing the buyer out. A
  router prefetch or RSC navigation the closed-shop gate turns away reloads as a document instead of a
  soft redirect to the login page, which a tab still showing the buyer as signed in bounced back from.
- **Brand page review fixes** (PWP-1095). Each brand's `view_item_list` carries its own list id
  (`brandEntityId`, case-folded as the `manufacturers` filter ignores case), so a second brand viewed
  within 30 seconds is no longer dropped as a duplicate and GA4 gets a per-brand `item_list_id` and
  `entity_id` instead of `brand` / null. The brand, search and category `view_item_list` report the
  `item_count` the grid shows, not 0 (ProductGrid never calls `onPageItemCountChange`): a page the grid
  fetched itself leaves out items without a name in the shop language, as the grid does, and `items[]`
  lists those same items. The count comes from the response being tracked, so an interaction does not
  re-send the previous page's event first. The product page links the manufacturer as stored, untrimmed, and the
  brand page lists that exact name (the API's `manufacturers` filter does not ignore surrounding spaces),
  so a manufacturer with a leading or trailing space no longer gets a "Brand: X" link to a 404; the
  heading and title show the name trimmed. An unknown
  brand answers 404 also when the URL carries a price the listing ignores (`?minPrice=abc`, or a price
  range for a guest who may not see prices).
- **Logging out clears the recently viewed products** (PWP-1096). The history in `localStorage` outlived
  the session, so the next person on a shared browser saw what the previous one looked at. Logout, and
  the clean-up after a dead session, now remove it with the other session keys. The `/csr` product and
  cluster pages record a view once the product or cluster has loaded, not on mount, so an id that does
  not resolve no longer enters the history; and once per id, so the reload that logout triggers (in this
  tab or another) doesn't put the product back.
- **Stock filter and account dashboard follow-ups** (PWP-1107):
  - `?availability=in-stock:N` caps N at 99999. A larger N (past the API's Int range) failed the product
    query.
  - Search (`/search` and `/csr/search`): a filter that leaves no results keeps the filter panel and the
    toolbar chips, and the grid shows "No products found". It used to show the no-results page for the term
    with no way to undo the filter.
  - Search analytics: the `search` event's dedupe key carries the price range and the stock filter,
    `filters_active` counts an active price range and stock filter, and the events fire only for a response
    that belongs to the current filters and page. A filter or page change used to send the previous
    response's `results_count` (and a false `search_no_results`) under the new key, and the right event was
    then dropped as a duplicate.
  - An empty or non-numeric `?minPrice=` / `?maxPrice=` is no price bound (was `NaN`).
  - `/csr/search` and `/csr/category`: "Clear all" no longer re-ticks the cleared filters (and the stock
    filter) until the navigation finishes. These pages read the active filters from the URL, so the
    `clearSignal` pulse rendered with the old URL; they drop the pulse and the panel clears when the URL does.
  - Order statuses `VALIDATED` and `ORDER` (the latest-orders card's defaults) have en/nl labels, and the
    Dutch card title is "Laatste bestellingen" (was "Lopende bestellingen", "ongoing orders").
- **Order filters: the sort control's label and malformed URL dates** (PWP-1103). The orders, quotes and
  quote-requests filters label the sort controls "Sort by" / "Sorteren op" (new `OrderList` label
  `colSortInput`) instead of the raw "SortInput". A `dateFrom` / `dateTo` in the URL that is not a real
  `YYYY-MM-DD` date is ignored instead of breaking the order list.
- **Shops that are not Dutch or not in euros.** Found scaffolding a USD, EN/FR/ES, B2B shop:
  - `config.currency` / `currencyCode` follow `NEXT_PUBLIC_CURRENCY_CODE` (the symbol derives from it,
    `USD` → `$`) instead of a hardcoded `€` / `EUR`, and so does the punchout transfer's currency. A value
    that isn't three letters falls back to `EUR` (`Intl` throws on it, in a module every page loads).
  - `config.includeVAT` reads `NEXT_PUBLIC_PRICES_INCLUDE_TAX` (default incl. VAT). The no-cookie price default in the root layout,
    `PriceContext` and the server's `readIncludeTaxCookie` follow `config.includeVAT`, so a net-price shop no
    longer renders gross on the server and net after hydration. The VAT toggle's fallback (no CMS value)
    follows it too.
  - New `config.languages`, from the shipped locale folders (the list the proxy routes by). The CMS
    `availableLanguages` fallback is that list instead of `EN,NL`, and the header's switcher only offers shop
    languages.
  - A contact whose profile language the shop doesn't ship (NL on an EN/FR/ES shop) is no longer switched into
    it after login, and a stale `preferred_language` cookie for such a language is ignored (`isShopLanguage()`
    in `resolveRequestLanguage`, `LanguageContext`, `useAfterLogin` and the header's login, which still goes
    on to `/account`).
- **Strapi serves the shop on a fresh database.** The CMS bootstrap grants the public role `find`/`findOne` on
  the content the storefront reads (single types `find` only), once: a flag in Strapi's store keeps a revoked
  permission revoked (a shop that reads Strapi with `STRAPI_API_TOKEN`). An author's `email` is private, so
  the public API never answers it; `about` is not made public (the storefront doesn't read it). Before, every CMS read 403'd until
  someone set the permissions in the admin; the seed script granted a partial set (no `page`,
  `category-banner`) and now leaves it to the bootstrap.
- **Tracking accepts a database name with `-`** (`my-shop`); it is backtick-quoted, so it was always safe.
- **Tracking can share Strapi's MySQL database.** With no `TRACKING_DB_*` connection set and
  `DATABASE_CLIENT=mysql`, tracking connects with Strapi's own `DATABASE_*` variables and defaults
  (`cms/config/database.ts`), and `tracking:init` installs into that database. Strapi's `DATABASE_SSL_*` values apply
  unless `TRACKING_DB_SSL` is set. `TRACKING_DB_*` still wins as a whole set: with any of its connection
  variables set, an incomplete set leaves tracking unconfigured rather than writing into the CMS database.
  Strapi on sqlite or postgres leaves tracking unconfigured.
- The account addresses page used `text-md`, which is not a Tailwind class; the headings are `text-lg`.
- **An over-limit purchaser can no longer check out or accept a quote above the limit.** Opening `/checkout`
  directly sends them back to the cart (where "Send for authorization" is offered). For a contact with a
  PURCHASER limit, `/api/graphql` answers 403 to: `cartProcess` with any status but `REQUEST` when the cart
  (read with their own session: company, `total.totalNet`, `purchaseAuthorizationRequired`) is above the limit;
  `orderSetStatus` to anything but `REQUEST` for an order this browser processed as a quote request above the
  limit (flagged in the signed last-order cookie); and quote acceptance (`orderSetStatus` to NEW) when the
  quote's `total.net` is above the limit for its company. A cart the API marks
  `purchaseAuthorizationRequired: false` passes; an unreadable cart or quote is refused. A document with
  `cartProcess` next to other fields is refused for everyone. The total incl. VAT is
  compared, also with a core-ui that reads `totalGross`, and a 0 limit authorizes nothing. New label
  `QuoteActions.overLimitMessage`.
- **The purchase-limit check can no longer be stepped around** (PWP-1105). `/api/graphql` refuses
  `cartValidateAndProcess`, which placed an order past the check, every order and tender mutation the
  shop never sends (`orderCreate`, `orderUpdate`, `orderItemCreate`, `orderItemUpdate`,
  `orderRevisionRestore`, `tenderStart`, `tenderProcess` and the rest, all but `orderSetStatus`), and
  every order-status mutation. Every `cartProcess` reads the cart first, now with its `contactId`: a
  contact's cart is processed only with that contact's own session (in any of its companies), a
  company's cart without a contact only by a contact of that company, so leaving the session out (or
  using another account) no longer skips the limit. A cart the shopper's own session can't read goes
  on only for a guest or customer, and only when the order-editor key shows it belongs to no contact
  and no company. An order processed as an over-limit quote request stays one whoever sends the
  status change, signed in or not. The check asks the API who the viewer is each time it needs to (no
  cache); a failed lookup refuses instead of counting as "no limit", as does an error that may hide
  the limits (only one on the contact's company list is tolerated). Every other viewer lookup keeps a
  viewer that came back despite errors on its sub-fields, so a signed-in user is never made anonymous
  by one. A token the API doesn't accept is no viewer; a 401 for the API key or an unreadable answer
  is a failed lookup. A quote without a company is measured against the contact's default company,
  and one without a total counts as over. A purchaser's `cartProcess` runs only as the SDK's own
  document, and the order it places is held from the moment its id is known while it is read back
  with the order-editor key: when it came out above the limit (for a cart the API approved above the
  limit: above that cart's own total by more than five cents) or can't be read, it is set to
  `REQUEST` (tried twice, logged when it fails) and stays held, so the checkout can't make it an
  order; otherwise the hold is lifted. The payment routes refuse a held order, and a payment
  notification for one is logged and not processed. The server's record of held orders is the
  authority (the last-order cookie's flag only mirrors it) and keeps a hold 30 days; it lives in the
  process, so a shop on several instances needs a shared store for it. The refusals now say which
  case it is: an order above the limit, a quote above the limit, or a checkout that couldn't be
  checked. A refusal right after the proxy refreshed an expired session still hands the browser
  the new session cookies, and a checkout step that meets an expired session upstream is not resent
  with the refreshed token (the limit check ran with the old one): the 401 goes back with the new
  cookies, and the shop resends it through the check.
- **The product page shows the SKU** under the product name, as `/csr/product`, Vue and Nuxt do. The
  server-rendered page had its own heading without one. New label `ProductDetail.sku`.
- **A language switch sticks.** The proxy set `preferred_language` on every locale-prefixed request,
  router prefetches and RSC fetches included, so a late prefetch of the old `/en/...` page could flip a
  fresh switch to Dutch back to English. The cookie is now set on document loads only (told apart by the
  browser's `Sec-Fetch-Dest` header, since Next strips the RSC headers before the proxy), and the client
  syncs it on soft navigations to a prefixed URL.
- **Only the shop's own locales count as a language prefix.** `detectLanguageFromPath` and
  `stripLanguagePrefix` took any two-letter first segment for a language, so with the soft-navigation sync
  above, a link to a CMS page such as `/hr` or `/ai` set the language preference to that code. They now
  accept only the locales the proxy routes by (`locales/_locales.ts`).
- **A language choice survives a browser restart.** The proxy wrote `preferred_language` as a session
  cookie on every prefixed page load, replacing the client's one-year cookie. It now sets the same
  one-year, `SameSite=Lax` cookie.
- **Login returns to the page that asked for it, even with a cart to merge.** The login page read
  `?redirect=` again after the post-login cart merge, by which time it had usually already navigated
  there and the URL no longer carried it, so it went on to `/account`. The target is now read once. The
  machines page's login guard replaces the history entry like the other guards, so Back no longer loops
  into the login page, and a Ctrl/Cmd-click on the access-error page's "Sign in" opens a new tab again.
- **Login returns to the page that asked for it.** The account pages, quick order, price request and
  machines send a visitor to `/login?redirect=<page and query>`, and the login page lands there afterwards
  (also honouring a `?redirect=` link). Only a path on the shop is followed; anything else falls back to
  `/account`. The "log in" prompts on product, category, search and cluster pages, the CMS product blocks
  and the access-error page return there too, an expired magic link keeps its redirect, and a signed-in
  visitor opening `/login?redirect=` goes straight on.
- **An add to cart during page load goes to the customer's cart.** The root layout seeds `AuthProvider` with
  `hasSession` (an `access_token` cookie is present), so a signed-in visitor is authenticated from the first
  render, and react-ui's `AddToCart` holds until the user has loaded. Before, an add in the first few hundred
  milliseconds started a new anonymous cart. If the user then fails to load (and no hint was stored), the
  session settles back to anonymous instead of staying "signed in, no user", and the company selection is
  exposed only once the hint or user is there, so the first client render matches the server's.

## [1.24.4] - 2026-11-20

### Fixed

- **Self-registration no longer depends on the storefront key's rights.** Its contact step
  (`contactRegister`) needs a role the storefront key shouldn't have, so it now runs with the order-editor
  key and without a Bearer, like the company and address steps: only the SDK's own document, only for a
  guest, only into the company this browser just created (signed registration cookie), once. Any other
  `contactRegister` that isn't an authorization manager's call is refused. (PWP-1134)

## [1.24.3] - 2026-11-20

Follow-up to the 2026-11 security review (PWP-1120).

### Security

- **Only self-registration creates a company.** The proxy refuses every `companyCreate` that isn't the
  registration step (the SDK's own document, anonymous, rate-limited, registration fields only), also when
  it is aliased or sent next to other fields. Before, a hand-written `companyCreate` went to Propeller with
  the storefront key, without the rate limit or the field filter, wherever that key may create companies.
  (PWP-1134)
- `/api/*` responses carry `X-Content-Type-Options: nosniff` and `Referrer-Policy`. They still get no CSP:
  the punchout transfer posts off-site. (PWP-1131)
- CMS rich text uses the same allowlist as propeller-vue: links that open a new tab get
  `rel="noopener noreferrer"`, and `data:` images and protocol-relative URLs are removed. (PWP-1128)

### Added

- `REGISTRATION_LIMIT_PER_IP` (default 5) and `REGISTRATION_LIMIT_TOTAL` (default 30): companies
  self-registration may create per hour, per IP and in total; `0` means no limit. Set the total to the
  shop's real sign-up volume: whoever reaches it blocks registration for everyone until the hour ends.
  (PWP-1134)

## [1.24.2] - 2026-11-20

Follow-up to the 2026-11 security review (PWP-1120).

### Fixed

- **PSP payments could not start** ("Could not start the payment", 1.24.0). The server-side order lookup
  of the Mollie and MultiSafepay create-payment routes selected `Order.orderId`, which the API doesn't have
  (it is `Order.id`), so every lookup failed. (PWP-1122)

### Security

- **Logged-in buyers could work out the merchant's cost price** from a bulk-price tier: on a
  `COST_PRICE_PLUS` tier, `discount.value` is the markup on cost. Discount records now keep only their ids,
  dates, `quantityFrom` and type, for every viewer, in the proxy and in SSR; cart and order discounts
  (numbers) are unchanged. `bulkCostPrices` is removed from every answer. (PWP-1124)
- The proxy refuses, for every viewer, an alias on `discount`, on any field inside a discount record or a
  discount fragment, and on `bulkCostPrices`: they would carry a cost past the key-based removal. (PWP-1124)
- The payment-status routes return a generic error and log the provider's message instead of sending it to
  the browser. Someone else's Mollie payment gets the same answer as an unknown one, and the payment id must
  look like a Mollie id. (PWP-1127)
- **`contactRegister` runs only as an authorization manager's elevated call, or as a guest's
  self-registration into the company its browser just created** (signed registration cookie), once.
  Before, a guest could create a contact inside any existing company: the storefront key accepts any
  `parentId`. Everything else is refused in the proxy, also when `contactRegister` is aliased or sent
  next to other fields. (PWP-1145)

### Tests

- The hand-written GraphQL queries (viewer, order owner, PSP order) are validated against a snapshot of the
  Propeller schema (`lib/graphql/__fixtures__/propeller-schema.graphql`, descriptions stripped). Refresh it
  with `node scripts/update-propeller-schema.mjs <path-to-sdl>` when the API changes.

## [1.24.1] - 2026-11-19

### Fixed

- **Every CMS-rendered page answered 500 after a deploy that copies the build** (1.24.0). The CMS rich-text
  sanitiser (`sanitize-html`) depends on its own nested `postcss`, which Next loads as an external module;
  Turbopack reached it through a build-local link (`.next/node_modules/postcss-<hash>`) that did not survive
  the dev site's rsync to the deploy directory (`Cannot find module 'postcss-<hash>'`). `postcss` is now
  bundled (`transpilePackages` in `next.config.ts`), so the build has no external links.

## [1.24.0] - 2026-11-19

Security release: covers the 2026-11 security review (PWP-1120).

### Dependencies

- `propeller-sdk-v2` ^0.19.2: never elevates `passwordResetLink` by default.
- `propeller-v2-mollie` ^0.2.5: the webhook acts only on a payment of the order total and never moves a placed order back.
- `propeller-v2-msp` ^0.1.4: the same for MultiSafepay, plus signed notifications that reject stale and future timestamps.
- `propeller-v2-punchout` ^0.1.1: the auto-post form accepts only https return URLs (http for loopback hosts only).
- `propeller-v2-react-ui` ^0.34.5: SearchBar and ProductBundles hide prices from guests in semi-closed and closed portals; `magicLogin` fails without a session; core-ui 0.13.2 (closed portals, JSON-LD escaping).

### Security

GraphQL proxy (`/api/graphql`) and shared auth helpers, from the November 2026
security review.

- **`passwordResetLink` is never sent with the order-editor key** (#1). It
  returned a reset link for any account to whoever asked. The proxy now
  refuses it outright, and it is gone from the Mollie, MultiSafepay and
  PunchOut order-editor lists. The forgot-password flow is unaffected (it uses
  `triggerPasswordSendResetEmailEvent`).
- **Checkout mutations are bound to the order this browser placed** (#2).
  `orderSetStatus`, `triggerQuoteSendRequest` and `triggerOrderSendConfirm` get
  the order-editor key only for the order in the signed `propeller_last_order`
  cookie, for guests and logged-in buyers alike, once each per order (flags in
  the cookie plus a server-side record), and `orderSetStatus` only with the
  checkout's own values (status NEW / REQUEST / UNFINISHED, payStatus OPEN or
  absent). Otherwise the proxy refuses them. A logged-in buyer accepting their
  own quotation still works: verified viewer, order still `QUOTATION`.
- **Signed cookies use their own secret.** New `COOKIE_SIGNING_SECRET`
  (`lib/http/signedCookie.ts`, per-purpose, with expiry); unset, a key is derived
  from the order-editor key with one warning. The API key itself is no longer
  the HMAC key. Existing last-order cookies stop verifying once on deploy.
- **Only `{ query, variables, operationName }` is forwarded** (#3); a body
  without a string `query` (persisted-query hashes) gets 400.
- **Prices are hidden in the proxy too in semi-closed and closed portals** (#4).
  Every response is stripped unless the viewer is a logged-in contact or
  customer, verified upstream (a forged or expired token no longer counts).
  `hidePrices` now also clears cart, order, search (`effectivePrice`), discount,
  margin, cost, tax-level and payment amounts, checked against the SDK types by
  a test. For those viewers, every alias except the SDK's own (`urlId:
  categoryId`, plus react-ui's `machine_<n>: machine`) and inline price
  filters / PRICE sorts are refused, and price filters / sorts in variables are
  dropped. An alias into a key `hidePrices` keeps (`priceData { per: list }`,
  `priceData: products { per: items { … } }`) smuggled prices past both; inside
  `priceData` the kept keys now survive only as scalars. A blank token
  (`access_token=%09`) counts as no token.
  A price filter or sort carried by a variable inside the document
  (`price: $p`, `sortInputs: [{ field: $f }]`) is refused as well, and a PRICE
  sort passed as a single object (`sortInputs: { field: PRICE }`, list
  coercion) is removed from the variables like one in a list.
- **Server-rendered listings send no price range or PRICE sort for guests in
  semi-closed/closed portals** (M2). `/category/…?minPrice=…&maxPrice=…` and
  `sortField=PRICE` were passed upstream and `itemsFound` (which `hidePrices`
  keeps) gave the price away. `fetchCategory`, `fetchSearch` and
  `fetchMachine` now drop them for viewers who may not see prices, before the
  input and its cache key are built, and accept only `ProductSortField` /
  `SortOrder` values from the URL (anything else falls back to the default).
- **SpareParts Live parts carry no prices for guests in semi-closed/closed
  portals.** `/api/spl/drawing` and `/api/spl/drawings` returned each hotspot
  product whole (price, `priceData` list and cost prices). The SPL product
  resolver now passes every product through `hidePrices` for viewers who may not
  see prices; on-request parts are still recognised.
  SSR now strips in `closed` mode as well (the package's `isContentHidden`
  covers semi-closed only). Open portals: no change, no extra lookup.
- **Self-registration works with a storefront key limited to its role** (#12):
  the SDK's exact `companyCreate` (anonymous, 5 per IP and 30 in total an hour,
  registration fields only) and `companyAddressCreate` (only the company this
  browser just created, once per type) run with the order-editor key.
- **Introspection is refused** (#13): `__schema` / `__type`.
- **No internal error text from `/api/graphql` in production** (#15).
- **`contactRegister` from authorization settings** is elevated only when the
  verified viewer is an authorization manager of `input.parentId`'s company.
- The proxy parses each document once and shares the AST between its guards
  (#17); a document that does not parse is refused rather than forwarded.
- Every proxy refusal is a GraphQL error (`errors[0].extensions.code`).
- New shared helpers: `getVerifiedViewer` (`lib/auth/viewer.ts`, cached per
  sha256 of the token, single-flight, fail closed) and the signed-cookie helpers.

Routes, forms and headers:

- **Rate limits key on the right client address** (#6). `clientIp` takes the
  `X-Forwarded-For` entry the reverse proxy added (right-most, new
  `TRUSTED_PROXY_HOPS`, default 1) instead of the client-written first hop, and
  no longer falls back to `X-Real-IP`. The Prepr visitor IP uses the same
  helper (`cf-connecting-ip` is no longer read: count Cloudflare in
  `TRUSTED_PROXY_HOPS`). Only the reverse proxy may reach the app port.
- **Same-origin checks** (#8, #16): `/api/auth/session` accepts only JSON whose
  `Origin`, when sent, is the shop's own host (`Host`, `X-Forwarded-Host` or
  `NEXT_PUBLIC_SITE_URL`); `/api/auth/refresh`, `/api/auth/logout`,
  `/api/graphql` and `/api/track` refuse a foreign `Origin`. A request without
  `Origin` (server-to-server, curl) is still accepted.
- **Security headers on every page** (#9): only real static file extensions
  skip the CSP and frame protection, not any path containing a dot
  (`/search/a.b`), and the `/admin*` skip is gone. The proxy matcher no longer
  covers `/cms`.
- **Price requests are login-only and the confirmation is capped** (#10):
  `/api/price-request` needs a verified session (as the page already did) and
  same-origin JSON; the shop gets every request, but one address gets at most
  three confirmations a day.
- **`/api/spl/contact`** (#11): same-origin JSON only, 5 per IP per 10 minutes.
- **Magic-login redirects only to paths on this site** (#14). A language prefix can't
  hide a protocol-relative URL either (`/en//evil.example` stripped to
  `//evil.example` by the post-login language switch): `localPath` refuses `//`
  and `\` anywhere in the path, magic-login checks the target again after
  stripping the prefix, and `setLanguage` ignores a target that isn't local.
- **The last raw error texts** (#15): `/api/revalidate` and `/api/cms-revalidate`
  answer a generic `revalidation failed`, the tracker routes `query failed` /
  `rollup failed` (database messages name the user, host and schema), and the
  Mollie webhook logs the error type only (`errorSummary`).
- **README: API keys and roles.** The storefront key gets the storefront role
  only (whatever it may do, any visitor can do through the proxy); the
  order-editor key (`user:owner`) is server-only and used only for the checked
  operations listed there. SDK upgrades that change a pinned document need its
  hash updated.
- **No internal error text or e-mail addresses in responses and logs** (#15):
  the SPL routes answer generic errors; mail and refresh failures are logged
  as `errorSummary` (error type and codes only).
- **Smaller hardening** (#16): constant-time secret compares (preview,
  revalidate, CMS revalidate, tracker); `/api/track` checks `Content-Length`
  before reading, is rate-limited per IP (120 a minute) and takes the contact,
  customer and company from the verified session instead of the body; the
  preview redirect strips control characters (`\t//host`); no
  `X-Powered-By` header.
- **No default Prepr preview secret** (V2): `/api/preview` answers 404 until
  `PREPR_PREVIEW_SECRET` is set; the example file no longer ships a value.

CMS:

- **The home page no longer calls the CMS from the browser** (#17).
  `PersonalizedPage` re-fetches only after a language switch or for Prepr
  segments, through the new `GET /api/cms/page` (the CMS token stays
  server-side, segments come from the session, draft mode is kept). Before,
  every home view fetched the page a second time from the browser (a 403 on
  Strapi, and in preview it replaced the draft with the published page).
- **CMS rich text is sanitized** (#21). Strapi and legacy markdown (after
  `marked`), Prepr `Text.html` and Contentful rich text go through
  `sanitizeRichText` (`lib/cms/sanitize.ts`, `sanitize-html` allowlist) before
  they leave the provider: prose, links, images, lists, tables and code stay;
  scripts, event handlers, iframes, forms, inline styles and `javascript:`
  links are removed. Content that relied on those (an embedded video in a
  rich-text field, inline styles) loses them; use a media block instead.

Payments:

- **PSP payments charge the order's own total, for its owner only** (#19).
  `/api/mollie/create-payment` and `/api/msp/create-payment` read the order
  server-side (order-editor key) and accept it only for its owner (the signed
  `propeller_last_order` cookie of the browser that placed it, or a verified
  session whose user placed it) and only while it is UNFINISHED. Amount and
  currency are the order's `total.net` (rounded half-up to cents) and currency;
  the posted amount, currency and userId are ignored. The return URL is
  `NEXT_PUBLIC_SITE_URL` + the order's thank-you page (only the language prefix
  of the posted `redirectUrl` is kept). Same-origin JSON only.
- **Payment status only for the order's owner**: `/api/msp/payment-status` and
  `/api/mollie/payment-status` answer 403 otherwise (MSP order ids are
  sequential, so any order's paid status could be read).
- **MultiSafepay notifications**: a POST must carry a valid `Auth` signature
  (`verifyWebhookSignature`, keyed with the active mode's API key) or gets 401,
  and its signed body's `order_id` must be the query's `transactionid` (403
  otherwise: a captured notification can't be replayed against another order).
  GET notifications (no signature exists for them, and propeller-v2-msp 0.1.3
  orders send GET) are limited to 30 per minute per client IP (429, MSP retries)
  and run the provider only while the order is still `UNFINISHED`: for a paid or
  otherwise processed order they are acknowledged and do nothing, so walking
  order ids no longer re-mails customers, re-attaches PDFs, clears carts or
  resets back-office statuses. A status already processed is still skipped.
- Behaviour change: refund and chargeback notifications for MultiSafepay orders
  created before the propeller-v2-msp bump (notified by unsigned GET) are no
  longer applied automatically; record those in the back office. Signed POST
  notifications, refunds included, still are. Mollie notifications are
  unchanged (unguessable payment ids, order id from Mollie's own metadata).
- **Logout clears what the session left in the browser**: `/api/auth/logout`
  now also expires `propeller_last_order`, `propeller_registration` and the
  pending punchout cookie, so the next person on a shared browser can't open or
  pay for the previous user's last order. Only the magic-login page's own logout
  right before its token exchange keeps the pending punchout entry
  (`?keep=punchout-pending`), which that exchange activates.
- **CSP and frame protection on file-like paths**: the proxy passed any path
  ending in a static-file extension through without headers, but a page renders
  there too (`/product/123/x.js`, `/search/a.json`), so it could be framed and ran
  without CSP. Those paths now get the same security headers as every page
  (harmless on real files), and so do the remaining `/_next/*` paths (the 404
  page renders there); only `/api/*` passes untouched.
- **A checkout mutation runs once per order, also under parallel requests**: the
  proxy read the order's spent flags early and recorded the spend only after its
  own awaits (token refresh, viewer lookups), so N parallel
  `triggerOrderSendConfirm` requests with the same last-order cookie could all
  get the order-editor key. The spend is now checked and recorded in one step
  right before the upstream call; the others get 403. A call that fails or
  throws (network error, unreadable answer) releases it again, so a blip doesn't
  block the shopper's own retry.
- **Orders are readable only by their owner**: the storefront key may answer
  `order` / `orders` for anyone (name, addresses, e-mail, phone), so the proxy
  now decides (`lib/graphql/orderReadRouting.ts`). A query reading orders
  anywhere (`order`, `orders`, `orderGetPDF`, `quoteGetPDF`, and the
  `orderAddress(es)`, `orderRevision(s)` and `tender` fields the shop never
  uses) is served only when it is exactly the SDK's own document for one of the
  first four, and then only to a verified viewer for their own order (owner read
  with the order-editor key) or their own `orders` search (`userId` theirs,
  `companyIds` only a contact's own companies), or to a guest for the order in
  the signed last-order cookie (by id, no PDF). It is sent with the order-editor
  key and without the Bearer; everything else gets 403 `FORBIDDEN` (the pages
  show their access-error view). `BOILERPLATE_ORDER_EDITOR_API_KEY` is now
  required for the account order pages; after an SDK upgrade that changes those
  four documents, update `ORDER_READ_DOCUMENT_HASHES` (a test fails first).
- **Draft orders stay hidden from their owner too**: the order-editor key skips
  Propeller's own visibility rules, so the proxy refuses a single read, PDF or
  quote PDF of an order whose status starts with `DRAFT` (`DRAFT_ORDER`,
  `DRAFT_QUOTATION`), and an `orders` search must name its statuses, only from
  those the shop's pages ask for (`NEW`, `CONFIRMED`, `VALIDATED`, `ORDER`,
  `QUOTATION`, `REQUEST`). A shop that lists other statuses adds them to
  `LISTED_ORDER_STATUSES`.
- **Elevated mutations run only as the shop's own documents**: `orderSetStatus`,
  `triggerQuoteSendRequest`, `triggerOrderSendConfirm` and the authorization
  settings' `contactRegister` get the order-editor key only as the installed
  SDK's documents (`ELEVATED_MUTATION_DOCUMENT_HASHES`); the caller chose the
  selection on the returned order, which that key resolves (an order's company
  and its contacts). Any other document with one of the checkout fields gets
  403 and is never sent with the storefront key either.
- **Shipments, payments and order addresses by order id are refused**: the
  storefront key answered `addressesByOrderId` (names, streets), `shipment(s)`,
  `shipmentItem(s)` and `payment(s)` (order ids, amounts, user ids) for anyone.
  The shop never sends them; they now get 403 like `tender` and `orderAddresses`,
  at any depth and under any alias (an order's own `shipments` inside the SDK's
  order document stay).
- **No merchant cost prices anywhere**: the storefront key returned
  `priceData.costPrices` and `inventory.balance.costPrice` to any visitor
  through the catalog (the SDK's product, products, category and cart documents
  select them), and the order-editor key returns `items { costPrice }` in order
  reads. Every `costPrice` / `costPrices` key is now removed, at any depth, for
  every viewer and portal mode: from every `/api/graphql` response, from the
  SSR catalog fetchers (`forViewer` in `lib/server.ts`: product, category,
  search, cluster, machine) and from the SparePartsLive drawing routes
  (`withoutCostPrices` / `forVisitor` in `lib/catalog/hidePrices.ts`).
  `ProductPrice.cost` (`price.cost`, `bulkPrices[].cost`) is the same number
  and the only field named `cost` in the schema, so `cost` keys go too. The
  proxy refuses an alias on `costPrice`, `costPrices` or `cost` for every
  viewer and portal mode, fragments included (it would rename the key past the
  strip; no SDK document aliases them, checked by a test).

PunchOut:

- **A punchout session starts only from a successful token exchange** (#20).
  `/api/punchout/enter` now stores a signed, 10-minute pending cookie bound to
  sha256 of the magic token; the `/api/graphql` proxy promotes it to the signed
  `punchout` cookie (and the `punchout_active` flag) only when `magicTokenLogin`
  succeeds for that same token. A failed exchange, any other login
  (`/api/auth/session`) and logout clear the punchout cookies. Before, any link
  `…/api/punchout/enter?mtoken=x&HOOK_URL=https://attacker…` armed the cart
  page's transfer button to post the cart to the attacker for an hour.
- **Return URLs are https only**, optionally limited by the new
  `PUNCHOUT_HOOK_HOSTS` (comma-separated hostnames; unset = any https host),
  checked at cXML setup, at entry and before the transfer, which keeps the cart
  when it refuses. The cXML BrowserFormPost and echo credentials travel from
  the shared-secret setup in one signed parameter instead of plain query
  parameters. The transfer form must be same-origin. The entry's `redirect`
  must be a local path.
- Behaviour change: an `enter` link whose `HOOK_URL` is http, or not on
  `PUNCHOUT_HOOK_HOSTS`, now answers 400; a cXML StartPage minted before this
  release (no `cxml` parameter) answers 400 as well, so re-run the setup.

Dependencies:

- **`xlsx` 0.20.3 from the SheetJS CDN** (#18), replacing npm's 0.18.5
  (prototype-pollution and ReDoS advisories, no fixed npm release). Same API;
  the quick-order upload is unchanged. `npm ci` now needs to reach
  `cdn.sheetjs.com`.

## [1.23.9] - 2026-11-19

### Fixed

- **Product and other responsive grids keep their columns without a
  safelist** (PWP-976). Pins `@propeller-commerce/propeller-v2-react-ui`
  `^0.34.4`, whose stylesheet restates the grid breakpoints so the shop's own
  Tailwind sheet can't flatten them. The grid-column safelist in
  `app/globals.css` is removed: it no longer does anything.

## [1.23.8] - 2026-11-12

### Fixed

- **SpareParts Live part cards are named in the visitor's language**
  (PWP-1075). Pins `@propeller-commerce/propeller-v2-spl` `^0.2.1`, and both
  `/api/spl` routes pass the request language to `assembleDrawing` /
  `assembleRoot`; the English shop showed the Dutch product name.

## [1.23.7] - 2026-11-12

### Fixed

- **English breadcrumbs link to a working page.** A category with no English
  slug was linked as `/en/category/1332` and answered 404. Pins
  `@propeller-commerce/propeller-sdk-v2` `^0.19.1`, whose category path now
  carries every language's slug, so the link falls back to the first one.
- **Forgot password no longer reveals which addresses have an account.** Pins
  `@propeller-commerce/propeller-v2-react-ui` `^0.34.3`: every request shows
  the same confirmation.
- **Authorization settings and requests are manager-only.** A contact without
  the authorization-manager role who typed the URL got the manager component;
  the pages now render nothing for them, as the menu already hid the links.

## [1.23.6] - 2026-11-12

### Fixed

- **The order subtotal no longer includes the shipping costs** (PWP-1070).
  Pins `@propeller-commerce/propeller-v2-react-ui` `^0.34.2`, whose `OrderTotals` takes the shipping and
  transaction costs out of the subtotal and adds the order discount back.

## [1.23.5] - 2026-11-12

### Fixed

- **VAT lines show the exact rate (PWP-1065).** Pin `propeller-sdk-v2`
  0.19.0 and `propeller-v2-react-ui` 0.34.1. The API's VAT rate was a rounded
  whole number, so the cart, checkout, order and authorization-request
  totals showed the Swiss 8.1% as "8%", and dropped the VAT line of a rate
  under 1%. They now show the exact rate in the shop's number format
  ("8,1%" in Dutch). Whole rates such as 21% and 9% look the same as before.

## [1.23.4] - 2026-11-12

### Fixed

- **CMS pages render again** (PWP-976). With a CMS configured, the catch-all
  CMS pages, `/blog/[slug]` and the homepage returned 500 ("Functions cannot
  be passed directly to Client Components"), because
  `propeller-v2-cms-react` marked its page renderer `"use client"`.
  Pins `@propeller-commerce/propeller-v2-cms-react` `^0.2.0`, where the
  renderer works in Server Components. No app code changes.

## [1.23.3] - 2026-11-10

### Security

- **A semi-closed shop no longer sends prices to visitors who are not logged
  in** (PWP-1051). The prices were hidden on screen but still in the page
  source. The server-side product, category, search, cluster and machine fetches now clear `price`, `bulkPrices`, `surcharges`, bundle
  prices, the amounts in `priceData` and the listing's `minPrice` /
  `maxPrice` when the portal mode is `semi-closed` and nobody is logged in.
  Logged-in visitors get the full data as before.

### Fixed

- **The search error is translated** (PWP-1074). The `SearchBar`
  dictionaries gain `searchError`, so a failed search reads "Zoeken is nu niet
  beschikbaar. Probeer het opnieuw." on Dutch shops instead of the English
  fallback.

## [1.23.2] - 2026-11-04

### Changed

- **Pin `propeller-v2-react-ui` 0.34.0.** `RegisterForm` can now register
  without a password (`showPassword={false}`, which also skips the automatic
  login) and without the welcome email (`sendWelcomeEmail={false}`), for shops
  that approve each account in the backoffice and send a set-password link.
  The register page keeps today's behaviour; both props default to `true`.

## [1.23.1] - 2026-11-04

### Changed

- **Pin `propeller-sdk-v2` 0.18.1.** A query that loses its connection to the
  API is now sent once more before the error is thrown, so a server-rendered
  page no longer answers 500 on a single dropped connection where a reload
  worked (PWP-1062). Mutations are never resent. Also refreshes
  `propeller-v2-msp` 0.1.3, `propeller-v2-cms-react` 0.1.6 and
  `propeller-v2-core-ui` 0.13.1 (CI and docs only, no code change).

## [1.23.0] - 2026-10-30

### Security

- **The `/tracker` dashboard and its `/api/tracker` data and rollup routes were
  open to anyone with the URL** (PWP-1077). They now require HTTP Basic auth
  with `TRACKER_ACCESS_SECRET` as the password (any username, constant-time
  compare). Without the variable they answer 404. The gate lives in
  `lib/tracker/access.ts` and runs in `proxy.ts` (including locale-prefixed
  paths), in each tracker route handler and in the tracker layout. A cron
  calling the rollup sends the same Basic credentials.
- **`/api/graphql` chose the order-editor API key from the request's
  `operationName`** (PWP-1078), so any query could be named into the elevated
  key. The proxy now parses the document with graphql-js and elevates only a
  single operation selecting a single allowlisted top-level field
  (`orderSetStatus`, `passwordResetLink`, `triggerQuoteSendRequest`,
  `triggerOrderSendConfirm`). `contactRegister` via `X-Client-ID: order-editor`
  additionally needs a logged-in session. A guest's `order` query is elevated
  only for the order id in the signed httpOnly `propeller_last_order` cookie
  (HMAC-SHA256, 1 hour), which the proxy sets when it relays `cartProcess`, so
  the guest thank-you page still loads its order. `graphql` is now a direct
  dependency.
- The browser bundle no longer reads `NEXT_PUBLIC_ORDER_EDITOR_API_KEY`; the
  key stays server-side in the proxy.
- **The public mail endpoints `/api/contact` and `/api/price-request` had no
  abuse protection.** Both are now rate limited per client IP (5 and 10
  requests per 10 minutes; 429 `rate_limited` with `Retry-After`), counting
  every request including invalid ones, and drop submissions with a filled
  `website` honeypot behind a normal success response. Limits are in memory
  and per instance; see "Form protection" in the README.

### Fixed

- **The CMS contact-form block showed its success message without sending
  anything** (PWP-1085). It now posts to the new `POST /api/contact`, which
  mails the shop at `CONTACT_TO_EMAIL` (never a recipient from the request) with
  the visitor as reply-to, validates and caps every field, and answers 503 when
  the recipient is not configured. The block shows success only on a 2xx,
  shows a translated error otherwise, and disables the button while sending.

### Added

- `npm test` runs every Node unit test (tracking, tracker access, GraphQL key
  routing, contact and price-request handlers, CMS preview, form protection,
  reCAPTCHA).
- **Opt-in reCAPTCHA v3 on the contact and price-request forms.** Enabled when
  both `RECAPTCHA_SECRET_KEY` and `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` are set
  (`RECAPTCHA_MIN_SCORE`, default 0.5). The forms load Google's script only
  when they mount and send a `recaptchaToken`; the server checks success, score
  and action (`contact` / `price_request`), answers 400 `captcha_failed` or,
  when Google is unreachable, 503 `captcha_unavailable`. The CSP allows
  Google's script and frame only while it is enabled. Both forms show
  translated messages for rate-limit and verification failures (en, nl).
- The contact form sends a visually hidden `website` honeypot field.
- The price-request page forwards the `website` honeypot from `PriceRequestList`
  (react-ui 0.33.0) in its POST body, sending an empty string when the
  installed package does not supply it yet.
- The price-request route's logic moved to `lib/price-request/handler.ts` with
  injected dependencies so it is unit tested.
- **Strapi side-by-side preview.** `cms/config/admin.ts` enables the Strapi
  admin's Preview when `PREVIEW_SECRET` is set, mapping pages to `/{slug}`
  (`home` to `/`) and articles to `/blog/{slug}` via `CLIENT_URL`.
  `/api/preview` now also serves Strapi (`STRAPI_PREVIEW_SECRET`, which must
  equal `PREVIEW_SECRET`): the Draft tab enables draft mode, the Published tab
  disables it. In draft mode the Strapi provider reads `status=draft`,
  uncached. With the secret set, `proxy.ts` lets the Strapi origin frame the
  storefront (`frame-ancestors`, no `X-Frame-Options: DENY`); otherwise the
  strict policy stays. Preview slugs starting with `//` or `\` can no longer
  redirect off-site, and neither can the `redirect` of `/api/preview/exit`.
  Logic and tests in `lib/cms/preview.ts`.

### Changed

- Pins react-ui 0.33.0 (MachineGrid skeletons and props, the search error
  state, the price-request honeypot).

## [1.22.1] - 2026-10-18

### Fixed

- **The CSR cluster page (`/csr/cluster/...`) offered stock and add-to-cart to
  an anonymous visitor in a semi-closed shop.** It now shows the log-in button,
  as the server-rendered cluster page already did.

## [1.22.0] - 2026-10-14

### Fixed

- **Product pages failed with a 500 for tenants on the production API.** The
  image host `media.helice.cloud` was missing from `next.config.ts`, so
  `next/image` rejected every product image with "hostname is not configured
  under images" (PWP-1058). Added, with `api.helice.cloud` alongside it.
- **Five English country names were garbled** — "CÃ´te d'Ivoire", "CuraÃ§ao",
  "RÃ©union", "Saint BarthÃ©lemy", "Ã…land Islands". The source file was
  double-encoded UTF-8; repaired in place (PWP-1052).
- **The login, register and forgot-password pages had no `h1`.** Their heading
  was an `h3` from `CardTitle` or an `h2` from the component (PWP-1054).
  `CardTitle` now takes an optional `as`, and each page owns its `h1` while the
  component's own title is suppressed.
- **`/account` printed the site name twice** and the order, quote,
  quote-request and favourites **detail** pages still had no suffix (PWP-1034).
  A bare title in a layout becomes its subtree's template, so each of those
  four parent layouts now re-declares `{ default, template }`.
- **The mobile menu button had no accessible name** (PWP-1056); it now carries
  `aria-label` and `aria-expanded`.
- Bank-transfer payment names, and the label keys the authorization-request
  breakdown needs.

### Changed

- Pagination below a listing renders links rather than buttons, at all five
  call sites, so a page can be opened in a new tab and its URL copied
  (PWP-1060). The href preserves the current filters, price range,
  availability, offset and sort.
- react-ui `^0.31.0` → `^0.32.0` (core-ui 0.13.0 transitively).

## [1.21.1] - 2026-10-13

### Fixed

- **A product or cluster outside the visitor's assortment leaked its name into
  the tab title of its own 404.** `generateMetadata` fetched anonymously, so it
  resolved records the signed-in contact may not see and the browser tab
  briefly showed the hidden product's name while the page itself correctly
  404'd. Metadata is now scoped to the caller when a session cookie is present;
  anonymous requests stay on the cacheable path, so the SSR data cache is
  unaffected. The cluster page carried the same leak.

## [1.21.0] - 2026-10-13

### Fixed

- **Every page under `/account` lost the site name from its tab title.** The
  server layout added in 1.20.0 returned its title as a plain string, which the
  App Router treats as the whole subtree's template — so the root
  `%s | <site>` template stopped reaching the sub-routes and they rendered a
  bare "Bestellingen", "Adressen" and so on. The layout now returns
  `{ default, template }`, which titles `/account` itself and leaves the suffix
  in place below it.
- **The checkout review showed a raw payment code for bank transfer.** The
  payment-name dictionary had no entry for `bank_transfer`, so the enum was
  rendered verbatim. Added under every spelling the lower-cased code can
  arrive in.
- **The authorization-request detail now shows a breakdown that adds up**
  (via react-ui 0.31.0) — subtotal, discount, transaction costs, shipping and
  the per-level VAT rows, so the total no longer exceeds the lines above it
  with nothing to explain the difference. Adds the `subtotal`, `discount`,
  `transactionCosts`, `shippingCosts` and `vat` label keys.
- **Cart quantity steppers no longer move the wrong way** (via react-ui
  0.31.0) for a quantity that is off the `min + n*step` grid.

### Changed

- react-ui `^0.30.0` → `^0.31.0` (core-ui 0.12.0 transitively).

## [1.20.0] - 2026-10-06

### Fixed

- **The product page shows the quote label instead of an amount for
  price-on-request products.** `ProductPrice` has a `priceOnRequest` prop and
  the page already resolved the flag for the request button, but never passed
  it — so a quoted product rendered whatever sat in `price.gross`/`price.net`,
  almost always € 0,00, beside a working "Prijs aanvragen" button.
- **`/account` has its own page title.** Every account sub-route has a server
  `layout.tsx` exporting `generateMetadata`, but `/account` itself did not —
  its layout is the client auth guard, where metadata cannot live. The guard
  moved to `AccountShell` and the layout is now a thin server component, so the
  dashboard no longer falls back to the site default.
- **The cart line's delete button is named in the page language.** The button
  carries an `aria-label`, but `deleteLabel` was missing from both
  dictionaries, so assistive technology announced the English fallback on a
  Dutch shop.
- **Quick order names a price-on-request SKU in the page language.** The
  `priceOnRequest` notice had no key in either dictionary.
- **The checkout review maps `INVOICE_NET` to a readable name.** The payment
  dictionary covered the `on_account` spellings only, so other codes fell
  through to the raw enum.

### Changed

- **Pin `propeller-v2-react-ui` 0.30.0.** `SearchBar` resolves its placeholder
  from `labels`, and `isPriceOnRequest` is available from `/shared` so this
  app's server-rendered price block can use it.

## [1.19.0] - 2026-10-05

### Changed

- **Pin `propeller-v2-react-ui` 0.29.0** (core-ui 0.11.0). Client-side
  listings and `<ProductSlider>` stop ignoring the company's orderlist, cart
  quantity steppers keep the line on the order grid, and add to cart recovers
  when the remembered cart no longer exists.

  Note for this app: the package no longer sends `applyOrderlists: false` by
  default, so a logged-in contact's grids are now scoped to their company's
  orderlist after a sort, filter, page or company change — matching what the
  server already rendered.

## [1.18.0] - 2026-10-05

### Added

- **Package images are served through `next/image`.** They were emitted as a
  bare `<img src="https://media.…">`, fetched straight from the media CDN,
  which sends no `X-Robots-Tag` and serves no `robots.txt` — so they sat
  outside this storefront’s crawler directives and bypassed image
  optimisation. `NextImageAdapter` is passed once on `PropellerDepsProvider`,
  so every package image routes through `/_next/image`. (PWP-1001)

### Fixed

- **Anonymous visitors no longer send a stale `companyId`.** A
  `selected_company` left in localStorage by an earlier session was kept when
  the user was anonymous, and the backend rejects a company-scoped catalog
  read with no bearer token — so every client-side grid fetch failed with
  `PRODUCT_SEARCH_ERROR`. Filtering, sorting and paging all broke; only the
  SSR paint worked, because the server has no localStorage. The channel’s
  anonymous `userId` is still sent, so assortment rules are unchanged.
  (PWP-1001)

### Changed

- Pins react-ui 0.28.0 (core-ui 0.10.0).

## [1.17.1] - 2026-09-24

### Fixed

- **The spare-parts list showed English stock, price and add-to-cart text in a
  translated shop.** The parts list inside `<MachineGrid>` is a `<ProductGrid>`,
  so it needs the same four dictionaries the category and cluster listings
  already pass — the machines page passed none of them, so the machine chrome
  translated while the cards kept saying "In stock", "incl. VAT" and "Add".
  Now wires `productCardLabels`, `addToCartLabels`, `stockLabels` and
  `priceLabels`. (PWP-995a)

- **The header's dark middle bar rendered package triggers illegibly.** They are
  styled `text-inherit`, and the bar set only a background colour, so they
  inherited the page's dark foreground on a dark background. The bar now sets
  `text-white`.

### Changed

- `@propeller-commerce/propeller-v2-react-ui` `^0.23.1` — a machine listed in another
  language now actually opens. The fallback added in the previous release could
  never run: the API reports a wrong-language slug as a partial response
  (`machine: null` plus an error) rather than as a thrown error, so the first
  candidate language was accepted as a hit and the rest were never tried.
  (PWP-993)

## [1.17.0] - 2026-09-24

Consumes react-ui 0.23.0.

### Added

- `Machines` dictionary keys `quantityInMachine`, `searchParts` and
  `machineNotFound` (en + nl).
- `MACHINE_LANGUAGES` in `lib/machines.ts`, read from the generated locale
  registry so a shop that adds a locale does not need a second edit.

### Fixed

- **"Qty in machine" and "Search parts…" showed in English on a Dutch shop.**
  The package read them from `toolbarLabels`, which is forwarded verbatim to
  `GridToolbar` — so they belonged to no dictionary anyone would think to
  translate, and a shop with a fully translated `GridToolbar` still got English.
  react-ui 0.23.0 moves them to `machineCardLabels`, which this app already
  passes. (PWP-995a)
- **A machine listed in one language now opens.** 1.16.0 made an NL-only
  installation appear in an EN tree, linked by its NL slug — but the lookup
  still asked for the tree language, so the page behind that link was empty with
  no error. The machines page passes the new `machineLanguages`, so the slug
  resolves in whichever language it was authored in. (PWP-993)

## [1.16.0] - 2026-09-23

Consumes SDK 0.17.0 and react-ui 0.21.0 — spare-parts machines with no slug in
the tree language no longer disappear from the list, and the parts grid takes
label overrides.

### Fixed

- **A locale with no dictionary rendered blank strings instead of falling back
  to English.** The registry wrote `{}` placeholders for missing namespaces "so
  the build stays green", and at runtime those empty namespaces were used as-is
  — no per-namespace fallback existed. With `--default-locale=fr` and no
  `locales/fr/*.json` the storefront came up with an empty hero title, empty
  buttons and an empty menu label: page shell and tenant data visible,
  everything label-driven invisible, no console warning and every request a
  200. First impression was a completely broken shop with nothing pointing at
  i18n. Two changes, either of which closes it: the registry now emits the
  canonical dictionary in place of `{}`, and `createFileProvider` falls back to
  `CANONICAL_LOCALE` for a locale that is absent from the registry entirely.
  (PWP-978)
- **`locales/en/` was required but could be pruned, producing an app that could
  not start.** `build-locales-registry.mjs` exited 1 with "locales/en/ is
  required as the canonical namespace set", while the CLI trims `en` whenever
  it is not in `--locales` — so `--locales=fr,nl` scaffolded a shop where
  `npm run dev` and `npm run build` both died in the `predev`/`prebuild` hook.
  The canonical namespace set is now `en` when present, else whichever locale
  defines the most namespaces. (PWP-977)
- **A fresh scaffold did not lint clean, while `eslint.config.mjs` claimed it
  did.** Three errors, all in the scaffold's own files. Two were one bug:
  `refreshUser` is a `useCallback` declared at the bottom of `AuthContext` and
  awaited by the mount effect near the top, which works at runtime but makes
  the React Compiler refuse to compile the component — "Cannot access variable
  before it is declared", then "Existing memoization could not be preserved".
  The declaration moved above its first use, which also retires two
  `exhaustive-deps` suppressions. The third was `require('./package.json')` in
  `next.config.ts`, now a static import (`resolveJsonModule` was already on).
  `npm run lint` exits 0. (PWP-998)

### Changed

- **`cms/**` is no longer linted.** The Strapi CMS is a separate application
  with its own toolchain, and a scaffold places it beside the app
  (`<shop>/cms` next to `<shop>/frontend`) where it is not in the app's lint
  scope anyway. It contributed 38 of the 41 errors in this repo, most of them
  from `cms/dist` and `cms/types/generated` — build output and codegen.
- `locales/_registry.ts` now also exports `CANONICAL_LOCALE`.

## [1.15.3] - 2026-09-23

### Changed

- Consumes `propeller-v2-react-ui` `^0.20.1`, which prices favorite lists and
  cross-upsells for the company chosen in the switcher rather than the
  contact's default, and re-fetches both when that company changes — a
  multi-company contact was shown one company's prices while the cart charged
  another's. `FavoriteListDetails` now accepts a `companyId` prop, resolved
  from `PropellerProvider` when omitted.

### Fixed

- The closed cart drawer widened the document by its own content width, giving
  signed-in users a stray horizontal scrollbar. (PWP-1002)
- Product and category descriptions rendered bullet lists as bare lines: the
  package emitted Tailwind Typography `prose` classes but the plugin is
  installed neither there nor here, so they compiled to nothing while the
  package's own Preflight stripped the markers. (PWP-1000)
- Stock counts rendered as `(120pcs)` with no separator. (PWP-1005a)
- Order-list filter labels were title-cased by Tailwind's `capitalize`, which
  mangled translations ("Terme De Recherche"). (PWP-1005b)
- The account menu hardcoded a dark-header scheme that rendered white-on-light,
  and highlighted the active sidebar link with the wrong colour ramp.
  (PWP-1005c)

### Note

- Pins `^0.20.1` rather than `^0.20.0`. The 0.20.0 tarball shipped the
  `/shared` entry with no type declarations — a race between tsup's clean and
  its concurrent DTS builds — so `next build` failed at the typecheck with
  TS7016 in the five files that import it. 0.20.1 is that build fix and nothing
  else.

## [1.15.2] - 2026-08-27

### Fixed

- **The PDP price block formatted its money in Dutch on an English page.** The
  client island imported `ProductPrice` / `ProductBulkPrices` from the package's
  `/pure` entry, which ships the context-free builds meant for Server
  Components. From there they never resolved `language` from
  `<PropellerProvider>` and fell back to the package's `nl-NL` default — so the
  hero price read `€ 1,42` while the cards around it read `€1.70`. Imported
  from the main entry now.

- Consumes `propeller-v2-react-ui` `^0.19.2`, which resolves the money locale and
  currency from `<PropellerProvider>` on the price, order-total and checkout
  surfaces that previously read them straight off their props — and so
  formatted at the Dutch default unless the host threaded the prop.

## [1.15.1] - 2026-08-26

### Changed

- Consumes `propeller-v2-react-ui` `^0.19.1`, which fixes order and quote lines whose
  product is gone from the catalog. A hidden, withdrawn or deleted product
  still appears on every order and quote it was sold on, but the API returns
  no product record for it; the line's total had been dropping out of the row.

## [1.15.0] - 2026-08-26

### Fixed

- **Registration offered English country names on a Dutch form.** `/register`
  carried its own inline map of six English literals while `getCountries(language)`
  — the localized list every other country dropdown in the shop reads — sat
  unused next to it.
- **Page titles and descriptions were one language.** `metadata` was a static
  export, so both locales served the default language's `<title>` and
  `<meta name="description">` even though `<html lang>` was already correct.
  Now `generateMetadata()`, reading the request's language through the same
  resolver the layout uses, from a new `Metadata` locale namespace.
- **The footer copyright bypassed i18n.** It fell back to an inline English
  literal, and on a `--cms=none` shop that fallback *is* the shipped UI — so
  "All rights reserved" rendered in every locale while the description directly
  above it translated correctly. It reads a locale key now.
- **Toasts landed on the sticky header.** react-hot-toast pins a top-center
  toast at `top: 16px`, inside the header band on any shop whose header is
  taller than that — which is all of them — and below the header's own dropdowns
  and the cart sidebar. The header publishes its measured height as `--header-h`
  (measured, because it changes across breakpoints and when the mobile search
  row opens) and the toast container offsets off it.
- **`config.urls` builders threw when detached from their object.** They read
  `this.pattern`, so passing `urls: { getProductUrl: config.urls.getProductUrl }`
  — the natural way to satisfy the package's narrower type — made `pattern`
  undefined and `pattern.split('/')` throw during React's render, unmounting
  every `<AddToCart>` on the page. The pattern is a module constant now.
- **The volume-pricing block showed an English heading in every locale.** The
  PDP passed `title: ''` to hide it, which `getLabel` reads as "missing" and
  replaces with its English default. The locale files already carry the heading,
  so the PDP now passes them through unchanged.
- **The bundle add button read "In cart"** — a status, not the action.
- Order, quote and thank-you pages hand `configuration` to `OrderItemCard`, so
  item links carry the storefront's locale prefix.

### Changed

- Requires `@propeller-commerce/propeller-v2-react-ui` `^0.19.0`.
- The footer's seed copy no longer describes a consumer-electronics shop.

## [1.14.0] - 2026-08-20

### Added

- **`npm run tracking:init` — the analytics schema installer.**
  Nothing created the `propeller_analytics` database or its tables before: the
  two `db/*.sql` files were only referenced from a comment in
  `.env.local.example`, so every fresh install had a dashboard reporting zeros
  from a database that did not exist. The schema is now generated from
  `lib/tracking/schema.ts` and applied by one command, which detects the engine
  and emits matching DDL for **MariaDB 10+, MySQL 5.6+, MySQL 8 and Cloud SQL**.
  `--dry-run` reports without writing; `--print-sql` emits the whole schema for a
  DBA to run by hand.

  Because MySQL DDL cannot roll back, the installer is resumable rather than
  transactional: every statement is `IF NOT EXISTS` and each completed migration
  is recorded in a `schema_migrations` ledger, so re-running after fixing a grant
  continues where it stopped. On failure it writes `tracking-schema.sql` and
  prints the grants the account actually holds. A hand-run script records the
  same ledger rows, so a later `tracking:init` adopts it instead of repeating it.

  Creating a *database* now asks first — a typo in `TRACKING_DB_NAME` otherwise
  silently produces an empty database that reports zeros forever. Non-interactive
  runs refuse rather than prompt; `--yes` is how CI opts in.

- **The dashboard explains why it is empty.** `/api/tracker` classifies driver
  errors into `not_configured` / `unreachable` / `schema_missing` /
  `access_denied` / `tls` and answers **503 with the fix attached**, which
  `components/tracker/SetupBanner.tsx` shows above the panels. Previously an
  unconfigured shop returned 200 with empty data — indistinguishable from a quiet
  day — and a missing schema relayed a raw MySQL error into one of nine panels.
  Unrecognised errors still surface as 500s, so a genuine query bug is not
  disguised as a misconfiguration.

### Fixed

- **The analytics database could only be reached on its own host.** The
  connection layer had no TLS option, so every managed MySQL (RDS, Aiven,
  PlanetScale, Cloud SQL) refused it; no unix socket, which is how a database on
  the same Linux host is normally reached and the only way in for an
  `auth_socket` account; and no URL form, which is how hosting platforms inject a
  database. Added as `TRACKING_DB_SSL`, `TRACKING_DB_SOCKET` and
  `TRACKING_DB_URL` — see `lib/tracking/dbconfig.ts`. The default port was
  **3307**, one dev machine's second instance, so any deploy that omitted the
  port connected nowhere; it is 3306 now.

- **The schema was needlessly MySQL-8-only.** Its own header claimed the
  dashboard needed window functions and CTEs; it uses `COALESCE`, `COUNT`,
  `DATE`, `MAX` and `SUM` and nothing else. The only 8.0-only element was the
  `utf8mb4_0900_ai_ci` collation, now `utf8mb4_unicode_ci`. Partitions were
  hardcoded to Aug 2026 – Feb 2027, so a later install put every row in the
  catch-all partition and retention-by-`DROP PARTITION` degraded into a table
  scan; they are generated from the install date. `props` becomes `LONGTEXT`
  where there is no native JSON type, and the table is created unpartitioned
  where the server has partitioning disabled.

- **`scripts/` was excluded from `tsconfig.json`**, so `tsc --noEmit` silently
  skipped everything in it. Now included, with `allowImportingTsExtensions`
  because Node's `--experimental-strip-types` requires `.ts` in import paths.
  (`**/*.test.ts` remains excluded — pre-existing.)

### Changed

- `db/storefront_events.sql` and `db/rollups.sql` are replaced by generated
  `db/schema.sql`. `lib/tracking/schema.ts` is the single source of truth;
  migrations are append-only, since installs in the field have recorded their ids.

## [1.13.0] - 2026-08-20

### Fixed

- **`locales/_registry.ts` was no longer generated, breaking any clean build.**
  Adding the `_locales.ts` emit in 1.12.0 replaced the registry write instead of
  joining it, so `prebuild` stopped producing the registry. Every dev machine
  still had one from an earlier run — the file is generated and gitignored — so
  local builds resolved a stale copy and nothing failed until CI built from a
  clean clone (`Can't resolve '@/locales/_registry'`). Both files are written
  again.

### Added

- **GA4 / Google Tag Manager layer.** A second subscriber on the
  existing tracking bus: `lib/tracking/ga4.ts` maps our event vocabulary onto
  Google's, `lib/tracking/items.ts` builds the `items[]` array every GA4
  ecommerce report is keyed on, and `components/tracking/GoogleTags.tsx` (a
  Server Component) loads the tags. Gated on `USE_GA4`, with `GA4_KEY` and an
  optional `GTM_KEY`; the `NEXT_PUBLIC_` twins are derived in `next.config.ts`
  and `proxy.ts` widens the CSP off the same flag. Off by default — no script
  and no `dataLayer` when disabled. No new dependencies.
- **Commerce events now carry `items[]`.** The emit sites previously sent flat
  scalars, which a mapper cannot turn into a GA4 payload — item name, unit price
  and brand were never captured. Ported from the WordPress plugin's mappers so
  both storefronts report the same shape: `item_id` is the SKU, `index` is
  page-aware across pagination, and prices are omitted (not zeroed) for
  price-on-request products and closed portals.
- **19 previously-unwired taxonomy events.** Address CRUD, `order_viewed`,
  `reorder_started`, `quote_accepted`, `registration_submitted` / `sign_up`,
  `company_switched`, quick order, machines and spare parts, punchout entry,
  and the purchase-authorization set. 56 of 61 names now have an emit site.
- **Two Playwright specs asserting on the real `dataLayer`** — the commerce
  funnel in the anonymous suite (this is a hybrid shop: add-to-cart and checkout
  work logged out) and `purchase` plus the account events in the contact suite.
  Both skip when `USE_GA4` is off.

### Fixed

- **Revenue was inflated by the VAT rate on `view_cart` and `begin_checkout`.**
  Both sent `totalNet`, which is the tax-INCLUSIVE total in this SDK — `gross`
  is the ex-VAT one, contrary to the usual meaning of the words. GA4 now gets
  the ex-VAT figure with `tax` alongside it.
- **`purchase` fired on arrival at the thank-you page**, before the PSP had
  settled, so failed and cancelled payments were booked as revenue. It now waits
  for the success branch; non-PSP orders are final on arrival and still emit
  immediately.
- **Cart quantity edits reported the new line total instead of the delta**,
  multiplying cart-add volume. Raising a line 2 → 5 is now an add of 3.
  `remove_from_cart` was not emitted at all; one cart diff at the single
  `afterCartUpdate` callback now covers adds, removals and quantity edits.
- **The authenticated e2e suite could not log in.** The setup matched
  `getByLabel(/password/i)` against a Dutch storefront whose label is
  "Wachtwoord", so every contact and customer test failed on that line. Setups
  now locate the stable input ids, and `playwright.config.ts` loads `.env.local`
  via `@next/env` so `TEST_CONTACT_*` / `TEST_CUSTOMER_*` are actually read
  instead of silently falling back to hardcoded defaults.
- **Temporal dead zone in the cart page**, the same shape as the checkout one: the
  tracking effect sat above the `useLanguage()` call it read.

## [1.12.0] - 2026-08-20

### Added

- **Storefront tracking and a `/tracker` dashboard.** An event bus
  and ingest route writing to a `propeller_analytics` schema, storefront
  instrumentation, a grouped metrics dashboard with a query allowlist behind
  `/api/tracker`, a daily rollup job, unit tests and a demo seeder. No new
  dependencies.
- **The channel's anonymous user is handed to the client.**
  `resolveAnonymousUserId()` resolves it server-side and the root layout seeds
  it into the package `configuration`, the same route `baseCategoryId` takes.
  Anonymous SSR and the client refetch now scope catalog queries identically;
  previously the client asked an unscoped question and quietly replaced a
  correctly-scoped product list with a different one.

### Fixed

- **Checkout crashed on every render (`isContact` in its temporal dead
  zone).** Hoisting the checkout helpers above the effects that call them left
  `getActiveCompany()` running before `isContact` was initialised. `tsc` can't
  see a TDZ across a closure and `next build` never renders a dynamic route,
  so both gates passed. `isContact` now lives at module scope.
- **Non-default-language URLs 404'd.** `proxy.ts` hardcoded
  `['en','de','fr']`, so a shop scaffolded with other locales lost every
  prefixed URL the moment a visitor switched language. The prefix list is now
  derived from the locale folders the shop actually ships.
- **A bad endpoint or api key was reported as a channel-config problem, and
  cached.** `getChannelDefaults` swallowed every failure into
  `{}`, so DNS failures, a 401 and "this channel has no catalogRootId" were
  indistinguishable — and the empty result was written to the Next data cache,
  surviving a dev-server restart until `.next` was deleted. It now throws with
  the endpoint named, and a rejected promise is never cached.
- **Server and client could disagree on five settings.** The
  `NEXT_PUBLIC_` twins of `BOILERPLATE_DEFAULT_LANGUAGE`, the machine source /
  language, `CMS_PROVIDER`, `PAYMENT_PROVIDER` and `ON_ACCOUNT_PAYMENTS` are
  now derived from their server variable in `next.config.ts` instead of being
  kept in sync by hand. An explicitly-set public value still wins when the
  server one is absent, so existing shops are unaffected.
- **Header nav linked to routes that don't exist.** The no-CMS
  fallback offered `/new-arrivals`, `/best-sellers` and `/sale` — three 404s
  out of about six visible items. Dropped.
- **`npm run clean` was Windows-only** and `package.json`
  declared a `workspaces` array for a `packages/` directory that doesn't exist
  (#7).
- **`docs/` was scaffolded and then ignored by `.gitignore`,** so
  it vanished from the history of every shop on first commit. Only the agent
  scratch directory under it is ignored now.

### Changed

- **The homepage placeholder is vertical-neutral.** The hero
  copy no longer sells workstations, the category icons are no longer
  electronics emoji, and the 750KB photo of server hardware is replaced by a
  gradient drawn from the theme tokens. Drop your own image in when you have
  one.
- **The scaffold passes its own lint** — 155 errors to zero.
  Mostly real fixes: `lib/services` typed, a duplicated copy of
  `getUserSegments` deleted, `StepIndicator` hoisted out of render, the mobile
  search transition replaced by a CSS animation and its clear-signal counter by
  a remount key. `@typescript-eslint/no-explicit-any` is switched off for the
  five CMS decoder files only — they decode vendors' JSON shapes — and stays an
  error everywhere else.
- **Env example trimmed** — a REQUIRED block at the top naming
  the three values a minimal shop needs, and the removed/never-wired variables
  moved out of the file every integrator has to read.
- **Next 16.0.10 → 16.3.1,** clearing the fixable audit
  advisories: 9 down to 3. The remainder are `xlsx` (SheetJS is no longer on
  npm; no fix available) and `fast-xml-parser` via
  `@propeller-commerce/propeller-v2-punchout`, which needs a major bump there.

## [1.11.17] - 2026-08-12

### Fixed

- **Localized names and slugs ignored the storefront language.** react-ui 0.16.0 resolves every localized name and slug by the
  active language instead of reading index 0, which is the catalog's default
  language. The visible half was wrong-language text in cluster options,
  favorites, cart/order item rows and bundles; the damaging half was
  default-language slugs baked into product, cluster and search-autosuggest
  links on every non-default locale.
- **"Request authorization" in the cart sidebar did nothing.** The package's `useCart` captured its cart id at mount, so the
  header sidebar — which renders before the cart resolves — held an empty id
  for the life of the page and the request never left the browser.

### Changed

- The order/quote/thank-you pages pass `language` to `OrderItemCard`. The
  component is exported from the RSC-safe entry and reads no context by design,
  so the host has to supply it.
- The favorites list's add-product button now reads "Add product to favorite
  list" / "Voeg product toe aan favorietenlijst" — "favorite list" is
  the agreed term, not "wishlist".

## [1.11.16] - 2026-08-11

### Fixed

- **Checkout step 3 opened with nothing selected on a fresh cart.**
  The payment-method and carrier grids only restored a value the cart already
  stored, so a first-time cart rendered both blank and Continue rejected the
  step until the user clicked. react-ui 0.15.11 preselects the stored option
  when there is one and otherwise the first one offered, so the user can go
  straight through. The host is unchanged: the preselection arrives through the
  same `onPaymethodSelect` / `onCarrierSelect` callbacks, so it is persisted and
  priced exactly like a manual pick.

## [1.11.15] - 2026-08-11

### Fixed

- **"Bonus items" stayed English in the cart sidebar.** The heading read
  "Bonus items" on a Dutch page while the same block on the cart and checkout
  pages read "Bonusartikelen". `CartIconAndSidebar` renders `CartBonusItems`
  itself and passed it no `labels`, so it always fell back to the English
  defaults — the `CartBonusItems` translations existed and were simply
  unreachable from the host. Fixed in react-ui 0.15.10, which adds a
  `cartBonusItemsLabels` prop; the header now passes the same map the cart page
  already used.

### Changed

- `@propeller-commerce/propeller-v2-react-ui` → `^0.15.10`, which also brings
  0.15.9's `ProductSpecifications` language fallback (the specs table no longer
  blanks out on a partly-translated catalogue).

## [1.11.14] - 2026-08-11

### Fixed

- **The search-bar dropdown found nothing while pressing Enter found the
  product**. `PropellerHostBridge` handed `data/config` straight to
  the package as `configuration`, and `config.baseCategoryId` is the env
  override — `undefined` on every shop that lets the channel decide the catalog
  root, which has been the intended default for some time. Four package
  consumers read `configuration.baseCategoryId` and each degrades to category
  `0`, then returns an empty result set with no error and no spinner:
  `useProductSearch` (both the autosuggest and the term-search grid),
  `useQuickOrder` (typeahead and XLSX upload) and `Breadcrumbs`. The bridge now
  splices in the id the root layout already resolves server-side, so the client
  half matches the server half. `app/quick-order/page.tsx` passes the same value
  explicitly; that is now redundant but harmless.

### Tests

- `e2e/tests/anonymous/13-search-autocomplete.spec.ts` asserts the dropdown and
  the results page agree on a SKU taken from the catalogue itself, so it holds
  on any tenant. It fails on the previous build and passes on this one.

## [1.11.13] - 2026-08-11

### Fixed

- **Login sometimes stopped on "Already logged in" instead of the dashboard.**
  Two independent causes. `afterLogin` awaited the whole post-login sequence
  (session cookie, active-cart fetch, anonymous-cart merge) before redirecting,
  but dispatched `userLoggedIn` a third of the way in — so `AuthContext` flipped
  `isAuthenticated` while the cart work was still running, and the page swapped
  to the already-signed-in branch before `router.push` ran. Whichever finished
  first won, which is why it was intermittent; an anonymous cart to merge made
  it likelier. Separately, a user whose `primaryLanguage` differed from the
  active one hit `setLanguage`, which navigates — reloading `/login` and
  discarding the redirect every time.

  The login page now redirects when a visit that started signed *out* becomes
  authenticated. The "Already logged in" screen is unchanged for someone who
  opens `/login` while signed in.

- **A language switch during login could abort the cart merge.** `setLanguage`
  calls `window.location.assign`, and all three login paths called it *before*
  `fetchActiveCart` / `mergeAnonymousCart` / `deleteCart` — so the anonymous
  cart could be left unmerged or undeleted when the navigation won the race. The
  switch now runs last, after the cart is saved.

### Changed

- `setLanguage(language, targetPath?)` takes an optional unprefixed path, so
  login can switch language and land on the dashboard in one navigation instead
  of reloading the login page.

## [1.11.12] - 2026-08-11

### Fixed

- **Quick order could add products from outside the shop's catalogue.** Both the
  row typeahead and the XLSX upload resolved codes through the flat `products`
  resolver, which ignores catalog and orderlist scoping server-side — so quick
  order surfaced products the category grid and the search preview correctly
  hid. Fixed in react-ui 0.15.8, which routes the search through
  `category.getCategory` over a base category with `userId` / `companyId` /
  `applyOrderlists`, the same path `ProductGrid` and `SearchBar` use. The page
  now passes `baseCategoryId` (via `useBaseCategoryId()`) so the search is
  scoped; codes outside the catalogue are reported as missing instead of being
  added.

### Changed

- `@propeller-commerce/propeller-v2-react-ui` → `^0.15.8`.

## [1.11.11] - 2026-08-11

### Fixed

- **A free bonus item showed its list price on the thank-you page.** It read
  € 0,00 in the cart and at checkout, then reappeared at e.g. € 2,77 on the
  order confirmation and in order details. The API models a bonus as two order
  lines — the product line at its list price, plus a sibling `incentive` line
  carrying the negative delta and pointing back via `parentOrderItemId` — and
  `OrderBonusItems` rendered only the product line. Fixed in react-ui 0.15.7
  (via `getNettedBonusItems()` in core-ui 0.6.2), which nets each bonus against
  its incentive siblings; partial discounts keep their remainder. Order totals
  were already correct — this was display-only. Consumed here by pinning
  react-ui `^0.15.7`.

## [1.11.10] - 2026-08-10

### Fixed

- **The last package strings that stayed English on a Dutch page.** react-ui
  0.15.6 makes them overridable; this supplies the keys so they follow the
  language switcher.

  - `CategoryDescription` — the Read more / Read less toggle, in a new
    namespace. The visible one: the component truncates at 200 characters by
    default, so any category with a longer description showed an English
    toggle regardless of language.
  - `ProductTabs` — the same two keys, which the package forwards to
    `ProductDescription`.
  - `Machines` — the loading and empty states.
  - `RegisterForm` — the account-type validation message.
  - `AccountIconAndMenu` — the greeting, via a `{name}` placeholder so the
    translation controls word order.
  - Both authorization components — the modal close button's accessible name.

### Changed

- `@propeller-commerce/propeller-v2-react-ui` → `^0.15.6`.
- The two dashboard card titles are capitalised.

## [1.11.9] - 2026-08-10

### Fixed

- **Six pages ignored the `/en` prefix.** 1.11.8 made the proxy forward the
  URL's locale as `x-cms-locale`, but the home page, both blog pages and the
  CMS catch-all still read `preferred_language` on its own — so `/en/blog`
  carrying a Dutch cookie server-rendered Dutch, and the language a page
  fetched its data with could disagree with the language the client (which
  reads the URL) rendered around it. That divergence is what made a category
  description vanish while its heading stayed in the other language.
  `resolveRequestLanguage()` is now exported from `lib/server.ts` and is the
  single resolver for every server render — prefix, then cookie, then default.
  `app/layout.tsx`, `not-found` and `terms-conditions` had the same order
  inlined three times over; they now call it too.

### Tests

- `e2e/tests/anonymous/12-language-prefix.spec.ts` covers both halves of the
  contract against the *server* response: a prefixed URL outranks a stale
  cookie, and an unprefixed one keeps the stored preference.

## [1.11.8] - 2026-08-10

### Fixed

- **The site could not be browsed in English.** Selecting EN re-rendered the
  current page, but any navigation reverted to Dutch. The proxy reset
  `preferred_language` to the default on every unprefixed request, so the
  choice survived exactly one page; `LanguageContext` wrote only to
  localStorage, which Server Components cannot read; the client snapshot read
  the URL alone and so reported the default on unprefixed paths; and the mount
  effect synced storage from the URL unconditionally, overwriting the
  preference on each navigation. Unprefixed requests now leave the cookie
  alone, the choice is mirrored into it, and both client and server resolve
  the same order — a prefixed URL wins (forwarded as `x-cms-locale` on both
  proxy branches), else the cookie, else the default.

- **Terms & conditions was half translated.** The heading came from
  `StaticPages` but all eight body sections were hardcoded English. They now
  come from the same namespace, with Dutch copy added.

- **Auth-flow strings stayed English on a Dutch page.** The login failure
  message needed the `invalidCredentials` label the app never supplied. The
  submit buttons on login, register and forgot-password, plus that page's
  title and success message, are package *props* rather than label keys, so
  passing `labels` alone left them English — they are now fed from the same
  namespace. Adds the `accountMenuTitle` key the package reads.

- **Remaining untranslated surfaces**: the PunchOut cart notice and transfer
  button (no `useTranslations` at all), the CSR search heading, and the
  machines page title and card CTA (new `Machines` namespace).

- `<html lang>` was always `en`, including when serving Dutch.

### Known gaps (require a package change)

`CategoryDescription` / `ProductDescription` ("Read more" / "Read less"),
`MachineGrid` ("Loading…", "No machines found."), `RegisterForm` ("Please
select an account type." and the raw server error) and `AccountIconAndMenu`
(the "Hi, " greeting) have no label key or prop to override them.

## [1.11.7] - 2026-08-10

### Fixed

- **Switching to a language with partial translations emptied the category
  menu**. `fetchMenu` asked for `names(language: $language)` /
  `slugs(language: $language)`, so a category with no entry for that language
  came back with empty arrays — and `mapRawMenuCategory`'s "fall back to the
  first translation" then had nothing to fall back to. Those categories rendered
  with a blank label and an empty slug: present in the DOM, invisible and
  unclickable. Verified against the API: of 7 top-level categories, 2 return
  `names: []` in EN.

  Both localized fields are now fetched unfiltered and the mapper picks the
  active language, falling back to whichever translation exists, so an
  untranslated category keeps its (Dutch) name instead of vanishing. `$language`
  is gone from the query signature — an unused GraphQL variable is a validation
  error — and still selects the translation and keys the cache.

### Changed

- `@propeller-commerce/propeller-v2-react-ui` → `^0.15.5`, which fixes the same
  bug on the client-side fallback path (`useMenu`).

## [1.11.6] - 2026-08-10

### Fixed

- **Users no longer have to clear their browser storage after a release**
. Two unrelated causes, fixed two different ways:
  - *Stale caches.* `useMenu` persists the category tree under
    `propeller_menu_*` with a 12h TTL and no idea which build wrote it, so a
    deploy that changed the catalog left the old menu on screen for up to half a
    day. The new `lib/clientStorage.ts` stamps the build into `localStorage` and
    drops cache keys written by a previous one, before any provider reads
    storage. Only refetchable data is ever purged — carts, sessions and the
    active company are left alone, since wiping those every release would be a
    worse bug than the one being fixed.
  - *Shape drift.* `cart` and `selected_company` were read back with a bare
    `as Cart` / `as Company` type assertion — no runtime validation — so an
    object written by an older build was handed to code that dereferenced fields
    it no longer had. Both now validate the shape on read and discard only what
    genuinely doesn't match (the pattern `AuthContext` already used for its
    `user` hint), so shapes self-heal on any release with no version constant to
    remember to bump. A rejected cart is evicted rather than re-parsed on every
    page load.
- The orphaned `menuData` key — written by `lib/services/MenuService.ts`, which
  1.11.5 deleted — is now removed from returning users' browsers.

### Added

- `NEXT_PUBLIC_APP_VERSION`, injected by `next.config.ts` from
  `NEXT_PUBLIC_BUILD_ID` → `CI_COMMIT_SHORT_SHA` → the package version. The CI
  sha is preferred because it changes on every deploy; a scaffolded shop may
  never bump its package version, and a stamp that never changes purges nothing.
- `e2e/tests/anonymous/11-stale-storage.spec.ts` — seeds storage from a
  fictional older build via an init script (so it lands before app modules
  evaluate) and asserts the stale menu is dropped, a current-build cache is
  kept, `menuData` is removed, and a drifted cart / company is discarded without
  a page error.

## [1.11.5] - 2026-08-10

### Fixed

- **"Failed to load menu" on every client-only page** (reported on
  `/machines`). The catalog root category is meant to come from the channel:
  `resolveBaseCategoryId()` returns `NEXT_PUBLIC_BASE_CATEGORY_ID` when set,
  otherwise `channel(...).catalogRootId`. Only the server called it. Client
  components guessed instead — `Header` with
  `process.env.NEXT_PUBLIC_BASE_CATEGORY_ID || '1'`, `HomeFallback` with its own
  `|| '17'`. With the env unset (the intended default) the header asked for
  `category(categoryId: 1)`, the API answered `CATEGORY_NOT_FOUND`, and `<Menu>`
  rendered its error state.

  Server-rendered pages were unaffected because `HeaderServer` resolves the id
  and passes the tree down as a prop; the ~12 pages that render `<Header />`
  directly — `/machines`, `/cart`, `/checkout`, … — all fell through to the
  client fetch and broke. `/machines` is simply where it was noticed.

  The root layout now resolves the id once and seeds it through the new
  `BaseCategoryProvider`, the same way it already seeds price and language.

### Changed

- `config.baseCategoryId` is `number | undefined` — the env override only, no
  literal default. `resolveBaseCategoryId()` throws when neither the env nor the
  channel yields a root, instead of silently querying a category that does not
  exist.
- No client module reads `NEXT_PUBLIC_BASE_CATEGORY_ID` any more; they call
  `useBaseCategoryId()`.

### Removed

- `lib/services/MenuService.ts` — a duplicate client-side menu fetch carrying
  the same `|| '1'` bug, with no callers anywhere in the app.

## [1.11.4] - 2026-08-10

### Fixed

- **Cart and checkout showed the same lines on different tax bases.** With the
  header toggle on "Incl. BTW", `/cart` printed € 18,91 for a line that
  `/checkout` printed as € 15,63 — neither labelled. `ItemsOverview`
  never resolved infra from `PropellerProvider`, so it ignored the toggle
  (and silently fell back to `'€'` and no language for surcharges) while
  `CartItem` on the cart page followed it. Fixed in
  `propeller-v2-react-ui` 0.15.4; both components now read the same
  `totalSum` / `totalSumNet` fields. No host change needed —
  `PropellerHostBridge` already supplies `includeTax`.

### Changed

- `@propeller-commerce/propeller-v2-react-ui` → `^0.15.4`.

## [1.11.3] - 2026-08-10

### Fixed

- **The order summary's total did not match its own lines, and ignored the
  payment method.** Two defects, both visible on the cart page and in the
  checkout sidebar:
  - The payment method's transaction costs are part of `total.totalGross` but
    had no line of their own, so a €7.25 order with €49.00 shipping printed a
    "Total excl. VAT" of €56.60. Fixed in `propeller-v2-react-ui` 0.15.3, which
    renders a **Transaction costs** row; `locales/{en,nl}/CartSummary.json` gain
    the matching `transactionCosts` label.
  - Selecting a payment method at step 3 only set local state, so the totals
    kept showing the *previously stored* method's costs and then jumped when
    step 4 loaded. `app/checkout/page.tsx` now persists the method on select
    (skipping the no-op when the cart already carries it).

### Changed

- `@propeller-commerce/propeller-v2-react-ui` → `^0.15.3`.

## [1.11.2] - 2026-08-10

### Fixed

- **The spare-parts (SPL) panel 500'd on every product.** `lib/spl.ts` resolved
  the parts-lookup category from `BOILERPLATE_BASE_CATEGORY_ID` — a variable
  nothing else in the app read — and fell back to `0` when it was unset. Zero is
  not a valid category id, so the hotspot lookup issued a `category` query with
  no usable parameter and the backend rejected the request:
  `GraphQL operation failed (category): At least one lookup parameter must be
  provided: uuid, categoryId, id, or slug`. Both `/api/spl/drawings` and
  `/api/spl/drawing` returned 500; the panel itself mounted fine, so the failure
  looked like an SPL outage rather than a config gap.

  It now calls `resolveBaseCategoryId()` — the same resolver the rest of the app
  uses: explicit `NEXT_PUBLIC_BASE_CATEGORY_ID`, else the channel's
  `catalogRootId`, else the config default. Spare parts therefore follow the
  channel like every other catalog read, and need no environment variable at
  all.

### Removed

- `BOILERPLATE_BASE_CATEGORY_ID` — now read by no code. Dropped from
  `.env.local.example` and the README rather than left as a documented setting
  that silently does nothing. `NEXT_PUBLIC_BASE_CATEGORY_ID` is the single
  (optional) override for both the storefront and the SPL parts lookup.


## [1.11.1] - 2026-08-07

### Fixed

- Cluster configurators spanned by ENUM attributes render their options again
  (via `propeller-v2-core-ui` 0.6.1). The shared attribute extractor read
  `value` for `AttributeEnumValue`, but the schema exposes those on
  `enumValues`, so every ENUM attribute resolved to an empty dropdown. This fix
  was originally prepared as core-ui 0.4.1 but was never published; it is now
  shipped as 0.6.1 and pulled in here.

## [1.11.0] - 2026-08-04

### Added
- Anonymous user id is now derived from the channel at runtime instead of a
  hardcoded config value. `lib/server.ts` reads `channel(channelId)` once
  (cached) and uses its `anonymousUserId` for anonymous catalog/search/machine
  price queries — so guest pricing follows the channel's configured account
  rather than the backend apikey default — and its `catalogRootId` as the
  base-category fallback when `NEXT_PUBLIC_BASE_CATEGORY_ID` is unset. The dead
  `config.anonymousId` / `BOILERPLATE_ANONYMOUS_USER_ID` are removed.

### Changed
- Catalog navigation now paints the `loading.tsx` skeleton instantly on click.
  Three fixes together: `compress: false` + an `X-Accel-Buffering: no` header
  on the catalog routes (`next.config.ts`) stop the streamed skeleton from being
  buffered by gzip/the proxy; `CatalogLoading` renders a static client `Header`
  instead of awaiting the menu, so the shell flushes immediately; and grid /
  slider cards prefetch their destination on hover (`lib/useHoverPrefetch.ts`)
  so the click lands on an already-cached loading shell.

### Fixed
- Cluster configurator now renders options for ENUM-spanned clusters. The
  shared attribute extractor read `value` for `AttributeEnumValue`, but the
  schema exposes those on `enumValues` — every ENUM attribute resolved to an
  empty option list, blocking variant selection and add-to-cart. Arrives via
  the `propeller-v2-react-ui` / `propeller-v2-core-ui` update.

## [1.10.0] - 2026-07-30

### Added
- Instant `loading.tsx` skeletons for the catalog Server-Component shells
  (category / search / cluster / product). Navigation now paints a header +
  content skeleton immediately and streams the page in behind it, instead of
  sitting on the previous page until the new one is fully built.

## [1.9.0] - 2026-07-30

### Added
- OCI + cXML PunchOut (B2B e-procurement), built on magic-token login and the
  `@propeller-commerce/propeller-v2-punchout` package. `/api/punchout/*` routes
  handle the cXML `PunchOutSetupRequest`, the OCI/cXML session entry, and the
  cart transfer back to the ERP. Field mappings are config-driven and
  overridable per deployment; the cXML shared secret is validated against the
  buyer contact's `CXML_SHARED_SECRET` track attribute.

## [1.8.0] - 2026-07-29

### Added
- Magic-token (passwordless) login: `/magic-login?mtoken=` exchanges a
  backend/ERP-issued token for a session, sharing the post-login flow with the
  standard login. Bumps `propeller-v2-react-ui` to 0.10.0.

## [1.7.0] - 2026-07-29

### Changed
- Aligned with propeller-sdk-v2 0.14.0 (deprecated-surface removal: pluralised
  Category name/slug fields, `.class` → `.type`, `ClusterConfigSetting`
  `attributeName`/`uuid`). Bumps `propeller-v2-react-ui` to 0.9.0.

## [1.6.0] - 2026-07-28

### Added
- SpareParts Live PDP panel (`propeller-v2-spl`): interactive drawing tree with
  pan/zoom hotspots and product cards, localized and themed to the storefront.
- Spare-parts machines section (`/machines`): a contact-only browser over the
  company's installed machines, gated behind auth.

## [1.5.0] - 2026-07-24

### Added
- Prepr CMS: preview (draft mode), data-collection tracking pixel, visitor
  personalization / segments, A/B-test preview bar, and a publish → cache
  revalidation webhook (`/api/cms-revalidate`). All Prepr wiring is gated on
  `CMS_PROVIDER=prepr`, so Strapi / Contentful / none builds are unaffected.
- CMS block type `card-actions`; Hero `description` + adaptive `variantKey`.

### Changed
- CMS provider interface gains locale / preview / personalization options;
  the Prepr provider tags anonymous published reads for surgical revalidation.
- Blog post route and CMS catch-all render on-demand; the catch-all now reserves
  the `home` / `blog` slugs so a CMS page can't collide with an app route.

## [1.4.0] - 2026-07-20

### Added
- Dutch (NL) i18n coverage across account, checkout, layout, blog and static
  pages; enum labels, pluralisation and placeholder translations.
- Unmatched paths return a branded 404 instead of a raw 500.

### Fixed
- Repair sessions that silently degraded to anonymous.
- Listing pages ignore tracking / unknown query params.

## [1.3.0] - 2026-07-08

### Added
- MultiSafepay (MSP) payments via `@propeller-commerce/propeller-v2-msp`,
  behind the provider-agnostic checkout (`PAYMENT_PROVIDER`).

### Changed
- Bumped propeller-sdk-v2 to 0.12.0 and the UI packages to match.

## [1.2.0] - 2026-06-30

### Added
- Mollie PSP payments (`@propeller-commerce/propeller-v2-mollie`): hosted
  payment page, webhook + return handling, and order status resolved from the
  authoritative backend order.

### Fixed
- Removed the `SDK_LOCAL` leak from the public env example; `.npmrc` gitignored.

## [1.1.0] - 2026-06-25

### Added
- Contentful CMS provider (hosted headless CMS), selectable at runtime via
  `CMS_PROVIDER=contentful`.
- Payment-method / carrier logos (SDK 0.11.3).

## [1.0.0] - 2026-06-10

First public release of the Next.js boilerplate.

### Added
- Hybrid SSR catalog (category / search / cluster / product) with anonymous
  fetch caching and per-entity cache tags.
- Consumes the published Propeller UI packages and SDK.
- Public GitHub mirror with CI-driven releases.
