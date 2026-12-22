import type { Metadata } from "next";
import { Inter } from "next/font/google";
import Script from "next/script";
// Package stylesheet first so the host's globals.css can override theme tokens.
// The package bundles every Tailwind utility its components reference
// (`bg-card`, `text-foreground`, etc.) — without this they'd be absent from
// the consumer's CSS because Tailwind doesn't scan `node_modules`.
import "@propeller-commerce/propeller-v2-react-ui/styles.css";
import "./globals.css";
import { AuthProvider } from "@/context/AuthContext";
import { CartProvider } from "@/context/CartContext";
import { GlobalProvider } from "@/context/GlobalContext";
import { CompanyProvider } from "@/context/CompanyContext";
import { PriceProvider } from "@/context/PriceContext";
import { LanguageProvider } from "@/context/LanguageContext";
import { BaseCategoryProvider } from "@/context/BaseCategoryContext";
import { resolveAnonymousUserId, resolveBaseCategoryId, resolveRequestLanguage } from "@/lib/server";
import { config } from "@/data/config";
import { TranslationsProvider } from "@/lib/i18n/client";
import { getTranslations } from "@/lib/i18n/server";
import PropellerHostBridge from "@/components/layout/PropellerHostBridge";
import GoogleTags from '@/components/tracking/GoogleTags';
import ScrollReset from "@/components/layout/ScrollReset";
import { Toaster } from "react-hot-toast";
import { cookies, headers } from "next/headers";
import { getGlobal } from "@/lib/cms";
import { CmsAdapterProvider } from "@propeller-commerce/propeller-v2-cms-react";
import { PREPR_ENABLED } from "@/lib/preprEvent";
import PreprSegmentsSync from "@/components/cms/PreprSegmentsSync";
import PreprPreviewBar from "@/components/cms/PreprPreviewBar";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
});

// Prepr tracking pixel token. The pixel manages the __prepr_uid visitor cookie;
// per-page content events are fired by <PreprTrack> (View for pages/posts, Tag
// for category interest) so Prepr can attribute engagement to the visitor and
// build behavioral segments. Only mounted when Prepr is the active CMS.
const PREPR_TRACKING_TOKEN = process.env.NEXT_PUBLIC_PREPR_TRACKING_TOKEN;

/**
 * A static `metadata` export serves the same title and description to every
 * locale — wrong for search engines and for anything that unfurls a shared
 * link. Resolve the request's language the same way the layout below does for
 * `<html lang>` and read the strings from that locale.
 */
export async function generateMetadata(): Promise<Metadata> {
  const language = await resolveRequestLanguage();
  const t = getTranslations(language, 'Metadata');
  const siteName = t.title || 'Propeller E-commerce';
  return {
    // `template` appends the shop name to every page that sets its own title,
    // so routes only carry their own name; `default` covers pages that set none.
    title: { default: siteName, template: `%s | ${siteName}` },
    description: t.description || 'Next.js e-commerce powered by Propeller SDK',
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Resolved server-side because only the server can reach the channel: the id
  // is NEXT_PUBLIC_BASE_CATEGORY_ID when set, else `channel(...).catalogRootId`.
  // Seeded to the client so components that fetch the menu themselves (every
  // page rendering `<Header />` rather than `<HeaderServer />`) ask for the same
  // category the server does, instead of guessing a literal.
  const [globalData, cookieStore, baseCategoryId, initialLanguage, anonymousUserId] = await Promise.all([
    getGlobal(),
    cookies(),
    resolveBaseCategoryId(),
    // Same resolver every page uses, so `<html lang>` and the client
    // provider can never disagree with what the page fetched.
    resolveRequestLanguage(),
    // Channel-only value, so the client cannot resolve it: it scopes logged-out
    // listing queries to the channel's anonymous user, matching what the SSR
    // seed already sends.
    resolveAnonymousUserId(),
  ]);
  // Seed the price preference from the cookie so SSR and the first client
  // snapshot agree — without this, users see a flash on first paint while
  // React hydrates and reads the cookie. The shop default (`config.includeVAT`)
  // applies when the cookie is absent.
  const includeTaxCookie = cookieStore.get('price_include_tax')?.value;
  const initialIncludeTax =
    includeTaxCookie === undefined ? config.includeVAT : includeTaxCookie === '1';
  // Seeds isAuthenticated so nothing acts as a guest while the signed-in user loads.
  const hasSession = !!cookieStore.get('access_token')?.value?.trim();
  // This response's CSP nonce (proxy.ts): our own inline scripts carry it, or the browser blocks them.
  const nonce = (await headers()).get('x-nonce') ?? undefined;

  return (
    <html lang={initialLanguage.toLowerCase()}>
      <body
        className={`${inter.variable} font-sans antialiased`}
      >
        {PREPR_ENABLED && PREPR_TRACKING_TOKEN ? (
          <Script id="prepr-tracking" strategy="afterInteractive" nonce={nonce}>
            {`!function(e,t,p,r,n,a,s){e[r]||((n=e[r]=function(){n.process?n.process.apply(n,arguments):n.queue.push(arguments)}).queue=[],n.t=+new Date,(a=t.createElement(p)).async=1,a.src="https://cdn.tracking.prepr.io/js/prepr_v2.min.js?t="+864e5*Math.ceil(new Date/864e5),(s=t.getElementsByTagName(p)[0]).parentNode.insertBefore(a,s))}(window,document,"script","prepr"),prepr("init","${PREPR_TRACKING_TOKEN}"),prepr("event","pageload");`}
          </Script>
        ) : null}
        <GoogleTags nonce={nonce} />
        {PREPR_ENABLED ? <PreprPreviewBar /> : null}
        {/* CMS adapter for client islands' optional `useCms()`. nextDemo fetches
            all CMS content server-side (Server Components call getPage/getArticle
            directly), so no client adapter is supplied — `null` is the documented
            value for server-fetched shops; `useCms()` returns null on the client. */}
        <ScrollReset />
        <CmsAdapterProvider adapter={null}>
        <AuthProvider hasSession={hasSession}>
          <CompanyProvider>
            {PREPR_ENABLED ? <PreprSegmentsSync /> : null}
            <PriceProvider initialIncludeTax={initialIncludeTax}>
            <LanguageProvider initialLanguage={initialLanguage}>
            <BaseCategoryProvider baseCategoryId={baseCategoryId}>
            <TranslationsProvider>
            <PropellerHostBridge anonymousUserId={anonymousUserId}>
            <CartProvider>
              <GlobalProvider globalData={globalData}>
                {children}
              </GlobalProvider>
              {/* Clears the sticky header (which publishes its measured height
                  as `--header-h`) and sits above the header's own dropdowns
                  (z-60) and the cart sidebar (z-70). */}
              <Toaster
                position="top-center"
                reverseOrder={false}
                containerStyle={{ top: 'calc(var(--header-h, 0px) + 1rem)', zIndex: 100000 }}
              />
            </CartProvider>
            </PropellerHostBridge>
            </TranslationsProvider>
            </BaseCategoryProvider>
            </LanguageProvider>
            </PriceProvider>
          </CompanyProvider>
        </AuthProvider>
        </CmsAdapterProvider>
      </body>
    </html>
  );
}
