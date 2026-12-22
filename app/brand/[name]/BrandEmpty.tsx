'use client';

import { useParams, useRouter } from 'next/navigation';
import { GridTitle } from '@propeller-commerce/propeller-v2-react-ui/pure';
import { localizeHref } from '@/data/config';
import { useLanguage } from '@/context/LanguageContext';
import { useTranslations } from '@/lib/i18n/client';
import { decodeBrand } from './decodeBrand';

/** The brand's empty state; without `brand` (the 404 page) it reads the name from the route. */
export default function BrandEmpty({
  brand,
  withTitle = false,
}: {
  brand?: string;
  withTitle?: boolean;
}) {
  const router = useRouter();
  const params = useParams<{ name?: string }>();
  const { language } = useLanguage();
  const searchLabels = useTranslations('Search');
  const notFoundLabels = useTranslations('NotFound');
  // Trimmed for display; a blank name gets the generic 404 heading.
  const name = (brand ?? decodeBrand(params?.name ?? '')).trim();

  return (
    <>
      {withTitle && name ? (
        <GridTitle title={`${searchLabels.brandTitle || 'Brand'} "${name}"`} />
      ) : null}
      <div className="propeller-brand-empty flex flex-col items-center justify-center text-center py-16 px-4 bg-card rounded-container border border-border">
        <h2 className="text-xl font-semibold text-foreground mb-2">
          {name
            ? `${searchLabels.brandEmptyTitle || 'No products found for brand'} "${name}"`
            : notFoundLabels.title || 'Page Not Found'}
        </h2>
        <p className="text-sm text-muted-foreground mb-6 max-w-md">
          {name
            ? searchLabels.brandEmptyBrowse || 'Browse our other products from the homepage.'
            : notFoundLabels.message}
        </p>
        <button
          type="button"
          className="inline-flex items-center justify-center px-4 py-2 rounded-control bg-primary text-primary-foreground hover:bg-primary/90 transition font-medium text-sm"
          onClick={() => router.push(localizeHref('/', language))}
        >
          {searchLabels.emptyGoHome || 'Go to homepage'}
        </button>
      </div>
    </>
  );
}
