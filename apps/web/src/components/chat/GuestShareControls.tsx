import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type ChatAttachment,
  type GuestMessageId,
  type GuestSessionId,
  type GuestShareId,
  listThreadGuestShares,
  type ScopedThreadRef,
  type ThreadGuestShare,
  threadShareGuests,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT, plural, part } from "gt-react";
import { CheckIcon, CopyIcon, Link2Icon, UserIcon, UsersIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { hasCloudPublicConfig } from "~/cloud/publicConfig";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useDeadlinePassed } from "~/hooks/useDeadline";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useQuietThreadProjection } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { threadSharePresenceQuery } from "~/state/threadShares";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { useAssetUrls } from "~/assets/assetUrls";
import { type ChatFileAttachment, isImageAttachment } from "../../types";
import { buildExpandedImagePreview, type ExpandedImagePreview } from "./ExpandedImagePreview";
import { GuestMessageAttachments } from "./GuestMessageAttachments";
import { GuestMessageName, guestBubbleClassName } from "./guestMessageStyle";
import { guestShareDialogThreadAtom } from "./guestShareDialogState";
import { ThreadPeopleShareSection } from "./ThreadPeopleShareSection";

function useThreadGuestShares(threadRef: ScopedThreadRef | null): ReadonlyArray<ThreadGuestShare> {
  return listThreadGuestShares(useQuietThreadProjection(threadRef)?.projection.thread);
}

export function GuestShareDialogHost() {
  const threadRef = useAtomValue(guestShareDialogThreadAtom);
  if (threadRef === null) return null;
  return (
    <GuestShareDialog
      key={`${threadRef.environmentId}:${threadRef.threadId}`}
      threadRef={threadRef}
      onClose={() => appAtomRegistry.set(guestShareDialogThreadAtom, null)}
    />
  );
}

type CreateState =
  | { readonly status: "idle" }
  | { readonly status: "creating" }
  | { readonly status: "created"; readonly url: string; readonly reusable: boolean }
  | { readonly status: "failed"; readonly message: string };

type LinkMode = "single" | "reusable";

function GuestShareDialog({
  threadRef,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const activeShares = useThreadGuestShares(threadRef);
  const canCreate = useAtomValue(
    serverEnvironment.createGuestShare.permissionAtom(threadRef.environmentId),
  );
  const createGuestShare = useAtomCommand(serverEnvironment.createGuestShare, {
    reportFailure: false,
  });
  const closeGuestShare = useOrchestrationCommand(threadEnvironment.closeGuestShare, {
    label: "stop guest share",
  });
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "guest link",
      unavailableMessage: msg("Clipboard API is unavailable while copying guest link."),
      failureMessage: msg("Failed to copy guest link to the clipboard."),
    },
  });
  const [linkMode, setLinkMode] = useState<LinkMode>("single");
  const [state, setState] = useState<CreateState>({ status: "idle" });
  const [revokingKey, setRevokingKey] = useState<string | null>(null);

  const create = async () => {
    const reusable = linkMode === "reusable";
    setState({ status: "creating" });
    const result = await createGuestShare({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, reusable },
    });
    if (result._tag === "Success") {
      setState({ status: "created", url: result.value.url, reusable });
      return;
    }
    if (isAtomCommandInterrupted(result)) {
      setState({ status: "idle" });
      return;
    }
    const error = squashAtomCommandFailure(result);
    setState({
      status: "failed",
      message: error instanceof Error ? error.message : gt`Could not create a guest link.`,
    });
  };

  const revokeShare = async (shareId?: GuestShareId, guestId?: GuestSessionId) => {
    const key = `${shareId ?? "all"}:${guestId ?? ""}`;
    setRevokingKey(key);
    await closeGuestShare({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        ...(shareId === undefined ? {} : { shareId }),
        ...(guestId === undefined ? {} : { guestId }),
      },
    });
    setRevokingKey(null);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && state.status !== "creating") onClose();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>Share thread</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Share directly with Portal users using per-person permissions, or create a temporary
              guest link for anyone with a browser.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            {hasCloudPublicConfig() ? (
              <div className="border-b border-border pb-4">
                <ThreadPeopleShareSection threadRef={threadRef} canManage={canCreate} />
              </div>
            ) : null}
            <span className="text-xs font-medium text-foreground">
              <T>Anyone with link</T>
            </span>
            {state.status === "created" ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    aria-label={gt`Guest link`}
                    value={state.url}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  <Button size="sm" variant="outline" onClick={() => copyToClipboard(state.url)}>
                    {isCopied ? <CheckIcon /> : <CopyIcon />}
                    {isCopied ? gt`Copied` : gt({ context: "verb, copy the link" })`Copy`}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  {state.reusable
                    ? gt`Reusable link · Anyone with this URL can join with their name for 24 hours.`
                    : gt`Single-use link · Works in one browser and expires in 24 hours.`}
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                <ToggleGroup
                  aria-label={gt`Guest link type`}
                  className="w-full *:flex-1"
                  value={[linkMode]}
                  onValueChange={(next) => {
                    const value = next[0];
                    if (value === "single" || value === "reusable") setLinkMode(value);
                  }}
                >
                  <Toggle value="single">
                    <UserIcon className="size-3.5" />
                    <T>Single-use</T>
                  </Toggle>
                  <Toggle value="reusable">
                    <UsersIcon className="size-3.5" />
                    <T>Reusable</T>
                  </Toggle>
                </ToggleGroup>
                <p className="text-muted-foreground text-xs">
                  {linkMode === "reusable"
                    ? gt`Multiple people can join with one link and their own names. Expires in 24 hours.`
                    : gt`Works in one browser and expires in 24 hours. Existing guests stay connected.`}
                </p>
              </div>
            )}

            {state.status === "failed" ? (
              <p role="alert" className="text-destructive text-xs">
                {state.message}
              </p>
            ) : null}

            {activeShares.length > 0 ? (
              <div className="flex flex-col gap-2 border-t border-border pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    <T>Active links</T>
                  </span>
                  {activeShares.length > 1 ? (
                    <Button
                      size="xs"
                      variant="ghost-muted"
                      disabled={revokingKey !== null}
                      onClick={() => void revokeShare()}
                    >
                      <T>Stop all</T>
                    </Button>
                  ) : null}
                </div>
                <ul className="flex flex-col gap-2">
                  {activeShares.map((share) => (
                    <ActiveShareRow
                      key={share.id}
                      share={share}
                      disabled={revokingKey !== null}
                      onRevokeShare={() => void revokeShare(share.id)}
                      onRevokeGuest={(guestId) => void revokeShare(share.id, guestId)}
                    />
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          {state.status === "created" ? (
            <>
              <Button variant="outline" size="sm" onClick={() => setState({ status: "idle" })}>
                <T>Create another</T>
              </Button>
              <Button size="sm" onClick={onClose}>
                <T context="button that closes the dialog">Done</T>
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={onClose}
                disabled={state.status === "creating"}
              >
                <T>Cancel</T>
              </Button>
              <Button
                size="sm"
                onClick={() => void create()}
                disabled={!canCreate || state.status === "creating"}
              >
                {state.status === "creating" ? gt`Creating...` : gt`Create link`}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function ActiveShareRow({
  share,
  disabled,
  onRevokeShare,
  onRevokeGuest,
}: {
  readonly share: ThreadGuestShare;
  readonly disabled: boolean;
  readonly onRevokeShare: () => void;
  readonly onRevokeGuest: (guestId: GuestSessionId) => void;
}) {
  const gt = useGT();
  const expired = useDeadlinePassed(Date.parse(share.expiresAt));
  const guests = threadShareGuests(share);
  const label = share.reusable ? gt`Reusable link` : gt`Single-use link`;

  return (
    <li className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-muted/20 px-3 py-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {share.reusable ? (
            <UsersIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <Link2Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate font-medium text-foreground">{label}</span>
          {expired ? (
            <span className="text-muted-foreground">· {gt`Expired`}</span>
          ) : guests.length === 0 ? (
            <span className="text-muted-foreground">· {gt`Waiting to join`}</span>
          ) : null}
        </div>
        <Button size="xs" variant="ghost-muted" disabled={disabled} onClick={onRevokeShare}>
          <T>Revoke</T>
        </Button>
      </div>
      {guests.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {guests.map((guest) => (
            <li
              key={guest.id}
              className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background px-2 py-0.5 text-xs text-foreground"
            >
              <span>{guest.name}</span>
              <button
                type="button"
                disabled={disabled}
                aria-label={gt`Remove ${{ guestName: guest.name }}`}
                className="cursor-pointer rounded-xs text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                onClick={() => onRevokeGuest(guest.id)}
              >
                <XIcon className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** Header status for a shared thread, with quick access to manage guests or stop sharing. */
export function GuestShareIndicator({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const shares = useThreadGuestShares(threadRef);
  const presenceResult = useAtomValue(
    threadSharePresenceQuery({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }),
  );
  const participants = AsyncResult.getOrElse(presenceResult, () => ({
    participants: [],
  })).participants;
  const externalViewers = participants.filter((viewer) => viewer.userId !== "host-owner");
  const closeGuestShare = useOrchestrationCommand(threadEnvironment.closeGuestShare, {
    label: "stop guest share",
  });
  const [closing, setClosing] = useState(false);
  if (shares.length === 0 && externalViewers.length === 0) return null;
  const totalGuests = shares.reduce((sum, share) => sum + threadShareGuests(share).length, 0);
  const presenceLabel =
    externalViewers.length === 1
      ? gt`${{ name: externalViewers[0]!.displayName }} is viewing`
      : externalViewers.length > 1
        ? gt`${{ count: externalViewers.length }} people viewing`
        : null;
  return (
    <div className="flex shrink-0 items-center gap-1 text-muted-foreground text-xs">
      {presenceLabel ? (
        <Button
          size="xs"
          variant="ghost-muted"
          onClick={() => appAtomRegistry.set(guestShareDialogThreadAtom, threadRef)}
        >
          <span aria-hidden className="size-1.5 rounded-full bg-success" />
          <span>{presenceLabel}</span>
        </Button>
      ) : null}
      {shares.length > 0 ? (
        <>
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => appAtomRegistry.set(guestShareDialogThreadAtom, threadRef)}
          >
            {totalGuests > 1 || shares.some((share) => share.reusable) ? (
              <UsersIcon aria-hidden className="size-3.5" />
            ) : (
              <UserIcon aria-hidden className="size-3.5" />
            )}
            <GuestShareStatus shares={shares} />
          </Button>
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={closing}
            onClick={async () => {
              setClosing(true);
              await closeGuestShare({
                environmentId: threadRef.environmentId,
                input: { threadId: threadRef.threadId },
              });
              setClosing(false);
            }}
          >
            <T>Stop sharing</T>
          </Button>
        </>
      ) : null}
    </div>
  );
}

function GuestShareStatus({ shares }: { readonly shares: ReadonlyArray<ThreadGuestShare> }) {
  const gt = useGT();
  const latestExpiry = shares.reduce((max, share) => Math.max(max, Date.parse(share.expiresAt)), 0);
  const allExpired = useDeadlinePassed(latestExpiry);
  if (allExpired) {
    return (
      <span>
        <T>Guest link expired</T>
      </span>
    );
  }
  const allGuests = shares.flatMap((share) => threadShareGuests(share));
  if (allGuests.length === 1) {
    return <span>{gt`${{ guestName: allGuests[0]!.name }} is a guest`}</span>;
  }
  if (allGuests.length > 1) {
    return (
      <span>
        {gt`${plural(
          { count: allGuests.length },
          {
            one: part`${{ count: allGuests.length }} guest`,
            other: part`${{ count: allGuests.length }} guests`,
          },
        )}`}
      </span>
    );
  }
  if (shares.length === 1) {
    return <span>{gt`Guest link active`}</span>;
  }
  return (
    <span>
      {gt`${plural(
        { count: shares.length },
        {
          one: part`${{ count: shares.length }} guest link active`,
          other: part`${{ count: shares.length }} guest links active`,
        },
      )}`}
    </span>
  );
}

/**
 * Guests' messages wait at the end of the timeline until the owner sends or dismisses each one.
 * Sent ones then show in the timeline as normal user messages with the guest's name.
 */
export function GuestPendingMessages({
  threadRef,
  onImageExpand,
  onFileOpen,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly onImageExpand: (preview: ExpandedImagePreview) => void;
  readonly onFileOpen: (attachment: ChatFileAttachment) => void;
}) {
  const gt = useGT();
  const shares = useThreadGuestShares(threadRef);
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const resolveGuestMessage = useOrchestrationCommand(threadEnvironment.resolveGuestMessage, {
    label: "resolve guest message",
  });
  const [busyIds, setBusyIds] = useState<ReadonlySet<GuestMessageId>>(new Set());
  const pending = shares
    .flatMap((share) =>
      share.messages
        .filter((message) => message.status === "pending")
        .map((message) => ({
          message,
          guestName: message.guestName ?? share.guestName ?? gt`Guest`,
        })),
    )
    .toSorted((a, b) => a.message.submittedAt.localeCompare(b.message.submittedAt));
  // The files are the thread's attachments, which the owner's environment serves like any other.
  const images = pending
    .flatMap(({ message }) => message.attachments ?? [])
    .filter(isImageAttachment);
  const imageUrls = useAssetUrls(
    threadRef.environmentId,
    images.map((image) => ({ _tag: "attachment" as const, attachmentId: image.id })),
  );
  const imageUrlById = new Map(
    images.flatMap((image, index) => {
      const url = imageUrls[index];
      return url ? [[image.id, url] as const] : [];
    }),
  );
  if (pending.length === 0) return null;
  const openImage = (attachment: ChatAttachment) => {
    const preview = buildExpandedImagePreview(
      images.map((image) => ({ ...image, previewUrl: imageUrlById.get(image.id) ?? "" })),
      attachment.id,
    );
    if (preview) onImageExpand(preview);
  };

  const resolve = async (guestMessageId: GuestMessageId, decision: "send" | "dismiss") => {
    setBusyIds((ids) => new Set(ids).add(guestMessageId));
    await resolveGuestMessage({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, guestMessageId, decision },
    });
    setBusyIds((ids) => {
      const next = new Set(ids);
      next.delete(guestMessageId);
      return next;
    });
  };

  return (
    <ol
      className="chat-content-lane flex flex-col gap-4 pb-4"
      aria-label={gt`${plural(
        { count: pending.length },
        {
          one: part`${{ count: pending.length }} guest message waiting`,
          other: part`${{ count: pending.length }} guest messages waiting`,
        },
      )}`}
      aria-live="polite"
    >
      {pending.map(({ message, guestName }) => {
        const busy = busyIds.has(message.id);
        return (
          <li key={message.id} className="flex flex-col items-end gap-1">
            <GuestMessageName name={guestName} />
            <div
              className={cn(
                "flex min-w-0 max-w-[80%] flex-col gap-2 rounded-2xl p-3 text-foreground",
                guestBubbleClassName(true),
              )}
            >
              <GuestMessageAttachments
                attachments={message.attachments ?? []}
                imageUrl={(attachment) => imageUrlById.get(attachment.id)}
                onOpenImage={openImage}
                onOpenFile={onFileOpen}
              />
              {message.text ? (
                <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {message.text}
                </p>
              ) : null}
            </div>
            {canOperate ? (
              <div className="flex items-center gap-1 pe-1">
                <Button
                  size="xs"
                  variant="ghost-muted"
                  disabled={busy}
                  aria-label={gt`Dismiss message from ${{ guestName }}`}
                  onClick={() => void resolve(message.id, "dismiss")}
                >
                  <T>Dismiss</T>
                </Button>
                <Button
                  size="xs"
                  disabled={busy}
                  aria-label={gt`Send message from ${{ guestName }}`}
                  onClick={() => void resolve(message.id, "send")}
                >
                  <T>Send</T>
                </Button>
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
