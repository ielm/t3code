import { useAuth } from "@clerk/react";
import { Link } from "@tanstack/react-router";
import { T } from "gt-react";
import { CheckIcon, DownloadIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { APP_DISPLAY_NAME, DESKTOP_DOWNLOAD_URL } from "~/branding";
import {
  hasCloudPublicConfig,
  resolveCloudPublicConfig,
  resolveRelayClerkTokenOptions,
} from "~/cloud/publicConfig";
import { isElectron } from "../env";
import { isLocalEnvironmentDisabled } from "../localEnvironment";
import { retryClerkLoad, useClerkLoadFailed } from "./clerk/clerkLoadFailure";
import { useT3ConnectAuthPrompt } from "./clerk/useT3ConnectAuthPrompt";
import { CloudEnvironmentConnectRows } from "./cloud/CloudEnvironmentConnectList";
import { Button } from "./ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/empty";
import { SidebarInset } from "./ui/sidebar";
import { WorkspacePageHeader } from "./WorkspacePageHeader";

/** Home screen for the hosted app before any computer is added. */
export function HostedEmptyState() {
  const cloudEnabled = hasCloudPublicConfig();
  const localEnvironmentOff = isLocalEnvironmentDisabled();

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b border-border">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-foreground md:text-muted-foreground/60">
              {APP_DISPLAY_NAME}
            </span>
          </div>
        </WorkspacePageHeader>

        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyTitle>
              {localEnvironmentOff ? <T>This computer is off</T> : <T>No computer connected</T>}
            </EmptyTitle>
            <EmptyDescription>
              {localEnvironmentOff ? (
                <T>Turn it back on, or connect a different computer.</T>
              ) : cloudEnabled ? (
                <T>Your agents run on your computer.</T>
              ) : (
                <T>Your agents run on your computer. Start Portal there first.</T>
              )}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            {localEnvironmentOff ? (
              <Button render={<Link to="/settings/connections" />} size="sm">
                <T>Open Environments</T>
              </Button>
            ) : (
              <ol className="w-full space-y-4 text-left">
                {cloudEnabled ? <PortalConnectSteps /> : <PairingSteps />}
              </ol>
            )}
          </EmptyContent>
        </Empty>
      </div>
    </SidebarInset>
  );
}

function PortalConnectSteps() {
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const loadFailed = useClerkLoadFailed();
  const { openAuthPrompt } = useT3ConnectAuthPrompt();
  return (
    <>
      <SetupStep number={1}>
        {loadFailed ? (
          <Button size="sm" onClick={retryClerkLoad}>
            <T>Retry sign-in</T>
          </Button>
        ) : isSignedIn ? (
          <p className="flex items-center gap-1.5 text-muted-foreground">
            <CheckIcon className="size-4" />
            <T>Signed in</T>
          </p>
        ) : (
          <Button size="sm" disabled={!isLoaded} onClick={openAuthPrompt}>
            <T>Sign in</T>
          </Button>
        )}
      </SetupStep>
      <SetupStep number={2}>
        <ConnectDesktopApp isSignedIn={Boolean(isSignedIn)} />
        {isSignedIn ? (
          <div className="mt-4 space-y-1.5">
            <CloudEnvironmentConnectRows
              primaryEnvironmentId={null}
              savedEnvironments={[]}
              refreshWhileEmpty
              empty={
                <p className="text-xs text-muted-foreground">
                  <T>Waiting for your computer…</T>
                </p>
              }
            />
          </div>
        ) : null}
      </SetupStep>
    </>
  );
}

function PairingSteps() {
  return (
    <>
      <SetupStep number={1}>
        <ConnectDesktopApp isSignedIn={false} />
      </SetupStep>
      <SetupStep number={2}>
        <Button render={<Link to="/settings/connections" />} size="sm">
          <T>Add pairing link</T>
        </Button>
      </SetupStep>
    </>
  );
}

function SetupStep({
  number,
  children,
}: {
  readonly number: number;
  readonly children: ReactNode;
}) {
  return (
    <li className="flex gap-3">
      <span className="w-2 shrink-0 pt-1 text-muted-foreground">{number}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

interface ReleaseDownloadEntry {
  readonly arch: string;
  readonly label: string;
  readonly filename: string;
  readonly size: number;
  readonly url: string;
}

interface ReleaseDownloadLinksResponse {
  readonly version: string;
  readonly downloads: ReadonlyArray<ReleaseDownloadEntry>;
}

function AuthenticatedDesktopDownloads() {
  const { getToken } = useAuth();
  const [downloadingArch, setDownloadingArch] = useState<"arm64" | "x64" | null>(null);
  const [errorKind, setErrorKind] = useState<"unavailable" | "failed" | null>(null);

  const handleDownload = async (arch: "arm64" | "x64") => {
    const relayUrl = resolveCloudPublicConfig().relayUrl;
    if (!relayUrl) {
      setErrorKind("unavailable");
      return;
    }
    setDownloadingArch(arch);
    setErrorKind(null);
    try {
      const token = await getToken(resolveRelayClerkTokenOptions());
      if (!token) {
        setErrorKind("failed");
        return;
      }
      const response = await fetch(`${relayUrl.replace(/\/+$/u, "")}/v1/releases/download-links`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      });
      if (response.status === 404) {
        setErrorKind("unavailable");
        return;
      }
      if (!response.ok) {
        setErrorKind("failed");
        return;
      }
      const payload = (await response.json()) as ReleaseDownloadLinksResponse;
      const entry =
        payload.downloads.find((item) => item.arch === arch) ?? payload.downloads[0] ?? null;
      if (!entry?.url) {
        setErrorKind("unavailable");
        return;
      }
      window.location.assign(entry.url);
    } catch {
      setErrorKind("failed");
    } finally {
      setDownloadingArch(null);
    }
  };

  return (
    <div className="space-y-1.5 pt-1">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={downloadingArch !== null}
          onClick={() => void handleDownload("arm64")}
        >
          <DownloadIcon className="size-3.5" />
          {downloadingArch === "arm64" ? (
            <T>Preparing download…</T>
          ) : (
            <T>Download Portal (Apple Silicon)</T>
          )}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={downloadingArch !== null}
          onClick={() => void handleDownload("x64")}
        >
          {downloadingArch === "x64" ? <T>Preparing download…</T> : <T>Intel Mac</T>}
        </Button>
      </div>
      {errorKind === "unavailable" ? (
        <p className="text-xs text-muted-foreground">
          <T>Desktop installer is not published yet. Try again shortly.</T>
        </p>
      ) : errorKind === "failed" ? (
        <p className="text-xs text-destructive">
          <T>Could not start download. Please try again.</T>
        </p>
      ) : null}
    </div>
  );
}

function ConnectDesktopApp({ isSignedIn }: { readonly isSignedIn: boolean }) {
  const cloudEnabled = hasCloudPublicConfig();
  return (
    <div className="space-y-2">
      <p>
        <T>Connect your computer from the Portal desktop app:</T>
      </p>
      <p className="text-xs text-muted-foreground">
        <T>
          Open Portal on your computer, go to Settings → Sharing &amp; access, and link it to your
          account (or click Reconnect if it was previously linked to another relay).
        </T>
      </p>
      {cloudEnabled ? (
        isSignedIn ? (
          <AuthenticatedDesktopDownloads />
        ) : (
          <p className="pt-1 text-xs text-muted-foreground">
            <T>Sign in above to download the Portal desktop app.</T>
          </p>
        )
      ) : (
        <div className="pt-1">
          <Button
            render={<a href={DESKTOP_DOWNLOAD_URL} target="_blank" rel="noreferrer noopener" />}
            size="sm"
            variant="outline"
          >
            <T>Download Portal desktop app</T>
          </Button>
        </div>
      )}
    </div>
  );
}
