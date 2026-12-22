'use client';

/**
 * ──────────────────────────────────────────────────────────────────────────
 * LEGACY CSR variant of the Category page.
 *
 * The original fully client-side implementation, kept verbatim for
 * comparison and as a fallback. Reachable at `/csr/category/[id]/[slug]`.
 *
 * The CANONICAL page is the hybrid-SSR version at
 * `app/category/[id]/[slug]/page.tsx` (server-rendered shell + CategoryIsland).
 *
 * Do not add features here — change the SSR page. This copy exists only so
 * the pre-SSR behaviour stays observable side-by-side.
 * ──────────────────────────────────────────────────────────────────────────
 */

import { useEffect, useState, useMemo } from 'react';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import Header from '@/components/layout/Header';
import Footer from '@/components/layout/Footer';
import { AttributeFilter, AttributeType, Category, Cluster, Product, ProductSortField, ProductsResponse, SortOrder } from '@propeller-commerce/propeller-sdk-v2';
import { ProductGrid } from '@propeller-commerce/propeller-v2-react-ui';
import { GridToolbar } from '@propeller-commerce/propeller-v2-react-ui';
import { GridFilters } from '@propeller-commerce/propeller-v2-react-ui';
import { GridPagination } from '@propeller-commerce/propeller-v2-react-ui';
import { GridTitle } from '@propeller-commerce/propeller-v2-react-ui';
import { CategoryDescription } from '@propeller-commerce/propeller-v2-react-ui';
import { type Availability, MIN_STOCK_THRESHOLD } from '@propeller-commerce/propeller-v2-core-ui';
import { useAuth } from '@/context/AuthContext';
import { config, localizeHref } from '@/data/config';
import { useCart } from '@/context/CartContext';
import { useLanguage } from '@/context/LanguageContext';
import type { CmsCategoryBanner } from '@/lib/cms/types';
import { getCategoryBanner } from '@/lib/cms';
import CategoryBanner from '@/components/cms/blocks/CategoryBanner';
import { Breadcrumbs } from '@propeller-commerce/propeller-v2-react-ui';
import { useTranslations } from '@/lib/i18n/client';
import { parseAvailability, serializeAvailability } from '@/lib/listingParams';

/**
 * Whether product cards show a stock indicator. Gates the availability filter
 * too: filtering by stock is meaningless when no stock is displayed, so both
 * read this one value rather than being set independently.
 */
const SHOW_STOCK = true;

export default function CategoryPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const categoryId = parseInt(params.id as string);
  const [category, setCategory] = useState<Category>();
  // Initialise URL-derived state directly from searchParams so the useEffect
  // below produces no state changes (and therefore no extra fetches) on first load.
  const [currentPage, setCurrentPage] = useState(() => parseInt(searchParams.get('page') || '1'));
  const [filters, setFilters] = useState<Record<string, string[]>>(() => {
    const initial: Record<string, string[]> = {};
    searchParams.forEach((value, key) => {
      if (!['page', 'minPrice', 'maxPrice', 'offset', 'sortField', 'sortOrder', 'availability'].includes(key)) {
        try { initial[key] = JSON.parse(value); }
        catch { initial[key] = [value]; }
      }
    });
    return initial;
  });
  const [minPrice, setMinPrice] = useState<number | undefined>(() =>
    searchParams.get('minPrice') ? parseFloat(searchParams.get('minPrice')!) : undefined
  );
  const [maxPrice, setMaxPrice] = useState<number | undefined>(() =>
    searchParams.get('maxPrice') ? parseFloat(searchParams.get('maxPrice')!) : undefined
  );
  const [availability, setAvailability] = useState<Availability>(() =>
    parseAvailability(searchParams.get('availability') ?? undefined).availability
  );
  const [minStock, setMinStock] = useState<number>(() =>
    parseAvailability(searchParams.get('availability') ?? undefined).minStock
  );
  const [gridFilters, setGridFilters] = useState<AttributeFilter[]>([]);
  const [priceBoundsMin, setPriceBoundsMin] = useState<number | undefined>();
  const [priceBoundsMax, setPriceBoundsMax] = useState<number | undefined>();
  const [itemsFound, setItemsFound] = useState<number>(0);
  const [pageItemCount, setPageItemCount] = useState<number>(0);
  const [offset, setOffset] = useState(() => parseInt(searchParams.get('offset') || '12'));
  const [sortField, setSortField] = useState<ProductSortField>(() =>
    (searchParams.get('sortField') as ProductSortField) || ProductSortField.CATEGORY_ORDER
  );
  const [sortOrder, setSortOrder] = useState<SortOrder>(() =>
    (searchParams.get('sortOrder') as SortOrder) || SortOrder.DESC
  );
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('list');
  const [filtersLoading, setFiltersLoading] = useState(false);
  const { cart, saveCart } = useCart();
  const [productsResponse, setProductsResponse] = useState<ProductsResponse | null>(null);
  const { language } = useLanguage();
  const breadcrumbsLabels = useTranslations('Breadcrumbs');
  const gridPaginationLabels = useTranslations('GridPagination');
  const categoryDescriptionLabels = useTranslations('CategoryDescription');
  const gridFiltersLabels = useTranslations('GridFilters');
  const gridToolbarLabels = useTranslations('GridToolbar');
  const productGridLabels = useTranslations('ProductGrid');
  const productCardLabels = useTranslations('ProductCard');
  const clusterCardLabels = useTranslations('ClusterCard');
  const addToCartLabels = useTranslations('AddToCart');
  const itemStockLabels = useTranslations('ItemStock');
  const productPriceLabels = useTranslations('ProductPrice');

  // CMS banner
  const [banner, setBanner] = useState<CmsCategoryBanner | null>(null);

  // Parse URL parameters
  useEffect(() => {
    const newFilters: Record<string, string[]> = {};

    searchParams.forEach((value, key) => {
      if (!['page', 'minPrice', 'maxPrice', 'offset', 'sortField', 'sortOrder', 'availability'].includes(key)) {
        try {
          newFilters[key] = JSON.parse(value);
        } catch {
          newFilters[key] = [value];
        }
      }
    });

    // eslint-disable-next-line react-hooks/set-state-in-effect -- mirroring the URL search params into local state when the route changes
    setCurrentPage(parseInt(searchParams.get('page') || '1'));
    // Use functional update so React can bail out when content is unchanged,
    // avoiding a spurious re-render (and downstream ProductGrid re-fetch) when
    // the searchParams object reference changes but the URL content is the same.
    setFilters(prev =>
      JSON.stringify(prev) === JSON.stringify(newFilters) ? prev : newFilters
    );
    setMinPrice(searchParams.get('minPrice') ? parseFloat(searchParams.get('minPrice')!) : undefined);
    setMaxPrice(searchParams.get('maxPrice') ? parseFloat(searchParams.get('maxPrice')!) : undefined);
    const parsedAvailability = parseAvailability(searchParams.get('availability') ?? undefined);
    setAvailability(parsedAvailability.availability);
    setMinStock(parsedAvailability.minStock);
    setOffset(parseInt(searchParams.get('offset') || '12'));
    setSortField(searchParams.get('sortField') as ProductSortField || ProductSortField.CATEGORY_ORDER);
    setSortOrder((searchParams.get('sortOrder') as SortOrder) || SortOrder.DESC);
  }, [searchParams]);

  // Fetch CMS banner
  useEffect(() => {
    getCategoryBanner(String(categoryId)).then(setBanner);
  }, [categoryId]);

  // Update URL slug when language or category changes — use history.replaceState
  // to avoid a Next.js re-render cascade that would trigger a second API fetch.
  useEffect(() => {
    if (!category) return;
    const match = category.slugs?.find((s: { language?: string; value?: string }) => s.language === language);
    const newSlug = match?.value || category.slugs?.[0]?.value || '';
    const currentSlug = window.location.pathname.split('/').pop();
    if (newSlug && newSlug !== currentSlug) {
      const search = window.location.search;
      window.history.replaceState(null, '', localizeHref(`/category/${categoryId}/${newSlug}`, language) + search);
    }
  }, [category, language, categoryId]);

  /**
   * The listing URL for a state, without navigating. Lets the pagination
   * render real hrefs so a page can be opened in a new tab.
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
    const sp = new URLSearchParams();
    if (newPage > 1) sp.set('page', newPage.toString());
    Object.entries(newFilters).forEach(([key, values]) => {
      if (values.length > 0) sp.set(key, JSON.stringify(values));
    });
    if (newMinPrice !== undefined) sp.set('minPrice', newMinPrice.toString());
    if (newMaxPrice !== undefined) sp.set('maxPrice', newMaxPrice.toString());
    if (newAvailability !== undefined) {
      const serialized = serializeAvailability(newAvailability, newMinStock ?? MIN_STOCK_THRESHOLD);
      if (serialized) sp.set('availability', serialized);
    }
    if (newOffset !== undefined && newOffset !== 12) sp.set('offset', newOffset.toString());
    if (newSortField !== undefined && newSortField !== 'CATEGORY_ORDER') sp.set('sortField', newSortField);
    if (newSortOrder !== undefined && newSortOrder !== 'DESC') sp.set('sortOrder', newSortOrder);
    const search = sp.toString();
    return `${localizeHref(`/category/${categoryId}/${params.slug}`, language)}${search ? `?${search}` : ''}`;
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
    const searchParams = new URLSearchParams();

    if (newPage > 1) searchParams.set('page', newPage.toString());

    Object.entries(newFilters).forEach(([key, values]) => {
      if (values.length > 0) {
        searchParams.set(key, JSON.stringify(values));
      }
    });

    if (newMinPrice !== undefined) searchParams.set('minPrice', newMinPrice.toString());
    if (newMaxPrice !== undefined) searchParams.set('maxPrice', newMaxPrice.toString());
    if (newAvailability !== undefined) {
      const serialized = serializeAvailability(newAvailability, newMinStock ?? MIN_STOCK_THRESHOLD);
      if (serialized) searchParams.set('availability', serialized);
    }
    if (newOffset !== undefined && newOffset !== 12) searchParams.set('offset', newOffset.toString());
    if (newSortField !== undefined && newSortField !== 'CATEGORY_ORDER') searchParams.set('sortField', newSortField);
    if (newSortOrder !== undefined && newSortOrder !== 'DESC') searchParams.set('sortOrder', newSortOrder);

    const newSearch = searchParams.toString();
    router.push(`${localizeHref(`/category/${categoryId}/${params.slug}`, language)}${newSearch ? `?${newSearch}` : ''}`, { scroll: false });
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
    updateURL(newFilters, 1, minPrice, maxPrice, offset, sortField as string, sortOrder as 'ASC' | 'DESC', availability, minStock);
  };

  const handlePriceRangeChange = (newMinPrice?: number, newMaxPrice?: number) => {
    updateURL(filters, 1, newMinPrice, newMaxPrice, offset, sortField as string, sortOrder as 'ASC' | 'DESC', availability, minStock);
  };

  const handleAvailabilityChange = (newAvailability: Availability, newMinStock: number) => {
    updateURL(filters, 1, minPrice, maxPrice, offset, sortField as string, sortOrder as 'ASC' | 'DESC', newAvailability, newMinStock);
  };

  const handleAvailabilityFilterRemove = () => {
    handleAvailabilityChange('all', MIN_STOCK_THRESHOLD);
  };

  const handlePageChange = (page: number) => {
    updateURL(filters, page, minPrice, maxPrice, offset, sortField as string, sortOrder as 'ASC' | 'DESC', availability, minStock);
  };

  const handleOffsetChange = (newOffset: number) => {
    updateURL(filters, 1, minPrice, maxPrice, newOffset, sortField as string, sortOrder as 'ASC' | 'DESC', availability, minStock);
  };

  const handleSortChange = (newSortField: string, newSortOrder?: 'ASC' | 'DESC') => {
    updateURL(filters, 1, minPrice, maxPrice, offset, newSortField, newSortOrder || (sortOrder as 'ASC' | 'DESC'), availability, minStock);
  };

  // No clearSignal pulse here: the panel's active filters come from the URL,
  // which changes only when router.push commits, so a pulse rendered with the
  // old URL and re-ticked what it had just cleared. GridFilters' adopt effects
  // clear the panel once the URL changes.
  const clearAllFilters = () => {
    updateURL({}, 1, undefined, undefined, offset, sortField as string, sortOrder as 'ASC' | 'DESC', 'all', MIN_STOCK_THRESHOLD);
  };

  const handleFilterRemove = (filterName: string, value: string) => {
    const current = filters[filterName] || [];
    const newVals = current.filter(v => v !== value);
    const newFilters = { ...filters, [filterName]: newVals };
    if (newVals.length === 0) delete newFilters[filterName];
    updateURL(newFilters, 1, minPrice, maxPrice, offset, sortField as string, sortOrder as 'ASC' | 'DESC', availability, minStock);
  };

  const productClick = (product: Product) => {
    router.push(config.urls.getProductUrl(product, language));
  };

  // Stable defaultSort reference for GridToolbar — only changes when URL sort params change.
   
  const defaultSort = useMemo(
    () => [{ field: sortField as string, order: sortOrder as string }],
    [sortField, sortOrder]
  );

  const categoryName = (
    category?.names?.find((n: { language?: string; value?: string }) => n.language === language)?.value
    || category?.names?.[0]?.value
    || 'Category'
  ) as string;
  const products = (category?.products?.items || []) as (Product | Cluster)[];
  const totalPages = category?.products?.pages || 1;
  const hasActiveFilters = Object.keys(filters).length > 0 || minPrice !== undefined || maxPrice !== undefined;
   
  // Hoisted out of the dependency list: the linter needs plain identifiers
  // there, and a call expression is re-evaluated on every render anyway.
  const filtersKey = JSON.stringify(filters);
  const activeTextFilters = useMemo(() => Object.entries(filters)
    .filter(([, values]) => values.length > 0)
    .map(([name, values]) => {
      const filterDef = gridFilters.find(f => f.attributeDescription?.name === name);
      return {
        name,
        values,
        exclude: false,
        type: filterDef?.type ?? AttributeType.TEXT,
      };
    }), [filtersKey, gridFilters]);


  // Render Logic
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />
      <main className="flex-1 py-8">
        <div className="container-width">
          <div className="propeller-breadcrumbs mb-6">
            <Breadcrumbs
              categoryPath={category?.categoryPath || []}
              currentCategory={category || undefined}
              showCurrent={true}
              labels={breadcrumbsLabels}
            />
          </div>
          {/* CMS Category Banner */}
          {banner && <CategoryBanner banner={banner} />}

          {/* Category Header */}
          <GridTitle title={categoryName} />

          <CategoryDescription category={category} language={language} labels={categoryDescriptionLabels} />

          <div className="flex flex-col lg:flex-row gap-8">
            {/* Filters Sidebar */}
            <aside className="w-full lg:w-64 flex-shrink-0">
              <GridFilters
                filters={gridFilters}
                priceMin={priceBoundsMin}
                priceMax={priceBoundsMax}
                onFilterChange={handleFilterChange}
                onPriceChange={handlePriceRangeChange}
                onClearFilters={clearAllFilters}
                isMobile={false}
                collapsed={true}
                activeTextFilters={filters}
                activePriceMin={minPrice}
                activePriceMax={maxPrice}
                showAvailabilityFilter={SHOW_STOCK}
                activeAvailability={availability}
                activeMinStock={minStock}
                onAvailabilityChange={handleAvailabilityChange}
                isLoading={filtersLoading}
                className=""
                language={language}
                labels={gridFiltersLabels}
              />
            </aside>

            {/* Products Grid */}
            <div className="flex-1 w-full">
              {/* Toolbar — sticky on mobile, static on lg+ */}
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
                  onSortChange={(field, order) => handleSortChange(field, order as 'ASC' | 'DESC')}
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

              {/* Grid */}
              <ProductGrid
                categoryId={categoryId}
                onProductClick={productClick}
                allowAddToCart={true}
                showPrice={true}
                showModal={true}
                createCart={true}
                cartId={cart?.cartId}
                onCartCreated={(cart) => {
                  saveCart(cart);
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
                showAvailability={false}
                showStock={SHOW_STOCK}
                onFiltersChange={setGridFilters}
                onPriceBoundsChange={(min, max) => {
                  if (!priceBoundsMin && !priceBoundsMax) {
                    setPriceBoundsMin(min);
                    setPriceBoundsMax(max);
                  }
                }}
                onItemsFoundChange={setItemsFound}
                onPageItemCountChange={setPageItemCount}
                onLoadingChange={setFiltersLoading}
                page={currentPage}
                onPageChange={setCurrentPage}
                afterAddToCart={(cart, item) => {
                  saveCart(cart);
                  console.log('Cart updated:', cart);
                  console.log('Added item:', item);
                }}
                onProceedToCheckout={() => router.push(localizeHref('/checkout', language))}
                onRequestQuoteClick={() => router.push(localizeHref('/checkout?mode=quote', language))}
                onProductsResponse={setProductsResponse}
                onCategoryChange={setCategory}
                onClusterClick={(cluster: Cluster) => {
                  router.push(config.urls.getClusterUrl(cluster, language));
                }}
                labels={productGridLabels}
                productCardLabels={productCardLabels}
                clusterCardLabels={clusterCardLabels}
                addToCartLabels={addToCartLabels}
                stockLabels={itemStockLabels}
                priceLabels={productPriceLabels}
              />

              {/* Pagination */}
              <div className="flex justify-center gap-2 mt-12">
                {productsResponse && (
                  <GridPagination
                    products={productsResponse}
                    onPageChange={handlePageChange}
                    pageHref={pageHref}
                    variant='full'
                    labels={gridPaginationLabels}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
