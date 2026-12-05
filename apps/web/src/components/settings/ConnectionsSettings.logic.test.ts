import { createAdvertisedEndpoint } from "@t3tools/shared/advertisedEndpoint";
import { describe, expect, it } from "vite-plus/test";
import {
  isServerNetworkAccessible,
  resolveCurrentOriginPairingUrl,
  selectPreferredPhoneEndpoint,
  selectQrEndpointOption,
  togglePairingScopeSelection,
} from "./ConnectionsSettings.logic";

describe("togglePairingScopeSelection", () => {
  it.each([
    {
      label: "adds terminal:read when terminal:operate is selected",
      current: ["orchestration:read"],
      scope: "terminal:operate",
      checked: true,
      expected: ["orchestration:read", "terminal:operate", "terminal:read"],
    },
    {
      label: "drops terminal:operate when terminal:read is cleared",
      current: ["terminal:read", "terminal:operate", "relay:read"],
      scope: "terminal:read",
      checked: false,
      expected: ["relay:read"],
    },
    {
      label: "toggles unrelated scopes on their own",
      current: ["terminal:read"],
      scope: "filesystem:read",
      checked: true,
      expected: ["terminal:read", "filesystem:read"],
    },
  ] as const)("$label", ({ current, scope, checked, expected }) => {
    expect(togglePairingScopeSelection(current, scope, checked)).toEqual(expected);
  });
});

describe("resolveCurrentOriginPairingUrl", () => {
  it.each([
    ["t3code://app/settings/connections", null],
    ["http://127.0.0.1:3774/settings", null],
    ["https://host.example.ts.net/settings", "https://host.example.ts.net/pair#token=abc"],
  ])("from %s", (href, expected) => {
    expect(resolveCurrentOriginPairingUrl("abc", href)).toBe(expected);
  });
});

describe("selectQrEndpointOption", () => {
  const options = [
    {
      id: "desktop-loopback:4780",
      preferenceKey: "desktop-core:loopback:http",
      qrShareable: false,
    },
    {
      id: "tailscale-ip:http://100.84.12.7:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "tailscale-ip:http://100.84.12.8:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "desktop-lan:http://192.168.1.42:4780",
      preferenceKey: "desktop-core:lan:http",
      qrShareable: true,
    },
  ];

  it("skips non-QR-shareable options in the fallback so the panel never opens on loopback", () => {
    expect(selectQrEndpointOption(options, "tailscale-ip:gone", "nope")?.id).toBe(
      "tailscale-ip:http://100.84.12.7:4780",
    );
  });

  it("prefers Tailscale HTTPS then Tailscale IP over LAN when no default is chosen", () => {
    const lanFirst = [
      { id: "desktop-lan:1", preferenceKey: "desktop-core:lan:http", qrShareable: true },
      { id: "tailscale-ip:1", preferenceKey: "tailscale:ip:http", qrShareable: true },
      { id: "tailscale-magicdns:1", preferenceKey: "tailscale:magicdns:https", qrShareable: true },
    ];
    expect(selectQrEndpointOption(lanFirst, null, null)?.id).toBe("tailscale-magicdns:1");
    expect(selectQrEndpointOption(lanFirst.slice(0, 2), null, null)?.id).toBe("tailscale-ip:1");
  });
});

describe("selectPreferredPhoneEndpoint", () => {
  const lan = createAdvertisedEndpoint({
    id: "desktop-lan:http://192.168.1.42:3773",
    label: "Local network",
    provider: { id: "desktop-core", label: "Local", kind: "core", isAddon: false },
    httpBaseUrl: "http://192.168.1.42:3773",
    reachability: "lan",
    source: "desktop-core",
  });
  const tsIp = createAdvertisedEndpoint({
    id: "tailscale-ip:http://100.84.12.7:3773",
    label: "Tailscale IP",
    provider: { id: "tailscale", label: "Tailscale", kind: "private-network", isAddon: true },
    httpBaseUrl: "http://100.84.12.7:3773",
    reachability: "private-network",
    source: "desktop-addon",
  });
  const tsHttps = createAdvertisedEndpoint({
    id: "tailscale-magicdns:https://mom-mac.tail.ts.net/",
    label: "Tailscale HTTPS",
    provider: { id: "tailscale", label: "Tailscale", kind: "private-network", isAddon: true },
    httpBaseUrl: "https://mom-mac.tail.ts.net/",
    reachability: "private-network",
    hostedHttpsCompatibility: "compatible",
    source: "desktop-addon",
  });
  const tsHttpsUnavailable = { ...tsHttps, status: "unavailable" as const };

  it("prefers available Tailscale HTTPS, then Tailscale IP, then LAN", () => {
    expect(selectPreferredPhoneEndpoint([lan, tsIp, tsHttps])?.id).toBe(tsHttps.id);
    expect(selectPreferredPhoneEndpoint([lan, tsIp, tsHttpsUnavailable])?.id).toBe(tsIp.id);
    expect(selectPreferredPhoneEndpoint([lan, tsHttpsUnavailable])?.id).toBe(lan.id);
  });

  it("honors an explicit selection when shareable", () => {
    expect(selectPreferredPhoneEndpoint([lan, tsIp, tsHttps], lan.id)?.id).toBe(lan.id);
  });
});

describe("isServerNetworkAccessible", () => {
  const served = [{ kind: "tailnet", httpBaseUrl: "https://host.example.ts.net:8443/" }] as const;
  it.each([
    { authPolicy: "remote-reachable", directEndpoints: undefined, expected: true },
    { authPolicy: "loopback-browser", directEndpoints: undefined, expected: false },
    { authPolicy: "loopback-browser", directEndpoints: served, expected: true },
  ] as const)("$authPolicy with $directEndpoints.length endpoints", (row) => {
    expect(isServerNetworkAccessible(row)).toBe(row.expected);
  });
});
