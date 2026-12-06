import { describe, expect, it } from "vite-plus/test";
import portalEnCatalog from "virtual:portal-en-catalog";

import { rebrandCatalog, rebrandProductCopy } from "./portalBrand";

describe("portalBrand", () => {
  it("rebrands T3 Code, T3 Connect, and T3 Account copy while preserving GitHub app and CLI names", () => {
    expect(rebrandProductCopy("Welcome to T3 Code")).toBe("Welcome to Portal");
    expect(rebrandProductCopy("Aktualisiere den T3-Code-Server.")).toBe(
      "Aktualisiere den Portal-Server.",
    );
    expect(rebrandProductCopy("Sign in to T3 Connect with your T3 account")).toBe(
      "Sign in to Portal Connect with your Portal account",
    );
    expect(rebrandProductCopy("Open T3 Account and restart the T3 server.")).toBe(
      "Open Portal Account and restart the Portal server.",
    );
    expect(rebrandProductCopy("Install T3 Code for GitHub to continue.")).toBe(
      "Install T3 Code for GitHub to continue.",
    );
    expect(rebrandProductCopy("Run `t3 connect link` on the host.")).toBe(
      "Run `t3 connect link` on the host.",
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
    expect(values.length).toBeLessThan(500);
    const serialized = JSON.stringify(values);
    expect(serialized).toContain("Portal");
    expect(serialized).toContain("Portal Connect");
    expect(serialized).not.toContain("T3 Code");
    expect(serialized).not.toContain("T3 Connect");
  });
});
