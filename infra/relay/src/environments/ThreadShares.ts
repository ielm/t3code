import {
  THREAD_SHARE_PRESET_CAPABILITIES,
  ThreadShareCapabilities,
  type ThreadSharePreset,
} from "@t3tools/contracts";
import type {
  RelayEnvironmentGrantStatus,
  RelayManagedEndpointProviderKind,
  RelaySharedThreadRecord,
} from "@t3tools/contracts/relay";
import { and, desc, eq, isNull } from "drizzle-orm";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as RelayDb from "../db.ts";
import { relayEnvironmentLinks, relayThreadShares, relayUsers } from "../persistence/schema.ts";

export interface ActiveRelayThreadShare {
  readonly shareId: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly ownerUserId: string;
  readonly granteeUserId: string;
  readonly role: ThreadSharePreset;
  readonly expiresAt: string | null;
}

export class ThreadSharePersistenceError extends Schema.TaggedError<ThreadSharePersistenceError>()(
  "ThreadSharePersistenceError",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Thread share persistence operation '${this.operation}' failed`;
  }
}

const decodeCapabilitiesJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(ThreadShareCapabilities),
);
const encodeCapabilitiesJson = Schema.encodeSync(Schema.fromJsonString(ThreadShareCapabilities));

function parseCapabilities(raw: string, role: ThreadSharePreset): ThreadShareCapabilities {
  try {
    return decodeCapabilitiesJson(raw);
  } catch {
    return role === "custom"
      ? THREAD_SHARE_PRESET_CAPABILITIES.viewer
      : THREAD_SHARE_PRESET_CAPABILITIES[role];
  }
}

function isExpired(expiresAt: string | null, nowMs: number): boolean {
  if (!expiresAt) return false;
  const parsed = Date.parse(expiresAt);
  return !Number.isNaN(parsed) && parsed <= nowMs;
}

export class ThreadShares extends Context.Service<
  ThreadShares,
  {
    readonly upsertShare: (input: {
      readonly shareId: string;
      readonly environmentId: string;
      readonly threadId: string;
      readonly threadTitle: string;
      readonly ownerUserId: string;
      readonly granteeUserId: string;
      readonly role: ThreadSharePreset;
      readonly capabilities: ThreadShareCapabilities;
      readonly expiresAt: string | null;
    }) => Effect.Effect<
      { readonly status: RelayEnvironmentGrantStatus },
      ThreadSharePersistenceError
    >;
    readonly revokeShare: (input: {
      readonly environmentId: string;
      readonly shareId: string;
    }) => Effect.Effect<boolean, ThreadSharePersistenceError>;
    readonly respondToShare: (input: {
      readonly granteeUserId: string;
      readonly shareId: string;
      readonly decision: "accepted" | "declined";
    }) => Effect.Effect<
      { readonly ok: boolean; readonly status: RelayEnvironmentGrantStatus },
      ThreadSharePersistenceError
    >;
    readonly listForGrantee: (granteeUserId: string) => Effect.Effect<
      {
        readonly shared: ReadonlyArray<RelaySharedThreadRecord>;
        readonly pendingInvites: ReadonlyArray<RelaySharedThreadRecord>;
      },
      ThreadSharePersistenceError
    >;
    readonly findActiveAcceptedShare: (input: {
      readonly environmentId: string;
      readonly granteeUserId: string;
      readonly shareId?: string;
    }) => Effect.Effect<ActiveRelayThreadShare | null, ThreadSharePersistenceError>;
  }
>()("t3code-relay/environments/ThreadShares") {}

const make = Effect.gen(function* () {
  const db = yield* RelayDb.RelayDb;

  const upsertShare: ThreadShares["Service"]["upsertShare"] = Effect.fn(
    "relay.thread_shares.upsert",
  )(function* (input) {
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const existingRows = yield* db
      .select({ status: relayThreadShares.status })
      .from(relayThreadShares)
      .where(eq(relayThreadShares.shareId, input.shareId))
      .limit(1)
      .pipe(
        Effect.mapError(
          (cause) => new ThreadSharePersistenceError({ operation: "read_existing", cause }),
        ),
      );
    const granteeRows = yield* db
      .select({ autoAcceptShares: relayUsers.autoAcceptShares })
      .from(relayUsers)
      .where(eq(relayUsers.userId, input.granteeUserId))
      .limit(1)
      .pipe(
        Effect.mapError(
          (cause) => new ThreadSharePersistenceError({ operation: "read_grantee_prefs", cause }),
        ),
      );

    const existingStatus = existingRows[0]?.status;
    const autoAccept = granteeRows[0]?.autoAcceptShares ?? false;
    const nextStatus: RelayEnvironmentGrantStatus =
      existingStatus === "accepted" || autoAccept ? "accepted" : "pending";
    const capabilitiesJson = encodeCapabilitiesJson(input.capabilities);

    yield* db
      .insert(relayThreadShares)
      .values({
        shareId: input.shareId,
        environmentId: input.environmentId,
        threadId: input.threadId,
        threadTitle: input.threadTitle,
        ownerUserId: input.ownerUserId,
        granteeUserId: input.granteeUserId,
        role: input.role,
        capabilitiesJson,
        status: nextStatus,
        expiresAt: input.expiresAt,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: relayThreadShares.shareId,
        set: {
          threadTitle: input.threadTitle,
          role: input.role,
          capabilitiesJson,
          status: nextStatus,
          expiresAt: input.expiresAt,
          updatedAt: nowIso,
        },
      })
      .pipe(
        Effect.mapError((cause) => new ThreadSharePersistenceError({ operation: "upsert", cause })),
      );

    return { status: nextStatus };
  });

  const revokeShare: ThreadShares["Service"]["revokeShare"] = Effect.fn(
    "relay.thread_shares.revoke",
  )(function* (input) {
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const updated = yield* db
      .update(relayThreadShares)
      .set({
        status: "revoked",
        updatedAt: nowIso,
      })
      .where(
        and(
          eq(relayThreadShares.shareId, input.shareId),
          eq(relayThreadShares.environmentId, input.environmentId),
        ),
      )
      .returning({ shareId: relayThreadShares.shareId })
      .pipe(
        Effect.mapError((cause) => new ThreadSharePersistenceError({ operation: "revoke", cause })),
      );
    return updated.length > 0;
  });

  const respondToShare: ThreadShares["Service"]["respondToShare"] = Effect.fn(
    "relay.thread_shares.respond",
  )(function* (input) {
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const rows = yield* db
      .select({
        shareId: relayThreadShares.shareId,
        status: relayThreadShares.status,
        expiresAt: relayThreadShares.expiresAt,
      })
      .from(relayThreadShares)
      .where(
        and(
          eq(relayThreadShares.shareId, input.shareId),
          eq(relayThreadShares.granteeUserId, input.granteeUserId),
        ),
      )
      .limit(1)
      .pipe(
        Effect.mapError(
          (cause) => new ThreadSharePersistenceError({ operation: "read_for_respond", cause }),
        ),
      );
    const row = rows[0];
    if (!row || row.status === "revoked") {
      return { ok: false, status: "revoked" as const };
    }
    const nowMs = (yield* DateTime.now).epochMilliseconds;
    if (isExpired(row.expiresAt, nowMs)) {
      return { ok: false, status: "revoked" as const };
    }
    yield* db
      .update(relayThreadShares)
      .set({
        status: input.decision,
        updatedAt: nowIso,
      })
      .where(eq(relayThreadShares.shareId, input.shareId))
      .pipe(
        Effect.mapError(
          (cause) => new ThreadSharePersistenceError({ operation: "update_status", cause }),
        ),
      );
    return { ok: true, status: input.decision };
  });

  const listForGrantee: ThreadShares["Service"]["listForGrantee"] = Effect.fn(
    "relay.thread_shares.list_for_grantee",
  )(function* (granteeUserId) {
    const nowMs = (yield* DateTime.now).epochMilliseconds;
    const rows = yield* db
      .select({
        share: relayThreadShares,
        link: relayEnvironmentLinks,
        owner: relayUsers,
      })
      .from(relayThreadShares)
      .innerJoin(
        relayEnvironmentLinks,
        and(
          eq(relayEnvironmentLinks.environmentId, relayThreadShares.environmentId),
          eq(relayEnvironmentLinks.userId, relayThreadShares.ownerUserId),
          isNull(relayEnvironmentLinks.revokedAt),
        ),
      )
      .leftJoin(relayUsers, eq(relayUsers.userId, relayThreadShares.ownerUserId))
      .where(eq(relayThreadShares.granteeUserId, granteeUserId))
      .orderBy(desc(relayThreadShares.updatedAt))
      .pipe(
        Effect.mapError(
          (cause) => new ThreadSharePersistenceError({ operation: "list_for_grantee", cause }),
        ),
      );

    const shared: Array<RelaySharedThreadRecord> = [];
    const pendingInvites: Array<RelaySharedThreadRecord> = [];
    for (const row of rows) {
      const { share, link, owner } = row;
      if (share.status !== "accepted" && share.status !== "pending") continue;
      if (isExpired(share.expiresAt, nowMs)) continue;
      const record: RelaySharedThreadRecord = {
        shareId: share.shareId,
        environmentId: share.environmentId as RelaySharedThreadRecord["environmentId"],
        environmentLabel: link.environmentLabel,
        endpoint: {
          httpBaseUrl: link.endpointHttpBaseUrl,
          wsBaseUrl: link.endpointWsBaseUrl,
          providerKind: link.endpointProviderKind as RelayManagedEndpointProviderKind,
        },
        threadId: share.threadId as RelaySharedThreadRecord["threadId"],
        threadTitle: share.threadTitle,
        ownerUserId: share.ownerUserId,
        ownerDisplayName: owner?.displayName ?? owner?.primaryEmail ?? share.ownerUserId,
        ownerEmail: owner?.primaryEmail ?? null,
        ownerAvatarUrl: owner?.avatarUrl ?? null,
        role: share.role,
        capabilities: parseCapabilities(share.capabilitiesJson, share.role),
        status: share.status,
        expiresAt: share.expiresAt ?? null,
        createdAt: share.createdAt,
        updatedAt: share.updatedAt,
      };
      if (share.status === "accepted") {
        shared.push(record);
      } else {
        pendingInvites.push(record);
      }
    }
    return { shared, pendingInvites };
  });

  const findActiveAcceptedShare: ThreadShares["Service"]["findActiveAcceptedShare"] = Effect.fn(
    "relay.thread_shares.find_active_accepted",
  )(function* (input) {
    const nowMs = (yield* DateTime.now).epochMilliseconds;
    const rows = yield* db
      .select({
        shareId: relayThreadShares.shareId,
        environmentId: relayThreadShares.environmentId,
        threadId: relayThreadShares.threadId,
        ownerUserId: relayThreadShares.ownerUserId,
        granteeUserId: relayThreadShares.granteeUserId,
        role: relayThreadShares.role,
        expiresAt: relayThreadShares.expiresAt,
      })
      .from(relayThreadShares)
      .where(
        input.shareId
          ? and(
              eq(relayThreadShares.shareId, input.shareId),
              eq(relayThreadShares.environmentId, input.environmentId),
              eq(relayThreadShares.granteeUserId, input.granteeUserId),
              eq(relayThreadShares.status, "accepted"),
            )
          : and(
              eq(relayThreadShares.environmentId, input.environmentId),
              eq(relayThreadShares.granteeUserId, input.granteeUserId),
              eq(relayThreadShares.status, "accepted"),
            ),
      )
      .limit(1)
      .pipe(
        Effect.mapError(
          (cause) => new ThreadSharePersistenceError({ operation: "find_active_accepted", cause }),
        ),
      );
    const row = rows[0];
    if (!row || isExpired(row.expiresAt, nowMs)) return null;
    return {
      shareId: row.shareId,
      environmentId: row.environmentId,
      threadId: row.threadId,
      ownerUserId: row.ownerUserId,
      granteeUserId: row.granteeUserId,
      role: row.role,
      expiresAt: row.expiresAt ?? null,
    };
  });

  return ThreadShares.of({
    upsertShare,
    revokeShare,
    respondToShare,
    listForGrantee,
    findActiveAcceptedShare,
  });
});

export const layer = Layer.effect(ThreadShares, make);
