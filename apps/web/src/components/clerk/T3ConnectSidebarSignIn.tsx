import { useAuth, useClerk, useUser } from "@clerk/react";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ChevronsUpDownIcon,
  GlobeIcon,
  InboxIcon,
  LogInIcon,
  LogOutIcon,
  RotateCwIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  UserCogIcon,
} from "lucide-react";

import { usePrimaryCloudLinkState } from "../../cloud/cloudLinkState";
import {
  updateManagedRelayAccountPreferencesCommand,
  useManagedRelayAccountPreferences,
  useManagedRelayDevices,
  useManagedRelayEnvironmentsCatalog,
  useManagedRelayPeople,
  useManagedRelaySharedThreads,
  useManagedTunnelUsage,
} from "../../cloud/managedRelayState";
import { hasCloudPublicConfig, resolveCloudPublicConfig } from "../../cloud/publicConfig";
import { detectRelayLinkMismatch } from "../../cloud/t3ConnectState";
import { cn } from "../../lib/utils";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { retryClerkLoad, useClerkLoadFailed } from "./clerkLoadFailure";
import { useT3ConnectAccountPage } from "./T3ConnectAccountPages";
import { useT3ConnectAuthPrompt } from "./useT3ConnectAuthPrompt";

function accountInitials(name: string | null, email: string | null): string {
  const source = (name ?? email ?? "P").trim();
  const parts = source.split(/\s+/u).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function AccountAvatar({
  imageUrl,
  initials,
  size,
  statusTone,
}: {
  readonly imageUrl: string | null;
  readonly initials: string;
  readonly size: "sm" | "md";
  readonly statusTone?: "online" | "warning" | "idle";
}) {
  const sizeClass = size === "md" ? "size-9 text-xs" : "size-7 text-2xs";
  const dotClass =
    statusTone === "online"
      ? "bg-success"
      : statusTone === "warning"
        ? "bg-warning"
        : "bg-muted-foreground/50";
  return (
    <span className="relative inline-flex shrink-0">
      {imageUrl ? (
        <img
          src={imageUrl}
          alt=""
          className={cn("rounded-full object-cover ring-1 ring-border/70", sizeClass)}
        />
      ) : (
        <span
          aria-hidden="true"
          className={cn(
            "flex items-center justify-center rounded-full bg-primary/15 font-semibold text-primary ring-1 ring-border/70",
            sizeClass,
          )}
        >
          {initials}
        </span>
      )}
      {statusTone !== undefined ? (
        <span
          aria-hidden="true"
          className={cn(
            "absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-sidebar",
            dotClass,
          )}
        />
      ) : null}
    </span>
  );
}

export function T3ConnectSidebarSignIn() {
  if (!hasCloudPublicConfig()) return null;

  return <ConfiguredT3ConnectSidebarSignIn />;
}

export function T3ConnectSidebarAvatar() {
  if (!hasCloudPublicConfig()) return null;

  return <ConfiguredT3ConnectSidebarAvatar />;
}

function ConfiguredT3ConnectSidebarAvatar() {
  const gt = useGT();
  const clerk = useClerk();
  const navigate = useNavigate();
  const { isLoaded, isSignedIn, userId } = useAuth();
  const { user } = useUser();
  const accountPage = useT3ConnectAccountPage();
  const primaryCloudLink = usePrimaryCloudLinkState();
  const tunnelUsage = useManagedTunnelUsage();
  const devices = useManagedRelayDevices();
  const people = useManagedRelayPeople();
  const catalog = useManagedRelayEnvironmentsCatalog();
  const sharedThreads = useManagedRelaySharedThreads();
  const preferences = useManagedRelayAccountPreferences();
  const updatePreferences = useAtomCommand(updateManagedRelayAccountPreferencesCommand, {
    reportFailure: false,
  });

  if (!isLoaded || !isSignedIn) return null;

  const primaryEmail =
    user?.primaryEmailAddress?.emailAddress ?? user?.emailAddresses?.[0]?.emailAddress ?? null;
  const fullName =
    user?.fullName?.trim() ||
    [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim() ||
    user?.username?.trim() ||
    primaryEmail?.split("@")[0] ||
    gt`Portal Account`;
  const imageUrl = user?.hasImage && user.imageUrl ? user.imageUrl : null;
  const initials = accountInitials(fullName, primaryEmail);

  const relayMismatch = detectRelayLinkMismatch({
    linkState: primaryCloudLink.data,
    configuredRelayUrl: resolveCloudPublicConfig().relayUrl,
    currentUserId: userId ?? null,
  });
  const primaryLinked =
    relayMismatch === null &&
    primaryCloudLink.data?.linked === true &&
    primaryCloudLink.data.linkRevoked !== true;
  const usedTunnels = tunnelUsage.used;
  const tunnelLimit = tunnelUsage.limit;
  const statusTone: "online" | "warning" | "idle" =
    relayMismatch !== null
      ? "warning"
      : primaryLinked || (usedTunnels !== null && usedTunnels > 0)
        ? "online"
        : "idle";
  const statusLabel =
    relayMismatch !== null
      ? gt`Reconnect Portal Connect`
      : usedTunnels !== null && tunnelLimit !== null
        ? statusTone === "online"
          ? gt`Connected · ${{ used: usedTunnels }}/${{ limit: tunnelLimit }} tunnels`
          : gt`${{ used: usedTunnels }}/${{ limit: tunnelLimit }} tunnels`
        : primaryLinked
          ? gt`Portal Connect on`
          : gt`Portal Connect off`;
  const triggerSecondary = relayMismatch !== null ? statusLabel : (primaryEmail ?? statusLabel);
  const pairedDevicesCount = devices.data?.length ?? 0;
  const circles = people.data?.circles ?? [];
  const pendingInvitesCount =
    (catalog.data?.pendingInvites.length ?? 0) + (sharedThreads.data?.pendingInvites.length ?? 0);
  const requireShareApproval = preferences.data ? !preferences.data.autoAcceptShares : false;

  const handleToggleRequireApproval = async (nextRequired: boolean) => {
    if (!preferences.accountId) return;
    const result = await updatePreferences({
      accountId: preferences.accountId,
      autoAcceptShares: !nextRequired,
    });
    if (result._tag === "Success") {
      preferences.refresh();
      toastManager.add({
        type: "success",
        title: nextRequired
          ? gt`Incoming shares now require approval`
          : gt`Incoming shares are accepted automatically`,
      });
    }
  };

  return (
    <>
      <SidebarMenu>
        <SidebarMenuItem>
          <Menu>
            <MenuTrigger
              render={
                <SidebarMenuButton
                  size="lg"
                  tooltip={fullName}
                  aria-label={gt`Portal Account menu`}
                />
              }
            >
              <AccountAvatar
                imageUrl={imageUrl}
                initials={initials}
                size="sm"
                statusTone={statusTone}
              />
              <span className="grid min-w-0 flex-1 text-left leading-tight group-data-[collapsible=icon]:hidden">
                <span className="truncate text-xs font-medium text-sidebar-foreground">
                  {fullName}
                </span>
                <span className="truncate text-2xs text-sidebar-muted-foreground">
                  {triggerSecondary}
                </span>
              </span>
              {pendingInvitesCount > 0 ? (
                <Badge
                  size="sm"
                  variant="info"
                  className="shrink-0 group-data-[collapsible=icon]:hidden"
                >
                  {pendingInvitesCount}
                </Badge>
              ) : null}
              <ChevronsUpDownIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-sidebar-muted-foreground group-data-[collapsible=icon]:hidden"
              />
            </MenuTrigger>
            <MenuPopup side="top" align="start" sideOffset={8} className="w-64">
              <div className="px-2.5 py-2">
                <div className="flex items-center gap-2.5">
                  <AccountAvatar imageUrl={imageUrl} initials={initials} size="md" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">{fullName}</p>
                    {primaryEmail ? (
                      <p className="truncate text-xs text-muted-foreground">{primaryEmail}</p>
                    ) : null}
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-1.5 rounded-md bg-muted/50 px-2 py-1 text-xs text-muted-foreground">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      statusTone === "online"
                        ? "bg-success"
                        : statusTone === "warning"
                          ? "bg-warning"
                          : "bg-muted-foreground/50",
                    )}
                  />
                  <span className="truncate">{statusLabel}</span>
                </div>
                {circles.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {circles.map((circle) => (
                      <Badge key={circle.slug} size="sm" variant="secondary">
                        {circle.name}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>
              <MenuSeparator />
              {pendingInvitesCount > 0 ? (
                <MenuItem onClick={() => void navigate({ to: "/settings/access" })}>
                  <InboxIcon />
                  <span className="flex-1 truncate">
                    <T>Pending invites</T>
                  </span>
                  <Badge size="sm" variant="info">
                    {pendingInvitesCount}
                  </Badge>
                </MenuItem>
              ) : null}
              <MenuItem
                onClick={() => {
                  if (relayMismatch !== null) {
                    void navigate({ to: "/settings/access" });
                    return;
                  }
                  accountPage.open?.("t3-connect");
                }}
              >
                <GlobeIcon />
                <span className="flex-1 truncate">
                  <T>Portal Connect &amp; machines</T>
                </span>
                {usedTunnels !== null && tunnelLimit !== null ? (
                  <MenuItemDetail>
                    {usedTunnels}/{tunnelLimit}
                  </MenuItemDetail>
                ) : null}
              </MenuItem>
              <MenuItem onClick={() => accountPage.open?.("mobile-clients")}>
                <SmartphoneIcon />
                <span className="flex-1 truncate">
                  <T>Mobile devices</T>
                </span>
                {pairedDevicesCount > 0 ? (
                  <MenuItemDetail>{pairedDevicesCount}</MenuItemDetail>
                ) : null}
              </MenuItem>
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
                <span className="flex min-w-0 items-center gap-2 text-foreground">
                  <ShieldCheckIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">
                    <T>Require approval for shares</T>
                  </span>
                </span>
                <Switch
                  checked={requireShareApproval}
                  disabled={!preferences.accountId || preferences.isPending}
                  onCheckedChange={(checked) => void handleToggleRequireApproval(checked)}
                  aria-label={gt`Require approval for incoming shares`}
                />
              </div>
              <MenuItem onClick={() => accountPage.open?.("account")}>
                <UserCogIcon />
                <span className="flex-1 truncate">
                  <T>Account &amp; sign-in methods</T>
                </span>
              </MenuItem>
              <MenuSeparator />
              <MenuItem variant="destructive" onClick={() => void clerk.signOut()}>
                <LogOutIcon />
                <T>Sign out</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        </SidebarMenuItem>
      </SidebarMenu>
      {/* Keep portals rendered while the modal can open so custom account pages stay mounted. */}
      {accountPage.portals}
    </>
  );
}

function ConfiguredT3ConnectSidebarSignIn() {
  const { isLoaded, isSignedIn } = useAuth();
  const loadFailed = useClerkLoadFailed();
  const { openAuthPrompt } = useT3ConnectAuthPrompt();

  if (loadFailed) {
    return (
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton onClick={retryClerkLoad}>
            <RotateCwIcon />
            <span>
              <T>Retry T3 Connect</T>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    );
  }
  if (!isLoaded || isSignedIn) return null;

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton onClick={openAuthPrompt}>
          <LogInIcon />
          <span>
            <T>Sign in to T3 Connect</T>
          </span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
