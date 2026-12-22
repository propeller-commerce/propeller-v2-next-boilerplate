'use client';

import React, { createContext, useContext, useCallback, useEffect, useSyncExternalStore, ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { getLanguagePrefix, stripLanguagePrefix, detectLanguageFromPath, isShopLanguage } from '@/data/config';
import { localPath } from '@/lib/http/localPath';
import { queryForLanguageSwitch } from '@/lib/listingParams';

const STORAGE_KEY = 'preferred_language';
const DEFAULT_LANGUAGE = process.env.NEXT_PUBLIC_DEFAULT_LANGUAGE || 'NL';

/** Mirror the choice into a cookie — Server Components can't read localStorage. */
function writeLanguageCookie(value: string): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${STORAGE_KEY}=${value}; path=/; max-age=31536000; samesite=lax`;
}

interface LanguageContextType {
  language: string;
  setLanguage: (language: string, targetPath?: string) => void;
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

function subscribeToLanguageChange(callback: () => void) {
  const handler = () => callback();
  window.addEventListener('languageChanged', handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener('languageChanged', handler);
    window.removeEventListener('storage', handler);
  };
}

function readLanguageCookie(): string | undefined {
  const value = document.cookie.match(/(?:^|;\s*)preferred_language=([^;]+)/)?.[1]?.toUpperCase();
  return isShopLanguage(value) ? value : undefined;
}

function getLanguageSnapshot(): string {
  try {
    // A prefixed URL is authoritative; otherwise fall back to the cookie so the
    // choice survives navigation to unprefixed routes. The server resolves the
    // same order, so this matches what it rendered.
    const fromPath = detectLanguageFromPath(window.location.pathname);
    if (fromPath !== DEFAULT_LANGUAGE) return fromPath;
    return readLanguageCookie() || DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

export const LanguageProvider: React.FC<{ children: ReactNode; initialLanguage?: string }> = ({
  children,
  initialLanguage,
}) => {
  // Must match what the server rendered, or hydration falls back to default.
  const serverSnapshot = useCallback(
    () => (initialLanguage || DEFAULT_LANGUAGE).toUpperCase(),
    [initialLanguage],
  );
  const language = useSyncExternalStore(
    subscribeToLanguageChange,
    getLanguageSnapshot,
    serverSnapshot,
  );

  // Sync storage from a PREFIXED url only (a deep link or a soft navigation to /en/...). An
  // unprefixed path is the default language for that request, not a choice —
  // syncing from it reset the preference on every navigation.
  const pathname = usePathname();
  useEffect(() => {
    const urlLang = detectLanguageFromPath(window.location.pathname);
    if (urlLang === DEFAULT_LANGUAGE) return;
    const storedLang = localStorage.getItem(STORAGE_KEY) || DEFAULT_LANGUAGE;
    if (urlLang !== storedLang) {
      localStorage.setItem(STORAGE_KEY, urlLang);
      writeLanguageCookie(urlLang);
      window.dispatchEvent(new CustomEvent('languageChanged', { detail: urlLang }));
    }
  }, [pathname]);

  // `targetPath` (unprefixed) navigates somewhere other than the current page.
  const setLanguage = useCallback((value: string, targetPath?: string) => {
    // A language the shop doesn't ship (a contact's NL profile on an EN/FR shop) has no route.
    if (!isShopLanguage(value)) return;
    // The language on screen (URL prefix, else cookie): localStorage can disagree with it.
    const prev = getLanguageSnapshot();
    localStorage.setItem(STORAGE_KEY, value);
    writeLanguageCookie(value);

    // Navigate, not replaceState — SSR content is fetched per request language.
    if (prev !== value && typeof window !== 'undefined') {
      // A target from a URL parameter (magic-login's ?redirect=) must stay on this site.
      const basePath = (targetPath && localPath(targetPath)) || stripLanguagePrefix(window.location.pathname);
      const newPrefix = getLanguagePrefix(value);
      const newPath = basePath === '/' && newPrefix ? newPrefix : newPrefix + basePath;
      const search = targetPath ? '' : queryForLanguageSwitch(window.location.search);
      window.location.assign((newPath || '/') + search);
      return;
    }

    window.dispatchEvent(new CustomEvent('languageChanged', { detail: value }));
  }, []);

  return (
    <LanguageContext.Provider value={{ language, setLanguage }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = (): LanguageContextType => {
  const context = useContext(LanguageContext);
  if (context === undefined) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
};
