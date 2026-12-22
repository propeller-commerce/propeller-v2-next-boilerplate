'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { CmsProductCards } from '@/lib/cms/types';
import { config } from '@/data/config';
import { loginHref } from '@/lib/loginReturn';
import { useTranslations } from '@/lib/i18n/client';
import { ProductSlider } from '@propeller-commerce/propeller-v2-react-ui';
import type { Product, Cluster } from '@propeller-commerce/propeller-sdk-v2';
import { useCart } from '@/context/CartContext';
import { useLanguage } from '@/context/LanguageContext';

export default function ProductCardsBlock({ block }: { block: CmsProductCards }) {
  const router = useRouter();
  const { cart, saveCart } = useCart();
  const { language } = useLanguage();
  const productSliderLabels = useTranslations('ProductSlider');
  const productCardLabels = useTranslations('ProductCard');
  const clusterCardLabels = useTranslations('ClusterCard');
  const addToCartLabels = useTranslations('AddToCart');
  const itemStockLabels = useTranslations('ItemStock');
  const productPriceLabels = useTranslations('ProductPrice');
  const cmsBlocksLabels = useTranslations('CmsBlocks');

  const productIds = block.products
    .map((p) => typeof p.productId === 'string' ? parseInt(p.productId, 10) : p.productId)
    .filter((id): id is number => id != null && !isNaN(id) && id > 0);

  return (
    <section className="bg-primary/5 py-16 lg:py-20">
      <div className="container-width">
        <div className="text-center mb-10">
          <h2 className="text-3xl font-bold">{block.title}</h2>
          {block.subtitle && (
            <p className="text-muted-foreground mt-2 max-w-2xl mx-auto">{block.subtitle}</p>
          )}
          {block.buttonText && block.buttonUrl && (
            <Link href={block.buttonUrl} className="inline-block mt-4 text-primary font-medium hover:underline">
              {block.buttonText}
            </Link>
          )}
        </div>

        {productIds.length > 0 ? (
          <ProductSlider
            labels={productSliderLabels}
            productCardLabels={productCardLabels}
            clusterCardLabels={clusterCardLabels}
            addToCartLabels={addToCartLabels}
            stockLabels={itemStockLabels}
            priceLabels={productPriceLabels}
            productIds={productIds.map(Number)}
            cartId={cart?.cartId}
            taxZone="NL"
            createCart={true}
            onCartCreated={(newCart) => saveCart(newCart)}
            afterAddToCart={(updatedCart) => saveCart(updatedCart)}
            onProductClick={(product: Product) => {
              router.push(config.urls.getProductUrl(product, language));
            }}
            onClusterClick={(cluster: Cluster) => {
              router.push(config.urls.getClusterUrl(cluster, language));
            }}
            onLoginClick={() => router.push(loginHref(language))}
          />
        ) : (
          <p className="text-muted-foreground text-center">{cmsBlocksLabels.noProductsConfigured}</p>
        )}
      </div>
    </section>
  );
}
