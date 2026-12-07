import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  THREAD_SHARE_PRESET_CAPABILITIES,
  type ScopedThreadRef,
  type ThreadShareCapabilities,
  type ThreadSharePreset,
  type ThreadShareRuntimeModeCeiling,
  type ThreadUserShareRecord,
} from "@t3tools/contracts";
import type { RelayPersonRecord } from "@t3tools/contracts/relay";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  PencilIcon,
  SearchIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UserPlusIcon,
} from "lucide-react";
import { useState } from "react";

import {
  lookupManagedRelayPersonByEmailCommand,
  useManagedRelayPeople,
} from "../../cloud/managedRelayState";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  threadShareRevokeCommand,
  threadShareUpsertCommand,
  threadSharesListQuery,
} from "../../state/threadShares";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";

type ExpiryChoice = "never" | "1h" | "24h" | "7d" | "30d";

interface ThreadShareDraft {
  readonly shareId?: string;
  readonly userId: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly avatarUrl: string | null;
  readonly preset: ThreadSharePreset;
  readonly capabilities: ThreadShareCapabilities;
  readonly expiry: ExpiryChoice;
  readonly existingExpiresAt: string | null;
}

const EXPIRY_MS: Record<Exclude<ExpiryChoice, "never">, number> = {
  "1h": 60 * 60 * 1_000,
  "24h": 24 * 60 * 60 * 1_000,
  "7d": 7 * 24 * 60 * 60 * 1_000,
  "30d": 30 * 24 * 60 * 60 * 1_000,
};

function expiresAtFromDraft(draft: ThreadShareDraft): string | null {
  if (draft.expiry === "never") return null;
  return new Date(Date.now() + EXPIRY_MS[draft.expiry]).toISOString();
}

function formatExpiry(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(
    new Date(ms),
  );
}

function createDraftFromPerson(person: RelayPersonRecord): ThreadShareDraft {
  return {
    userId: person.userId,
    displayName: person.displayName,
    email: person.primaryEmail,
    avatarUrl: person.avatarUrl,
    preset: "collaborator",
    capabilities: { ...THREAD_SHARE_PRESET_CAPABILITIES.collaborator },
    expiry: "never",
    existingExpiresAt: null,
  };
}

function createDraftFromShare(share: ThreadUserShareRecord): ThreadShareDraft {
  return {
    shareId: share.shareId,
    userId: share.granteeUserId,
    displayName: share.granteeDisplayName,
    email: share.granteeEmail,
    avatarUrl: share.granteeAvatarUrl,
    preset: share.preset,
    capabilities: { ...share.capabilities },
    expiry: share.expiresAt === null ? "never" : "7d",
    existingExpiresAt: share.expiresAt,
  };
}

export function ThreadPeopleShareSection({
  threadRef,
  canManage,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly canManage: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [selectedCircle, setSelectedCircle] = useState<string>("all");
  const [emailInput, setEmailInput] = useState("");
  const [lookingUp, setLookingUp] = useState(false);
  const [draft, setDraft] = useState<ThreadShareDraft | null>(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revokingShareId, setRevokingShareId] = useState<string | null>(null);

  const peopleQuery = useManagedRelayPeople();
  const sharesAtom = threadSharesListQuery({
    environmentId: threadRef.environmentId,
    input: { threadId: threadRef.threadId },
  });
  const sharesResult = useAtomValue(sharesAtom);
  const shares = AsyncResult.getOrElse(sharesResult, () => ({ shares: [] })).shares;

  const lookupPerson = useAtomCommand(lookupManagedRelayPersonByEmailCommand, {
    reportFailure: false,
  });
  const upsertShare = useAtomCommand(threadShareUpsertCommand, {
    reportFailure: false,
  });
  const revokeShare = useAtomCommand(threadShareRevokeCommand, {
    reportFailure: false,
  });

  const circles = peopleQuery.data?.circles ?? [];
  const sharedUserIds = new Set(shares.map((share) => share.granteeUserId));
  const availablePeople = (peopleQuery.data?.people ?? []).filter((person) => {
    if (sharedUserIds.has(person.userId)) return false;
    if (selectedCircle === "all") return true;
    return person.circles.some((circle) => circle.slug === selectedCircle);
  });

  const presetLabel = (preset: ThreadSharePreset): string => {
    if (preset === "viewer") return gt`Viewer`;
    if (preset === "commenter") return gt`Commenter`;
    if (preset === "collaborator") return gt`Collaborator`;
    return gt`Custom`;
  };

  const handleLookupByEmail = async () => {
    const trimmed = emailInput.trim().toLowerCase();
    if (!trimmed || !peopleQuery.accountId) return;
    setLookingUp(true);
    const result = await lookupPerson({
      accountId: peopleQuery.accountId,
      email: trimmed,
    });
    setLookingUp(false);
    if (result._tag === "Success") {
      const found = result.value.person;
      if (found === null) {
        toastManager.add({
          type: "info",
          title: gt`No Portal account found`,
          description: gt`No Portal user matches ${{ email: trimmed }}.`,
        });
        return;
      }
      const existing = shares.find((share) => share.granteeUserId === found.userId);
      setDraft(existing ? createDraftFromShare(existing) : createDraftFromPerson(found));
      setCustomizeOpen(false);
      setEmailInput("");
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Email lookup failed`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ??
          gt`Could not look up that email.`,
      });
    }
  };

  const applyPreset = (preset: Exclude<ThreadSharePreset, "custom">) => {
    if (!draft) return;
    setDraft({
      ...draft,
      preset,
      capabilities: { ...THREAD_SHARE_PRESET_CAPABILITIES[preset] },
    });
  };

  const updateCapability = <K extends keyof ThreadShareCapabilities>(
    key: K,
    value: ThreadShareCapabilities[K],
  ) => {
    if (!draft) return;
    setDraft({
      ...draft,
      preset: "custom",
      capabilities: { ...draft.capabilities, [key]: value },
    });
  };

  const handleSave = async () => {
    if (!draft) return;
    setSaving(true);
    const result = await upsertShare({
      environmentId: threadRef.environmentId,
      input: {
        ...(draft.shareId ? { shareId: draft.shareId } : {}),
        threadId: threadRef.threadId,
        granteeUserId: draft.userId,
        granteeEmail: draft.email,
        granteeDisplayName: draft.displayName,
        granteeAvatarUrl: draft.avatarUrl,
        preset: draft.preset,
        capabilities: draft.capabilities,
        expiresAt:
          draft.shareId !== undefined &&
          draft.expiry === "never" &&
          draft.existingExpiresAt === null
            ? null
            : expiresAtFromDraft(draft),
      },
    });
    setSaving(false);
    if (result._tag === "Success") {
      appAtomRegistry.refresh(sharesAtom);
      setDraft(null);
      setCustomizeOpen(false);
      toastManager.add({
        type: "success",
        title: draft.shareId ? gt`Thread access updated` : gt`Thread shared`,
        description: result.value.relaySynced
          ? gt`${{ name: draft.displayName }} can open this thread directly in Portal.`
          : gt`Saved locally for ${{ name: draft.displayName }}.`,
      });
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Could not share thread`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ??
          gt`Could not save thread share.`,
      });
    }
  };

  const handleRevoke = async (share: ThreadUserShareRecord) => {
    setRevokingShareId(share.shareId);
    const result = await revokeShare({
      environmentId: threadRef.environmentId,
      input: { shareId: share.shareId },
    });
    setRevokingShareId(null);
    if (result._tag === "Success") {
      appAtomRegistry.refresh(sharesAtom);
      if (draft?.shareId === share.shareId) setDraft(null);
      toastManager.add({
        type: "success",
        title: gt`Thread access revoked`,
        description: gt`Removed ${{ name: share.granteeDisplayName }} from this thread.`,
      });
    }
  };

  const capabilityRows: ReadonlyArray<{
    readonly key: Exclude<keyof ThreadShareCapabilities, "runtimeModeCeiling">;
    readonly label: string;
  }> = [
    { key: "canSendDirectly", label: gt`Send prompts directly` },
    { key: "canApproveToolCalls", label: gt`Approve agent tool calls` },
    { key: "canInteractWithCanvases", label: gt`Interact with canvases` },
    { key: "canViewSubagents", label: gt`View subagents` },
    { key: "canViewCommandOutputAndDiffs", label: gt`View command output & diffs` },
    { key: "canViewSideChats", label: gt`View side chats` },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">
          <T>Share with Portal people</T>
        </span>
        {circles.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1">
            <Button
              type="button"
              size="xs"
              variant={selectedCircle === "all" ? "secondary" : "ghost"}
              onClick={() => setSelectedCircle("all")}
            >
              <T>All</T>
            </Button>
            {circles.map((circle) => (
              <Button
                key={circle.slug}
                type="button"
                size="xs"
                variant={selectedCircle === circle.slug ? "secondary" : "ghost"}
                onClick={() => setSelectedCircle(circle.slug)}
              >
                {circle.name}
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      {canManage ? (
        <>
          {availablePeople.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {availablePeople.map((person) => (
                <Button
                  key={person.userId}
                  type="button"
                  size="xs"
                  variant={draft?.userId === person.userId ? "secondary" : "outline"}
                  onClick={() => {
                    setDraft(createDraftFromPerson(person));
                    setCustomizeOpen(false);
                  }}
                >
                  <UserPlusIcon className="size-3" />
                  <span>{person.displayName}</span>
                </Button>
              ))}
            </div>
          ) : null}

          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void handleLookupByEmail();
            }}
          >
            <Input
              type="email"
              size="sm"
              value={emailInput}
              onChange={(event) => setEmailInput(event.target.value)}
              placeholder={gt`Find Portal user by email`}
              disabled={!peopleQuery.accountId || lookingUp}
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              disabled={!peopleQuery.accountId || !emailInput.trim() || lookingUp}
            >
              <SearchIcon className="size-3.5" />
              {lookingUp ? <T>Finding…</T> : <T>Find</T>}
            </Button>
          </form>

          {draft ? (
            <div className="space-y-2.5 rounded-lg border border-border bg-muted/25 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">
                    {draft.displayName}
                  </p>
                  {draft.email ? (
                    <p className="truncate text-xs text-muted-foreground">{draft.email}</p>
                  ) : null}
                </div>
                <Badge size="sm" variant="info">
                  {presetLabel(draft.preset)}
                </Badge>
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {(["viewer", "commenter", "collaborator"] as const).map((preset) => (
                  <Button
                    key={preset}
                    type="button"
                    size="xs"
                    variant={draft.preset === preset ? "default" : "outline"}
                    onClick={() => applyPreset(preset)}
                  >
                    {presetLabel(preset)}
                  </Button>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-xs text-muted-foreground">
                    <T>Expires:</T>
                  </span>
                  {(
                    [
                      { id: "never", label: gt`Never` },
                      { id: "1h", label: gt`1h` },
                      { id: "24h", label: gt`24h` },
                      { id: "7d", label: gt`7d` },
                      { id: "30d", label: gt`30d` },
                    ] as const
                  ).map((option) => (
                    <Button
                      key={option.id}
                      type="button"
                      size="xs"
                      variant={draft.expiry === option.id ? "secondary" : "ghost"}
                      onClick={() => setDraft({ ...draft, expiry: option.id })}
                    >
                      {option.label}
                    </Button>
                  ))}
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setCustomizeOpen((open) => !open)}
                >
                  {customizeOpen ? (
                    <ChevronDownIcon className="size-3.5" />
                  ) : (
                    <ChevronRightIcon className="size-3.5" />
                  )}
                  <T>Customize</T>
                </Button>
              </div>

              {customizeOpen ? (
                <div className="space-y-2.5 rounded-md border border-border/70 bg-background/70 p-2.5">
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {capabilityRows.map((row) => (
                      <label
                        key={row.key}
                        className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
                      >
                        <Checkbox
                          checked={draft.capabilities[row.key]}
                          onCheckedChange={(checked) => updateCapability(row.key, checked === true)}
                        />
                        <span>{row.label}</span>
                      </label>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1 border-t border-border/60 pt-2">
                    <span className="text-xs text-muted-foreground">
                      <T>Mode ceiling:</T>
                    </span>
                    {(
                      [
                        { id: "inherit", label: gt`Inherit thread` },
                        { id: "approval-required", label: gt`Approval required` },
                        { id: "auto-accept-edits", label: gt`Auto-accept edits` },
                        { id: "full-access", label: gt`Full access` },
                      ] as ReadonlyArray<{
                        readonly id: ThreadShareRuntimeModeCeiling;
                        readonly label: string;
                      }>
                    ).map((mode) => (
                      <Button
                        key={mode.id}
                        type="button"
                        size="xs"
                        variant={
                          draft.capabilities.runtimeModeCeiling === mode.id ? "secondary" : "ghost"
                        }
                        onClick={() => updateCapability("runtimeModeCeiling", mode.id)}
                      >
                        {mode.label}
                      </Button>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="flex items-center justify-end gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setDraft(null);
                    setCustomizeOpen(false);
                  }}
                >
                  <T>Cancel</T>
                </Button>
                <Button type="button" size="xs" disabled={saving} onClick={() => void handleSave()}>
                  <ShieldCheckIcon className="size-3.5" />
                  {saving ? (
                    <T>Saving…</T>
                  ) : draft.shareId ? (
                    <T>Save changes</T>
                  ) : (
                    <T>Share thread</T>
                  )}
                </Button>
              </div>
            </div>
          ) : null}
        </>
      ) : null}

      {shares.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          {shares.map((share) => (
            <div
              key={share.shareId}
              className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-background/60 px-2.5 py-1.5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-xs font-medium text-foreground">
                    {share.granteeDisplayName}
                  </span>
                  <Badge size="sm" variant="secondary">
                    {presetLabel(share.preset)}
                  </Badge>
                  {share.expiresAt ? (
                    <Badge size="sm" variant="warning">
                      {gt`Expires ${{ date: formatExpiry(share.expiresAt) }}`}
                    </Badge>
                  ) : null}
                </div>
                {share.granteeEmail ? (
                  <p className="truncate text-2xs text-muted-foreground">{share.granteeEmail}</p>
                ) : null}
              </div>
              {canManage ? (
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setDraft(createDraftFromShare(share));
                      setCustomizeOpen(share.preset === "custom");
                    }}
                  >
                    <PencilIcon className="size-3" />
                    <T>Edit</T>
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={revokingShareId === share.shareId}
                    onClick={() => void handleRevoke(share)}
                  >
                    <Trash2Icon className="size-3 text-destructive" />
                    <T>Revoke</T>
                  </Button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
