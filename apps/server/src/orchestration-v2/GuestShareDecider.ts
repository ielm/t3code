import {
  GUEST_MAX_SHARES_PER_THREAD,
  GUEST_PENDING_ATTACHMENT_BYTES_LIMIT,
  GUEST_PENDING_MESSAGE_LIMIT,
  GUEST_RESOLVED_MESSAGE_LIMIT,
  GUEST_REUSABLE_MAX_GUESTS,
  type GuestMessageAttribution,
  type GuestMessageId,
  GuestSessionId,
  listThreadGuestShares,
  type OrchestrationMessageContext,
  type OrchestrationV2AppThread,
  type OrchestrationV2ServerCommand,
  type ThreadGuest,
  type ThreadGuestMessage,
  type ThreadGuestShare,
  threadShareGuests,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Result from "effect/Result";

export type GuestShareCommand = Extract<
  OrchestrationV2ServerCommand,
  {
    readonly type:
      | "thread.guest-share.open"
      | "thread.guest-share.redeem"
      | "thread.guest-share.close"
      | "thread.guest-message.submit"
      | "thread.guest-message.dismiss";
  }
>;

/** Failures a guest may be told about. Any other dispatch failure reaches them as "rejected". */
export const GUEST_FAILURE = {
  inactive: "This guest link is no longer active.",
  used: "This guest link was already used.",
  full: "This guest link has reached its guest limit.",
  busy: "Wait for the owner to answer your earlier messages.",
  filesBusy: "Wait for the owner to answer your earlier messages before you attach more files.",
} as const;

const isExpired = (share: ThreadGuestShare, now: DateTime.Utc) =>
  DateTime.toEpochMillis(now) >= Date.parse(share.expiresAt);

const pendingAttachments = (shares: ReadonlyArray<ThreadGuestShare>) =>
  shares.flatMap((share) =>
    share.messages.flatMap((message) =>
      message.status === "pending" ? (message.attachments ?? []) : [],
    ),
  );

const isShareArray = (value: unknown): value is ReadonlyArray<ThreadGuestShare> =>
  Array.isArray(value);

const normalizeShares = (
  input:
    | ThreadGuestShare
    | ReadonlyArray<ThreadGuestShare>
    | {
        readonly guestShare?: ThreadGuestShare | null | undefined;
        readonly guestShares?: ReadonlyArray<ThreadGuestShare> | undefined;
      }
    | null
    | undefined,
): ReadonlyArray<ThreadGuestShare> => {
  if (!input) return [];
  if (isShareArray(input)) return input;
  if ("messages" in input) return [input];
  return listThreadGuestShares(input);
};

/**
 * Stored files a share change leaves behind: those of waiting messages that were dismissed or
 * dropped with the share. A sent message keeps its files, which its thread message now holds.
 */
export function releasedGuestAttachmentIds(
  before:
    | ThreadGuestShare
    | ReadonlyArray<ThreadGuestShare>
    | {
        readonly guestShare?: ThreadGuestShare | null | undefined;
        readonly guestShares?: ReadonlyArray<ThreadGuestShare> | undefined;
      }
    | null
    | undefined,
  after:
    | ThreadGuestShare
    | ReadonlyArray<ThreadGuestShare>
    | {
        readonly guestShare?: ThreadGuestShare | null | undefined;
        readonly guestShares?: ReadonlyArray<ThreadGuestShare> | undefined;
      }
    | null
    | undefined,
): ReadonlyArray<string> {
  const beforeShares = normalizeShares(before);
  const afterById = new Map(normalizeShares(after).map((share) => [share.id, share] as const));
  const kept = new Set<string>();
  for (const prev of beforeShares) {
    const next = afterById.get(prev.id);
    if (!next) continue;
    for (const message of next.messages) {
      if (message.status === "dismissed") continue;
      for (const attachment of message.attachments ?? []) {
        kept.add(attachment.id);
      }
    }
  }
  return pendingAttachments(beforeShares)
    .map((attachment) => attachment.id)
    .filter((id) => !kept.has(id));
}

/** Keeps every pending message and only the newest resolved ones. */
function trimResolved(messages: ReadonlyArray<ThreadGuestMessage>): Array<ThreadGuestMessage> {
  let resolvedBudget = GUEST_RESOLVED_MESSAGE_LIMIT;
  const kept: Array<ThreadGuestMessage> = [];
  for (const message of messages.toReversed()) {
    if (message.status !== "pending") {
      if (resolvedBudget === 0) continue;
      resolvedBudget -= 1;
    }
    kept.push(message);
  }
  return kept.toReversed();
}

const resolveMessageInShares = (
  shares: ReadonlyArray<ThreadGuestShare>,
  guestMessageId: GuestMessageId,
  status: "sent" | "dismissed",
): Result.Result<
  {
    readonly shares: ReadonlyArray<ThreadGuestShare>;
    readonly share: ThreadGuestShare;
    readonly message: ThreadGuestMessage;
  },
  string
> => {
  for (let index = 0; index < shares.length; index += 1) {
    const share = shares[index]!;
    const message = share.messages.find((candidate) => candidate.id === guestMessageId);
    if (message === undefined) continue;
    if (message.status !== "pending") {
      return Result.fail(`Guest message ${guestMessageId} is not pending.`);
    }
    const updatedShare: ThreadGuestShare = {
      ...share,
      messages: trimResolved(
        share.messages.map((candidate) =>
          candidate.id === guestMessageId ? { ...candidate, status } : candidate,
        ),
      ),
    };
    const nextShares = shares.map((candidate, candidateIndex) =>
      candidateIndex === index ? updatedShare : candidate,
    );
    return Result.succeed({ shares: nextShares, share, message });
  }
  return Result.fail(`Guest message ${guestMessageId} is not pending.`);
};

const applyGuestShares = (
  thread: OrchestrationV2AppThread,
  shares: ReadonlyArray<ThreadGuestShare>,
  now: DateTime.Utc,
): OrchestrationV2AppThread => ({
  ...thread,
  guestShare: shares[0] ?? null,
  guestShares: shares,
  updatedAt: now,
});

const legacyGuestId = (share: ThreadGuestShare): GuestSessionId =>
  GuestSessionId.make(`legacy:${share.id}`);

/**
 * Applies a guest share command to the thread. The orchestrator runs commands one at a time, so
 * checking state here is what makes single-use links redeem once and messages send once.
 */
export function decideGuestShareCommand(input: {
  readonly thread: OrchestrationV2AppThread;
  readonly command: GuestShareCommand;
  readonly now: DateTime.Utc;
}): Result.Result<OrchestrationV2AppThread, string> {
  const { thread, command, now } = input;
  const shares = listThreadGuestShares(thread);
  const withShares = (nextShares: ReadonlyArray<ThreadGuestShare>) =>
    Result.succeed(applyGuestShares(thread, nextShares, now));

  switch (command.type) {
    case "thread.guest-share.open": {
      if (thread.archivedAt !== null) return Result.fail("Archived threads cannot be shared.");
      // Drop expired links that no longer have waiting messages so the per-thread slot budget stays fresh.
      const kept = shares.filter(
        (existing) =>
          !isExpired(existing, now) ||
          existing.messages.some((message) => message.status === "pending"),
      );
      if (kept.length >= GUEST_MAX_SHARES_PER_THREAD) {
        return Result.fail("Stop an existing guest link before creating another.");
      }
      const nextShare: ThreadGuestShare = {
        id: command.shareId,
        host: command.host,
        createdAt: DateTime.formatIso(now),
        expiresAt: command.expiresAt,
        ...(command.reusable === true ? { reusable: true } : {}),
        guestName: null,
        guests: [],
        messages: [],
      };
      return withShares([...kept, nextShare]);
    }
    case "thread.guest-share.close": {
      if (shares.length === 0) return Result.succeed(thread);
      if (command.shareId === undefined) {
        return withShares([]);
      }
      const target = shares.find((candidate) => candidate.id === command.shareId);
      if (target === undefined) return Result.succeed(thread);
      if (command.guestId === undefined) {
        return withShares(shares.filter((candidate) => candidate.id !== command.shareId));
      }
      const remainingGuests = threadShareGuests(target).filter(
        (guest) => guest.id !== command.guestId,
      );
      // Removing the sole guest of a single-use link closes the link itself.
      if (target.reusable !== true && remainingGuests.length === 0) {
        return withShares(shares.filter((candidate) => candidate.id !== command.shareId));
      }
      const updatedTarget: ThreadGuestShare = {
        ...target,
        guestName: remainingGuests[0]?.name ?? null,
        guests: remainingGuests,
        messages: target.messages.filter(
          (message) => !(message.status === "pending" && message.guestId === command.guestId),
        ),
      };
      return withShares(
        shares.map((candidate) => (candidate.id === command.shareId ? updatedTarget : candidate)),
      );
    }
    case "thread.guest-share.redeem": {
      const target = shares.find((candidate) => candidate.id === command.shareId);
      if (target === undefined || isExpired(target, now)) {
        return Result.fail(GUEST_FAILURE.inactive);
      }
      const guests = threadShareGuests(target);
      if (target.reusable !== true) {
        if (guests.length > 0) return Result.fail(GUEST_FAILURE.used);
      } else if (guests.length >= GUEST_REUSABLE_MAX_GUESTS) {
        return Result.fail(GUEST_FAILURE.full);
      }
      const joined: ThreadGuest = {
        id: command.guestId ?? legacyGuestId(target),
        name: command.guestName,
        joinedAt: DateTime.formatIso(now),
      };
      const updatedTarget: ThreadGuestShare = {
        ...target,
        guestName: target.guestName ?? command.guestName,
        guests: [...guests, joined],
      };
      return withShares(
        shares.map((candidate) => (candidate.id === command.shareId ? updatedTarget : candidate)),
      );
    }
    case "thread.guest-message.submit": {
      const target = shares.find((candidate) => candidate.id === command.shareId);
      if (target === undefined || isExpired(target, now)) {
        return Result.fail(GUEST_FAILURE.inactive);
      }
      const guests = threadShareGuests(target);
      const sender =
        command.guestId !== undefined
          ? guests.find((guest) => guest.id === command.guestId)
          : target.reusable !== true
            ? guests[0]
            : undefined;
      if (sender === undefined) {
        return Result.fail(GUEST_FAILURE.inactive);
      }
      const senderPendingCount = target.messages.filter(
        (message) =>
          message.status === "pending" &&
          (command.guestId === undefined ||
            message.guestId === undefined ||
            message.guestId === sender.id),
      ).length;
      if (senderPendingCount >= GUEST_PENDING_MESSAGE_LIMIT) {
        return Result.fail(GUEST_FAILURE.busy);
      }
      const attachments = command.attachments ?? [];
      const pendingBytes = [...pendingAttachments([target]), ...attachments].reduce(
        (total, attachment) => total + attachment.sizeBytes,
        0,
      );
      if (attachments.length > 0 && pendingBytes > GUEST_PENDING_ATTACHMENT_BYTES_LIMIT) {
        return Result.fail(GUEST_FAILURE.filesBusy);
      }
      const updatedTarget: ThreadGuestShare = {
        ...target,
        messages: trimResolved([
          ...target.messages,
          {
            id: command.guestMessageId,
            text: command.text,
            status: "pending",
            submittedAt: DateTime.formatIso(now),
            guestId: sender.id,
            guestName: sender.name,
            ...(attachments.length === 0 ? {} : { attachments }),
          },
        ]),
      };
      const nextShares = shares.map((candidate) =>
        candidate.id === command.shareId ? updatedTarget : candidate,
      );
      const updatedThread = applyGuestShares(thread, nextShares, now);
      // A request needs the owner, so a settled thread comes back as a new message brings it.
      return thread.settledOverride === "settled"
        ? Result.succeed({
            ...updatedThread,
            settledOverride: null,
            settledAt: null,
            unsettledAt: now,
          })
        : Result.succeed(updatedThread);
    }
    case "thread.guest-message.dismiss": {
      if (shares.length === 0) return Result.fail("This thread has no guest link.");
      return Result.map(
        resolveMessageInShares(shares, command.guestMessageId, "dismissed"),
        ({ shares: nextShares }) => applyGuestShares(thread, nextShares, now),
      );
    }
  }
}

/**
 * Marks a guest message sent. `text` is what the agent receives: it names the guest so the agent
 * does not mistake it for the owner's words, and so a guest cannot start a slash command.
 * `guest` lets clients show the guest's own text with their name beside it.
 */
export function decideGuestMessageSend(input: {
  readonly thread: OrchestrationV2AppThread;
  readonly guestMessageId: GuestMessageId;
  readonly now: DateTime.Utc;
}): Result.Result<
  {
    readonly thread: OrchestrationV2AppThread;
    readonly text: string;
    readonly guest: GuestMessageAttribution;
  },
  string
> {
  const shares = listThreadGuestShares(input.thread);
  if (shares.length === 0) return Result.fail("This thread has no guest link.");
  return Result.map(
    resolveMessageInShares(shares, input.guestMessageId, "sent"),
    ({ shares: nextShares, share, message }) => {
      const name = message.guestName ?? share.guestName ?? "Guest";
      const guestText = message.text;
      return {
        thread: applyGuestShares(input.thread, nextShares, input.now),
        text: `Message from guest ${name}, sent by the owner:\n\n${guestText}`,
        guest: { guestMessageId: input.guestMessageId, name, text: guestText, shareId: share.id },
      };
    },
  );
}

/**
 * The owner cancelled a queued send, so the agent never got the message. It shows as dismissed,
 * which the guest can see, instead of sent with no reply ever coming. A share that changed since
 * the send is left alone.
 */
export function guestShareAfterCancelledSend(
  thread: OrchestrationV2AppThread,
  guest: Pick<GuestMessageAttribution, "guestMessageId" | "shareId">,
  now: DateTime.Utc,
): OrchestrationV2AppThread {
  const shares = listThreadGuestShares(thread);
  const share = shares.find((candidate) => candidate.id === guest.shareId);
  if (share === undefined) return thread;
  const message = share.messages.find((candidate) => candidate.id === guest.guestMessageId);
  if (message?.status !== "sent") return thread;
  const updatedShare: ThreadGuestShare = {
    ...share,
    messages: share.messages.map((candidate) =>
      candidate.id === guest.guestMessageId ? { ...candidate, status: "dismissed" } : candidate,
    ),
  };
  return applyGuestShares(
    thread,
    shares.map((candidate) => (candidate.id === guest.shareId ? updatedShare : candidate)),
    now,
  );
}

/** Guest attribution comes only from `decideGuestMessageSend`; a client cannot claim it. */
export function withoutGuestAttribution<
  C extends { readonly context?: OrchestrationMessageContext | undefined },
>(command: C): C {
  if (command.context?.guest === undefined) return command;
  const { guest: _guest, ...context } = command.context;
  return { ...command, context };
}
