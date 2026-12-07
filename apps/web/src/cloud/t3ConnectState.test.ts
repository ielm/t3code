import type { EnvironmentCloudLinkStateResult } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  cloudChangeReplacesLink,
  detectRelayLinkMismatch,
  isManagedTunnelActive,
} from "./t3ConnectState";

function linkState(input: {
  readonly linked: boolean;
  readonly tunnel: boolean;
  readonly revoked?: boolean;
}): EnvironmentCloudLinkStateResult {
  return {
    linked: input.linked,
    cloudUserId: input.linked ? "user" : null,
    relayUrl: input.linked ? "https://relay.example.test" : null,
    relayIssuer: null,
    managedTunnelActive: input.tunnel,
    publishAgentActivity: input.linked,
    linkRevoked: input.revoked ?? false,
  };
}

describe("cloudChangeReplacesLink", () => {
  it.each([
    {
      name: "linking a tunnel",
      state: { linked: false, tunnel: false },
      tunnel: true,
      publish: false,
      expected: true,
    },
    {
      name: "repairing a revoked link",
      state: { linked: true, tunnel: true, revoked: true },
      tunnel: true,
      publish: true,
      expected: true,
    },
    {
      name: "dropping the tunnel but keeping publish",
      state: { linked: true, tunnel: true },
      tunnel: false,
      publish: true,
      expected: true,
    },
    {
      name: "unlinking",
      state: { linked: true, tunnel: true },
      tunnel: false,
      publish: false,
      expected: false,
    },
    {
      name: "toggling publish on a tunnel link",
      state: { linked: true, tunnel: true },
      tunnel: true,
      publish: false,
      expected: false,
    },
  ])("$name → $expected", ({ state, tunnel, publish, expected }) => {
    expect(
      cloudChangeReplacesLink(linkState(state), undefined, { managedTunnel: tunnel, publish }),
    ).toBe(expected);
  });

  it("replaces a link when the stored relay differs from the configured relay", () => {
    const stale = {
      ...linkState({ linked: true, tunnel: true }),
      relayUrl: "https://relay.t3.codes",
      cloudUserId: "user_old",
    };
    const mismatch = detectRelayLinkMismatch({
      linkState: stale,
      configuredRelayUrl: "https://relay.ielm.io",
      currentUserId: "user_new",
    });
    expect(mismatch).toEqual({
      kind: "relay",
      linkedRelayHost: "relay.t3.codes",
      configuredRelayHost: "relay.ielm.io",
    });
    expect(isManagedTunnelActive(stale, undefined, mismatch)).toBe(false);
    expect(
      cloudChangeReplacesLink(stale, undefined, { managedTunnel: true, publish: true }, mismatch),
    ).toBe(true);
  });

  it("detects an account mismatch on the same relay", () => {
    const otherAccount = {
      ...linkState({ linked: true, tunnel: true }),
      relayUrl: "https://relay.ielm.io",
      cloudUserId: "user_other",
    };
    expect(
      detectRelayLinkMismatch({
        linkState: otherAccount,
        configuredRelayUrl: "https://relay.ielm.io",
        currentUserId: "user_current",
      }),
    ).toEqual({
      kind: "account",
      linkedRelayHost: "relay.ielm.io",
      configuredRelayHost: "relay.ielm.io",
    });
  });

  it("returns null when relay and account match", () => {
    const matching = {
      ...linkState({ linked: true, tunnel: true }),
      relayUrl: "https://relay.ielm.io/",
      cloudUserId: "user_current",
    };
    expect(
      detectRelayLinkMismatch({
        linkState: matching,
        configuredRelayUrl: "https://relay.ielm.io",
        currentUserId: "user_current",
      }),
    ).toBeNull();
  });
});
