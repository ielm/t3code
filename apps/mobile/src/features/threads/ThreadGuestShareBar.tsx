import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  listThreadGuestShares,
  threadShareGuests,
  type ChatAttachment,
  type ScopedThreadRef,
  type ThreadGuestMessage,
  type ThreadGuestShare,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { msg, part, plural, useGT } from "gt-react-native";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { View } from "react-native";

import { Button } from "../../components/ui/Button";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { GUEST_PENDING_BUBBLE_CLASS_NAME, GuestMessageName } from "./guestMessageStyle";

const EMPTY_GUEST_SHARES: ReadonlyArray<ThreadGuestShare> = [];
const NO_GUEST_SHARES_ATOM = Atom.make<ReadonlyArray<ThreadGuestShare>>(EMPTY_GUEST_SHARES);

function guestSharesAtom(ref: ScopedThreadRef) {
  let previous: ReadonlyArray<ThreadGuestShare> = EMPTY_GUEST_SHARES;
  return Atom.make((get) => {
    const thread = get(environmentThreadDetails.threadAtom(ref))?.projection.thread;
    const next = listThreadGuestShares(thread);
    // The thread record is replaced on unrelated updates; only share changes matter here.
    if (JSON.stringify(next) !== JSON.stringify(previous)) previous = next;
    return previous;
  });
}

export function useThreadGuestShares(
  threadRef: ScopedThreadRef | null,
): ReadonlyArray<ThreadGuestShare> {
  const sharesAtom = useMemo(
    () => (threadRef === null ? NO_GUEST_SHARES_ATOM : guestSharesAtom(threadRef)),
    [threadRef],
  );
  return useAtomValue(sharesAtom);
}

export function useThreadGuestShare(threadRef: ScopedThreadRef | null): ThreadGuestShare | null {
  return useThreadGuestShares(threadRef)[0] ?? null;
}

function alertOnFailure(failureTitle: string, result: AtomCommandResult<unknown, unknown>) {
  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
    const error = squashAtomCommandFailure(result);
    Dialog.alert(failureTitle, errorDisplayMessage(error, m) ?? m(msg("Try again.")));
  }
}

/**
 * Owner controls for a guest link, above the composer: who the link is for and a way to stop
 * sharing. Links are created from the thread's menu, see `ThreadGuestShareSheet`. Waiting
 * messages show in the feed, see `ThreadGuestPendingMessage`.
 */
export function ThreadGuestShareBar(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly canOperateThread: boolean;
}) {
  const { threadRef } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const shares = useThreadGuestShares(threadRef);
  const closeGuestShare = useAtomCommand(threadEnvironment.closeGuestShare, "stop guest sharing");
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const nextExpiryMs = shares.reduce<number | null>((soonest, share) => {
    const ms = Date.parse(share.expiresAt);
    if (!Number.isFinite(ms) || ms <= nowMs) return soonest;
    return soonest === null || ms < soonest ? ms : soonest;
  }, null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- arms a timer that flips share status labels when the earliest guest link expires
  useEffect(() => {
    if (nextExpiryMs === null) return;
    const timer = setTimeout(() => setNowMs(Date.now()), Math.max(0, nextExpiryMs - Date.now()));
    return () => clearTimeout(timer);
  }, [nextExpiryMs]);
  if (threadRef === null || shares.length === 0) return null;

  const activeShares = shares.filter((share) => Date.parse(share.expiresAt) > nowMs);
  const activeGuests = activeShares.flatMap((share) => threadShareGuests(share));
  const disabled = busy || !props.canOperateThread;
  const stopSharing = () =>
    Dialog.confirm({
      title: shares.length > 1 ? gt`Stop all guest sharing?` : gt`Stop sharing?`,
      message:
        shares.length > 1
          ? gt`All guests lose access and every link stops working.`
          : gt`The guest loses access and the link stops working.`,
      confirmText: shares.length > 1 ? gt`Stop all` : gt`Stop sharing`,
      destructive: true,
      onConfirm: () => {
        if (disabled) return;
        setBusy(true);
        void closeGuestShare({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        }).then((result) => {
          setBusy(false);
          alertOnFailure(gt`Could not stop sharing`, result);
        });
      },
    });

  const label =
    activeShares.length === 0
      ? gt`Guest link expired`
      : activeGuests.length === 1
        ? gt`${{ guestName: activeGuests[0]!.name }} is a guest`
        : activeGuests.length > 1
          ? gt`${plural(
              { count: activeGuests.length },
              { other: part`${{ count: activeGuests.length }} guests active` },
            )}`
          : activeShares.length === 1
            ? gt`Guest link active`
            : gt`${plural(
                { count: activeShares.length },
                { other: part`${{ count: activeShares.length }} guest links active` },
              )}`;

  return (
    <View className="flex-row items-center gap-2 px-4 pb-2">
      <SymbolView name="person.2" size={12} tintColorClassName="accent-foreground-muted" />
      <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
        {label}
      </Text>
      <Button
        label={gt`Manage`}
        tone="text"
        onPress={() => navigation.navigate("ThreadGuestShare", threadRef)}
      />
      <Button
        label={shares.length > 1 ? gt`Stop all` : gt`Stop sharing`}
        tone="text"
        disabled={disabled}
        onPress={stopSharing}
      />
    </View>
  );
}

/**
 * One guest message waiting at the end of the feed until the owner sends or dismisses it. Sent
 * ones then show in the feed as user messages with the guest's name.
 */
export function ThreadGuestPendingMessage(props: {
  readonly threadRef: ScopedThreadRef;
  readonly guestName: string;
  readonly message: ThreadGuestMessage;
  readonly bubbleMaxWidth: number | `${number}%`;
  /** The feed's own attachment rendering, so the owner sees the files before Send. */
  readonly renderAttachments: (attachments: ReadonlyArray<ChatAttachment>) => ReactNode;
}) {
  const { threadRef, guestName, message } = props;
  const gt = useGT();
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const resolveGuestMessage = useAtomCommand(
    threadEnvironment.resolveGuestMessage,
    "resolve guest message",
  );
  // One request at a time: a second tap while the first is in flight would double-send.
  const [busy, setBusy] = useState(false);

  const resolve = async (decision: "send" | "dismiss") => {
    if (busy) return;
    setBusy(true);
    const result = await resolveGuestMessage({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        guestMessageId: message.id,
        decision,
        creationSource: "mobile",
      },
    });
    setBusy(false);
    alertOnFailure(
      decision === "send" ? gt`Could not send guest message` : gt`Could not dismiss guest message`,
      result,
    );
  };

  return (
    <View className="items-end pb-5">
      <GuestMessageName name={guestName} />
      <View className={GUEST_PENDING_BUBBLE_CLASS_NAME} style={{ maxWidth: props.bubbleMaxWidth }}>
        {message.text ? (
          <Text selectable className="text-base text-foreground">
            {message.text}
          </Text>
        ) : null}
        {props.renderAttachments(message.attachments ?? [])}
      </View>
      {canOperate ? (
        <View className="mt-1.5 flex-row gap-2">
          <Button
            label={gt`Dismiss`}
            tone="secondary"
            accessibilityLabel={gt`Dismiss message from ${{ guestName }}`}
            disabled={busy}
            onPress={() => void resolve("dismiss")}
          />
          <Button
            label={gt({ context: "verb, button" })`Send`}
            tone="primary"
            accessibilityLabel={gt`Send message from ${{ guestName }}`}
            disabled={busy}
            onPress={() => void resolve("send")}
          />
        </View>
      ) : null}
    </View>
  );
}
