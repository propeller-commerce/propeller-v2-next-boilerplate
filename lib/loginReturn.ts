import { localizeHref, stripLanguagePrefix } from '@/data/config';
import { returnTarget, withReturnTo } from '@/lib/http/localPath';

/** The login URL that returns to the current page (path and query) afterwards. Browser only. */
export function loginHref(language?: string): string {
  return withReturnTo(localizeHref('/login', language), window.location.pathname + window.location.search);
}

/** The unprefixed path to land on after login: this page's `?redirect=` if safe, else `/account`. Browser only. */
export function loginReturnTarget(): string {
  return returnTarget(window.location.search, stripLanguagePrefix);
}

/** This page was opened with a `?redirect=` to return to. Browser only. */
export function hasLoginReturn(): boolean {
  return new URLSearchParams(window.location.search).has('redirect');
}
