'use client';
import { track } from '@/lib/tracking';

import { useRef } from 'react';
import { useRouter } from 'next/navigation';
import Header from '@/components/layout/Header';
import Footer from '@/components/layout/Footer';
import { useAuth } from '@/context/AuthContext';
import { useCompany } from '@/context/CompanyContext';
import { useLanguage } from '@/context/LanguageContext';
import { useCart } from '@/context/CartContext';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { RegisterForm, type RegisterSubmitRequest } from '@propeller-commerce/propeller-v2-react-ui';
import { services } from '@/lib/api';
import { useTranslations } from '@/lib/i18n/client';
import { Cart, Company, Contact, Customer } from '@propeller-commerce/propeller-sdk-v2';
import { localizeHref, config } from '@/data/config';
import { pickUserHint } from '@/lib/userHint';
import { fetchActiveCart } from '@propeller-commerce/propeller-v2-react-ui';
import { mergeAnonymousCart } from '@propeller-commerce/propeller-v2-react-ui';
import { initCart } from '@propeller-commerce/propeller-v2-react-ui';
import { getCountries } from '@/data/countries';
import { registerOnServer } from '@/lib/auth/registerOnServer';

export default function RegisterPage() {
  const { state, updateUser } = useAuth();
  const { setSelectedCompany } = useCompany();
  const { language } = useLanguage();
  // `RegisterForm` takes a `{ code: name }` map; `getCountries` is the shop's
  // localized source of truth, shared with the address and order pages.
  const countryOptions = Object.fromEntries(
    getCountries(language).map((country) => [country.code, country.name])
  );
  const { cart, saveCart, clearCart } = useCart();
  const registerFormLabels = useTranslations('RegisterForm');
  const t = useTranslations('AuthPages');
  const router = useRouter();
  // The account type, also when the new account is not signed in (no user comes back).
  const submittedType = useRef<RegisterSubmitRequest['userType']>('Customer');

  return (
    <div className="min-h-screen flex flex-col bg-muted/30">
      <Header />
      <main className="flex-1 flex items-center justify-center py-12">
        <Card className="w-full max-w-6xl mx-auto shadow-lg">
          {state.isAuthenticated ? (
            <>
              <CardHeader className="space-y-1 text-center">
                <CardTitle as="h1" className="text-2xl font-bold">{t.alreadyLoggedIn}</CardTitle>
                <CardDescription>
                  {t.alreadyLoggedInDesc}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <Button className="w-full" onClick={() => router.push(localizeHref('/account', language))}>
                  {t.goToAccount}
                </Button>
                <Button variant="outline" className="w-full" onClick={() => router.push(localizeHref('/', language))}>
                  {t.goToHome}
                </Button>
              </CardContent>
            </>
          ) : (
            <>
              <CardHeader className="space-y-1 text-center">
                <CardTitle as="h1" className="text-2xl font-bold">{t.createAccount}</CardTitle>
                <CardDescription>
                  {t.createAccountDesc}
                </CardDescription>
              </CardHeader>

              <CardContent>
                <RegisterForm
                  labels={registerFormLabels}
                  title=""
                  buttonText={registerFormLabels.submitButton}
                  requiredFields={['firstName', 'lastName']}
                  onLoginClick={() => router.push(localizeHref('/login', language))}
                  automaticLogin={true}
                  cart={cart as Cart | null}
                  /* The same localized list every other country dropdown in the
                     shop reads. This used to be six English literals inline, so
                     a fully Dutch form offered "Netherlands" under "Land". */
                  countries={countryOptions}
                  preferredLanguage={language}
                  // Registers in /api/register: no registration call from the browser, no token in JS.
                  onRegisterSubmit={(request) => {
                    submittedType.current = request.userType;
                    return registerOnServer(request, localizeHref('/account', language));
                  }}
                  afterRegistration={async (user, _accessToken, _refreshToken, _expiresAt, anonymousCart) => {
                    // Two events, deliberately: B2B registration is often a
                    // REQUEST pending approval, so an account that never goes
                    // live must not be reported as a conversion. `sign_up` is
                    // emitted only on the automatic-login path, where the
                    // account demonstrably exists and works.
                    const accountType = submittedType.current === 'Contact' ? 'contact' : 'customer';
                    track(
                      'registration_submitted',
                      { account_type: accountType, requires_approval: !user },
                      `registration_submitted:${accountType}:${Math.floor(Date.now() / 5000)}`
                    );
                    if (user) {
                      track(
                        'sign_up',
                        { method: 'password', account_type: accountType },
                        `sign_up:${accountType}:${Math.floor(Date.now() / 5000)}`
                      );
                    }

                    // No user: registered but not signed in (no auto-login, or the
                    // account awaits approval). Send them to the login page.
                    if (!user) {
                      router.push(localizeHref('/login', language));
                      return;
                    }

                    // Persist ONLY the thin hint — never the PII-bearing Contact.
                    // Matches AuthService/refreshUser/updateUser; full profile is
                    // re-fetched via getViewer() on mount. See lib/userHint.ts.
                    const hint = pickUserHint(user);
                    if (hint) localStorage.setItem('user', JSON.stringify(hint));
                    updateUser(user);

                    const company = (user as Contact).company;
                    if (company) {
                      setSelectedCompany(company as Company);
                    }

                    // /api/register already set the httpOnly session cookies.
                    if (typeof window !== 'undefined') {
                      window.dispatchEvent(new CustomEvent('userLoggedIn'));
                    }

                    let targetCart = await fetchActiveCart({
                      services,
                      user: user as Contact | Customer,
                      companyId: company?.companyId,
                      language,
                      imageSearchFilters: config.imageSearchFiltersGrid,
                      imageVariantFilters: config.imageVariantFiltersSmall,
                    });

                    if (anonymousCart?.items?.length) {
                      if (!targetCart) {
                        targetCart = await initCart({
                          services,
                          user: user as Contact | Customer,
                          companyId: company?.companyId,
                          language,
                          imageSearchFilters: config.imageSearchFiltersGrid,
                          imageVariantFilters: config.imageVariantFiltersSmall,
                        });
                      }
                      const merged = await mergeAnonymousCart({
                        services,
                        targetCartId: targetCart.cartId,
                        anonymousCart,
                        language,
                        imageSearchFilters: config.imageSearchFiltersGrid,
                        imageVariantFilters: config.imageVariantFiltersSmall,
                      });
                      if (merged) targetCart = merged;

                      if (anonymousCart.cartId && anonymousCart.cartId !== targetCart.cartId) {
                        try {
                          await services.cart.deleteCart({ id: anonymousCart.cartId });
                        } catch (e) {
                          console.error('[auth] Failed to delete anonymous cart', e);
                        }
                      }
                    }

                    if (targetCart) saveCart(targetCart);
                    else clearCart();

                    router.push(localizeHref('/account', language));
                  }}
                />
              </CardContent>
            </>
          )}
        </Card>
      </main>
      <Footer />
    </div>
  );
}
