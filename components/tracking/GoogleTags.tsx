import Script from 'next/script';
import { GA4_ENABLED, GA4_MEASUREMENT_ID, GTM_CONTAINER_ID, GTM_MODE } from '@/lib/tracking/ga4';

/**
 * Loads Google's tags. Renders nothing when `USE_GA4` is off.
 *
 * A **Server Component** on purpose: injecting a script tag needs no client
 * JavaScript, so the snippet costs nothing in the bundle. The subscriber that
 * actually maps and pushes events is registered in `TrackingBridge`, which
 * already owns subscriber wiring.
 *
 * `afterInteractive` matches the Prepr pixel next to it in `app/layout.tsx`.
 * `beforeInteractive` is documented for critical scripts only, and analytics is
 * not that — the subscriber creates `window.dataLayer` itself, so events fired
 * before Google's script lands queue in the array rather than dropping.
 *
 * Each script carries the response's CSP nonce (`nonce`, from the layout), or the
 * browser blocks it; 'strict-dynamic' then trusts what they load. The host is
 * still allowlisted in `proxy.ts` for browsers without nonce support.
 *
 * The GTM loader is Google's nonce-aware snippet: it copies the page nonce onto
 * gtm.js, and GTM passes it on to the scripts it adds for Custom HTML tags.
 */
export default function GoogleTags({ nonce }: { nonce?: string }) {
  if (!GA4_ENABLED) return null;

  if (GTM_MODE) {
    return (
      <Script id="google-tag-manager" strategy="afterInteractive" nonce={nonce}>
        {`(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;var n=d.querySelector('[nonce]');n&&j.setAttribute('nonce',n.nonce||n.getAttribute('nonce'));f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${GTM_CONTAINER_ID}');`}
      </Script>
    );
  }

  return (
    <>
      <Script
        id="gtag-src"
        strategy="afterInteractive"
        nonce={nonce}
        src={`https://www.googletagmanager.com/gtag/js?id=${GA4_MEASUREMENT_ID}`}
      />
      <Script id="gtag-init" strategy="afterInteractive" nonce={nonce}>
        {/* `send_page_view: false` because we emit `page_view` ourselves from the
            route islands. Leaving it on double-counts the first page of every
            session, and the automatic one would miss client-side navigations
            anyway. */}
        {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${GA4_MEASUREMENT_ID}',{send_page_view:false});`}
      </Script>
    </>
  );
}
