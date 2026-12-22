'use client';

// Brand page island: server-seeded first page, then ProductGrid fetches as on the search page.

import { useState, useMemo, useEffect } from 'react';
import { trackAddToCart, trackSelectItem, trackViewItemList } from '@/lib/tracking';
import TrackView from '@/components/tracking/TrackView';
import { brandEntityId } from '@/lib/tracking/brandEntityId';
import BrandEmpty from './BrandEmpty';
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
import { parseListingParams, serializeAvailability, type ListingParams } from '@/lib/listingParams';
import { useTranslations } from '@/lib/i18n/client';
import { useHoverPrefetch } from '@/lib/useHoverPrefetch';

interface BrandIslandProps {
  /** Exact manufacturer name (URL-decoded). */
  brand: string;
  /** First page fetched server-side. Seeds the first paint. */
  initialProducts: ProductsResponse | null;
  /** The URL query parsed by the Server Component. */
  initialParams: ListingParams;
}

/** Product cards show stock, so the availability filter is offered too. */
const SHOW_STOCK = true;

interface ListingState {
  filters: Record<string, string[]>;
  page: number;
  minPrice?: number;
  maxPrice?: number;
  offset: number;
  sortField: string;
  sortOrder: 'ASC' | 'DESC';
  availability: Availability;
  minStock: number;
}

export default function BrandIsland({ brand, initialProducts, initialParams }: BrandIslandProps) {
  const router = useRouter();
  const prefetchOnHover = useHoverPrefetch();

  const [usingServerData, setUsingServerData] = useState(true);

  const [currentPage, setCurrentPage] = useState(initialParams.page);
  const [minPrice, setMinPrice] = useState<number | undefined>(initialParams.minPrice);
  const [maxPrice, setMaxPrice] = useState<number | undefined>(initialParams.maxPrice);
  const [availability, setAvailability] = useState<Availability>(initialParams.availability ?? 'all');
  const [minStock, setMinStock] = useState<number>(initialParams.minStock ?? MIN_STOCK_THRESHOLD);
  const [offset, setOffset] = useState(initialParams.offset);
  const [sortField, setSortField] = useState<ProductSortField>(initialParams.sortField);
  const [sortOrder, setSortOrder] = useState<SortOrder>(initialParams.sortOrder);
  const [filters, setFilters] = useState<Record<string, string[]>>(initialParams.filters);

  const [gridFilters, setGridFilters] = useState<AttributeFilter[]>(
    () => (initialProducts?.filters ?? []) as AttributeFilter[]
  );
  const [priceBoundsMin, setPriceBoundsMin] = useState<number | undefined>(() => initialProducts?.minPrice);
  const [priceBoundsMax, setPriceBoundsMax] = useState<number | undefined>(() => initialProducts?.maxPrice);
  const [clearSignal, setClearSignal] = useState(0);
  const [itemsFound, setItemsFound] = useState<number>(() => initialProducts?.itemsFound ?? 0);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('list');
  const [filtersLoading, setFiltersLoading] = useState(false);
  const [productsResponse, setProductsResponse] = useState<ProductsResponse | null>(() => initialProducts);

  const { cart, saveCart } = useCart();
  const { language } = useLanguage();
  // What ProductGrid shows of the response being tracked (it never calls onPageItemCountChange):
  // the server's seeded response as given, one it fetched itself filtered by language.
  const shownPageItems = shownItems(productsResponse?.items, language, productsResponse === initialProducts);
  const pageItemCount = shownPageItems.length;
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
    () => (initialProducts?.items ?? []) as (Product | Cluster)[],
    [initialProducts]
  );

  const activeTextFilters = useMemo(
    () =>
      Object.entries(filters)
        .filter(([, values]) => values.length > 0)
        .map(([name, values]) => ({
          name,
          values,
          exclude: false,
          type: gridFilters.find((f) => f.attributeDescription?.name === name)?.type ?? AttributeType.TEXT,
        })),
    [filters, gridFilters]
  );

  const defaultSort = useMemo(
    () => [{ field: sortField as string, order: sortOrder as string }],
    [sortField, sortOrder]
  );

  const hasActiveFilters =
    Object.keys(filters).length > 0 || minPrice !== undefined || maxPrice !== undefined || availability !== 'all';
  // The brand has no products at all — filters can't be the cause.
  const hasNoResults =
    !hasActiveFilters && !filtersLoading && itemsFound === 0 && productsResponse !== null;

  const brandSource = { type: 'brand' as const, id: brandEntityId(brand), name: brand, page: currentPage };

  useEffect(() => {
    if (filtersLoading || productsResponse === null) return;
    trackViewItemList(brandSource, itemsFound, pageItemCount, shownPageItems as never, {
      language,
      offset: productsResponse?.offset,
    });
    // brandSource and shownPageItems are rebuilt every render; their inputs are the deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brand, currentPage, filtersLoading, productsResponse, itemsFound, language]);

  // Browser back/forward: re-read the URL with the same parser as the server.
  useEffect(() => {
    const onChange = () => {
      const next = parseListingParams(new URLSearchParams(window.location.search), ProductSortField.RELEVANCE);
      setCurrentPage(next.page);
      setFilters((prev) => (JSON.stringify(prev) === JSON.stringify(next.filters) ? prev : next.filters));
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

  const current: ListingState = {
    filters,
    page: currentPage,
    minPrice,
    maxPrice,
    offset,
    sortField: sortField as string,
    sortOrder: sortOrder as 'ASC' | 'DESC',
    availability,
    minStock,
  };

  /** The listing URL for a state; also feeds the pagination's real hrefs. */
  const buildListingHref = (s: ListingState) => {
    const urlParams = new URLSearchParams();
    if (s.page > 1) urlParams.set('page', s.page.toString());
    Object.entries(s.filters).forEach(([key, values]) => {
      if (values.length > 0) urlParams.set(key, JSON.stringify(values));
    });
    if (s.minPrice !== undefined) urlParams.set('minPrice', s.minPrice.toString());
    if (s.maxPrice !== undefined) urlParams.set('maxPrice', s.maxPrice.toString());
    const serializedAvailability = serializeAvailability(s.availability, s.minStock);
    if (serializedAvailability) urlParams.set('availability', serializedAvailability);
    if (s.offset !== 12) urlParams.set('offset', s.offset.toString());
    if (s.sortField !== 'RELEVANCE') urlParams.set('sortField', s.sortField);
    if (s.sortOrder !== 'DESC') urlParams.set('sortOrder', s.sortOrder);
    const search = urlParams.toString();
    return `${config.urls.getBrandUrl(brand, language)}${search ? `?${search}` : ''}`;
  };

  const pageHref = (page: number) => buildListingHref({ ...current, page });

  const updateURL = (changes: Partial<ListingState>) => {
    setUsingServerData(false);
    const next: ListingState = { ...current, page: 1, ...changes };
    setCurrentPage(next.page);
    setFilters(next.filters);
    setMinPrice(next.minPrice);
    setMaxPrice(next.maxPrice);
    setAvailability(next.availability);
    setMinStock(next.minStock);
    setOffset(next.offset);
    setSortField(next.sortField as ProductSortField);
    setSortOrder(next.sortOrder as SortOrder);
    router.push(buildListingHref(next), { scroll: false });
    setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }), 100);
  };

  const handleFilterChange = (filter: AttributeFilter, value: string | number) => {
    const name = filter.attributeDescription?.name || '';
    const valueStr = String(value);
    const existing = filters[name] || [];
    const values = existing.includes(valueStr) ? existing.filter((v) => v !== valueStr) : [...existing, valueStr];
    const newFilters = { ...filters, [name]: values };
    if (values.length === 0) delete newFilters[name];
    updateURL({ filters: newFilters });
  };

  const handleFilterRemove = (filterName: string, value: string) => {
    const values = (filters[filterName] || []).filter((v) => v !== value);
    const newFilters = { ...filters, [filterName]: values };
    if (values.length === 0) delete newFilters[filterName];
    updateURL({ filters: newFilters });
  };

  const clearAllFilters = () => {
    setClearSignal((s) => s + 1);
    updateURL({
      filters: {},
      minPrice: undefined,
      maxPrice: undefined,
      availability: 'all',
      minStock: MIN_STOCK_THRESHOLD,
    });
  };

  return (
    <>
      <TrackView pageType="brand" entityType="brand" entityId={brandEntityId(brand)} entityName={brand} />
      <div className="flex flex-col lg:flex-row gap-8">
        {!hasNoResults ? (
          <GridFiltersPanel
            filters={gridFilters}
            priceMin={priceBoundsMin}
            priceMax={priceBoundsMax}
            onFilterChange={handleFilterChange}
            onPriceChange={(min, max) => updateURL({ minPrice: min, maxPrice: max })}
            onClearFilters={clearAllFilters}
            collapsed={true}
            clearSignal={clearSignal}
            activeTextFilters={filters}
            activePriceMin={minPrice}
            activePriceMax={maxPrice}
            showAvailabilityFilter={SHOW_STOCK}
            activeAvailability={availability}
            activeMinStock={minStock}
            onAvailabilityChange={(a, m) => updateURL({ availability: a, minStock: m })}
            isLoading={filtersLoading}
            language={language}
            labels={gridFiltersLabels}
          />
        ) : null}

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
                  updateURL({ sortField: field, sortOrder: (order as 'ASC' | 'DESC') || current.sortOrder })
                }
                onOffsetChange={(newOffset) => updateURL({ offset: newOffset })}
                viewMode={viewMode}
                onViewChange={(mode) => setViewMode(mode as 'grid' | 'list')}
                onFilterRemove={handleFilterRemove}
                onPriceFilterRemove={() => updateURL({ minPrice: undefined, maxPrice: undefined })}
                onAvailabilityFilterRemove={() => updateURL({ availability: 'all', minStock: MIN_STOCK_THRESHOLD })}
                onClearFilters={clearAllFilters}
                labels={gridToolbarLabels}
              />
            </div>
          ) : null}

          {hasNoResults ? <BrandEmpty brand={brand} /> : null}

          {/* Kept mounted so the grid owns the fetch cycle. */}
          <div className={hasNoResults ? 'hidden' : ''}>
            <div onMouseOver={prefetchOnHover}>
              <ProductGrid
                products={usingServerData ? initialItems : undefined}
                brand={brand}
                showModal={true}
                createCart={true}
                cartId={cart?.cartId}
                showAvailability={false}
                showStock={SHOW_STOCK}
                onCartCreated={(newCart) => saveCart(newCart)}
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
                  trackAddToCart(brandSource, item, updatedCart, null, language);
                }}
                onProceedToCheckout={() => router.push(localizeHref('/checkout', language))}
                onRequestQuoteClick={() => router.push(localizeHref('/checkout?mode=quote', language))}
                onProductsResponse={setProductsResponse}
                onProductClick={(product: Product) => {
                  trackSelectItem(brandSource, product, null, language);
                  router.push(config.urls.getProductUrl(product, language));
                }}
                onClusterClick={(cluster: Cluster) => {
                  trackSelectItem(brandSource, cluster, null, language);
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

          {!hasNoResults ? (
            <div className="flex justify-center gap-2 mt-12">
              {productsResponse && (
                <GridPagination
                  products={productsResponse}
                  onPageChange={(page) => updateURL({ page })}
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
