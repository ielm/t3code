import { describe, expect, it } from "vite-plus/test";
import portalEnCatalog from "virtual:portal-en-catalog";

import { rebrandCatalog, rebrandProductCopy } from "./portalBrand";

describe("portalBrand", () => {
  it("rebrands T3 Code copy across English and hyphenated locales while preserving GitHub app names", () => {
    expect(rebrandProductCopy("Welcome to T3 Code")).toBe("Welcome to Portal");
    expect(rebrandProductCopy("Aktualisiere den T3-Code-Server.")).toBe(
      "Aktualisiere den Portal-Server.",
    );
    expect(rebrandProductCopy("Install T3 Code for GitHub to continue.")).toBe(
      "Install T3 Code for GitHub to continue.",
    );
  });

  it("rebrands catalog strings and JSX arrays without touching code elements", () => {
    const catalog = rebrandCatalog({
      plain: "Restart T3 Code on {host}.",
      jsx: [
        "Open ",
        { t: "code", i: 1, c: "T3 Code" },
        " or restart T3 Code.",
        { t: "strong", i: 2, c: "T3 Code desktop" },
      ],
    });
    expect(catalog).toEqual({
      plain: "Restart Portal on {host}.",
      jsx: [
        "Open ",
        { t: "code", i: 1, c: "T3 Code" },
        " or restart Portal.",
        { t: "strong", i: 2, c: "Portal desktop" },
      ],
    });
  });

  it("builds the virtual English override catalog with only Portal-rebranded entries", () => {
    const values = Object.values(portalEnCatalog);
    expect(values.length).toBeGreaterThan(100);
    expect(values.length).toBeLessThan(300);
    const serialized = JSON.stringify(values);
    expect(serialized).toContain("Portal");
    expect(serialized).not.toContain("T3 Code");
  });
});
