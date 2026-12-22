// Default configuration for the application
// These will be used with project wide

import { Category, Cluster, LocalizedString, Product } from '@propeller-commerce/propeller-sdk-v2';
import {
  imageSearchFilters,
  imageSearchFiltersGrid,
  imageVariantFiltersSmall,
  imageVariantFiltersMedium,
  imageVariantFiltersLarge,
} from './defaults';
import { LOCALES } from '@/locales/_locales';

const DEFAULT_LANG = (process.env.NEXT_PUBLIC_DEFAULT_LANGUAGE || 'NL').toUpperCase();
// A first path segment is a language only when it is one of this shop's other locales (what
// proxy.ts routes by): '/en/…' is English, '/hr' or '/ai' is a page slug.
const isLocalePrefix = (code: string): boolean =>
  code.toUpperCase() !== DEFAULT_LANG && (LOCALES as readonly string[]).includes(code);
// Env override ONLY. When unset (the intended default) the catalog root comes
// from the channel — `lib/server.ts` `resolveBaseCategoryId()` server-side, and
// `useBaseCategoryId()` on the client, which the root layout seeds from it.
// Deliberately `undefined` rather than a literal: guessing an id here is what
// made every client-only page query a category that does not exist.
const BASE_CATEGORY_ID: number | undefined = (() => {
  const raw = process.env.NEXT_PUBLIC_BASE_CATEGORY_ID;
  const parsed = raw ? parseInt(raw, 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
})();
// Channel orders/quotes are placed on for THIS environment. The account
// order/quote lists filter by `channelIds: [channelId]`, so a wrong value makes
// those pages permanently empty (the query succeeds but matches nothing).
// Default 1 is the common tenant channel; set NEXT_PUBLIC_CHANNEL_ID per
// environment when it differs (e.g. this app's staging target sets it to 621).
const CHANNEL_ID = parseInt(process.env.NEXT_PUBLIC_CHANNEL_ID || '1', 10);
// ISO 4217 code (the scaffolder writes NEXT_PUBLIC_CURRENCY_CODE); the display
// symbol follows from it: 'USD' → '$', 'EUR' → '€'.
// Anything but three letters falls back to EUR: Intl throws on it, at the load of a
// module every page imports.
const RAW_CURRENCY = (process.env.NEXT_PUBLIC_CURRENCY_CODE ?? '').trim().toUpperCase();
const CURRENCY_CODE = /^[A-Z]{3}$/.test(RAW_CURRENCY) ? RAW_CURRENCY : 'EUR';
const CURRENCY_SYMBOL =
  new Intl.NumberFormat('en', { style: 'currency', currency: CURRENCY_CODE, currencyDisplay: 'narrowSymbol' })
    .formatToParts(0)
    .find((p) => p.type === 'currency')?.value ?? CURRENCY_CODE;
// The shop's languages: the locale folders it ships (`locales/_locales.ts`,
// generated from them), the same list proxy.ts routes by.
const LANGUAGES: string[] = LOCALES.map((l) => l.toUpperCase());
/**
 * Returns the URL prefix for a given language.
 * Default language (NL) gets no prefix; others get '/en', '/de', etc.
 */
export function getLanguagePrefix(language?: string): string {
  if (!language || language.toUpperCase() === DEFAULT_LANG) return '';
  return `/${language.toLowerCase()}`;
}

/**
 * Prepends the language prefix to an absolute path.
 * Default language paths remain unchanged.
 *
 * Examples:
 *   localizeHref('/checkout', 'NL') → '/checkout'
 *   localizeHref('/checkout', 'EN') → '/en/checkout'
 *   localizeHref('/', 'EN')         → '/en'
 */
export function localizeHref(path: string, language?: string): string {
  const prefix = getLanguagePrefix(language);
  if (!prefix) return path;
  if (path.startsWith(prefix + '/') || path === prefix) return path;
  return path === '/' ? prefix : prefix + path;
}

/**
 * Strips any known language prefix from a pathname.
 * '/en/category/5/shoes' → '/category/5/shoes'
 * '/category/5/shoes'    → '/category/5/shoes'
 */
export function stripLanguagePrefix(pathname: string): string {
  const match = pathname.match(/^\/([a-z]{2})([/?#]|$)/);
  if (match && isLocalePrefix(match[1])) {
    const rest = pathname.slice(3); // remove '/xx'
    // '/en?x=1' → '/?x=1'
    return rest.startsWith('/') ? rest : '/' + rest;
  }
  return pathname;
}

/** One of this shop's languages? A contact's profile or an old cookie may name another. */
export function isShopLanguage(language: string | undefined | null): language is string {
  return !!language && LANGUAGES.includes(language.toUpperCase());
}

/**
 * Detects the language from a URL pathname.
 * '/en/category/5' → 'EN', '/category/5' → default language
 */
export function detectLanguageFromPath(pathname: string): string {
  const match = pathname.match(/^\/([a-z]{2})(\/|$)/);
  if (match && isLocalePrefix(match[1])) {
    return match[1].toUpperCase();
  }
  return DEFAULT_LANG;
}

/**
 * Builds a URL from a pattern string.
 *
 * Pattern tokens:
 *   page  → entity type ('product', 'cluster', …)
 *   id    → entity numeric ID
 *   slug  → entity URL slug
 *
 * Examples:
 *   buildEntityUrl('product', 123, 'my-widget', 'page/id/slug') → '/product/123/my-widget'
 *   buildEntityUrl('product', 123, 'my-widget', 'page/slug')    → '/product/my-widget'
 *   buildEntityUrl('product', 123, '',           'page/id')     → '/product/123'
 *
 * Empty segments (missing id or slug) are dropped so the URL is always clean.
 */
/**
 * The URL pattern the builders below use.
 *
 * Module-level rather than read off `this.pattern`: the builders are handed to
 * package components as plain function values, and a detached method loses its
 * receiver — `this.pattern` became undefined and `pattern.split('/')` threw
 * during render, tearing down every `<AddToCart>` on the page. `config.urls.pattern`
 * still exposes it for anything that reads the configured value.
 */
const URL_PATTERN = 'page/id/slug';

function buildEntityUrl(
  page: string,
  id: number | string | undefined,
  slug: string | undefined,
  pattern: string,
  language?: string,
): string {
  const segments = pattern.split('/').map(token => {
    if (token === 'page') return page;
    if (token === 'id') return id != null ? String(id) : '';
    if (token === 'slug') return slug || '';
    return token;
  }).filter(s => s.length > 0);

  if (segments.length === 0) return '#';
  const base = '/' + segments.join('/');
  return localizeHref(base, language);
}

/**
 * Portal access modes. Values are KEBAB-CASE strings — the package's
 * `isContentHidden(portalMode, user)` helper matches on these exact strings
 * (see `propeller-v2-react-ui/src/composables/shared/utils/visibilityHelpers.ts`).
 * Historical note: `SEMI_CLOSED` used to be `'semiClosed'` (camelCase), which
 * silently never matched the helper — the semi-closed gate was a no-op until
 * 2026-05-26 when this was corrected.
 */
export const PORTAL_MODE = {
  CLOSED: 'closed',
  SEMI_CLOSED: 'semi-closed',
  OPEN: 'open'
} as const;

/**
 * Portal mode from `NEXT_PUBLIC_PORTAL_MODE`. `NEXT_PUBLIC_` because client
 * components import this module; `lib/server.ts` reads the same variable so the
 * two passes cannot drift. `semiClosed` is normalised to `semi-closed`.
 */
function readPortalMode(): string {
  const raw = (process.env.NEXT_PUBLIC_PORTAL_MODE || '').trim().toLowerCase();
  if (!raw) return PORTAL_MODE.OPEN;
  return raw === 'semiclosed' ? PORTAL_MODE.SEMI_CLOSED : raw;
}

export const config = {
  baseCategoryId: BASE_CATEGORY_ID,
  channelId: CHANNEL_ID,
  // Anonymous user id is derived from the channel at runtime (see
  // lib/server.ts `getChannelDefaults` → `channel(channelId).anonymousUserId`),
  // not hardcoded here.
  language: DEFAULT_LANG,
  /** The shop's languages (uppercase). A CMS may narrow this per site, never widen it. */
  languages: LANGUAGES,
  currency: CURRENCY_SYMBOL,
  /** ISO 4217 currency code — used by JSON-LD / schema.org payloads (`priceCurrency`).
   *  Distinct from `currency` above, which is the display symbol shown to humans. */
  currencyCode: CURRENCY_CODE,
  imageSearchFilters: imageSearchFilters,
  imageSearchFiltersGrid: imageSearchFiltersGrid,
  imageVariantFiltersSmall: imageVariantFiltersSmall,
  imageVariantFiltersMedium: imageVariantFiltersMedium,
  imageVariantFiltersLarge: imageVariantFiltersLarge,
  // Propeller tax zone for price calculation: a country code the tenant has tax rules for.
  // ponytail: fixed NL. The package components default their own taxZone prop to NL, so an
  // env knob here would price SSR and client differently; make it configurable once the
  // provider carries taxZone.
  taxZone: 'NL',
  portal: {
    mode: readPortalMode(),
  },
  productTrackAttributes: ['QUANTORE_70001371'],
  categoryTrackAttributes: [],
  clusterTrackAttributes: [],
  companyTrackAttributes: ['MY_INSTALLATIONS'],
  contactTrackAttributes: ['CXML_SHARED_SECRET'],
  customerTrackAttributes: [],
  /**
   * Spare-parts machines.
   *
   * `source` is the external system the machine ids in the `MY_INSTALLATIONS`
   * company track attribute belong to — it pairs with each id as
   * `machine(source:, sourceId:)`. Leave unset to disable the machines root
   * (the page then renders its empty state).
   *
   * `language` is the language the MACHINE TREE is maintained in, which is
   * usually not the storefront language: `machine(slug:, language:)` is
   * language-scoped and errors with "No machine found for slug and language"
   * when the machine has no name/slug in that language. Machine trees are
   * typically authored once, in English, while the spare parts themselves are
   * localized — so the tree resolves in `machines.language` and the parts in
   * the active storefront language. (The WP reference hardcodes this same
   * split; see MachineModel::get_machines.)
   */
  machines: {
    // NEXT_PUBLIC_ variant so the (currently CSR) machine pages can read the
    // source in the browser; falls back to the server-only var.
    source:
      process.env.NEXT_PUBLIC_BOILERPLATE_MACHINE_SOURCE ||
      process.env.BOILERPLATE_MACHINE_SOURCE,
    language:
      process.env.NEXT_PUBLIC_BOILERPLATE_MACHINE_LANGUAGE ||
      process.env.BOILERPLATE_MACHINE_LANGUAGE ||
      'EN',
  },
  // Viewer pagination inputs — MUST be GraphQL input *objects*, never `[]`.
  // The viewer query selects `purchaseAuthorizationConfigs(input:)` and
  // `companies(input:)`; an empty array is truthy but the backend rejects it
  // ("Expected type ContactPurchaseAuthorizationConfigSearchInput to be an
  // object"). Present on every viewer fetch so a multi-company / multi-PA
  // contact isn't truncated by the server default page.
  contactPAConfigInput: { page: 1, offset: 50 },
  contactCompaniesSearchInput: { page: 1, offset: 50 },
  /**
   * PunchOut (OCI + cXML). Non-secret, structured config only — the enable
   * flag, shared secrets and buyer contact ids live in server env
   * (`PUNCHOUT_ENABLED`, `PUNCHOUT_CXML_BUYERS`), read in `lib/punchout.ts`.
   *
   * `ociMapping` / `cxmlMapping` deep-merge over the package's
   * `DEFAULT_OCI_MAPPING` / `DEFAULT_CXML_MAPPING` — the single place a
   * deployment re-points, renames, or drops (`null`) an output field without
   * forking the package. See the propeller-v2-punchout README for the rule shape.
   */
  punchout: {
    /** ISO currency code emitted in OCI CURRENCY / cXML <Money currency>. */
    currency: CURRENCY_CODE,
    /** Cart-transfer form target: '_self' | '_top' | '_parent' (frame it? use _top). */
    transferTarget: '_self' as '_self' | '_top' | '_parent',
    // ponytail: fresh-cart-on-entry not enforced yet — transfer works on any
    // cart. Add a startCart in /api/punchout/enter if a buyer must not carry a
    // prior non-punchout cart into the session.
    freshCartOnEntry: false,
    ociMapping: {} as Record<string, unknown>,
    cxmlMapping: {} as Record<string, unknown>,
  },
  // Price display when the visitor has no `price_include_tax` cookie (SSR, first
  // visit). Gross unless NEXT_PUBLIC_PRICES_INCLUDE_TAX=false (net, typical B2B).
  includeVAT: process.env.NEXT_PUBLIC_PRICES_INCLUDE_TAX !== 'false',
  enableRegistration: true,
  enableGuestCheckout: false,
  urls: {
    /**
     * Controls which segments are included in entity URLs.
     *
     * Supported patterns:
     *   'page/id/slug'  →  /product/123/my-product   (default)
     *   'page/slug'     →  /product/my-product
     *   'page/id'       →  /product/123
     */
    pattern: URL_PATTERN,

    /** Generate a canonical product URL from a Product object. */
    getProductUrl(product: Product, language?: string): string {
      const slug = (language && product?.slugs?.find(s => s.language === language)?.value)
        || product?.slugs?.[0]?.value || '';
      return buildEntityUrl('product', product?.productId, slug, URL_PATTERN, language);
    },

    /** Generate a canonical cluster URL from a Cluster object. */
    getClusterUrl(cluster: Cluster, language?: string): string {
      const slugs = cluster?.slugs || cluster?.defaultProduct?.slugs;
      const slug = (language && slugs?.find((s: LocalizedString) => s.language === language)?.value)
        || slugs?.[0]?.value || '';
      return buildEntityUrl('cluster', cluster?.clusterId, slug, URL_PATTERN, language);
    },

    /** Generate a canonical category URL from a Category object. */
    getCategoryUrl(category: Category, language?: string): string {
      const slug = (language && category?.slugs?.find((s: LocalizedString) => s.language === language)?.value)
        || category?.slugs?.[0]?.value || '';
      return buildEntityUrl('category', category?.categoryId, slug, URL_PATTERN, language);
    },

    /** Brand page URL for a manufacturer name: `/brand/<encodeURIComponent(name)>`. */
    getBrandUrl(manufacturer: string, language?: string): string {
      return localizeHref(`/brand/${encodeURIComponent(manufacturer)}`, language);
    },
  },
};
