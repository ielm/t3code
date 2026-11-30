import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthAccessWriteScope,
  AuthStandardClientScopes,
  type AdvertisedEndpoint,
  type AuthEnvironmentScope,
  type AuthPairingCredentialResult,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { T, Var, useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon, QrCodeIcon, RefreshCwIcon, SmartphoneIcon } from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useNowSecond } from "~/hooks/useNowSecond";
import { m as resolveMessage } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { authEnvironment } from "~/state/auth";
import { readEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatExpiresInLabel } from "~/timestampFormat";
import { ConnectionStatusDot } from "../ConnectionStatusDot";
import { ManagedControl } from "../ManagedPolicy";
import { Button } from "../ui/button";
import { QRCodeSvg } from "../ui/qr-code";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  isQrShareableEndpoint,
  isTailscaleHttpsEndpoint,
  resolveAdvertisedEndpointPairingUrl,
  selectPreferredPhoneEndpoint,
} from "./ConnectionsSettings.logic";
import { SettingsSection } from "./settingsLayout";

interface ConnectPhoneSectionProps {
  readonly environmentId: EnvironmentId;
  readonly networkAccessible: boolean;
  readonly isUpdatingNetworkAccess: boolean;
  readonly networkAccessReady: boolean;
  readonly remoteClientsDenial: string | undefined;
  readonly endpoints: ReadonlyArray<AdvertisedEndpoint>;
  readonly tailscaleHttpsEndpoint: AdvertisedEndpoint | null;
  readonly isUpdatingTailscaleServe: boolean;
  readonly delegatableScopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly activePairingLinkIds: ReadonlySet<string> | null;
  readonly clientSessionIds: ReadonlySet<string> | null;
  readonly onEnableNetworkAccess: () => void;
  readonly onSetupTailscaleServe: (endpoint: AdvertisedEndpoint) => void;
  readonly onPairingLinkCreated: (result: AuthPairingCredentialResult) => void;
}

interface ActivePhonePairing {
  readonly id: string;
  readonly credential: string;
  readonly expiresAt: string;
  readonly baselineSessionIds: ReadonlySet<string>;
}

export function ConnectPhoneSection({
  environmentId,
  networkAccessible,
  isUpdatingNetworkAccess,
  networkAccessReady,
  remoteClientsDenial,
  endpoints,
  tailscaleHttpsEndpoint,
  isUpdatingTailscaleServe,
  delegatableScopes,
  activePairingLinkIds,
  clientSessionIds,
  onEnableNetworkAccess,
  onSetupTailscaleServe,
  onPairingLinkCreated,
}: ConnectPhoneSectionProps) {
  const gt = useGT();
  const m = useMessages();
  const nowMs = useNowSecond();
  const createPairingCredential = useAtomCommand(authEnvironment.createPairingCredential, {
    reportFailure: false,
  });
  const [isCreating, setIsCreating] = useState(false);
  const [activePairing, setActivePairing] = useState<ActivePhonePairing | null>(null);
  const [selectedEndpointId, setSelectedEndpointId] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);

  const { copyToClipboard, isCopied } = useCopyToClipboard<string>({
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Could not copy pairing link"),
          description: error.message,
        }),
      );
    },
  });

  const shareableEndpoints = endpoints.filter(isQrShareableEndpoint);
  const selectedEndpoint = selectPreferredPhoneEndpoint(shareableEndpoints, selectedEndpointId);
  const tailscaleHttpsAvailable = tailscaleHttpsEndpoint?.status === "available";
  const tailscaleIpEndpoint =
    shareableEndpoints.find((endpoint) => endpoint.id.startsWith("tailscale-ip:")) ?? null;
  const hasTailscale = tailscaleHttpsAvailable || tailscaleIpEndpoint !== null;
  const canOfferTailscaleHttpsSetup =
    tailscaleHttpsEndpoint !== null &&
    !tailscaleHttpsAvailable &&
    remoteClientsDenial === undefined;

  const standardScopes = AuthStandardClientScopes.filter((scope) =>
    delegatableScopes.includes(scope),
  );
  const activeExpiresAtMs = activePairing ? new Date(activePairing.expiresAt).getTime() : 0;
  const isExpired = activePairing !== null && activeExpiresAtMs <= nowMs;
  const hasNewClientSession =
    activePairing !== null &&
    clientSessionIds !== null &&
    [...clientSessionIds].some((sessionId) => !activePairing.baselineSessionIds.has(sessionId));
  const isRedeemed =
    activePairing !== null &&
    !isExpired &&
    hasNewClientSession &&
    activePairingLinkIds !== null &&
    !activePairingLinkIds.has(activePairing.id);
  const pairingUrl =
    activePairing !== null && selectedEndpoint !== null && !isExpired && !isRedeemed
      ? resolveAdvertisedEndpointPairingUrl(selectedEndpoint, activePairing.credential)
      : null;

  const handleGenerateQr = async () => {
    if (
      standardScopes.length === 0 ||
      !readEnvironmentScope(environmentId, AuthAccessWriteScope) ||
      !standardScopes.every((scope) => readEnvironmentScope(environmentId, scope))
    ) {
      return;
    }
    const baselineSessionIds = new Set(clientSessionIds ?? []);
    setIsCreating(true);
    setCreateError(null);
    const result = await createPairingCredential({
      environmentId,
      input: { label: gt("Phone"), scopes: standardScopes },
    });
    if (result._tag === "Success") {
      onPairingLinkCreated(result.value);
      setActivePairing({
        id: result.value.id,
        credential: result.value.credential,
        expiresAt: DateTime.formatIso(result.value.expiresAt),
        baselineSessionIds,
      });
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      const message =
        error instanceof Error
          ? (thrownErrorMessage(error, resolveMessage) ?? error.message)
          : gt("Failed to create pairing QR code.");
      setCreateError(message);
    }
    setIsCreating(false);
  };

  const describeEndpointReach = (endpoint: AdvertisedEndpoint) => {
    if (isTailscaleHttpsEndpoint(endpoint) || endpoint.id.startsWith("tailscale-ip:")) {
      return gt("Home & away");
    }
    if (endpoint.reachability === "lan") {
      return gt("Same Wi-Fi only");
    }
    if (endpoint.reachability === "public") {
      return gt("Anywhere");
    }
    return gt("Private network");
  };

  const showQrButton = (
    <Button
      size="sm"
      disabled={isCreating || standardScopes.length === 0 || selectedEndpoint === null}
      onClick={() => void handleGenerateQr()}
    >
      <QrCodeIcon aria-hidden className="size-3.5" />
      {isCreating
        ? gt("Creating QR…")
        : activePairing !== null && !isRedeemed && !isExpired
          ? gt("New QR code")
          : gt("Show QR code")}
    </Button>
  );

  return (
    <SettingsSection
      title={gt("Connect a phone")}
      icon={<SmartphoneIcon aria-hidden className="size-4" />}
    >
      <div className="space-y-4 px-3 py-3.5 sm:px-4">
        {!networkAccessible ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium text-foreground">
                <T>Pair the T3 Code mobile app in one scan</T>
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                <T>
                  Turn on remote access first (Portal restarts once), then scan a QR code over
                  Tailscale or home Wi-Fi.
                </T>
              </p>
            </div>
            <div className="shrink-0">
              {remoteClientsDenial !== undefined ? (
                <ManagedControl reason={remoteClientsDenial}>
                  <Button size="sm" disabled>
                    <T>Turn on remote access</T>
                  </Button>
                </ManagedControl>
              ) : (
                <Button
                  size="sm"
                  disabled={!networkAccessReady || isUpdatingNetworkAccess}
                  onClick={onEnableNetworkAccess}
                >
                  {isUpdatingNetworkAccess ? gt("Enabling…") : gt("Turn on remote access")}
                </Button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <ConnectionStatusDot
                    tooltipText={
                      hasTailscale
                        ? gt("Tailscale detected on this computer")
                        : gt("Local Wi-Fi network detected")
                    }
                    dotClassName={hasTailscale ? "bg-success" : "bg-warning"}
                  />
                  <p className="text-sm font-medium text-foreground">
                    {tailscaleHttpsAvailable
                      ? gt("Tailscale HTTPS ready")
                      : tailscaleIpEndpoint !== null
                        ? gt("Tailscale ready")
                        : gt("Home Wi-Fi ready")}
                  </p>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {tailscaleHttpsAvailable && tailscaleHttpsEndpoint ? (
                    <T>
                      Works at home and away via <Var>{tailscaleHttpsEndpoint.httpBaseUrl}</Var>.
                    </T>
                  ) : tailscaleIpEndpoint !== null ? (
                    <T>
                      Works at home and away in the T3 Code phone app via{" "}
                      <Var>{tailscaleIpEndpoint.httpBaseUrl}</Var>.
                    </T>
                  ) : (
                    <T>
                      Works on the same Wi-Fi. Install and turn on Tailscale on this computer and
                      your phone to connect from anywhere.
                    </T>
                  )}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {canOfferTailscaleHttpsSetup ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isUpdatingTailscaleServe}
                    onClick={() => onSetupTailscaleServe(tailscaleHttpsEndpoint)}
                  >
                    <T>Enable Tailscale HTTPS</T>
                  </Button>
                ) : null}
                {remoteClientsDenial !== undefined ? (
                  <ManagedControl reason={remoteClientsDenial}>
                    <Button size="sm" disabled>
                      <QrCodeIcon aria-hidden className="size-3.5" />
                      <T>Show QR code</T>
                    </Button>
                  </ManagedControl>
                ) : (
                  showQrButton
                )}
              </div>
            </div>

            {createError ? <p className="text-xs text-destructive">{createError}</p> : null}

            {isRedeemed ? (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-success/40 bg-success/10 px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                  <CheckIcon aria-hidden className="size-4 text-success" />
                  <T>Phone paired and connected.</T>
                </div>
                <Button size="xs" variant="ghost" onClick={() => setActivePairing(null)}>
                  <T>Done</T>
                </Button>
              </div>
            ) : null}

            {isExpired ? (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-muted/25 px-3.5 py-2.5">
                <p className="text-xs text-muted-foreground">
                  <T>That QR code expired. Generate a fresh one to pair your phone.</T>
                </p>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={isCreating}
                  onClick={() => void handleGenerateQr()}
                >
                  <RefreshCwIcon aria-hidden className="size-3" />
                  <T>New QR code</T>
                </Button>
              </div>
            ) : null}

            {pairingUrl !== null && activePairing !== null && selectedEndpoint !== null ? (
              <div className="flex flex-col gap-4 rounded-xl border border-border/60 bg-muted/20 p-3.5 sm:flex-row sm:items-start">
                <div className="w-fit shrink-0 self-center rounded-xl bg-white p-3 shadow-xs sm:self-start">
                  <QRCodeSvg
                    value={pairingUrl}
                    size={168}
                    level="M"
                    marginSize={1}
                    title={gt("Phone pairing QR code")}
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-3">
                  <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-foreground">
                    <li>
                      <T>
                        Open the <strong>T3 Code</strong> app on your phone (make sure{" "}
                        <strong>Tailscale</strong> is on if using Tailscale).
                      </T>
                    </li>
                    <li>
                      <T>
                        Tap <strong>Add environment</strong> (or{" "}
                        <strong>Settings → Environments → +</strong>), then{" "}
                        <strong>Scan QR code</strong>.
                      </T>
                    </li>
                    <li>
                      <T>
                        Tap the <strong>checkmark (✓)</strong> in the top-right corner to finish.
                      </T>
                    </li>
                  </ol>

                  {shareableEndpoints.length > 1 ? (
                    <div
                      className="flex flex-wrap gap-1.5"
                      role="radiogroup"
                      aria-label={gt("Connection route for phone QR code")}
                    >
                      {shareableEndpoints.map((endpoint) => {
                        const isSelected = endpoint.id === selectedEndpoint.id;
                        return (
                          <button
                            key={endpoint.id}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            className={cn(
                              "flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                              isSelected
                                ? "border-foreground/60 bg-background text-foreground font-medium"
                                : "border-border/60 bg-muted/20 text-muted-foreground hover:bg-muted/40",
                            )}
                            onClick={() => setSelectedEndpointId(endpoint.id)}
                          >
                            <span>{endpoint.label}</span>
                            <span className="text-2xs text-muted-foreground/80">
                              {describeEndpointReach(endpoint)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => copyToClipboard(pairingUrl, pairingUrl)}
                    >
                      {isCopied ? (
                        <CheckIcon aria-hidden className="size-3" />
                      ) : (
                        <CopyIcon aria-hidden className="size-3" />
                      )}
                      {isCopied ? gt("Copied") : gt("Copy link")}
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setActivePairing(null)}>
                      <T>Hide</T>
                    </Button>
                    <SharedTooltipTrigger
                      render={
                        <span className="text-2xs text-muted-foreground">
                          {formatExpiresInLabel(activePairing.expiresAt, nowMs, m)}
                        </span>
                      }
                      label={selectedEndpoint.httpBaseUrl}
                    />
                  </div>
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    </SettingsSection>
  );
}
