import { resolveLocaleSelection } from "@t3tools/client-runtime/locales";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { getNativeLocales, GTProvider, initializeGT, useLocale } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { mobilePreferencesAtom } from "../state/preferences";
import { FormattingLocaleContext } from "./formattingLocale";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "./locales";
import { enablePortalRebrand } from "./messages";
import { rebrandCatalog, rebrandEnglishOverrides } from "./portalBrand";

// Sentinel source locale distinct from "en" so GT looks up Portal's English overrides
// while keeping locale="en" for Intl formatting and falling back to source English otherwise.
const SOURCE_LOCALE_SENTINEL = "la";

// Committed catalogs, so forks and offline installs never reach GT's CDN.
// Required on demand: Metro runs every statically imported module at startup, and only one
// locale's catalog is ever used.
const CATALOGS: Readonly<Record<string, () => unknown>> = {
  en: () => require("./translations/en.json"),
  es: () => require("./translations/es.json"),
  zh: () => require("./translations/zh.json"),
  "pt-BR": () => require("./translations/pt-BR.json"),
  fr: () => require("./translations/fr.json"),
  de: () => require("./translations/de.json"),
  ja: () => require("./translations/ja.json"),
  ko: () => require("./translations/ko.json"),
  pl: () => require("./translations/pl.json"),
  ru: () => require("./translations/ru.json"),
  sv: () => require("./translations/sv.json"),
};

enablePortalRebrand();

initializeGT({
  defaultLocale: SOURCE_LOCALE_SENTINEL,
  locales: [...SUPPORTED_LOCALES],
  loadTranslations: async (locale: string) => {
    const raw = CATALOGS[locale]?.();
    if (!raw) return {};
    return locale === DEFAULT_LOCALE ? rebrandEnglishOverrides(raw) : rebrandCatalog(raw);
  },
});

export function useLanguagePreference(): string {
  const preferences = useAtomValue(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences)
    ? (preferences.value.language ?? DEFAULT_LOCALE)
    : DEFAULT_LOCALE;
}

/** Translates the app into the saved language; "system" follows the device. Mounted once in App. */
export function I18nProvider(props: { readonly children: ReactNode }) {
  const { catalogLocale, formattingLocale } = resolveLocaleSelection(
    useLanguagePreference(),
    // The device languages, not GT's getLocale(): that answers with the language on screen.
    getNativeLocales(),
    SUPPORTED_LOCALES,
    DEFAULT_LOCALE,
  );
  return (
    <GTProvider locale={catalogLocale} fallback={<View className="flex-1 bg-screen" />}>
      <DisplayedLocale catalogLocale={catalogLocale} formattingLocale={formattingLocale}>
        {props.children}
      </DisplayedLocale>
    </GTProvider>
  );
}

/**
 * GT keeps the current language on screen while another one's catalog loads, or when it fails to.
 * Dates follow the language on screen, not the one that was asked for.
 */
function DisplayedLocale(props: {
  readonly catalogLocale: string;
  readonly formattingLocale: string;
  readonly children: ReactNode;
}) {
  const displayedLocale = useLocale();
  const [formattingLocale, setFormattingLocale] = useState(props.formattingLocale);
  if (displayedLocale === props.catalogLocale && formattingLocale !== props.formattingLocale) {
    setFormattingLocale(props.formattingLocale);
  }
  return (
    <FormattingLocaleContext value={formattingLocale}>{props.children}</FormattingLocaleContext>
  );
}
