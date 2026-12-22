// Brand page shell: base category filtered by `manufacturers: [name]`; anonymous cached under the class-level `brand` tag.

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import HeaderServer from '@/components/layout/HeaderServer';
import Footer from '@/components/layout/Footer';
import { GridTitle, ItemListJsonLd } from '@propeller-commerce/propeller-v2-react-ui/pure';
import { ProductSortField, type Product } from '@propeller-commerce/propeller-sdk-v2';
import { getListingInfra, fetchSearch, resolveBaseCategoryId, resolveRequestLanguage } from '@/lib/server';
import { gateListingOptions } from '@/lib/catalog/listingGate';
import { pricesHidden } from '@/lib/catalog/priceVisibility';
import { getTranslations } from '@/lib/i18n/server';
import { buildJsonLdContext } from '@/lib/seo';
import { parseListingParams, buildTextFilters, type RawSearchParams } from '@/lib/listingParams';
import BrandIsland from './BrandIsland';
import { decodeBrand } from './decodeBrand';

interface RouteParams {
  name: string;
}

/** Anonymous variant is cacheable for 5 min; authenticated renders are dynamic. */
export const revalidate = 300;

export async function generateMetadata({
  params,
}: {
  params: Promise<RouteParams>;
}): Promise<Metadata> {
  const brand = decodeBrand((await params).name);
  const language = await resolveRequestLanguage();
  const t = getTranslations(language, 'PageTitles');
  return { title: `${t.brand || 'Brand'}: ${brand.trim()}` };
}

export default async function BrandPage({
  params,
  searchParams,
}: {
  params: Promise<RouteParams>;
  searchParams: Promise<RawSearchParams>;
}) {
  const brand = decodeBrand((await params).name);
  if (!brand.trim()) notFound();

  const listing = parseListingParams(await searchParams, ProductSortField.RELEVANCE);
  const infra = await getListingInfra();
  const baseCategoryId = await resolveBaseCategoryId();

  const options = {
    page: listing.page,
    offset: listing.offset,
    sortField: listing.sortField,
    sortOrder: listing.sortOrder,
    textFilters: buildTextFilters(listing.filters),
    priceFilterMin: listing.minPrice,
    priceFilterMax: listing.maxPrice,
    availability: listing.availability,
    minStock: listing.minStock,
    manufacturers: [brand],
  };
  const initialProducts = await fetchSearch(infra, baseCategoryId, '', options);

  // No products and no filters: an unknown brand, so 404 with the empty state. Judged on what
  // fetchSearch sent: it drops a non-numeric price, and any price range for a viewer without prices.
  const sent = gateListingOptions(options, pricesHidden(infra.portalMode, infra.user));
  const filtered =
    sent.textFilters.length > 0 ||
    sent.priceFilterMin !== undefined ||
    sent.priceFilterMax !== undefined ||
    sent.availability !== 'all';
  if (initialProducts && initialProducts.itemsFound === 0 && !filtered) notFound();

  const searchLabels = getTranslations(infra.language, 'Search');
  const heading = `${searchLabels.brandTitle || 'Brand'} "${brand.trim()}"`;
  const firstPageItems = (initialProducts?.items ?? []) as Product[];

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <ItemListJsonLd products={firstPageItems} context={buildJsonLdContext(infra)} />
      <HeaderServer />
      <main className="flex-1 py-8">
        <div className="container-width propeller-brand-page">
          <GridTitle title={heading} />
          {/* key: the island seeds its state on mount, so a new brand needs a fresh one. */}
          <Suspense fallback={null}>
            <BrandIsland
              key={brand}
              brand={brand}
              initialProducts={initialProducts}
              initialParams={listing}
            />
          </Suspense>
        </div>
      </main>
      <Footer />
    </div>
  );
}
