import {
  AuthAccessWriteScope,
  AuthStandardClientScopes,
  EnvironmentId,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import { createAdvertisedEndpoint } from "@t3tools/shared/advertisedEndpoint";
import * as DateTime from "effect/DateTime";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { ConnectPhoneSection } from "./ConnectPhoneSection";

const localId = EnvironmentId.make("local");
const allScopes: ReadonlyArray<AuthEnvironmentScope> = [
  ...AuthStandardClientScopes,
  AuthAccessWriteScope,
];

const mocks = vi.hoisted(() => ({
  createPairingCredential: vi.fn(),
}));

vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => mocks.createPairingCredential) as never,
}));

vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: (() => true) as never,
}));

const lanEndpoint = createAdvertisedEndpoint({
  id: "desktop-lan:http://192.168.1.42:3773",
  label: "Local network",
  provider: { id: "desktop-core", label: "Local", kind: "core", isAddon: false },
  httpBaseUrl: "http://192.168.1.42:3773",
  reachability: "lan",
  source: "desktop-core",
});

const tailscaleIpEndpoint = createAdvertisedEndpoint({
  id: "tailscale-ip:http://100.84.12.7:3773",
  label: "Tailscale IP",
  provider: { id: "tailscale", label: "Tailscale", kind: "private-network", isAddon: true },
  httpBaseUrl: "http://100.84.12.7:3773",
  reachability: "private-network",
  source: "desktop-addon",
});

const tailscaleHttpsUnavailable = createAdvertisedEndpoint({
  id: "tailscale-magicdns:https://mom-mac.tail.ts.net/",
  label: "Tailscale HTTPS",
  provider: { id: "tailscale", label: "Tailscale", kind: "private-network", isAddon: true },
  httpBaseUrl: "https://mom-mac.tail.ts.net/",
  reachability: "private-network",
  hostedHttpsCompatibility: "requires-configuration",
  status: "unavailable",
  source: "desktop-addon",
});

describe("ConnectPhoneSection", () => {
  it("prompts to turn on remote access when network access is off", async () => {
    const onEnableNetworkAccess = vi.fn();
    await using screen = await render(
      <ConnectPhoneSection
        environmentId={localId}
        networkAccessible={false}
        isUpdatingNetworkAccess={false}
        networkAccessReady
        remoteClientsDenial={undefined}
        endpoints={[]}
        tailscaleHttpsEndpoint={null}
        isUpdatingTailscaleServe={false}
        delegatableScopes={allScopes}
        activePairingLinkIds={new Set()}
        clientSessionIds={new Set(["desktop-1"])}
        onEnableNetworkAccess={onEnableNetworkAccess}
        onSetupTailscaleServe={() => {}}
        onPairingLinkCreated={() => {}}
      />,
    );

    const button = screen.getByRole("button", { name: "Turn on remote access" });
    await expect.element(button).toBeVisible();
    await button.click();
    expect(onEnableNetworkAccess).toHaveBeenCalledOnce();
  });

  it("generates a phone QR code in one click, prefers Tailscale over LAN, and offers Tailscale HTTPS setup", async () => {
    const createdAt = DateTime.makeUnsafe("2099-01-01T00:00:00.000Z");
    const expiresAt = DateTime.makeUnsafe("2099-01-01T00:05:00.000Z");
    mocks.createPairingCredential.mockResolvedValueOnce({
      _tag: "Success",
      value: {
        id: "pair-1",
        credential: "secret-code",
        label: "Phone",
        scopes: [...AuthStandardClientScopes],
        createdAt,
        expiresAt,
      },
    });
    const onSetupTailscaleServe = vi.fn();
    const onPairingLinkCreated = vi.fn();

    await using screen = await render(
      <ConnectPhoneSection
        environmentId={localId}
        networkAccessible
        isUpdatingNetworkAccess={false}
        networkAccessReady
        remoteClientsDenial={undefined}
        endpoints={[lanEndpoint, tailscaleIpEndpoint, tailscaleHttpsUnavailable]}
        tailscaleHttpsEndpoint={tailscaleHttpsUnavailable}
        isUpdatingTailscaleServe={false}
        delegatableScopes={allScopes}
        activePairingLinkIds={new Set()}
        clientSessionIds={new Set(["desktop-1"])}
        onEnableNetworkAccess={() => {}}
        onSetupTailscaleServe={onSetupTailscaleServe}
        onPairingLinkCreated={onPairingLinkCreated}
      />,
    );

    await expect.element(screen.getByText("Tailscale ready")).toBeVisible();
    await screen.getByRole("button", { name: "Enable Tailscale HTTPS" }).click();
    expect(onSetupTailscaleServe).toHaveBeenCalledWith(tailscaleHttpsUnavailable);

    await screen.getByRole("button", { name: "Show QR code" }).click();

    await expect.element(screen.getByRole("img", { name: "Phone pairing QR code" })).toBeVisible();
    const tailscaleRadio = screen.getByRole("radio", { name: /Tailscale IP/i });
    await expect.element(tailscaleRadio).toHaveAttribute("aria-checked", "true");
    expect(onPairingLinkCreated).toHaveBeenCalledOnce();
  });

  it("shows confirmation only after a new client session connects and consumes the code", async () => {
    const createdAt = DateTime.makeUnsafe("2099-01-01T00:00:00.000Z");
    const expiresAt = DateTime.makeUnsafe("2099-01-01T00:05:00.000Z");
    mocks.createPairingCredential.mockResolvedValueOnce({
      _tag: "Success",
      value: {
        id: "pair-2",
        credential: "secret-code-2",
        label: "Phone",
        scopes: [...AuthStandardClientScopes],
        createdAt,
        expiresAt,
      },
    });

    const baseProps = {
      environmentId: localId,
      networkAccessible: true,
      isUpdatingNetworkAccess: false,
      networkAccessReady: true,
      remoteClientsDenial: undefined,
      endpoints: [lanEndpoint, tailscaleIpEndpoint],
      tailscaleHttpsEndpoint: null,
      isUpdatingTailscaleServe: false,
      delegatableScopes: allScopes,
      onEnableNetworkAccess: () => {},
      onSetupTailscaleServe: () => {},
      onPairingLinkCreated: () => {},
    };

    await using screen = await render(
      <ConnectPhoneSection
        {...baseProps}
        activePairingLinkIds={new Set()}
        clientSessionIds={new Set(["desktop-1"])}
      />,
    );

    await screen.getByRole("button", { name: "Show QR code" }).click();
    // Before the snapshot includes pair-2, no new client session exists, so QR stays visible.
    await expect.element(screen.getByRole("img", { name: "Phone pairing QR code" })).toBeVisible();
    expect(screen.getByText("Phone paired and connected.").query()).toBeNull();

    // Once the phone redeems pair-2, a new client session appears and pair-2 leaves active links.
    await screen.rerender(
      <ConnectPhoneSection
        {...baseProps}
        activePairingLinkIds={new Set()}
        clientSessionIds={new Set(["desktop-1", "phone-1"])}
      />,
    );

    await expect.element(screen.getByText("Phone paired and connected.")).toBeVisible();
  });
});
