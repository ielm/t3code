import { initializeGTSPA } from "gt-react";
import portalEnCatalog from "virtual:portal-en-catalog";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "./locales";
import { rebrandCatalog } from "./portalBrand";

// Sentinel source locale distinct from "en" so GT looks up Portal's ~147 English overrides
// while keeping locale="en" for Intl formatting and falling back to source English otherwise.
const SOURCE_LOCALE_SENTINEL = "la";

async function loadTranslations(locale: string): Promise<unknown> {
  if (locale === DEFAULT_LOCALE) return portalEnCatalog;
  const module: { default: unknown } = await import(`./translations/${locale}.json`);
  return rebrandCatalog(module.default);
}

/** Sets up GT's singletons. `onLocaleRequest` receives GT's own locale changes. */
export function initializeI18n(onLocaleRequest: (locale: string) => void): void {
  void initializeGTSPA({
    defaultLocale: SOURCE_LOCALE_SENTINEL,
    locales: [...SUPPORTED_LOCALES],
    locale: DEFAULT_LOCALE,
    loadTranslations,
    // GT's default drops a catalog from its cache after 60 s; call-time `m()` reads that cache.
    cacheExpiryTime: null,
    _reload: (state) => onLocaleRequest(state.locale),
  });
}
