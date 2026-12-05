import { describe, expect, it } from "vite-plus/test";

import { applyThemeColorPreview, applyThemePalette, getStandardThemeColors } from "../themePalette";
import { getAppliedThemeId } from "./appliedTheme";
import { DIFF_THEME_NAMES, resolveDiffThemeName } from "./diffRendering";
import { portalSyntaxThemeName, zedThemeOf } from "./portalSyntaxTheme";
import { loadPortalTheme } from "./portalThemeLoader";

describe("Portal syntax themes", () => {
  it("highlights in the painted theme's own colors and keeps the stock pair for every other theme", async () => {
    await loadPortalTheme("tokyo-night");
    expect(applyThemePalette("tokyo-night", "dark")).toBe(true);
    expect(resolveDiffThemeName("dark")).toBe("portal:tokyo-night:dark");
    expect(resolveDiffThemeName("light")).toBe("portal:tokyo-night:light");

    // A theme whose colors have not arrived leaves the painted one in place.
    expect(applyThemePalette("dracula", "dark")).toBe(false);
    expect(getAppliedThemeId()).toBe("tokyo-night");
    expect(resolveDiffThemeName("dark")).toBe("portal:tokyo-night:dark");

    expect(applyThemePalette("ocean", "dark")).toBe(true);
    expect(resolveDiffThemeName("dark")).toBe(DIFF_THEME_NAMES.dark);

    applyThemePalette("system", "light");
    expect(resolveDiffThemeName("light")).toBe(DIFF_THEME_NAMES.light);

    await loadPortalTheme("nord");
    applyThemePalette("nord", "light");
    applyThemeColorPreview(getStandardThemeColors("light"), "light", undefined);
    expect(resolveDiffThemeName("light")).toBe(DIFF_THEME_NAMES.light);
  });

  it("maps syntax scopes onto Highlights Zed token names with font styles", async () => {
    const syntax = (await loadPortalTheme("tokyo-night")).syntax.dark;
    const name = portalSyntaxThemeName("tokyo-night", "dark");
    const zed = zedThemeOf(name, "dark", syntax);
    expect(zed.name).toBe(name);
    expect(zed.appearance).toBe("dark");
    expect(zed.style["editor.background"]).toBe(syntax.background);
    expect(zed.style["editor.foreground"]).toBe(syntax.foreground);
    expect(zed.style["editor.active_line.background"]).toBe(syntax.lineHighlight);
    expect(zed.style.players).toEqual([{ selection: syntax.selection }]);
    const scopes = zed.style.syntax!;
    expect(scopes.keyword).toEqual({ color: syntax.scopes.keyword });
    expect(scopes["keyword.operator"]).toEqual({ color: syntax.scopes.operator });
    expect(scopes.boolean).toEqual({ color: syntax.scopes.constant });
    expect(scopes["string.regex"]).toEqual({ color: syntax.scopes.regex });
    expect(scopes["string.escape"]).toEqual({ color: syntax.scopes.escape });
    expect(scopes["variable.parameter"]).toEqual({ color: syntax.scopes.parameter });
    expect(scopes["selector.class"]).toEqual({ color: syntax.scopes.attribute });
    expect(scopes.comment).toEqual({ color: syntax.scopes.comment, font_style: "italic" });
    expect(scopes.title).toEqual({ color: syntax.scopes.heading, font_weight: 700 });
    expect(scopes.emphasis).toEqual({ color: syntax.scopes.emphasis, font_style: "italic" });
    expect(scopes["emphasis.strong"]).toEqual({ color: syntax.scopes.emphasis, font_weight: 700 });
    expect(scopes["diff.plus"]).toEqual({ color: syntax.scopes.inserted });
    expect(scopes["diff.minus"]).toEqual({ color: syntax.scopes.deleted });
    expect(scopes.namespace).toBeUndefined();
    expect(scopes["text.literal"]).toBeUndefined();
  });
});
