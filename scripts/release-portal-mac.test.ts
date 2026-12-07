import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { describe, expect, it } from "@effect/vitest";

import {
  computeFileSha512AndSize,
  expandHomePath,
  formatPortalChangelog,
  parsePortalReleaseEnv,
  PORTAL_T3_CONNECT_PUBLIC_DEFAULTS,
  refreshManifestChecksums,
  resolveDeveloperIdIdentity,
  resolvePortalT3ConnectEnv,
  resolvePreviousPortalTag,
  selectStaleReleaseKeys,
  validateReleaseVersion,
} from "./release-portal-mac.ts";

describe("release-portal-mac", () => {
  it("defaults T3 Connect public identifiers while honoring env overrides", () => {
    expect(resolvePortalT3ConnectEnv({})).toEqual(PORTAL_T3_CONNECT_PUBLIC_DEFAULTS);
    expect(
      resolvePortalT3ConnectEnv({
        T3CODE_RELAY_URL: " https://relay.example.test ",
        T3CODE_CLERK_PUBLISHABLE_KEY: "pk_test_override",
      }),
    ).toEqual({
      ...PORTAL_T3_CONNECT_PUBLIC_DEFAULTS,
      T3CODE_RELAY_URL: "https://relay.example.test",
      T3CODE_CLERK_PUBLISHABLE_KEY: "pk_test_override",
    });
  });

  it("validates semver release versions", () => {
    expect(validateReleaseVersion("0.1.13001")).toBe("0.1.13001");
    expect(validateReleaseVersion(" 0.1.13002-rc.1 ")).toBe("0.1.13002-rc.1");
    expect(validateReleaseVersion("v0.1.13001")).toBeUndefined();
    expect(validateReleaseVersion("not-a-version")).toBeUndefined();
  });

  it("expands leading tilde paths cleanly", () => {
    expect(expandHomePath("~/.config/portal/release.env", "/Users/tester")).toBe(
      "/Users/tester/.config/portal/release.env",
    );
    expect(expandHomePath("/abs/key.p8", "/Users/tester")).toBe("/abs/key.p8");
  });

  it("parses signing env files and defaults update repository", () => {
    const parsed = parsePortalReleaseEnv(
      [
        "# Portal release signing",
        'CSC_NAME="Example Signer (TEAM123456)"',
        "T3CODE_APPLE_TEAM_ID=TEAM123456",
        "APPLE_API_KEY=~/.config/portal/AuthKey.p8",
        "APPLE_API_KEY_ID=KEY1234567",
        "APPLE_API_ISSUER=issuer-uuid",
      ].join("\n"),
      "/Users/tester",
    );

    expect("missing" in parsed).toBe(false);
    if (!("missing" in parsed)) {
      expect(parsed.cscName).toBe("Example Signer (TEAM123456)");
      expect(parsed.appleApiKeyPath).toBe("/Users/tester/.config/portal/AuthKey.p8");
      expect(parsed.updateRepository).toBe("neumann-research/portal");
    }

    const incomplete = parsePortalReleaseEnv("CSC_NAME=Example\n");
    expect("missing" in incomplete).toBe(true);
    if ("missing" in incomplete) {
      expect(incomplete.missing).toContain("APPLE_API_KEY");
      expect(incomplete.missing).toContain("T3CODE_APPLE_TEAM_ID");
    }
  });

  it("resolves Developer ID Application identities with or without prefix", () => {
    const output = [
      '  1) AAAA1111 "Apple Development: Test User (TEAM123456)"',
      '  2) BBBB2222 "Developer ID Application: Example Signer (TEAM123456)"',
    ].join("\n");

    expect(resolveDeveloperIdIdentity(output, "Example Signer (TEAM123456)")).toBe(
      "Developer ID Application: Example Signer (TEAM123456)",
    );
    expect(
      resolveDeveloperIdIdentity(output, "Developer ID Application: Example Signer (TEAM123456)"),
    ).toBe("Developer ID Application: Example Signer (TEAM123456)");
    expect(resolveDeveloperIdIdentity(output, "Missing Identity")).toBeUndefined();
  });

  it.effect("refreshes manifest sha512 and size from stapled files on disk", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "portal-manifest-refresh-" });
      const dmgPath = path.join(dir, "Portal-0.1.13001-arm64.dmg");
      yield* fs.writeFileString(dmgPath, "stapled-dmg-bytes");
      const expected = yield* computeFileSha512AndSize(dmgPath);

      const refreshed = yield* refreshManifestChecksums(
        {
          version: "0.1.13001",
          releaseDate: "2026-11-29T00:00:00.000Z",
          files: [
            {
              url: "Portal-0.1.13001-arm64.zip",
              sha512: "unchanged-zip-hash",
              size: 100,
            },
            {
              url: "Portal-0.1.13001-arm64.dmg",
              sha512: "stale-dmg-hash",
              size: 1,
            },
          ],
          extras: {},
        },
        dir,
      );

      expect(refreshed.files[0]).toEqual({
        url: "Portal-0.1.13001-arm64.zip",
        sha512: "unchanged-zip-hash",
        size: 100,
      });
      expect(refreshed.files[1]).toEqual({
        url: "Portal-0.1.13001-arm64.dmg",
        sha512: expected.sha512,
        size: expected.size,
      });
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it("resolves previous Portal tag, formats changelog bullets, and prunes stale R2 releases", () => {
    expect(
      resolvePreviousPortalTag(
        ["v0.1.13", "v0.1.14000", "v0.1.14001", "v0.1.14002-nightly.20261207.1"],
        "0.1.14001",
      ),
    ).toBe("v0.1.14000");

    expect(
      formatPortalChangelog([
        { hash: "abc1234", subject: "fix(desktop): pre-stage macOS updates" },
        { hash: "def5678", subject: "feat(relay): serve private R2 releases" },
        { hash: "ghi9012", subject: "fix(desktop): pre-stage macOS updates" },
      ]),
    ).toBe("- fix(desktop): pre-stage macOS updates\n- feat(relay): serve private R2 releases");

    expect(
      selectStaleReleaseKeys(
        [
          "latest-mac.yml",
          "latest-downloads.json",
          "Portal-0.1.14000-arm64.dmg",
          "Portal-0.1.14001-arm64.dmg",
          "Portal-0.1.14002-arm64.dmg",
          "Portal-0.1.14003-arm64.dmg",
        ],
        2,
      ),
    ).toEqual(["Portal-0.1.14000-arm64.dmg", "Portal-0.1.14001-arm64.dmg"]);
  });
});
