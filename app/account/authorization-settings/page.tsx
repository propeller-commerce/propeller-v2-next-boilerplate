'use client';
import type { PurchaseAuthorizationConfig } from '@propeller-commerce/propeller-sdk-v2';

import { useAuth } from '@/context/AuthContext';
import { useCompany } from '@/context/CompanyContext';
import { useLanguage } from '@/context/LanguageContext';
import { PurchaseAuthorizationConfigurator } from '@propeller-commerce/propeller-v2-react-ui';
import { Contact, Customer, Company } from '@propeller-commerce/propeller-sdk-v2';
import { orderEditorGraphqlClient } from '@/lib/api';
import { useTranslations } from '@/lib/i18n/client';
import { track } from '@/lib/tracking';

export default function AuthorizationSettingsPage() {
    const { state, isAuthManagerForCompany } = useAuth();
    const { selectedCompany } = useCompany();
    const { language } = useLanguage();
    const purchaseAuthorizationConfiguratorLabels = useTranslations('PurchaseAuthorizationConfigurator');
    const t = useTranslations('Account');

    const isContact = (u: Contact | Customer | null): u is Contact =>
        u !== null && 'contactId' in u;

    const getActiveCompany = (): Company | null => {
        if (!state.user || !isContact(state.user)) return null;
        return selectedCompany ?? null;
    };

    const companyId = getActiveCompany()?.companyId;

    // Guard: only contacts with a companyId can access this page
    // Manager-only: the menu hides the link, and a typed URL is refused too.
    if (!state.isAuthenticated || !isContact(state.user) || !companyId || !isAuthManagerForCompany(state.user, companyId)) return null;

    return (
        <div className="space-y-6">
            <div className="flex items-center justify-between">
                <h1 className="text-3xl font-bold tracking-tight">
                    {t.authorizationSettingsTitle}
                </h1>
            </div>
            <PurchaseAuthorizationConfigurator
                graphqlClient={orderEditorGraphqlClient}
                labels={purchaseAuthorizationConfiguratorLabels}
                afterPurchaseAuthorizationCreate={(pac) => trackPac('created', pac)}
                afterPurchaseAuthorizationUpdate={(pac) => trackPac('updated', pac)}
                afterPurchaseAuthorizationDelete={(deleted) => {
                    if (deleted) trackPac('deleted', null);
                }}
                onContactLoginCreate={(contact) => contactLogin('POST', companyId, contact, language)}
                onContactLoginDelete={(contact) => contactLogin('DELETE', companyId, contact, language)}
            />
        </div>
    );
}

/**
 * Create (POST) or remove (DELETE) a contact's login. The server checks that the viewer manages
 * the company before it uses the elevated key: app/api/account/contact-login.
 */
async function contactLogin(
    method: 'POST' | 'DELETE',
    companyId: number,
    contact: Contact,
    language: string
): Promise<{ mailSent?: boolean }> {
    const send = () =>
        fetch('/api/account/contact-login', {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ companyId, contactId: contact.contactId, language }),
        });
    let res = await send();
    // An access token that expired while the page sat open: refresh once, as the /api/graphql proxy does.
    if (res.status === 401 && (await fetch('/api/auth/refresh', { method: 'POST' })).ok) res = await send();
    if (!res.ok) throw new Error(`contact login ${res.status}`);
    // { mailSent: false } tells the configurator the set-password mail didn't go out.
    return res.json();
}

/**
 * Procurement rules changing is a maturing buying process, which typically
 * precedes larger orders. One event with an `action` prop rather than
 * three: nobody will ever filter created vs updated separately here.
 */
function trackPac(
    action: 'created' | 'updated' | 'deleted',
    pac: PurchaseAuthorizationConfig | null
) {
    track(
        'propeller.purchase_authorization_config_changed',
        {
            action,
            role: pac?.purchaseRole ?? null,
            limit: pac?.authorizationLimit ?? null,
        },
        `pac_changed:${action}:${pac?.id ?? ''}:${Math.floor(Date.now() / 2000)}`
    );
}
