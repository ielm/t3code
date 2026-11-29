import { describe, expect, it } from "vite-plus/test";

import { getAppliedThemeId } from "../lib/appliedTheme";
import { PORTAL_THEME_INDEX } from "../portalThemes.generated";
import { loadThemeDefinition } from "../themePalette";

const root = document.documentElement;
const paintedCanvas = () => root.style.getPropertyValue("--app-theme-canvas");
const canvasOf = (id: string) =>
  PORTAL_THEME_INDEX.find((theme) => theme.id === id)!.swatches.dark!.canvas;
const STORAGE_KEYS = ["t3code:theme", "t3code:theme-appearance-mode", "t3code:theme-halves:v1"];

// The module paints the stored preference as it loads, as at boot. The theme's chunk is a
// fetch away, so it cannot have arrived by the time the import settles: this is what the splash covers.
for (const key of STORAGE_KEYS) window.localStorage.removeItem(key);
window.localStorage.setItem("t3code:theme", "tokyo-night");
window.localStorage.setItem("t3code:theme-appearance-mode", "dark");
const { getThemeSnapshot, setTheme, whenThemeApplied } = await import("./useTheme");
const beforeLoad = {
  applied: getAppliedThemeId(),
  themeId: root.dataset.themeId,
  canvas: paintedCanvas(),
};

describe("built-in Portal themes load on demand", () => {
  it("paints the stored theme once its colors arrive, with nothing painted in between", async () => {
    expect(beforeLoad).toEqual({ applied: null, themeId: undefined, canvas: "" });

    await whenThemeApplied();

    expect(getAppliedThemeId()).toBe("tokyo-night");
    expect(root.dataset.themeId).toBe("tokyo-night");
    expect(root.classList.contains("dark")).toBe(true);
    expect(paintedCanvas()).toBe(canvasOf("tokyo-night"));
    expect(getThemeSnapshot().theme).toBe("tokyo-night");
  });

  it("switches whole: the painted theme stays until the picked theme's colors land", async () => {
    expect(setTheme("dracula")).toBe(true);
    expect(window.localStorage.getItem("t3code:theme")).toBe("dracula");
    expect(getAppliedThemeId()).toBe("tokyo-night");
    expect(paintedCanvas()).toBe(canvasOf("tokyo-night"));
    expect(getThemeSnapshot().theme).toBe("tokyo-night");

    await whenThemeApplied();

    expect(getAppliedThemeId()).toBe("dracula");
    expect(root.dataset.themeId).toBe("dracula");
    expect(paintedCanvas()).toBe(canvasOf("dracula"));
    expect(getThemeSnapshot().theme).toBe("dracula");
  });

  it("lets a later choice win over a slower one still loading", async () => {
    try {
      expect(setTheme("nord")).toBe(true);
      expect(setTheme("ocean")).toBe(true);
      expect(getAppliedThemeId()).toBe("ocean");
      await whenThemeApplied();
      await loadThemeDefinition("nord");
      expect(getAppliedThemeId()).toBe("ocean");
      expect(getThemeSnapshot().theme).toBe("ocean");
    } finally {
      for (const key of STORAGE_KEYS) window.localStorage.removeItem(key);
    }
  });
});
