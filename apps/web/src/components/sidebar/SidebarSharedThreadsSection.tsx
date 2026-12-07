import { useNavigate } from "@tanstack/react-router";
import {
  RelayConnectionRegistration,
  RelayConnectionTarget,
} from "@t3tools/client-runtime/connection";
import type { RelaySharedThreadRecord } from "@t3tools/contracts/relay";
import { T, useGT } from "gt-react";
import { CheckIcon, MessagesSquareIcon, XIcon } from "lucide-react";
import { useState } from "react";

import {
  acceptManagedRelaySharedThreadCommand,
  declineManagedRelaySharedThreadCommand,
  useManagedRelaySharedThreads,
} from "../../cloud/managedRelayState";
import { hasCloudPublicConfig } from "../../cloud/publicConfig";
import { environmentCatalog } from "../../connection/catalog";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SidebarGroup, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { toastManager } from "../ui/toast";

export function SidebarSharedThreadsSection() {
  if (!hasCloudPublicConfig()) return null;
  return <ConfiguredSidebarSharedThreadsSection />;
}

function ConfiguredSidebarSharedThreadsSection() {
  const gt = useGT();
  const navigate = useNavigate();
  const sharedThreads = useManagedRelaySharedThreads();
  const acceptThread = useAtomCommand(acceptManagedRelaySharedThreadCommand, {
    reportFailure: false,
  });
  const declineThread = useAtomCommand(declineManagedRelaySharedThreadCommand, {
    reportFailure: false,
  });
  const registerEnvironment = useAtomCommand(environmentCatalog.register, {
    reportFailure: false,
  });
  const [busyShareId, setBusyShareId] = useState<string | null>(null);

  const shared = sharedThreads.data?.shared ?? [];
  const pendingInvites = sharedThreads.data?.pendingInvites ?? [];

  if (shared.length === 0 && pendingInvites.length === 0) {
    return null;
  }

  const handleRespond = async (shareId: string, action: "accept" | "decline") => {
    if (!sharedThreads.accountId) return;
    setBusyShareId(shareId);
    const result =
      action === "accept"
        ? await acceptThread({ accountId: sharedThreads.accountId, shareId })
        : await declineThread({ accountId: sharedThreads.accountId, shareId });
    setBusyShareId(null);
    if (result._tag === "Success") {
      sharedThreads.refresh();
      toastManager.add({
        type: "success",
        title: action === "accept" ? gt`Shared thread accepted` : gt`Thread invite declined`,
      });
    }
  };

  const handleOpenSharedThread = async (record: RelaySharedThreadRecord) => {
    setBusyShareId(record.shareId);
    await registerEnvironment(
      new RelayConnectionRegistration({
        target: new RelayConnectionTarget({
          environmentId: record.environmentId,
          label: record.environmentLabel,
        }),
      }),
    );
    setBusyShareId(null);
    const params = buildThreadRouteParams({
      environmentId: record.environmentId,
      threadId: record.threadId,
    });
    void navigate({ to: "/$environmentId/$threadId", params });
  };

  const roleLabel = (role: RelaySharedThreadRecord["role"]): string => {
    if (role === "viewer") return gt`Viewer`;
    if (role === "commenter") return gt`Commenter`;
    if (role === "collaborator") return gt`Collaborator`;
    return gt`Custom`;
  };

  return (
    <SidebarGroup>
      <p className="px-2 pb-1 text-2xs font-medium text-sidebar-muted-foreground">
        <T>Shared with me</T>
      </p>
      <SidebarMenu>
        {pendingInvites.map((invite) => (
          <SidebarMenuItem key={`invite:${invite.shareId}`}>
            <div className="flex flex-col gap-1.5 rounded-md border border-border/70 bg-muted/30 px-2 py-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <span className="truncate text-xs font-medium text-foreground">
                  {invite.threadTitle}
                </span>
                <Badge size="sm" variant="info">
                  <T>Invite</T>
                </Badge>
              </div>
              <span className="truncate text-2xs text-muted-foreground">
                {gt`${{ owner: invite.ownerDisplayName }} · ${{ role: roleLabel(invite.role) }}`}
              </span>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="xs"
                  disabled={busyShareId === invite.shareId}
                  onClick={() => void handleRespond(invite.shareId, "accept")}
                >
                  <CheckIcon className="size-3" />
                  <T>Accept</T>
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={busyShareId === invite.shareId}
                  onClick={() => void handleRespond(invite.shareId, "decline")}
                >
                  <XIcon className="size-3" />
                  <T>Decline</T>
                </Button>
              </div>
            </div>
          </SidebarMenuItem>
        ))}
        {shared.map((record) => (
          <SidebarMenuItem key={record.shareId}>
            <SidebarMenuButton
              disabled={busyShareId === record.shareId}
              tooltip={`${record.threadTitle} (${record.ownerDisplayName})`}
              onClick={() => void handleOpenSharedThread(record)}
            >
              <MessagesSquareIcon className="size-3.5 shrink-0" />
              <span className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="truncate text-xs font-medium">{record.threadTitle}</span>
                <span className="truncate text-2xs text-muted-foreground">
                  {gt`${{ owner: record.ownerDisplayName }} · ${{ role: roleLabel(record.role) }}`}
                </span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}
