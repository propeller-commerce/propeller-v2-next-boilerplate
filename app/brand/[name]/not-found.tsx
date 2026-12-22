import HeaderServer from '@/components/layout/HeaderServer';
import Footer from '@/components/layout/Footer';
import BrandEmpty from './BrandEmpty';

/** 404 for a brand without products: same heading and empty state as the brand page. */
export default function BrandNotFound() {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <HeaderServer />
      <main className="flex-1 py-8">
        <div className="container-width propeller-brand-page">
          <BrandEmpty withTitle />
        </div>
      </main>
      <Footer />
    </div>
  );
}
