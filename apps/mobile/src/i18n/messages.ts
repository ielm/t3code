import { getCurrentMessages, mFallback, type M } from "gt-react-native";

import { rebrandProductCopy } from "./portalBrand";

export type MessageResolver = M;

let portalRebrandEnabled = false;

/** Called when mobile i18n starts so UI copy resolves T3 branding as Portal in English too. */
export function enablePortalRebrand(): void {
  portalRebrandEnabled = true;
}

/**
 * Resolves a `msg()` message in the language on screen, at call time. For code outside React
 * (alerts, stores, notifications). Components use `useMessages()` so they re-render on a switch.
 * English when no I18nProvider is mounted, which is also all a unit test without one gets.
 */
export const m = ((message, values) => {
  const resolved = (getCurrentMessages() ?? mFallback)(message, values);
  return typeof resolved === "string" && portalRebrandEnabled
    ? rebrandProductCopy(resolved)
    : resolved;
}) as M;
