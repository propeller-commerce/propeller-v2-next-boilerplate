/**
 * Product Detail Page — Server Component.
 *
 * Hybrid SSR pattern (Phase C0 demo):
 *   1. This file is a Server Component. It runs on the server, fetches the
 *      product directly via the upstream Propeller GraphQL API (no proxy
 *      round-trip), and renders the above-the-fold static markup
 *      (Breadcrumbs, name, price, bulk prices, short description, stock).
 *      That HTML is in the initial response — visible with JS disabled.
 *   2. Everything interactive (gallery, AddToCart, AddToFavorite, ProductTabs,
 *      bundles, cross-sell sliders) lives in client components rendered
 *      below. Each one is its own 'use client' boundary; Next.js stitches
 *      them into the server-rendered tree.
 *
 * Why split here: PDP is the highest-traffic page, the page where SEO bots
 * spend the most time, and the page where above-the-fold render quality
 * matters most. Server-rendering the price and name removes a hydration
 * round-trip and lets crawlers see the real content.
 *
 * Reference: the existing `app/page.tsx` already uses the same pattern
 * (server CMS fetch + client `<HomeFallback>`).
 */

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { config } from '@/data/config';
import HeaderServer from '@/components/layout/HeaderServer';
// NOTE: Breadcrumbs reads `configuration.urls.getCategoryUrl` (a function),
// which is non-serializable across the RSC boundary. After Phase E the
// package is bundled with `"use client"`, so passing `config` from this
// Server Component throws. Keep Breadcrumbs in the client island below.
import Footer from '@/components/layout/Footer';
// Pure / RSC-safe display components — imported from the `/pure` entry, which
// is built WITHOUT the `"use client"` banner so they render in this Server
// Component without drawing a Client boundary or shipping the client bundle.
import {
  ProductShortDescription,
  ItemStock,
  ProductJsonLd,
} from '@propeller-commerce/propeller-v2-react-ui/pure';
// ProductGallery is interactive (Swiper, state) — stays on the client entry.
import { ProductGallery } from '@propeller-commerce/propeller-v2-react-ui';
import { isContentHidden } from '@propeller-commerce/propeller-v2-core-ui';
import {
  fetchProduct,
  getServerInfra,
  getAnonymousInfraLocalized,
  hasAuthCookie,
} from '@/lib/server';
import { getTranslations } from '@/lib/i18n/server';
import { getLanguageString, isPriceOnRequest } from '@propeller-commerce/propeller-v2-react-ui/shared';
import {
  resolveSeoTitle,
  resolveSeoDescription,
  resolveCanonicalUrl,
  buildJsonLdContext,
} from '@/lib/seo';
import { ProductPrice as ProductPriceSDK, MediaImage } from '@propeller-commerce/propeller-sdk-v2';
import AddToCartIsland, {
  ProductBelowFoldIsland,
  ProductBreadcrumbsIsland,
  ProductPriceIsland,
  SparePartsLiveIsland,
} from './ProductDetailIsland';
import { isSplEnabled, splProductAttribute, resolveSplPublicationId } from '@/lib/spl';

interface RouteParams {
  productId: string;
  slug: string;
}

/**
 * Per-product SEO metadata. Uses the product's curated `metadataTitles` /
 * `metadataDescriptions` / `metadataCanonicalUrls` when populated, falling
 * back to the product `names` / `shortDescriptions` otherwise.
 *
 * Scoped to the caller when signed in: a product outside their assortment must
 * not surface its name in the tab title of a 404 (PWP-1015). Anonymous
 * requests stay on the cacheable path. Without a curated canonical, Next.js
 * defaults `alternates.canonical` to the request URL.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<RouteParams>;
}): Promise<Metadata> {
  const { productId: productIdStr } = await params;
  const productId = Number.parseInt(productIdStr, 10);
  if (!Number.isFinite(productId)) return {};

  // Anonymous keeps the cacheable path; a signed-in visitor is scoped, so a
  // product outside their assortment yields no title instead of leaking one.
  const infra = (await hasAuthCookie())
    ? await getServerInfra()
    : await getAnonymousInfraLocalized();
  const product = await fetchProduct(infra, productId, infra.language);
  if (!product) return {};

  const title = resolveSeoTitle(
    product.metadataTitles,
    product.names,
    infra.language
  );
  const description = resolveSeoDescription(
    product.metadataDescriptions,
    [product.shortDescriptions, product.descriptions],
    infra.language
  );
  const canonical = resolveCanonicalUrl(
    product.metadataCanonicalUrls,
    infra.language
  );

  return {
    ...(title && { title }),
    ...(description && { description }),
    ...(canonical && { alternates: { canonical } }),
    openGraph: {
      ...(title && { title }),
      ...(description && { description }),
      type: 'website',
    },
  };
}

export default async function ProductPage({
  params,
}: {
  params: Promise<RouteParams>;
}) {
  const { productId: productIdStr } = await params;
  const productId = Number.parseInt(productIdStr, 10);
  if (!Number.isFinite(productId)) notFound();

  const infra = await getServerInfra();
  const splEnabled = isSplEnabled();
  // When SPL is on, also request the publication-id track attribute so we can
  // gate the parts panel — rides the existing product fetch (no extra call).
  const product = await fetchProduct(
    infra,
    productId,
    infra.language,
    splEnabled ? [splProductAttribute()] : undefined
  );
  if (!product) notFound();

  const splPublicationId = splEnabled ? resolveSplPublicationId(product) : null;

  const itemStockLabels = getTranslations(infra.language, 'ItemStock');
  const productGalleryLabels = getTranslations(infra.language, 'ProductGallery');
  const productDetailLabels = getTranslations(infra.language, 'ProductDetail');

  const price = product.price as ProductPriceSDK;
  const title = getLanguageString(product.names, infra.language, '');
  // Trimmed for display only: the brand listing matches the stored name exactly.
  const manufacturer = product.manufacturer ?? '';
  const brand = manufacturer.trim();
  const images: string[] = (product.media?.images?.items ?? [])
    .map((image: MediaImage) => image.imageVariants?.[0]?.url)
    .filter((url): url is string => !!url);

  const jsonLdContext = buildJsonLdContext(infra);

  return (
    <div className="min-h-screen flex flex-col bg-background">
      {/* schema.org structured data for Google Rich Results. Server-rendered
          inside the body — Next's App Router doesn't allow appending raw
          <script> tags via <head>/generateMetadata. Crawlers accept JSON-LD
          anywhere in the document. */}
      <ProductJsonLd product={product} context={jsonLdContext} />
      <HeaderServer />
      <main className="flex-1 py-12">
        <div className="container-width max-w-5xl">
          {/* Above the fold — pure RSC. Visible in initial HTML.
              Breadcrumbs is wrapped in a client island because its
              `configuration` prop holds function-valued URL builders that
              aren't serializable from a Server Component once the package is
              bundled with "use client". */}
          <div className="propeller-breadcrumbs mb-6">
            <ProductBreadcrumbsIsland
              categoryPath={product.categoryPath || []}
              currentCategory={product.category || undefined}
              currentLabel={title}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 mb-12">
            {/* Left column — gallery (client island, but layout is server-controlled). */}
            <div className="bg-white rounded-lg shadow p-6">
              <ProductGallery images={images} labels={productGalleryLabels} />
            </div>

            {/* Right column — server-rendered name/price/desc/stock, then the
                interactive AddToCart+AddToFavorite card (client). */}
            <div className="flex flex-col">
              <div className="propeller-product-info mb-6">
                <h1 className={`text-2xl font-bold ${product.sku || brand ? 'mb-1' : 'mb-4'}`}>{title}</h1>
                {product.sku ? (
                  <div className={`propeller-product-info__sku text-sm font-mono text-muted-foreground ${brand ? 'mb-1' : 'mb-4'}`}>
                    {productDetailLabels.sku || 'SKU'}: {product.sku}
                  </div>
                ) : null}
                {brand ? (
                  <div className="propeller-product-info__brand text-sm text-muted-foreground mb-4">
                    {productDetailLabels.brand || 'Brand'}:{' '}
                    <Link href={config.urls.getBrandUrl(manufacturer, infra.language)} className="text-primary hover:underline">
                      {brand}
                    </Link>
                  </div>
                ) : null}
                {/* Price + bulk prices live in a client island so the Header's
                    VAT toggle flips them in-place without a navigation. The
                    server still renders the correct initial markup — the
                    `price_include_tax` cookie is read both here (via
                    `getServerInfra`) AND by `PriceProvider` (seeded in
                    `app/layout.tsx`), so SSR + hydration agree on first paint.
                    The island just owns subsequent client-side toggles. */}
                <ProductPriceIsland
                  price={price}
                  bulkPrices={(product.bulkPrices || []) as ProductPriceSDK[]}
                  surcharges={product.surcharges || []}
                  user={infra.user}
                  portalMode={infra.portalMode}
                  priceOnRequest={isPriceOnRequest(product)}
                />
                <div className="mt-6">
                  <ProductShortDescription product={product} language={infra.language} />
                </div>
                {product.inventory && !isContentHidden(infra.portalMode, infra.user) && (
                  <div className="mt-4">
                    <ItemStock inventory={product.inventory} showAvailability={false} labels={itemStockLabels} />
                  </div>
                )}
              </div>

              {/* AddToCart + AddToFavorite — client island. */}
              <AddToCartIsland product={product} productId={productId} />
            </div>
          </div>

          {/* Below-the-fold — tabs, bundles, cross-sells (all client). */}
          <ProductBelowFoldIsland product={product} productId={productId} />

          {/* SpareParts Live parts panel — only for products carrying the SPL
              publication attribute. Lazy client island (loads on scroll). */}
          {splPublicationId ? (
            <SparePartsLiveIsland
              publicationId={splPublicationId}
              productName={title}
              productSku={product.sku}
            />
          ) : null}
        </div>
      </main>
      <Footer />
    </div>
  );
}
