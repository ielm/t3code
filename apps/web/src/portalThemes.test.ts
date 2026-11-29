import { describe, expect, it } from "vite-plus/test";
import {
  isPortalThemeId,
  PORTAL_THEME_IDS,
  RESERVED_THEME_IDS,
  THEME_COLOR_ROLES,
  themeSwatchOf,
  UNPUBLISHABLE_THEME_IDS,
  type ThemeColorRole,
} from "@t3tools/shared/themePalettes";

import { getLoadedPortalTheme, loadPortalTheme } from "./lib/portalThemeLoader";
import { PORTAL_SYNTAX_SCOPES } from "./portalThemes";
import { PORTAL_THEME_INDEX, PORTAL_THEME_MODULES } from "./portalThemes.generated";
import {
  getThemeColorsForMode,
  getThemeDefinition,
  getThemeModes,
  getThemeSummary,
  isReservedThemeId,
  loadThemeDefinition,
  PORTAL_THEME_PRESETS,
  themeColorToHex,
} from "./themePalette";

const HEX = /^#[0-9a-f]{6}$/;
const MODES = ["light", "dark"] as const;

function contrastRatio(first: string, second: string): number {
  const luminance = (value: string) => {
    const hex = themeColorToHex(value);
    if (!hex) throw new Error(`Expected a theme color, received ${value}`);
    return [1, 3, 5]
      .map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255)
      .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4))
      .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index]!, 0);
  };
  const lighter = Math.max(luminance(first), luminance(second));
  const darker = Math.min(luminance(first), luminance(second));
  return (lighter + 0.05) / (darker + 0.05);
}

const GUARANTEED_PAIRS: ReadonlyArray<[ink: ThemeColorRole, surface: ThemeColorRole]> = [
  ["text", "canvas"],
  ["textMuted", "canvas"],
  ["toolbarForeground", "toolbar"],
  ["sidebarForeground", "sidebar"],
  ["codeForeground", "codeBackground"],
  ["terminalForeground", "terminalBackground"],
  ["accentForeground", "accent"],
  ["messageActionForeground", "messageAction"],
  ["messageForeground", "messageSurface"],
  ["accentSurfaceForeground", "accentSurface"],
  ["secondaryForeground", "secondary"],
  ["mutedForeground", "muted"],
  ["errorForeground", "errorSurface"],
  ["warningForeground", "warningSurface"],
  ["searchMatchForeground", "searchMatchBackground"],
  ["searchMatchActiveForeground", "searchMatchActiveBackground"],
];

describe("Portal built-in themes", () => {
  it("indexes all 30 built-in themes as shared reserved ids", () => {
    expect(PORTAL_THEME_PRESETS).toBe(PORTAL_THEME_INDEX);
    expect(PORTAL_THEME_INDEX.map((theme) => theme.id)).toEqual([...PORTAL_THEME_IDS]);
    expect(Object.keys(PORTAL_THEME_MODULES)).toEqual([...PORTAL_THEME_IDS]);
    expect(PORTAL_THEME_IDS.length).toBe(30);
    for (const id of PORTAL_THEME_IDS) {
      expect(isPortalThemeId(id)).toBe(true);
      expect(isReservedThemeId(id), id).toBe(true);
      expect(RESERVED_THEME_IDS.has(id), id).toBe(true);
      expect(UNPUBLISHABLE_THEME_IDS.has(id), id).toBe(true);
    }
    for (const id of ["t3-chat", "grove", "ocean", "ember", "iris"]) {
      expect(isPortalThemeId(id), id).toBe(false);
    }
  });

  it("answers from the index before a theme's colors load, then from its chunk", async () => {
    expect(getLoadedPortalTheme("nightfox")).toBeNull();
    expect(getThemeDefinition("nightfox")).toBeNull();
    const summary = getThemeSummary("nightfox")!;
    expect(summary.modes).toEqual(["light", "dark"]);
    expect(summary.swatches.dark?.canvas).toBe("#192330");

    const definition = await loadThemeDefinition("nightfox");
    expect(definition).toBe(getThemeDefinition("nightfox"));
    expect(definition).toBe(getLoadedPortalTheme("nightfox")?.theme);
    expect(getThemeColorsForMode(definition!, "dark")?.canvas).toBe("#192330");
  });

  it("fills every role, scope, and ANSI slot with a hex color in both modes", async () => {
    const modules = await Promise.all(PORTAL_THEME_IDS.map((id) => loadPortalTheme(id)));
    PORTAL_THEME_IDS.forEach((id, index) => {
      const { theme, syntax, terminal } = modules[index]!;
      expect(theme.id).toBe(id);
      expect(getThemeDefinition(id)).toBe(theme);
      expect(getThemeModes(theme)).toEqual(["light", "dark"]);
      const summary = PORTAL_THEME_INDEX[index]!;
      expect(summary).toMatchObject({
        id,
        label: theme.label,
        appearance: theme.appearance,
        modes: ["light", "dark"],
      });
      expect(summary.collection).toEqual(theme.collection);
      for (const mode of MODES) {
        const colors = getThemeColorsForMode(theme, mode)!;
        for (const role of THEME_COLOR_ROLES) {
          expect(colors[role], `${id} ${mode} ${role}`).toMatch(HEX);
        }
        expect(summary.swatches[mode], `${id} ${mode} swatch`).toEqual(themeSwatchOf(colors));
        expect(syntax[mode].background).toBe(colors.codeBackground);
        expect(syntax[mode].foreground).toBe(colors.codeForeground);
        for (const scope of PORTAL_SYNTAX_SCOPES) {
          expect(syntax[mode].scopes[scope], `${id} ${mode} ${scope}`).toMatch(HEX);
        }
        expect(terminal[mode].length).toBe(16);
        for (const color of terminal[mode]) expect(color, `${id} ${mode} ansi`).toMatch(HEX);
        for (const [ink, surface] of GUARANTEED_PAIRS) {
          expect(
            contrastRatio(colors[ink], colors[surface]),
            `${id} ${mode} ${ink} on ${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  });

  it("groups a family's variants in a collection with the base theme first", () => {
    const family = PORTAL_THEME_INDEX.filter((theme) => theme.collection?.id === "tokyo-night");
    expect(family.map((theme) => theme.id)).toEqual([
      "tokyo-night",
      "tokyo-night-moon",
      "tokyo-night-storm",
    ]);
    expect(family[0]?.collection).toEqual({ id: "tokyo-night", label: "Tokyo Night" });
    const first = PORTAL_THEME_INDEX.findIndex((theme) => theme.id === "tokyo-night");
    expect(PORTAL_THEME_INDEX.slice(first, first + 3)).toEqual(family);
    expect(getThemeSummary("dracula")?.collection).toBeUndefined();
    expect(getThemeSummary("rose-pine")?.appearance).toBe("light");
  });
});
