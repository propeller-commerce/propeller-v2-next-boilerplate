'use client';

/**
 * PropellerHostBridge — host-side glue that wires the boilerplate's auth /
 * company / price / language stores into the package's two-tier provider.
 *
 * After Workstream E the package splits its DI into two providers:
 *   - <PropellerDepsProvider> — Tier 1, app-wide (graphqlClient, services,
 *     currency, configuration). Doesn't change at runtime.
 *   - <PropellerProvider>     — Tier 2, per-scope (user, companyId, language,
 *     includeTax, portalMode). Nestable for impersonation / multi-cart.
 *
 * The bridge mounts both, so package components inside this subtree see a
 * unified PropellerInfra via `useInfraProps()` / `usePropellerContext()`.
 *
 * Mirror file in propeller-vue: a small wrapper component that reads the
 * host's Pinia stores and feeds the same values to <PropellerProvider> after
 * `app.use(propellerVue, deps)` has installed Tier 1 deps.
 */

import { useEffect, useMemo, useRef, ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { graphqlClient, services } from '@/lib/api';
import { config } from '@/data/config';
import { useAuth } from '@/context/AuthContext';
import { useCompany } from '@/context/CompanyContext';
import { usePrice } from '@/context/PriceContext';
import { useLanguage } from '@/context/LanguageContext';
import { useBaseCategoryId } from '@/context/BaseCategoryContext';
import NextImageAdapter from '@/components/layout/NextImageAdapter';
import TrackingBridge from '@/components/tracking/TrackingBridge';
import PageViewTracker from '@/components/tracking/PageViewTracker';
import {
  PropellerDepsProvider,
  PropellerProvider,
  type PropellerDeps,
  type PropellerScope,
} from '@propeller-commerce/propeller-v2-react-ui';

export default function PropellerHostBridge({
  children,
  anonymousUserId,
}: {
  children: ReactNode;
  /**
   * The channel's anonymous user, resolved server-side by the root layout.
   * Scopes the package's logged-out listing queries the same way the SSR seed
   * does — without it the client refetch ran unscoped and the backend skipped
   * the channel's assortment rules, negative order lists included.
   */
  anonymousUserId?: number;
}) {
  const router = useRouter();
  const { state } = useAuth();
  const { selectedCompany, clearSelectedCompany } = useCompany();
  const { includeTax } = usePrice();
  const { language } = useLanguage();
  const baseCategoryId = useBaseCategoryId();

  // `config.baseCategoryId` is the env override and is `undefined` on every
  // shop that lets the channel decide (the intended default).
  // Handing that `config` straight to the package left
  // `configuration.baseCategoryId` undefined for FOUR consumers, each of which
  // degrades to category 0 and then silently returns nothing:
  // `useProductSearch` (the search-bar dropdown AND the term-search grid),
  // `useQuickOrder` (typeahead + XLSX upload) and `Breadcrumbs`. The visible
  // symptom was an autosuggest that found nothing while pressing Enter found
  // the product — same term, one path with a real category id and one with 0.
  // The resolved id is seeded server-side by the root layout, so splice it in
  // here; this is the client-side half of the "no module guesses a
  // catalog root".
  //
  // Tier 1 deps are otherwise constant, so the memo keeps the object stable —
  // a fresh one per render would re-broadcast the deps context to every
  // consumer. `baseCategoryId` comes from a server-seeded provider and does
  // not change after mount.
  const deps = useMemo<PropellerDeps>(
    () => ({
      graphqlClient,
      services,
      currency: config.currency,
      configuration: { ...config, baseCategoryId, anonymousUserId },
      // Serves package images through /_next/image, so they sit behind this
      // origin's headers instead of linking the media CDN directly.
      imgComponent: NextImageAdapter,
    }),
    [baseCategoryId, anonymousUserId]
  );

  // The selected company can be a STALE `selected_company` left in localStorage
  // by a previously logged-in identity — CompanyContext hydrates it
  // synchronously, before the current user is known. Sending a companyId the
  // signed-in contact isn't a member of makes PricingV2 reject the request
  // ("Provided companyId N does not match the contact's companies") until
  // CompanyContext's `userRefreshed` reconciler catches up — one render too late,
  // so the first catalog/parts fetch errors. Only expose a company the current
  // user actually belongs to; otherwise fall back to their default. Same
  // validation `resolveInstallationIds` already applies to the machine sourceIds.
  const companyId = useMemo<number | undefined>(() => {
    const selId = selectedCompany?.companyId;
    const u = state.user as
      | { company?: { companyId?: number }; companies?: { items?: { companyId?: number }[] } }
      | null;
    // Anonymous visitors have no company scope, and the backend rejects a
    // company-scoped catalog read with no bearer token (PRODUCT_SEARCH_ERROR),
    // so a `selected_company` left in localStorage by a previous session breaks
    // every client-side grid fetch. Keep the selection only while a session is
    // known to exist and its profile is still loading.
    // Keyed on the hint (set after mount), not isAuthenticated (seeded at SSR): the first client
    // render must match the server's, which never sees the localStorage selection.
    if (!u) return state.userHint ? selId : undefined;
    const candidates = [...(u.companies?.items ?? []), ...(u.company ? [u.company] : [])];
    if (selId != null && candidates.some((c) => c?.companyId === selId)) return selId;
    return u.company?.companyId ?? undefined;
  }, [selectedCompany?.companyId, state.user, state.userHint]);

  // A `selected_company` from a previous session outlives logout whenever the
  // `userLoggedOut` event is missed (expiry, another tab, cleared cookies), and
  // then scopes anonymous catalog reads to a company the request cannot
  // authorize. Drop it once auth has settled on anonymous.
  useEffect(() => {
    if (state.isLoading) return;
    if (state.isAuthenticated || state.user) return;
    if (selectedCompany?.companyId == null) return;
    clearSelectedCompany();
  }, [state.isLoading, state.isAuthenticated, state.user, selectedCompany?.companyId, clearSelectedCompany]);

  // Tier 2 scope — only the 4 reactive store values are deps; the memo keeps
  // the context value stable across unrelated parent renders so scope
  // consumers only re-render on intentional cache-busts.
  const scope = useMemo<PropellerScope>(
    () => ({
      user: state.user,
      // `user` stays null until getViewer() resolves, so semi-closed surfaces
      // would flash their logged-out state for an authenticated visitor. This
      // is true from the thin-hint paint onward. Note `isLoading` is already
      // false by then and so cannot serve the same purpose.
      isAuthenticated: state.isAuthenticated,
      companyId,
      language,
      includeTax,
      portalMode: config.portal.mode,
    }),
    [state.user, state.isAuthenticated, companyId, language, includeTax]
  );

  // When the active company changes, ask Next to re-run the current Server
  // Component. CompanyContext has already mirrored the new selection into the
  // `selected_company_id` cookie, so the new server pass reads it via
  // `lib/server.ts:getServerInfra()` and re-fetches the category / search /
  // PDP / cluster data scoped to the new company. The PDP price block and
  // anything else seeded from server-fetched props refreshes for free.
  //
  // The grids (`<ProductGrid>`) ALSO re-query client-side because their
  // `companyId` infra prop changes — the two requests dedupe via the Next
  // fetch cache for anonymous routes, and for authenticated routes the
  // grid's effect is what actually replaces the stale items. Either path
  // alone leaves a gap (server-only misses post-hydration interactions;
  // client-only misses SSR data like cluster info that has no client
  // refetch hook), so we keep both.
  const lastCompanyIdRef = useRef<number | undefined>(selectedCompany?.companyId);
  useEffect(() => {
    if (lastCompanyIdRef.current === selectedCompany?.companyId) return;
    lastCompanyIdRef.current = selectedCompany?.companyId;
    router.refresh();
  }, [selectedCompany?.companyId, router]);

  return (
    <PropellerDepsProvider value={deps}>
      <PropellerProvider value={scope}>
        {/* Behaviour tracking: syncs scope into the tracker singleton
            and registers the ingest subscriber. Renders nothing. */}
        <TrackingBridge />
        <PageViewTracker />
        {children}
      </PropellerProvider>
    </PropellerDepsProvider>
  );
}
