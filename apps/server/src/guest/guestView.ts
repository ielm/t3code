import {
  findThreadGuestShare,
  type GuestSessionId,
  type GuestShareId,
  type GuestShareView,
  type GuestThreadModel,
  type OrchestrationV2AppThread,
  type ServerProvider,
  type ThreadGuest,
  type ThreadGuestShare,
  threadShareGuests,
} from "@t3tools/contracts";

/** The thread's model as the owner's composer labels it, from the configured providers. */
export function guestThreadModel(
  selection: OrchestrationV2AppThread["modelSelection"],
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver" | "models">>,
): GuestThreadModel {
  const provider = providers.find((candidate) => candidate.instanceId === selection.instanceId);
  const model = provider?.models.find((candidate) => candidate.slug === selection.model);
  return {
    driver: provider?.driver ?? null,
    name: model?.name ?? selection.model,
    ...(model?.shortName === undefined ? {} : { shortName: model.shortName }),
    ...(model?.subProvider === undefined ? {} : { subProvider: model.subProvider }),
  };
}

/** Resolves the active guest entry for a share + optional session guestId. */
export function resolveShareGuest(
  share: ThreadGuestShare,
  guestId: GuestSessionId | undefined,
): ThreadGuest | null {
  const guests = threadShareGuests(share);
  if (guestId !== undefined) {
    return guests.find((candidate) => candidate.id === guestId) ?? null;
  }
  return share.reusable === true ? null : (guests[0] ?? null);
}

/** The share as its guest sees it, or null before the guest has joined (or after revocation). */
export function guestShareView(
  thread: OrchestrationV2AppThread,
  model: GuestThreadModel,
  options?: {
    readonly shareId?: GuestShareId | undefined;
    readonly guestId?: GuestSessionId | undefined;
  },
): GuestShareView | null {
  const share =
    options?.shareId !== undefined
      ? findThreadGuestShare(thread, options.shareId)
      : (thread.guestShare ?? null);
  if (!share) return null;
  const guest = resolveShareGuest(share, options?.guestId);
  if (guest === null) return null;
  const visibleMessages = share.messages.filter(
    (message) => message.guestId === undefined || message.guestId === guest.id,
  );
  return {
    shareId: share.id,
    threadId: thread.id,
    guestId: guest.id,
    title: thread.title,
    guestName: guest.name,
    expiresAt: share.expiresAt,
    messages: visibleMessages,
    model,
  };
}

/** View payload for a descendant subagent thread opened inside an active guest share. */
export function guestSubagentView(input: {
  readonly share: ThreadGuestShare;
  readonly guest: ThreadGuest;
  readonly subagentThread: OrchestrationV2AppThread;
  readonly model: GuestThreadModel;
}): GuestShareView {
  return {
    shareId: input.share.id,
    threadId: input.subagentThread.id,
    guestId: input.guest.id,
    title: input.subagentThread.title,
    guestName: input.guest.name,
    expiresAt: input.share.expiresAt,
    messages: [],
    model: input.model,
  };
}
