import { isPortalThemeId, type PortalThemeId } from "@t3tools/shared/themePalettes";

import type { PortalThemeModule, PortalThemeSummary } from "../portalThemes";
import { PORTAL_THEME_INDEX, PORTAL_THEME_MODULES } from "../portalThemes.generated";

const summaries: ReadonlyMap<string, PortalThemeSummary> = new Map(
  PORTAL_THEME_INDEX.map((summary) => [summary.id, summary]),
);
const loaded = new Map<PortalThemeId, PortalThemeModule>();
const loading = new Map<PortalThemeId, Promise<PortalThemeModule>>();
const listeners = new Set<() => void>();

export function getPortalThemeSummary(themeId: string): PortalThemeSummary | null {
  return summaries.get(themeId) ?? null;
}

/** The theme's colors once its chunk has arrived; null until then, so callers never paint a stand-in. */
export function getLoadedPortalTheme(themeId: string): PortalThemeModule | null {
  return isPortalThemeId(themeId) ? (loaded.get(themeId) ?? null) : null;
}

/** Fetches the theme's chunk once; later calls share the promise, and listeners hear when it lands. */
export function loadPortalTheme(themeId: PortalThemeId): Promise<PortalThemeModule> {
  const ready = loaded.get(themeId);
  if (ready) return Promise.resolve(ready);
  const pending = loading.get(themeId);
  if (pending) return pending;
  const promise = PORTAL_THEME_MODULES[themeId]().then(
    (module) => {
      loaded.set(themeId, module);
      loading.delete(themeId);
      for (const listener of listeners) listener();
      return module;
    },
    (error: unknown) => {
      loading.delete(themeId);
      throw error;
    },
  );
  loading.set(themeId, promise);
  return promise;
}

/** Fires when a theme's chunk arrives, the same moment lookups start returning its colors. */
export function subscribeToPortalThemes(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
