import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  AuthDiagnosticsReadScope,
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
  ENVIRONMENT_GRANT_PRESET_RUNTIME_CEILINGS,
  ENVIRONMENT_GRANT_PRESET_SCOPES,
  type AuthGrantScope,
  type EnvironmentAuditLogEntry,
  type EnvironmentGrantPreset,
  type EnvironmentGrantRecord,
  type EnvironmentId,
  type RuntimeMode,
} from "@t3tools/contracts";
import type { RelayPersonRecord } from "@t3tools/contracts/relay";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  HistoryIcon,
  PencilIcon,
  RefreshCwIcon,
  SearchIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";
import { useState } from "react";

import {
  lookupManagedRelayPersonByEmailCommand,
  useManagedRelayPeople,
} from "../../cloud/managedRelayState";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  environmentAccessAuditLogCommand,
  environmentGrantRevokeCommand,
  environmentGrantUpsertCommand,
  environmentGrantsListQuery,
} from "../../state/environmentGrants";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { SettingsSection } from "./settingsLayout";
import { ITEM_ROW_CLASSNAME, ITEM_ROW_INNER_CLASSNAME } from "./itemRows";

type ExpiryChoice = "never" | "1h" | "24h" | "7d" | "30d";

interface GrantDraft {
  readonly grantId?: string;
  readonly userId: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly avatarUrl: string | null;
  readonly preset: EnvironmentGrantPreset;
  readonly scopes: ReadonlyArray<AuthGrantScope>;
  readonly runtimeModeCeiling: RuntimeMode | null;
  readonly expiry: ExpiryChoice;
  readonly existingExpiresAt: string | null;
}

const EXPIRY_DURATIONS_MS: Record<Exclude<ExpiryChoice, "never">, number> = {
  "1h": 60 * 60 * 1_000,
  "24h": 24 * 60 * 60 * 1_000,
  "7d": 7 * 24 * 60 * 60 * 1_000,
  "30d": 30 * 24 * 60 * 60 * 1_000,
};

function computeExpiresAtIso(draft: GrantDraft): string | null {
  if (draft.expiry === "never") return null;
  return new Date(Date.now() + EXPIRY_DURATIONS_MS[draft.expiry]).toISOString();
}

function personInitials(name: string, email: string | null): string {
  const source = (name || email || "P").trim();
  const parts = source.split(/\s+/u).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function formatShortTimestamp(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(parsed));
}

function createDraftForPerson(person: RelayPersonRecord): GrantDraft {
  return {
    userId: person.userId,
    displayName: person.displayName,
    email: person.primaryEmail,
    avatarUrl: person.avatarUrl,
    preset: "collaborator",
    scopes: [...ENVIRONMENT_GRANT_PRESET_SCOPES.collaborator],
    runtimeModeCeiling: ENVIRONMENT_GRANT_PRESET_RUNTIME_CEILINGS.collaborator,
    expiry: "never",
    existingExpiresAt: null,
  };
}

function createDraftForGrant(grant: EnvironmentGrantRecord): GrantDraft {
  return {
    grantId: grant.grantId,
    userId: grant.granteeUserId,
    displayName: grant.granteeDisplayName,
    email: grant.granteeEmail,
    avatarUrl: grant.granteeAvatarUrl,
    preset: grant.preset,
    scopes: [...grant.scopes],
    runtimeModeCeiling: grant.runtimeModeCeiling,
    expiry: grant.expiresAt === null ? "never" : "7d",
    existingExpiresAt: grant.expiresAt,
  };
}

export function EnvironmentPeopleSection({
  environmentId,
  canRead,
  canWrite,
}: {
  readonly environmentId: EnvironmentId;
  readonly canRead: boolean;
  readonly canWrite: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [activeTab, setActiveTab] = useState<"people" | "activity">("people");
  const [selectedCircle, setSelectedCircle] = useState<string>("all");
  const [emailInput, setEmailInput] = useState("");
  const [lookingUpEmail, setLookingUpEmail] = useState(false);
  const [draft, setDraft] = useState<GrantDraft | null>(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [savingGrant, setSavingGrant] = useState(false);
  const [revokingGrantId, setRevokingGrantId] = useState<string | null>(null);

  const [auditEntries, setAuditEntries] = useState<ReadonlyArray<EnvironmentAuditLogEntry>>([]);
  const [auditHasMore, setAuditHasMore] = useState(false);
  const [auditLoaded, setAuditLoaded] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditActorFilter, setAuditActorFilter] = useState<string>("all");

  const peopleQuery = useManagedRelayPeople();
  const grantsAtom = environmentGrantsListQuery({ environmentId, input: {} });
  const grantsResult = useAtomValue(grantsAtom);
  const grants = AsyncResult.getOrElse(grantsResult, () => ({ grants: [] })).grants;

  const lookupPerson = useAtomCommand(lookupManagedRelayPersonByEmailCommand, {
    reportFailure: false,
  });
  const upsertGrant = useAtomCommand(environmentGrantUpsertCommand, {
    reportFailure: false,
  });
  const revokeGrant = useAtomCommand(environmentGrantRevokeCommand, {
    reportFailure: false,
  });
  const listAuditLog = useAtomCommand(environmentAccessAuditLogCommand, {
    reportFailure: false,
  });

  if (!canRead && !canWrite) return null;

  const circles = peopleQuery.data?.circles ?? [];
  const allPeople = peopleQuery.data?.people ?? [];
  const grantedUserIds = new Set(grants.map((grant) => grant.granteeUserId));
  const availablePeople = allPeople.filter((person) => {
    if (grantedUserIds.has(person.userId)) return false;
    if (selectedCircle === "all") return true;
    return person.circles.some((circle) => circle.slug === selectedCircle);
  });

  const scopeOptions: ReadonlyArray<{
    readonly scope: AuthGrantScope;
    readonly label: string;
  }> = [
    { scope: AuthOrchestrationReadScope, label: gt`Read threads & projects` },
    { scope: AuthOrchestrationOperateScope, label: gt`Run agents & send prompts` },
    { scope: AuthFilesystemReadScope, label: gt`Read files` },
    { scope: AuthFilesystemWriteScope, label: gt`Edit files` },
    { scope: AuthTerminalReadScope, label: gt`View terminal output` },
    { scope: AuthTerminalOperateScope, label: gt`Run terminal commands` },
    { scope: AuthSourceControlWriteScope, label: gt`Git & PR actions` },
    { scope: AuthPreviewOperateScope, label: gt`Use browser & device previews` },
    { scope: AuthDiagnosticsReadScope, label: gt`View diagnostics` },
    { scope: AuthSettingsWriteScope, label: gt`Change machine settings` },
    { scope: AuthProvidersManageScope, label: gt`Manage providers` },
    { scope: AuthAccessReadScope, label: gt`View sharing & audit log` },
    { scope: AuthAccessWriteScope, label: gt`Manage sharing & grants` },
  ];

  const presetLabel = (preset: EnvironmentGrantPreset): string => {
    if (preset === "viewer") return gt`Viewer`;
    if (preset === "collaborator") return gt`Collaborator`;
    if (preset === "co-owner") return gt`Co-owner`;
    return gt`Custom`;
  };

  const loadAudit = async (options?: {
    readonly actorUserId?: string;
    readonly beforeId?: number;
    readonly append?: boolean;
  }) => {
    const actor = options?.actorUserId ?? auditActorFilter;
    setAuditLoading(true);
    const result = await listAuditLog({
      environmentId,
      input: {
        ...(actor !== "all" ? { actorUserId: actor } : {}),
        limit: 40,
        ...(options?.beforeId !== undefined ? { beforeId: options.beforeId } : {}),
      },
    });
    setAuditLoading(false);
    if (result._tag === "Success") {
      setAuditLoaded(true);
      setAuditHasMore(result.value.hasMore);
      setAuditEntries((current) =>
        options?.append ? [...current, ...result.value.entries] : result.value.entries,
      );
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      const message =
        thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        gt`Could not load machine activity log.`;
      toastManager.add({
        type: "error",
        title: gt`Could not load activity`,
        description: message,
      });
    }
  };

  const handleOpenActivity = () => {
    setActiveTab("activity");
    if (!auditLoaded && !auditLoading) {
      void loadAudit({ actorUserId: auditActorFilter });
    }
  };

  const handleLookupByEmail = async () => {
    const trimmed = emailInput.trim().toLowerCase();
    if (!trimmed || !peopleQuery.accountId) return;
    setLookingUpEmail(true);
    const result = await lookupPerson({
      accountId: peopleQuery.accountId,
      email: trimmed,
    });
    setLookingUpEmail(false);
    if (result._tag === "Success") {
      const found = result.value.person;
      if (found === null) {
        toastManager.add({
          type: "info",
          title: gt`No Portal account found`,
          description: gt`No Portal user matches ${{ email: trimmed }}. Ask them to sign in to Portal once first.`,
        });
        return;
      }
      const existing = grants.find((grant) => grant.granteeUserId === found.userId);
      setDraft(existing ? createDraftForGrant(existing) : createDraftForPerson(found));
      setCustomizeOpen(false);
      setEmailInput("");
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      const message =
        thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        gt`Could not look up that email.`;
      toastManager.add({
        type: "error",
        title: gt`Email lookup failed`,
        description: message,
      });
    }
  };

  const applyPreset = (preset: Exclude<EnvironmentGrantPreset, "custom">) => {
    if (!draft) return;
    setDraft({
      ...draft,
      preset,
      scopes: [...ENVIRONMENT_GRANT_PRESET_SCOPES[preset]],
      runtimeModeCeiling: ENVIRONMENT_GRANT_PRESET_RUNTIME_CEILINGS[preset],
    });
  };

  const toggleScope = (scope: AuthGrantScope, checked: boolean) => {
    if (!draft) return;
    const nextScopes = checked
      ? draft.scopes.includes(scope)
        ? draft.scopes
        : [...draft.scopes, scope]
      : draft.scopes.filter((item) => item !== scope);
    if (nextScopes.length === 0) return;
    setDraft({
      ...draft,
      preset: "custom",
      scopes: nextScopes,
    });
  };

  const handleSaveDraft = async () => {
    if (!draft) return;
    setSavingGrant(true);
    const result = await upsertGrant({
      environmentId,
      input: {
        ...(draft.grantId ? { grantId: draft.grantId } : {}),
        granteeUserId: draft.userId,
        granteeEmail: draft.email,
        granteeDisplayName: draft.displayName,
        granteeAvatarUrl: draft.avatarUrl,
        preset: draft.preset,
        scopes: [...draft.scopes],
        runtimeModeCeiling: draft.runtimeModeCeiling,
        expiresAt:
          draft.grantId !== undefined &&
          draft.expiry === "never" &&
          draft.existingExpiresAt === null
            ? null
            : computeExpiresAtIso(draft),
      },
    });
    setSavingGrant(false);
    if (result._tag === "Success") {
      appAtomRegistry.refresh(grantsAtom);
      setDraft(null);
      setCustomizeOpen(false);
      toastManager.add({
        type: "success",
        title: draft.grantId ? gt`Permissions updated` : gt`Machine shared`,
        description: result.value.relaySynced
          ? gt`${{ name: draft.displayName }} can now access this machine through Portal Connect.`
          : gt`Saved locally for ${{ name: draft.displayName }}. Link Portal Connect to notify them automatically.`,
      });
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      const message =
        thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        gt`Could not save sharing permissions.`;
      toastManager.add({
        type: "error",
        title: gt`Could not save access`,
        description: message,
      });
    }
  };

  const handleRevoke = async (grant: EnvironmentGrantRecord) => {
    setRevokingGrantId(grant.grantId);
    const result = await revokeGrant({
      environmentId,
      input: { grantId: grant.grantId },
    });
    setRevokingGrantId(null);
    if (result._tag === "Success") {
      appAtomRegistry.refresh(grantsAtom);
      if (draft?.grantId === grant.grantId) {
        setDraft(null);
      }
      toastManager.add({
        type: "success",
        title: gt`Access revoked`,
        description: gt`Removed ${{ name: grant.granteeDisplayName }} and ended ${{ count: result.value.revokedSessions }} active session(s).`,
      });
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      const message =
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Could not revoke access.`;
      toastManager.add({
        type: "error",
        title: gt`Revoke failed`,
        description: message,
      });
    }
  };

  const auditActors = new Map<string, string>();
  for (const grant of grants) {
    auditActors.set(grant.granteeUserId, grant.granteeDisplayName);
  }
  for (const entry of auditEntries) {
    if (!auditActors.has(entry.actorUserId)) {
      auditActors.set(entry.actorUserId, entry.actorDisplayName);
    }
  }

  return (
    <SettingsSection
      id="environment-people"
      title={gt`Shared access`}
      icon={<UsersIcon aria-hidden className="size-4" />}
      headerAction={
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant={activeTab === "people" ? "secondary" : "ghost"}
            onClick={() => setActiveTab("people")}
          >
            <UsersIcon className="size-3.5" />
            <T>People</T>
            {grants.length > 0 ? (
              <Badge size="sm" variant="outline">
                {grants.length}
              </Badge>
            ) : null}
          </Button>
          <Button
            type="button"
            size="xs"
            variant={activeTab === "activity" ? "secondary" : "ghost"}
            onClick={handleOpenActivity}
          >
            <HistoryIcon className="size-3.5" />
            <T>Activity</T>
          </Button>
        </div>
      }
    >
      {activeTab === "people" ? (
        <div className="divide-y divide-border/60">
          {canWrite ? (
            <div className="space-y-3 px-3 py-3 sm:px-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  <T>
                    Grant named Portal users scoped access to this machine. Permissions are enforced
                    locally on this host.
                  </T>
                </p>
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

              {availablePeople.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {availablePeople.map((person) => {
                    const selected = draft?.userId === person.userId && draft.grantId === undefined;
                    return (
                      <Button
                        key={person.userId}
                        type="button"
                        size="sm"
                        variant={selected ? "secondary" : "outline"}
                        onClick={() => {
                          setDraft(createDraftForPerson(person));
                          setCustomizeOpen(false);
                        }}
                      >
                        <UserPlusIcon className="size-3.5" />
                        <span>{person.displayName}</span>
                        {person.circles.map((circle) => (
                          <Badge key={circle.slug} size="sm" variant="secondary">
                            {circle.name}
                          </Badge>
                        ))}
                      </Button>
                    );
                  })}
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
                  placeholder={gt`Invite by exact Portal email address`}
                  disabled={!peopleQuery.accountId || lookingUpEmail}
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  disabled={!peopleQuery.accountId || !emailInput.trim() || lookingUpEmail}
                >
                  <SearchIcon className="size-3.5" />
                  {lookingUpEmail ? <T>Finding…</T> : <T>Find</T>}
                </Button>
              </form>

              {draft ? (
                <div className="space-y-3 rounded-lg border border-border bg-muted/25 p-3">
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

                  <div className="flex flex-wrap items-center gap-1.5">
                    {(["viewer", "collaborator", "co-owner"] as const).map((preset) => (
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
                      <T>Customize permissions</T>
                    </Button>
                  </div>

                  {customizeOpen ? (
                    <div className="space-y-3 rounded-md border border-border/70 bg-background/70 p-2.5">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {scopeOptions.map((option) => (
                          <label
                            key={option.scope}
                            className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
                          >
                            <Checkbox
                              checked={draft.scopes.includes(option.scope)}
                              onCheckedChange={(checked) =>
                                toggleScope(option.scope, checked === true)
                              }
                            />
                            <span>{option.label}</span>
                          </label>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2">
                        <span className="text-xs text-muted-foreground">
                          <T>Agent approval ceiling:</T>
                        </span>
                        {(
                          [
                            { id: "approval-required", label: gt`Approval required` },
                            { id: "auto-accept-edits", label: gt`Auto-accept edits` },
                            { id: "full-access", label: gt`Full access` },
                          ] as const
                        ).map((mode) => (
                          <Button
                            key={mode.id}
                            type="button"
                            size="xs"
                            variant={draft.runtimeModeCeiling === mode.id ? "secondary" : "ghost"}
                            onClick={() =>
                              setDraft({
                                ...draft,
                                preset: "custom",
                                runtimeModeCeiling: mode.id,
                              })
                            }
                          >
                            {mode.label}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setDraft(null);
                        setCustomizeOpen(false);
                      }}
                    >
                      <T>Cancel</T>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={savingGrant}
                      onClick={() => void handleSaveDraft()}
                    >
                      <ShieldCheckIcon className="size-3.5" />
                      {savingGrant ? (
                        <T>Saving…</T>
                      ) : draft.grantId ? (
                        <T>Save changes</T>
                      ) : (
                        <T>Share machine</T>
                      )}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {grants.length === 0 ? (
            <div className="px-3 py-4 text-xs text-muted-foreground sm:px-4">
              <T>Only you have access to this machine right now.</T>
            </div>
          ) : (
            <div>
              {grants.map((grant) => (
                <div key={grant.grantId} className={ITEM_ROW_CLASSNAME}>
                  <div className={ITEM_ROW_INNER_CLASSNAME}>
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-2xs font-semibold text-primary">
                        {personInitials(grant.granteeDisplayName, grant.granteeEmail)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-sm font-medium text-foreground">
                            {grant.granteeDisplayName}
                          </p>
                          <Badge size="sm" variant="secondary">
                            {presetLabel(grant.preset)}
                          </Badge>
                          {grant.expiresAt ? (
                            <Badge size="sm" variant="warning">
                              {gt`Expires ${{ date: formatShortTimestamp(grant.expiresAt) }}`}
                            </Badge>
                          ) : null}
                        </div>
                        <p className="truncate text-xs text-muted-foreground">
                          {[grant.granteeEmail, gt`${{ count: grant.scopes.length }} permissions`]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                    </div>
                    {canWrite ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            setDraft(createDraftForGrant(grant));
                            setCustomizeOpen(grant.preset === "custom");
                          }}
                        >
                          <PencilIcon className="size-3.5" />
                          <T>Edit</T>
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          disabled={revokingGrantId === grant.grantId}
                          onClick={() => void handleRevoke(grant)}
                        >
                          <Trash2Icon className="size-3.5 text-destructive" />
                          {revokingGrantId === grant.grantId ? <T>Revoking…</T> : <T>Revoke</T>}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="divide-y divide-border/60">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
            <div className="flex flex-wrap items-center gap-1">
              <Button
                type="button"
                size="xs"
                variant={auditActorFilter === "all" ? "secondary" : "ghost"}
                onClick={() => {
                  setAuditActorFilter("all");
                  void loadAudit({ actorUserId: "all" });
                }}
              >
                <T>All activity</T>
              </Button>
              {[...auditActors.entries()].map(([userId, displayName]) => (
                <Button
                  key={userId}
                  type="button"
                  size="xs"
                  variant={auditActorFilter === userId ? "secondary" : "ghost"}
                  onClick={() => {
                    setAuditActorFilter(userId);
                    void loadAudit({ actorUserId: userId });
                  }}
                >
                  {displayName}
                </Button>
              ))}
            </div>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={auditLoading}
              onClick={() => void loadAudit({ actorUserId: auditActorFilter })}
            >
              <RefreshCwIcon className="size-3.5" />
              <T>Refresh</T>
            </Button>
          </div>
          {auditEntries.length === 0 ? (
            <div className="px-3 py-4 text-xs text-muted-foreground sm:px-4">
              {auditLoading ? (
                <T>Loading activity log…</T>
              ) : (
                <T>No shared session activity recorded yet.</T>
              )}
            </div>
          ) : (
            <div>
              {auditEntries.map((entry) => (
                <div key={entry.id} className={ITEM_ROW_CLASSNAME}>
                  <div className={ITEM_ROW_INNER_CLASSNAME}>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-medium text-foreground">
                          {entry.actorDisplayName}
                        </span>
                        <Badge size="sm" variant="outline">
                          {entry.action}
                        </Badge>
                        <span className="text-2xs text-muted-foreground">
                          {formatShortTimestamp(entry.occurredAt)}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {entry.summary}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
              {auditHasMore && auditEntries.length > 0 ? (
                <div className="px-3 py-2.5 sm:px-4">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={auditLoading}
                    onClick={() =>
                      void loadAudit({
                        actorUserId: auditActorFilter,
                        beforeId: auditEntries[auditEntries.length - 1]!.id,
                        append: true,
                      })
                    }
                  >
                    <T>Load older activity</T>
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </div>
      )}
    </SettingsSection>
  );
}
