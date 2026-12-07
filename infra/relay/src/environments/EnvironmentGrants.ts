import type {
  RelayEnvironmentGrantPreset,
  RelayEnvironmentGrantStatus,
  RelayManagedEndpointProviderKind,
  RelaySharedEnvironmentRecord,
} from "@t3tools/contracts/relay";
import { and, desc, eq, isNull } from "drizzle-orm";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as RelayDb from "../db.ts";
import {
  relayEnvironmentGrants,
  relayEnvironmentLinks,
  relayUsers,
} from "../persistence/schema.ts";

export interface ActiveRelayEnvironmentGrant {
  readonly grantId: string;
  readonly environmentId: string;
  readonly ownerUserId: string;
  readonly granteeUserId: string;
  readonly role: RelayEnvironmentGrantPreset;
  readonly scopeSummary: string;
  readonly expiresAt: string | null;
}

export class EnvironmentGrantPersistenceError extends Schema.TaggedError<EnvironmentGrantPersistenceError>()(
  "EnvironmentGrantPersistenceError",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Environment grant persistence operation '${this.operation}' failed`;
  }
}

function isExpired(expiresAt: string | null, nowMs: number): boolean {
  if (!expiresAt) return false;
  const parsed = Date.parse(expiresAt);
  return !Number.isNaN(parsed) && parsed <= nowMs;
}

export class EnvironmentGrants extends Context.Service<
  EnvironmentGrants,
  {
    readonly upsertGrant: (input: {
      readonly grantId: string;
      readonly environmentId: string;
      readonly ownerUserId: string;
      readonly granteeUserId: string;
      readonly role: RelayEnvironmentGrantPreset;
      readonly scopeSummary: string;
      readonly expiresAt: string | null;
    }) => Effect.Effect<
      { readonly status: RelayEnvironmentGrantStatus },
      EnvironmentGrantPersistenceError
    >;
    readonly revokeGrant: (input: {
      readonly environmentId: string;
      readonly grantId: string;
    }) => Effect.Effect<boolean, EnvironmentGrantPersistenceError>;
    readonly respondToGrant: (input: {
      readonly granteeUserId: string;
      readonly grantId: string;
      readonly decision: "accepted" | "declined";
    }) => Effect.Effect<
      { readonly ok: boolean; readonly status: RelayEnvironmentGrantStatus },
      EnvironmentGrantPersistenceError
    >;
    readonly listForGrantee: (granteeUserId: string) => Effect.Effect<
      {
        readonly shared: ReadonlyArray<RelaySharedEnvironmentRecord>;
        readonly pendingInvites: ReadonlyArray<RelaySharedEnvironmentRecord>;
      },
      EnvironmentGrantPersistenceError
    >;
    readonly findActiveAcceptedGrant: (input: {
      readonly environmentId: string;
      readonly granteeUserId: string;
    }) => Effect.Effect<ActiveRelayEnvironmentGrant | null, EnvironmentGrantPersistenceError>;
  }
>()("t3code-relay/environments/EnvironmentGrants") {}

const make = Effect.gen(function* () {
  const db = yield* RelayDb.RelayDb;

  const upsertGrant: EnvironmentGrants["Service"]["upsertGrant"] = Effect.fn(
    "relay.environment_grants.upsert",
  )(function* (input) {
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const existingRows = yield* db
      .select({ status: relayEnvironmentGrants.status })
      .from(relayEnvironmentGrants)
      .where(eq(relayEnvironmentGrants.grantId, input.grantId))
      .limit(1)
      .pipe(
        Effect.mapError(
          (cause) => new EnvironmentGrantPersistenceError({ operation: "read_existing", cause }),
        ),
      );
    const granteeRows = yield* db
      .select({ autoAcceptShares: relayUsers.autoAcceptShares })
      .from(relayUsers)
      .where(eq(relayUsers.userId, input.granteeUserId))
      .limit(1)
      .pipe(
        Effect.mapError(
          (cause) =>
            new EnvironmentGrantPersistenceError({ operation: "read_grantee_prefs", cause }),
        ),
      );

    const existingStatus = existingRows[0]?.status;
    const autoAccept = granteeRows[0]?.autoAcceptShares ?? false;
    // Keep already-accepted grants accepted on scope/expiry edits; otherwise respect grantee approval preference.
    const nextStatus: RelayEnvironmentGrantStatus =
      existingStatus === "accepted" || autoAccept ? "accepted" : "pending";

    yield* db
      .insert(relayEnvironmentGrants)
      .values({
        grantId: input.grantId,
        environmentId: input.environmentId,
        ownerUserId: input.ownerUserId,
        granteeUserId: input.granteeUserId,
        role: input.role,
        scopeSummary: input.scopeSummary,
        status: nextStatus,
        expiresAt: input.expiresAt,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: relayEnvironmentGrants.grantId,
        set: {
          role: input.role,
          scopeSummary: input.scopeSummary,
          status: nextStatus,
          expiresAt: input.expiresAt,
          updatedAt: nowIso,
        },
      })
      .pipe(
        Effect.mapError(
          (cause) => new EnvironmentGrantPersistenceError({ operation: "upsert_grant", cause }),
        ),
      );

    return { status: nextStatus };
  });

  const revokeGrant: EnvironmentGrants["Service"]["revokeGrant"] = Effect.fn(
    "relay.environment_grants.revoke",
  )(function* (input) {
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const updated = yield* db
      .update(relayEnvironmentGrants)
      .set({
        status: "revoked",
        updatedAt: nowIso,
      })
      .where(
        and(
          eq(relayEnvironmentGrants.grantId, input.grantId),
          eq(relayEnvironmentGrants.environmentId, input.environmentId),
        ),
      )
      .returning({ grantId: relayEnvironmentGrants.grantId })
      .pipe(
        Effect.mapError(
          (cause) => new EnvironmentGrantPersistenceError({ operation: "revoke_grant", cause }),
        ),
      );
    return updated.length > 0;
  });

  const respondToGrant: EnvironmentGrants["Service"]["respondToGrant"] = Effect.fn(
    "relay.environment_grants.respond",
  )(function* (input) {
    const now = yield* DateTime.now;
    const rows = yield* db
      .select()
      .from(relayEnvironmentGrants)
      .where(
        and(
          eq(relayEnvironmentGrants.grantId, input.grantId),
          eq(relayEnvironmentGrants.granteeUserId, input.granteeUserId),
        ),
      )
      .limit(1)
      .pipe(
        Effect.mapError(
          (cause) => new EnvironmentGrantPersistenceError({ operation: "read_for_respond", cause }),
        ),
      );
    const row = rows[0];
    if (!row || row.status === "revoked" || isExpired(row.expiresAt, now.epochMilliseconds)) {
      return { ok: false, status: row?.status ?? "revoked" };
    }
    const nowIso = DateTime.formatIso(now);
    yield* db
      .update(relayEnvironmentGrants)
      .set({
        status: input.decision,
        updatedAt: nowIso,
      })
      .where(eq(relayEnvironmentGrants.grantId, row.grantId))
      .pipe(
        Effect.mapError(
          (cause) => new EnvironmentGrantPersistenceError({ operation: "update_decision", cause }),
        ),
      );
    return { ok: true, status: input.decision };
  });

  const listForGrantee: EnvironmentGrants["Service"]["listForGrantee"] = Effect.fn(
    "relay.environment_grants.list_for_grantee",
  )(function* (granteeUserId) {
    const nowMs = (yield* DateTime.now).epochMilliseconds;
    const rows = yield* db
      .select({
        grant: relayEnvironmentGrants,
        link: relayEnvironmentLinks,
        owner: relayUsers,
      })
      .from(relayEnvironmentGrants)
      .innerJoin(
        relayEnvironmentLinks,
        and(
          eq(relayEnvironmentLinks.environmentId, relayEnvironmentGrants.environmentId),
          eq(relayEnvironmentLinks.userId, relayEnvironmentGrants.ownerUserId),
          isNull(relayEnvironmentLinks.revokedAt),
        ),
      )
      .leftJoin(relayUsers, eq(relayUsers.userId, relayEnvironmentGrants.ownerUserId))
      .where(eq(relayEnvironmentGrants.granteeUserId, granteeUserId))
      .orderBy(desc(relayEnvironmentGrants.updatedAt))
      .pipe(
        Effect.mapError(
          (cause) => new EnvironmentGrantPersistenceError({ operation: "list_for_grantee", cause }),
        ),
      );

    const shared: RelaySharedEnvironmentRecord[] = [];
    const pendingInvites: RelaySharedEnvironmentRecord[] = [];
    for (const row of rows) {
      if (row.grant.status === "revoked" || row.grant.status === "declined") continue;
      if (isExpired(row.grant.expiresAt, nowMs)) continue;
      const record: RelaySharedEnvironmentRecord = {
        grantId: row.grant.grantId,
        environmentId: row.grant.environmentId as RelaySharedEnvironmentRecord["environmentId"],
        label: row.link.environmentLabel,
        endpoint: {
          httpBaseUrl: row.link.endpointHttpBaseUrl,
          wsBaseUrl: row.link.endpointWsBaseUrl,
          providerKind: row.link.endpointProviderKind as RelayManagedEndpointProviderKind,
        },
        ownerUserId: row.grant.ownerUserId,
        ownerDisplayName: row.owner?.displayName ?? row.grant.ownerUserId,
        ownerEmail: row.owner?.primaryEmail ?? null,
        ownerAvatarUrl: row.owner?.avatarUrl ?? null,
        role: row.grant.role,
        scopeSummary: row.grant.scopeSummary,
        status: row.grant.status,
        expiresAt: row.grant.expiresAt,
        createdAt: row.grant.createdAt,
        updatedAt: row.grant.updatedAt,
      };
      if (row.grant.status === "accepted") {
        shared.push(record);
      } else if (row.grant.status === "pending") {
        pendingInvites.push(record);
      }
    }
    return { shared, pendingInvites };
  });

  const findActiveAcceptedGrant: EnvironmentGrants["Service"]["findActiveAcceptedGrant"] =
    Effect.fn("relay.environment_grants.find_active_accepted")(function* ({
      environmentId,
      granteeUserId,
    }) {
      const nowMs = (yield* DateTime.now).epochMilliseconds;
      const rows = yield* db
        .select()
        .from(relayEnvironmentGrants)
        .where(
          and(
            eq(relayEnvironmentGrants.environmentId, environmentId),
            eq(relayEnvironmentGrants.granteeUserId, granteeUserId),
            eq(relayEnvironmentGrants.status, "accepted"),
          ),
        )
        .limit(1)
        .pipe(
          Effect.mapError(
            (cause) =>
              new EnvironmentGrantPersistenceError({ operation: "find_active_accepted", cause }),
          ),
        );
      const row = rows[0];
      if (!row || isExpired(row.expiresAt, nowMs)) {
        return null;
      }
      return {
        grantId: row.grantId,
        environmentId: row.environmentId,
        ownerUserId: row.ownerUserId,
        granteeUserId: row.granteeUserId,
        role: row.role,
        scopeSummary: row.scopeSummary,
        expiresAt: row.expiresAt,
      };
    });

  return EnvironmentGrants.of({
    upsertGrant,
    revokeGrant,
    respondToGrant,
    listForGrantee,
    findActiveAcceptedGrant,
  });
});

export const layer = Layer.effect(EnvironmentGrants, make);
