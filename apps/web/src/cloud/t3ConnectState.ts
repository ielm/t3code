import type { EnvironmentCloudLinkStateResult } from "@t3tools/contracts";
import type {
  RelayManagedEndpoint,
  RelayManagedEndpointProviderKind,
} from "@t3tools/contracts/relay";
import { normalizeSecureRelayUrl } from "@t3tools/shared/relayUrl";
import { parseUrl } from "@t3tools/shared/url";

export interface RelayLinkMismatch {
  readonly kind: "relay" | "account";
  readonly linkedRelayHost: string | null;
  readonly configuredRelayHost: string | null;
}

/**
 * Detects when an environment is still linked to a different relay (for example,
 * upstream `relay.t3.codes` after migrating to self-hosted `relay.ielm.io`) or
 * a different account than the one currently signed in.
 */
export function detectRelayLinkMismatch(input: {
  readonly linkState: EnvironmentCloudLinkStateResult | null;
  readonly configuredRelayUrl: string | null;
  readonly currentUserId?: string | null;
}): RelayLinkMismatch | null {
  const { linkState, configuredRelayUrl, currentUserId } = input;
  if (!linkState || !linkState.linked || linkState.linkRevoked === true) {
    return null;
  }
  const normalizedConfigured = configuredRelayUrl
    ? normalizeSecureRelayUrl(configuredRelayUrl)
    : null;
  const normalizedLinked = linkState.relayUrl
    ? normalizeSecureRelayUrl(linkState.relayUrl)
    : linkState.relayIssuer
      ? normalizeSecureRelayUrl(linkState.relayIssuer)
      : null;
  const linkedRelayHost = normalizedLinked ? (parseUrl(normalizedLinked)?.hostname ?? null) : null;
  const configuredRelayHost = normalizedConfigured
    ? (parseUrl(normalizedConfigured)?.hostname ?? null)
    : null;
  if (normalizedConfigured && normalizedLinked && normalizedConfigured !== normalizedLinked) {
    return {
      kind: "relay",
      linkedRelayHost,
      configuredRelayHost,
    };
  }
  if (currentUserId && linkState.cloudUserId && linkState.cloudUserId !== currentUserId) {
    return {
      kind: "account",
      linkedRelayHost,
      configuredRelayHost,
    };
  }
  return null;
}

// Require managed discovery: stale tunnel config after a publish-only switch causes endpoint_provider_not_managed.
export function isManagedTunnelActive(
  linkState: EnvironmentCloudLinkStateResult,
  relayProviderKind: RelayManagedEndpointProviderKind | undefined,
  relayMismatch: RelayLinkMismatch | null = null,
) {
  if (relayMismatch !== null) return false;
  const localManagedTunnel = linkState.managedTunnelActive ?? linkState.linked;
  return (
    linkState.linkRevoked !== true &&
    localManagedTunnel &&
    (relayProviderKind === undefined || relayProviderKind === "cloudflare_tunnel")
  );
}

/**
 * Whether reaching `desired` links or relinks the environment, which needs `relay:configure`.
 * Unlinking and preference changes on the current link only need `relay:write`.
 */
export function cloudChangeReplacesLink(
  linkState: EnvironmentCloudLinkStateResult,
  relayProviderKind: RelayManagedEndpointProviderKind | undefined,
  desired: { readonly managedTunnel: boolean; readonly publish: boolean },
  relayMismatch: RelayLinkMismatch | null = null,
) {
  return (
    (desired.managedTunnel || desired.publish) &&
    (!linkState.linked ||
      linkState.linkRevoked === true ||
      relayMismatch !== null ||
      isManagedTunnelActive(linkState, relayProviderKind, relayMismatch) !== desired.managedTunnel)
  );
}

// The URL ends up in commands people paste into a shell, so only plain DNS names pass.
const TUNNEL_HOSTNAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

/**
 * An environment's MCP URL on its T3 Connect tunnel, or null. This machine reports its own
 * tunnel hostname; a saved machine's comes from T3 Connect, and only a tunnel counts there,
 * since a publish-only link registers its local address as `manual`.
 */
export function t3ConnectMcpUrl(input: {
  readonly thisMachine: boolean;
  readonly tunnelHostname: string | undefined;
  readonly relayEndpoint: RelayManagedEndpoint | undefined;
}): string | null {
  const url = input.thisMachine
    ? parseUrl(`https://${input.tunnelHostname ?? ""}`)
    : input.relayEndpoint?.providerKind === "cloudflare_tunnel"
      ? parseUrl(input.relayEndpoint.httpBaseUrl)
      : null;
  return url?.protocol === "https:" && TUNNEL_HOSTNAME.test(url.hostname)
    ? `${url.origin}/mcp`
    : null;
}

/** Where T3 Connect can be turned on for an environment: from here, only by policy, or on its host. */
export type T3ConnectTurnOn =
  | { readonly kind: "here" }
  | { readonly kind: "policy"; readonly reason: string }
  | { readonly kind: "on-host" };

/**
 * Settings and the MCP wizard share this, so a Turn on control shows only where linking works.
 * `linkableHere` is the environment's own answer for this session (its link state).
 */
export function resolveT3ConnectTurnOn(input: {
  readonly linkableHere: boolean;
  readonly cloudConfigured: boolean;
  readonly canReadRelay: boolean;
  readonly canWriteRelay: boolean;
  readonly connectDenial: string | undefined;
}): T3ConnectTurnOn {
  if (input.connectDenial !== undefined) return { kind: "policy", reason: input.connectDenial };
  return input.linkableHere && input.cloudConfigured && input.canReadRelay && input.canWriteRelay
    ? { kind: "here" }
    : { kind: "on-host" };
}
