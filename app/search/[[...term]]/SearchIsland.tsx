'use client';

/**
 * SearchIsland — the interactive client half of the search page.
 *
 * The Server Component (`page.tsx`) fetches the first page of search results
 * and renders the static heading. This island receives that data as
 * `initialProducts` and owns the filter sidebar, toolbar, pagination, the
 * no-results empty state, and the URL-driven filter/sort/page state.
 *
 * SSR seeding works exactly as in `CategoryIsland`: `ProductGrid` is handed
 * the server-fetched `products` only on the first render; the first
 * interaction drops the prop so the grid resumes its own client fetching.
 */

import { useState, useMemo, useEffect, useRef } from 'react';
import { track, trackAddToCart, trackSelectItem, trackViewItemList } from '@/lib/tracking';
import TrackView from '@/components/tracking/TrackView';
import { useRouter } from 'next/navigation';
import {
  AttributeFilter,
  AttributeType,
  Cluster,
  Product,
  ProductSortField,
  ProductsResponse,
  SortOrder,
} from '@propeller-commerce/propeller-sdk-v2';
import {
  ProductGrid,
  GridToolbar,
  GridFiltersPanel,
  GridPagination,
} from '@propeller-commerce/propeller-v2-react-ui';
import { type Availability, MIN_STOCK_THRESHOLD } from '@propeller-commerce/propeller-v2-core-ui';
import { config, localizeHref } from '@/data/config';
import { loginHref } from '@/lib/loginReturn';
import { useCart } from '@/context/CartContext';
import { useLanguage } from '@/context/LanguageContext';
import { shownItems } from '@/lib/catalog/shownItems';
import { useBaseCategoryId } from '@/context/BaseCategoryContext';
import { usePrice } from '@/context/PriceContext';
import { parseListingParams, serializeAvailability, type ListingParams } from '@/lib/listingParams';
import { useTranslations } from '@/lib/i18n/client';
import { useHoverPrefetch } from '@/lib/useHoverPrefetch';

interface SearchIslandProps {
  /** The search term (empty string for the "all products" listing). */
  term: string;
  /** True when no term is present — the base-category "all products" view. */
  isAllProducts: boolean;
  /** First page of results fetched server-side. Seeds the first paint. */
  initialProducts: ProductsResponse | null;
  /**
   * The URL query parsed by the Server Component. The island seeds all of
   * its filter/sort/page state from this — NOT from `window.location` — so
   * the server HTML and the client's first render agree, and a refreshed
   * filtered URL restores correctly.
   */
  initialParams: ListingParams;
}

/**
 * Whether product cards show a stock indicator. Gates the availability filter
 * too: filtering by stock is meaningless when no stock is displayed, so both
 * read this one value rather than being set independently.
 */
const SHOW_STOCK = true;

export default function SearchIsland({
  term,
  isAllProducts,
  initialProducts,
  initialParams,
}: SearchIslandProps) {
  const router = useRouter();
  // Prefetch a cluster/product route the moment the user hovers its card, so
  // the click paints the loading skeleton from cache instead of after a full
  // server round-trip. See useHoverPrefetch for why the cards can't self-prefetch.
  const prefetchOnHover = useHoverPrefetch();

  // Hand control to ProductGrid the moment the user changes anything; until
  // then the grid renders the server-seeded first page with no client fetch.
  const [usingServerData, setUsingServerData] = useState(true);
  const releaseServerData = () => setUsingServerData(false);

  // URL-derived state — seeded from `initialParams` (parsed by the Server
  // Component), not `window.location`, for SSR/client consistency.
  const [currentPage, setCurrentPage] = useState(initialParams.page);
  const [minPrice, setMinPrice] = useState<number | undefined>(
    initialParams.minPrice
  );
  const [maxPrice, setMaxPrice] = useState<number | undefined>(
    initialParams.maxPrice
  );
  const [availability, setAvailability] = useState<Availability>(
    initialParams.availability ?? 'all'
  );
  const [minStock, setMinStock] = useState<number>(
    initialParams.minStock ?? MIN_STOCK_THRESHOLD
  );
  const [offset, setOffset] = useState(initialParams.offset);
  const [sortField, setSortField] = useState<ProductSortField>(
    initialParams.sortField
  );
  const [sortOrder, setSortOrder] = useState<SortOrder>(
    initialParams.sortOrder
  );
  const [filters, setFilters] = useState<Record<string, string[]>>(
    initialParams.filters
  );

  // Component-local state. `gridFilters` is seeded from the server-fetched
  // filter facets so the filter sidebar shows on first paint — ProductGrid's
  // `onFiltersChange` only fires from its internal fetch, which is skipped
  // while the grid is server-controlled.
  const [gridFilters, setGridFilters] = useState<AttributeFilter[]>(
    () => (initialProducts?.filters ?? []) as AttributeFilter[]
  );
  // Price-slider bounds, seeded from the server response — `onPriceBoundsChange`
  // only fires from the grid's internal fetch, skipped while server-controlled.
  const [priceBoundsMin, setPriceBoundsMin] = useState<number | undefined>(
    () => initialProducts?.minPrice
  );
  const [priceBoundsMax, setPriceBoundsMax] = useState<number | undefined>(
    () => initialProducts?.maxPrice
  );
  const [clearSignal, setClearSignal] = useState(0);
  const [itemsFound, setItemsFound] = useState<number>(
    () => initialProducts?.itemsFound ?? 0
  );
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('list');
  const [filtersLoading, setFiltersLoading] = useState(false);
  const [productsResponse, setProductsResponse] = useState<ProductsResponse | null>(
    () => initialProducts
  );

  const { cart, saveCart } = useCart();
  const { language } = useLanguage();
  // What ProductGrid shows of the response being tracked (it never calls onPageItemCountChange):
  // the server's seeded response as given, one it fetched itself filtered by language.
  const shownPageItems = shownItems(productsResponse?.items, language, productsResponse === initialProducts);
  const pageItemCount = shownPageItems.length;
  const baseCategoryId = useBaseCategoryId();
  const searchLabels = useTranslations('Search');
  const gridPaginationLabels = useTranslations('GridPagination');
  const gridFiltersLabels = useTranslations('GridFilters');
  const gridToolbarLabels = useTranslations('GridToolbar');
  const productGridLabels = useTranslations('ProductGrid');
  const productCardLabels = useTranslations('ProductCard');
  const clusterCardLabels = useTranslations('ClusterCard');
  const addToCartLabels = useTranslations('AddToCart');
  const itemStockLabels = useTranslations('ItemStock');
  const productPriceLabels = useTranslations('ProductPrice');

  const initialItems = useMemo(
    () => ((initialProducts?.items ?? []) as (Product | Cluster)[]),
    [initialProducts]
  );

  const activeTextFilters = useMemo(
    () =>
      Object.entries(filters)
        .filter(([, values]) => values.length > 0)
        .map(([name, values]) => {
          const filterDef = gridFilters.find(
            (f) => f.attributeDescription?.name === name
          );
          return {
            name,
            values,
            exclude: false,
            type: filterDef?.type ?? AttributeType.TEXT,
          };
        }),
    [filters, gridFilters]
  );

   
  const defaultSort = useMemo(
    () => [{ field: sortField as string, order: sortOrder as string }],
    [sortField, sortOrder]
  );

  // Facet groups, the price range and the stock filter (the `filters_active`
  // analytics count).
  const activeFilterCount =
    Object.values(filters).filter((v) => v.length > 0).length +
    (minPrice !== undefined || maxPrice !== undefined ? 1 : 0) +
    (availability === 'in-stock' ? 1 : 0);

  // True when a term is present, no filter is active, the grid finished
  // loading, and zero matches came back — drives the simplified empty-state
  // UI. Zero hits with a filter active keeps the filters and chips so the
  // shopper can undo it.
  const hasNoResults =
    !!term &&
    activeFilterCount === 0 &&
    !filtersLoading &&
    itemsFound === 0 &&
    productsResponse !== null;

  // ── Search tracking ───────────────────────────────────────────
  // `itemsFound` updates on EVERY refetch — filter toggle, page change,
  // language switch — not once per search. So the dedupe key carries the
  // filters and the page: without that, one fruitless search emits
  // `search_no_results` five times while the user narrows filters, and the
  // "searched three times and found nothing" signal the sales rep reads is
  // inflated by exactly the behaviour that proves they were trying.
  // The surface this island represents. Passed explicitly into the grid's
  // callbacks so an add-to-cart from search is distinguishable from the same
  // product added on its PDP.
  const searchSource = { type: 'search' as const, name: term, searchTerm: term, page: currentPage };

  // The listing state a response belongs to. A filter or page change commits
  // before its fetch starts, so for a render the previous response sits next
  // to the new state; tracking only a response stamped with the current state
  // keeps a stale results_count (and a false search_no_results) out, and the
  // right run is not lost to the dedupe. Stamped from a ref at arrival: the
  // grid may call an older `onProductsResponse` closure.
  const trackKey = `${term}|${JSON.stringify(filters)}|${minPrice ?? ''}-${maxPrice ?? ''}|${serializeAvailability(availability, minStock) ?? ''}|${currentPage}`;
  const trackKeyRef = useRef(trackKey);
  useEffect(() => {
    trackKeyRef.current = trackKey;
  });
  // The server-seeded response belongs to the initial state.
  const [responseKey, setResponseKey] = useState(trackKey);
  const handleProductsResponse = (response: ProductsResponse) => {
    setProductsResponse(response);
    setResponseKey(trackKeyRef.current);
  };

  useEffect(() => {
    if (!term || filtersLoading || productsResponse === null || responseKey !== trackKey) return;
    const key = trackKey;
    track(
      'search',
      {
        search_term: term,
        results_count: itemsFound,
        filters_active: activeFilterCount,
        page: currentPage,
      },
      `search:${key}`
    );
    // The rendered page of products rides along as GA4 `items[]`. It is the
    // one thing the GA4 mapper cannot invent, and it is already in hand here.
    trackViewItemList(searchSource, itemsFound, pageItemCount, shownPageItems as never, {
      language,
      offset: productsResponse?.offset,
    });
    if (itemsFound === 0) {
      // `filters_active` separates the two causes: over-filtering is a UX
      // problem, a bare term with no hits is an assortment gap. Different
      // owner, different fix — and only the second matters to a rep.
      track(
        'search_no_results',
        {
          search_term: term,
          filters_active: activeFilterCount,
        },
        `search_no_results:${key}`
      );
    }
  }, [term, filtersLoading, productsResponse, itemsFound, trackKey, responseKey, currentPage, activeFilterCount, language]);

  // Keep URL-derived state in sync after browser back/forward — parsed via
  // the same `parseListingParams` the Server Component uses.
  useEffect(() => {
    const onChange = () => {
      const next = parseListingParams(
        new URLSearchParams(window.location.search),
        ProductSortField.RELEVANCE
      );
      setCurrentPage(next.page);
      setFilters((prev) =>
        JSON.stringify(prev) === JSON.stringify(next.filters)
          ? prev
          : next.filters
      );
      setMinPrice(next.minPrice);
      setMaxPrice(next.maxPrice);
      setAvailability(next.availability ?? 'all');
      setMinStock(next.minStock ?? MIN_STOCK_THRESHOLD);
      setOffset(next.offset);
      setSortField(next.sortField);
      setSortOrder(next.sortOrder);
    };
    window.addEventListener('popstate', onChange);
    return () => window.removeEventListener('popstate', onChange);
  }, []);

  /**
   * The listing URL for a state, without touching state or navigating. Lets
   * the pagination render real hrefs so a page can be opened in a new tab.
   */
  const buildListingHref = (
    newFilters: Record<string, string[]>,
    newPage: number = 1,
    newMinPrice?: number,
    newMaxPrice?: number,
    newOffset?: number,
    newSortField?: string,
    newSortOrder?: 'ASC' | 'DESC',
    newAvailability?: Availability,
    newMinStock?: number
  ) => {
    const urlParams = new URLSearchParams();
    if (newPage > 1) urlParams.set('page', newPage.toString());
    Object.entries(newFilters).forEach(([key, values]) => {
      if (values.length > 0) urlParams.set(key, JSON.stringify(values));
    });
    if (newMinPrice !== undefined) urlParams.set('minPrice', newMinPrice.toString());
    if (newMaxPrice !== undefined) urlParams.set('maxPrice', newMaxPrice.toString());
    if (newAvailability !== undefined) {
      const serialized = serializeAvailability(newAvailability, newMinStock ?? MIN_STOCK_THRESHOLD);
      if (serialized) urlParams.set('availability', serialized);
    }
    if (newOffset !== undefined && newOffset !== 12)
      urlParams.set('offset', newOffset.toString());
    if (newSortField !== undefined && newSortField !== 'RELEVANCE')
      urlParams.set('sortField', newSortField);
    if (newSortOrder !== undefined && newSortOrder !== 'DESC')
      urlParams.set('sortOrder', newSortOrder);
    const search = urlParams.toString();
    const basePath = localizeHref('/search/' + encodeURIComponent(term), language);
    return `${basePath}${search ? `?${search}` : ''}`;
  };

  /** The href for a page of the current listing, everything else unchanged. */
  const pageHref = (page: number) =>
    buildListingHref(
      filters,
      page,
      minPrice,
      maxPrice,
      offset,
      sortField as string,
      sortOrder as 'ASC' | 'DESC',
      availability,
      minStock
    );

  const updateURL = (
    newFilters: Record<string, string[]>,
    newPage: number = 1,
    newMinPrice?: number,
    newMaxPrice?: number,
    newOffset?: number,
    newSortField?: string,
    newSortOrder?: 'ASC' | 'DESC',
    newAvailability?: Availability,
    newMinStock?: number
  ) => {
    releaseServerData();
    const urlParams = new URLSearchParams();

    if (newPage > 1) urlParams.set('page', newPage.toString());

    Object.entries(newFilters).forEach(([key, values]) => {
      if (values.length > 0) {
        urlParams.set(key, JSON.stringify(values));
      }
    });

    if (newMinPrice !== undefined) urlParams.set('minPrice', newMinPrice.toString());
    if (newMaxPrice !== undefined) urlParams.set('maxPrice', newMaxPrice.toString());
    if (newAvailability !== undefined) {
      const serialized = serializeAvailability(newAvailability, newMinStock ?? MIN_STOCK_THRESHOLD);
      if (serialized) urlParams.set('availability', serialized);
    }
    if (newOffset !== undefined && newOffset !== 12)
      urlParams.set('offset', newOffset.toString());
    if (newSortField !== undefined && newSortField !== 'RELEVANCE')
      urlParams.set('sortField', newSortField);
    if (newSortOrder !== undefined && newSortOrder !== 'DESC')
      urlParams.set('sortOrder', newSortOrder);

    // Mirror into local state immediately (router.push emits no popstate).
    setCurrentPage(newPage);
    setFilters(newFilters);
    setMinPrice(newMinPrice);
    setMaxPrice(newMaxPrice);
    if (newAvailability !== undefined) setAvailability(newAvailability);
    if (newMinStock !== undefined) setMinStock(newMinStock);
    if (newOffset !== undefined) setOffset(newOffset);
    if (newSortField !== undefined) setSortField(newSortField as ProductSortField);
    if (newSortOrder !== undefined) setSortOrder(newSortOrder as SortOrder);

    const newSearch = urlParams.toString();
    const basePath = localizeHref('/search/' + encodeURIComponent(term), language);
    router.push(`${basePath}${newSearch ? `?${newSearch}` : ''}`, { scroll: false });
    setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }), 100);
  };

  const handleFilterChange = (filter: AttributeFilter, value: string | number) => {
    const name = filter.attributeDescription?.name || '';
    const current = filters[name] || [];
    const valueStr = String(value);
    const next = current.includes(valueStr)
      ? current.filter((v: string) => v !== valueStr)
      : [...current, valueStr];
    const newFilters = { ...filters, [name]: next };
    if (next.length === 0) delete newFilters[name];
    updateURL(
      newFilters,
      1,
      minPrice,
      maxPrice,
      offset,
      sortField as string,
      sortOrder as 'ASC' | 'DESC',
      availability,
      minStock
    );
  };

  const handlePriceRangeChange = (newMinPrice?: number, newMaxPrice?: number) => {
    updateURL(
      filters,
      1,
      newMinPrice,
      newMaxPrice,
      offset,
      sortField as string,
      sortOrder as 'ASC' | 'DESC',
      availability,
      minStock
    );
  };

  const handleAvailabilityChange = (newAvailability: Availability, newMinStock: number) => {
    updateURL(
      filters,
      1,
      minPrice,
      maxPrice,
      offset,
      sortField as string,
      sortOrder as 'ASC' | 'DESC',
      newAvailability,
      newMinStock
    );
  };

  const handleAvailabilityFilterRemove = () => {
    handleAvailabilityChange('all', MIN_STOCK_THRESHOLD);
  };

  const handlePageChange = (page: number) => {
    updateURL(
      filters,
      page,
      minPrice,
      maxPrice,
      offset,
      sortField as string,
      sortOrder as 'ASC' | 'DESC',
      availability,
      minStock
    );
  };

  const handleOffsetChange = (newOffset: number) => {
    updateURL(
      filters,
      1,
      minPrice,
      maxPrice,
      newOffset,
      sortField as string,
      sortOrder as 'ASC' | 'DESC',
      availability,
      minStock
    );
  };

  const handleSortChange = (newSortField: string, newSortOrder?: 'ASC' | 'DESC') => {
    updateURL(
      filters,
      1,
      minPrice,
      maxPrice,
      offset,
      newSortField,
      newSortOrder || (sortOrder as 'ASC' | 'DESC'),
      availability,
      minStock
    );
  };

  const clearAllFilters = () => {
    setClearSignal((s) => s + 1);
    updateURL(
      {},
      1,
      undefined,
      undefined,
      offset,
      sortField as string,
      sortOrder as 'ASC' | 'DESC',
      'all',
      MIN_STOCK_THRESHOLD
    );
  };

  const handleFilterRemove = (filterName: string, value: string) => {
    const current = filters[filterName] || [];
    const newVals = current.filter((v) => v !== value);
    const newFilters = { ...filters, [filterName]: newVals };
    if (newVals.length === 0) delete newFilters[filterName];
    updateURL(
      newFilters,
      1,
      minPrice,
      maxPrice,
      offset,
      sortField as string,
      sortOrder as 'ASC' | 'DESC',
      availability,
      minStock
    );
  };

  return (
    <>
      <TrackView pageType="search" entityName={term} />
      <div className="flex flex-col lg:flex-row gap-8">
      {/* Filters: inline sidebar at lg+, slide-in drawer below lg. Hidden when
          the search returned no results. */}
      {!hasNoResults ? (
        <GridFiltersPanel
          filters={gridFilters}
          priceMin={priceBoundsMin}
          priceMax={priceBoundsMax}
          onFilterChange={handleFilterChange}
          onPriceChange={handlePriceRangeChange}
          onClearFilters={clearAllFilters}
          collapsed={true}
          clearSignal={clearSignal}
          activeTextFilters={filters}
          activePriceMin={minPrice}
          activePriceMax={maxPrice}
          showAvailabilityFilter={SHOW_STOCK}
          activeAvailability={availability}
          activeMinStock={minStock}
          onAvailabilityChange={handleAvailabilityChange}
          isLoading={filtersLoading}
          language={language}
          labels={gridFiltersLabels}
        />
      ) : null}

      {/* Products Grid */}
      <div className="flex-1 w-full">
        {!hasNoResults ? (
          <div className="sticky top-[80px] z-30 bg-background/95 backdrop-blur py-2 lg:static lg:bg-transparent lg:py-0 mb-2">
            <GridToolbar
              itemsFound={itemsFound}
              page={currentPage}
              pageSize={offset}
              pageItemCount={pageItemCount}
              activeTextFilters={filters}
              priceFilterMin={minPrice}
              priceFilterMax={maxPrice}
              availability={availability}
              minStock={minStock}
              defaultSort={defaultSort}
              onSortChange={(field, order) =>
                handleSortChange(field, order as 'ASC' | 'DESC')
              }
              onOffsetChange={handleOffsetChange}
              viewMode={viewMode}
              onViewChange={(mode) => setViewMode(mode as 'grid' | 'list')}
              onFilterRemove={handleFilterRemove}
              onPriceFilterRemove={() => handlePriceRangeChange(undefined, undefined)}
              onAvailabilityFilterRemove={handleAvailabilityFilterRemove}
              onClearFilters={clearAllFilters}
              labels={gridToolbarLabels}
            />
          </div>
        ) : null}

        {/* Custom empty state — offers a homepage link and references the term. */}
        {hasNoResults ? (
          <div className="propeller-search-empty flex flex-col items-center justify-center text-center py-16 px-4 bg-card rounded-container border border-border">
            <svg
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              className="h-12 w-12 text-foreground-subtle mb-4"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M21 21l-4.35-4.35M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16z"
              />
            </svg>
            <h2 className="text-xl font-semibold text-foreground mb-2">
              {searchLabels.emptyTitle || 'No products found for'} &quot;{term}&quot;
            </h2>
            <p className="text-sm text-muted-foreground mb-6 max-w-md">
              {searchLabels.emptyBrowse || 'Try adjusting your search term, or browse our products from the homepage.'}
            </p>
            <button
              type="button"
              className="inline-flex items-center justify-center px-4 py-2 rounded-control bg-primary text-primary-foreground hover:bg-primary/90 transition font-medium text-sm"
              onClick={() => router.push(localizeHref('/', language))}
            >
              {searchLabels.emptyGoHome || 'Go to homepage'}
            </button>
          </div>
        ) : null}

        {/* Grid — kept mounted via display-toggle so it owns the fetch cycle. */}
        <div className={hasNoResults ? 'hidden' : ''}>
          <div onMouseOver={prefetchOnHover}>
          <ProductGrid
            // Server-seeded first page — dropped on the first interaction.
            products={usingServerData ? initialItems : undefined}
            term={isAllProducts ? undefined : term}
            categoryId={isAllProducts ? baseCategoryId : undefined}
            showModal={true}
            createCart={true}
            cartId={cart?.cartId}
            showAvailability={false}
            showStock={SHOW_STOCK}
            onCartCreated={(newCart) => {
              saveCart(newCart);
            }}
            columns={viewMode === 'list' ? 1 : 3}
            textFilters={activeTextFilters}
            priceFilterMin={minPrice}
            priceFilterMax={maxPrice}
            availability={availability}
            minStock={minStock}
            pageSize={offset}
            sortField={sortField as string}
            sortOrder={sortOrder as string}
            onFiltersChange={setGridFilters}
            onPriceBoundsChange={(min, max) => {
              if (!priceBoundsMin && !priceBoundsMax) {
                setPriceBoundsMin(min);
                setPriceBoundsMax(max);
              }
            }}
            onItemsFoundChange={setItemsFound}
            onLoadingChange={setFiltersLoading}
            page={currentPage}
            afterAddToCart={(updatedCart, item) => {
              saveCart(updatedCart);
              trackAddToCart(searchSource, item, updatedCart, null, language);
            }}
            onProceedToCheckout={() =>
              router.push(localizeHref('/checkout', language))
            }
            onRequestQuoteClick={() =>
              router.push(localizeHref('/checkout?mode=quote', language))
            }
            onProductsResponse={handleProductsResponse}
            onProductClick={(product: Product) => {
              trackSelectItem(searchSource, product, null, language);
              router.push(config.urls.getProductUrl(product, language));
            }}
            onClusterClick={(cluster: Cluster) => {
              trackSelectItem(searchSource, cluster, null, language);
              router.push(config.urls.getClusterUrl(cluster, language));
            }}
            labels={productGridLabels}
            productCardLabels={productCardLabels}
            clusterCardLabels={clusterCardLabels}
            addToCartLabels={addToCartLabels}
            stockLabels={itemStockLabels}
            priceLabels={productPriceLabels}
            onLoginClick={() => router.push(loginHref(language))}
          />
          </div>
        </div>

        {/* Pagination */}
        {!hasNoResults ? (
          <div className="flex justify-center gap-2 mt-12">
            {productsResponse && (
              <GridPagination
                products={productsResponse}
                onPageChange={handlePageChange}
                pageHref={pageHref}
                variant="full"
                labels={gridPaginationLabels}
              />
            )}
          </div>
        ) : null}
        </div>
      </div>
    </>
  );
}
