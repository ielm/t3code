import { it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { describe, expect } from "vite-plus/test";

import { relayDatabaseConfig, workerPlacementRegionForDatabaseRegion } from "./dbConfig.ts";
import { isManagedEndpointHostname } from "./deploymentConfig.ts";

describe("managed endpoint names", () => {
  it("rejects hostnames outside the relay zone", () => {
    expect(isManagedEndpointHostname("internal.example.net", "example.com")).toBe(false);
    expect(isManagedEndpointHostname("example.com.attacker.test", "example.com")).toBe(false);
    expect(isManagedEndpointHostname("dev-julius.example.com.", "example.com")).toBe(false);
  });
});

describe("relayDatabaseConfig", () => {
  it.effect("defaults to single-node PS_5 ARM in us-east with matching Worker placement", () =>
    Effect.gen(function* () {
      const config = yield* relayDatabaseConfig.pipe(
        Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
      );
      expect(config).toEqual({
        name: "portal-relay",
        regionSlug: "us-east",
        clusterSize: "PS_5",
        arch: "arm",
        replicas: 0,
        originConnectionLimit: 20,
        placementRegion: "aws:us-east-1",
      });
    }),
  );

  it("maps PlanetScale region slugs to Worker placement regions", () => {
    expect(workerPlacementRegionForDatabaseRegion("us-east")).toBe("aws:us-east-1");
    expect(workerPlacementRegionForDatabaseRegion("aws-us-east-2")).toBe("aws:us-east-2");
    expect(workerPlacementRegionForDatabaseRegion("us-west")).toBe("aws:us-west-2");
    expect(workerPlacementRegionForDatabaseRegion("eu-west")).toBe("aws:eu-west-1");
  });
});
