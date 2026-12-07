import {
  ThreadShareCapabilities,
  ThreadSharePreset,
  type ThreadUserShareRecord,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import { PersistenceSqlError } from "./Errors.ts";

const PORTAL_THREAD_SHARE_SUBJECT_PREFIX = "portal-thread-share:" as const;

export function portalThreadShareSubject(shareId: string): string {
  return `${PORTAL_THREAD_SHARE_SUBJECT_PREFIX}${shareId}`;
}

export function shareIdFromPortalThreadSubject(subject: string): string | null {
  if (!subject.startsWith(PORTAL_THREAD_SHARE_SUBJECT_PREFIX)) return null;
  const shareId = subject.slice(PORTAL_THREAD_SHARE_SUBJECT_PREFIX.length).trim();
  return shareId.length > 0 ? shareId : null;
}

const ThreadShareDbRow = Schema.Struct({
  shareId: Schema.String,
  threadId: Schema.String,
  granteeUserId: Schema.String,
  granteeEmail: Schema.NullOr(Schema.String),
  granteeDisplayName: Schema.String,
  granteeAvatarUrl: Schema.NullOr(Schema.String),
  preset: ThreadSharePreset,
  capabilities: Schema.fromJsonString(ThreadShareCapabilities),
  expiresAt: Schema.NullOr(Schema.String),
  revokedAt: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});

const UpsertThreadShareDbInput = Schema.Struct({
  shareId: Schema.String,
  threadId: Schema.String,
  granteeUserId: Schema.String,
  granteeEmail: Schema.NullOr(Schema.String),
  granteeDisplayName: Schema.String,
  granteeAvatarUrl: Schema.NullOr(Schema.String),
  preset: ThreadSharePreset,
  capabilities: Schema.fromJsonString(ThreadShareCapabilities),
  expiresAt: Schema.NullOr(Schema.String),
  nowIso: Schema.String,
});

const RevokeThreadShareDbInput = Schema.Struct({
  shareId: Schema.String,
  revokedAt: Schema.String,
});

const ShareIdInput = Schema.Struct({ shareId: Schema.String });
const ThreadIdInput = Schema.Struct({ threadId: Schema.String });
const GranteeUserIdInput = Schema.Struct({ granteeUserId: Schema.String });
const ThreadGranteeInput = Schema.Struct({
  threadId: Schema.String,
  granteeUserId: Schema.String,
});

export type AuthThreadShareRepositoryError = PersistenceSqlError;

const sqlError = (operation: string) => (cause: unknown) =>
  new PersistenceSqlError({ operation, cause });

function toRecord(row: typeof ThreadShareDbRow.Type): ThreadUserShareRecord {
  return {
    shareId: row.shareId,
    threadId: row.threadId,
    granteeUserId: row.granteeUserId,
    granteeEmail: row.granteeEmail,
    granteeDisplayName: row.granteeDisplayName,
    granteeAvatarUrl: row.granteeAvatarUrl,
    preset: row.preset,
    capabilities: row.capabilities,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class AuthThreadShareRepository extends Context.Service<
  AuthThreadShareRepository,
  {
    readonly listActive: () => Effect.Effect<
      ReadonlyArray<ThreadUserShareRecord>,
      AuthThreadShareRepositoryError
    >;
    readonly listActiveByThread: (
      threadId: string,
    ) => Effect.Effect<ReadonlyArray<ThreadUserShareRecord>, AuthThreadShareRepositoryError>;
    readonly getByShareId: (
      shareId: string,
    ) => Effect.Effect<Option.Option<ThreadUserShareRecord>, AuthThreadShareRepositoryError>;
    readonly getActiveByThreadAndGrantee: (input: {
      readonly threadId: string;
      readonly granteeUserId: string;
    }) => Effect.Effect<Option.Option<ThreadUserShareRecord>, AuthThreadShareRepositoryError>;
    readonly getAnyActiveByGrantee: (
      granteeUserId: string,
    ) => Effect.Effect<Option.Option<ThreadUserShareRecord>, AuthThreadShareRepositoryError>;
    readonly upsert: (
      input: Omit<typeof UpsertThreadShareDbInput.Type, "nowIso"> & {
        readonly nowIso: string;
      },
    ) => Effect.Effect<ThreadUserShareRecord, AuthThreadShareRepositoryError>;
    readonly revoke: (input: {
      readonly shareId: string;
      readonly revokedAt: string;
    }) => Effect.Effect<boolean, AuthThreadShareRepositoryError>;
  }
>()("t3/persistence/AuthThreadShares/AuthThreadShareRepository") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const selectCols = sql`
    share_id AS "shareId",
    thread_id AS "threadId",
    grantee_user_id AS "granteeUserId",
    grantee_email AS "granteeEmail",
    grantee_display_name AS "granteeDisplayName",
    grantee_avatar_url AS "granteeAvatarUrl",
    preset AS "preset",
    capabilities_json AS "capabilities",
    expires_at AS "expiresAt",
    revoked_at AS "revokedAt",
    created_at AS "createdAt",
    updated_at AS "updatedAt"
  `;

  const listActiveRows = SqlSchema.findAll({
    Request: Schema.Void,
    Result: ThreadShareDbRow,
    execute: () =>
      sql`
        SELECT ${selectCols}
        FROM auth_thread_shares
        WHERE revoked_at IS NULL
        ORDER BY updated_at DESC
      `,
  });

  const listActiveByThreadRows = SqlSchema.findAll({
    Request: ThreadIdInput,
    Result: ThreadShareDbRow,
    execute: ({ threadId }) =>
      sql`
        SELECT ${selectCols}
        FROM auth_thread_shares
        WHERE thread_id = ${threadId}
          AND revoked_at IS NULL
        ORDER BY updated_at DESC
      `,
  });

  const getByShareIdRow = SqlSchema.findOneOption({
    Request: ShareIdInput,
    Result: ThreadShareDbRow,
    execute: ({ shareId }) =>
      sql`
        SELECT ${selectCols}
        FROM auth_thread_shares
        WHERE share_id = ${shareId}
        LIMIT 1
      `,
  });

  const getActiveByThreadAndGranteeRow = SqlSchema.findOneOption({
    Request: ThreadGranteeInput,
    Result: ThreadShareDbRow,
    execute: ({ threadId, granteeUserId }) =>
      sql`
        SELECT ${selectCols}
        FROM auth_thread_shares
        WHERE thread_id = ${threadId}
          AND grantee_user_id = ${granteeUserId}
          AND revoked_at IS NULL
        ORDER BY updated_at DESC
        LIMIT 1
      `,
  });

  const getAnyActiveByGranteeRow = SqlSchema.findOneOption({
    Request: GranteeUserIdInput,
    Result: ThreadShareDbRow,
    execute: ({ granteeUserId }) =>
      sql`
        SELECT ${selectCols}
        FROM auth_thread_shares
        WHERE grantee_user_id = ${granteeUserId}
          AND revoked_at IS NULL
        ORDER BY updated_at DESC
        LIMIT 1
      `,
  });

  const upsertRow = SqlSchema.findOne({
    Request: UpsertThreadShareDbInput,
    Result: ThreadShareDbRow,
    execute: (input) =>
      sql`
        INSERT INTO auth_thread_shares (
          share_id,
          thread_id,
          grantee_user_id,
          grantee_email,
          grantee_display_name,
          grantee_avatar_url,
          preset,
          capabilities_json,
          expires_at,
          revoked_at,
          created_at,
          updated_at
        )
        VALUES (
          ${input.shareId},
          ${input.threadId},
          ${input.granteeUserId},
          ${input.granteeEmail},
          ${input.granteeDisplayName},
          ${input.granteeAvatarUrl},
          ${input.preset},
          ${input.capabilities},
          ${input.expiresAt},
          NULL,
          ${input.nowIso},
          ${input.nowIso}
        )
        ON CONFLICT (share_id) DO UPDATE SET
          grantee_email = excluded.grantee_email,
          grantee_display_name = excluded.grantee_display_name,
          grantee_avatar_url = excluded.grantee_avatar_url,
          preset = excluded.preset,
          capabilities_json = excluded.capabilities_json,
          expires_at = excluded.expires_at,
          revoked_at = NULL,
          updated_at = excluded.updated_at
        RETURNING ${selectCols}
      `,
  });

  const revokeRow = SqlSchema.findAll({
    Request: RevokeThreadShareDbInput,
    Result: Schema.Struct({ shareId: Schema.String }),
    execute: ({ shareId, revokedAt }) =>
      sql`
        UPDATE auth_thread_shares
        SET revoked_at = ${revokedAt}, updated_at = ${revokedAt}
        WHERE share_id = ${shareId}
          AND revoked_at IS NULL
        RETURNING share_id AS "shareId"
      `,
  });

  return AuthThreadShareRepository.of({
    listActive: Effect.fn("AuthThreadShareRepository.listActive")(() =>
      listActiveRows(undefined).pipe(
        Effect.map((rows) => rows.map(toRecord)),
        Effect.mapError(sqlError("AuthThreadShareRepository.listActive")),
      ),
    ),
    listActiveByThread: Effect.fn("AuthThreadShareRepository.listActiveByThread")(
      (threadId: string) =>
        listActiveByThreadRows({ threadId }).pipe(
          Effect.map((rows) => rows.map(toRecord)),
          Effect.mapError(sqlError("AuthThreadShareRepository.listActiveByThread")),
        ),
    ),
    getByShareId: Effect.fn("AuthThreadShareRepository.getByShareId")((shareId: string) =>
      getByShareIdRow({ shareId }).pipe(
        Effect.map(Option.map(toRecord)),
        Effect.mapError(sqlError("AuthThreadShareRepository.getByShareId")),
      ),
    ),
    getActiveByThreadAndGrantee: Effect.fn("AuthThreadShareRepository.getActiveByThreadAndGrantee")(
      (input: { readonly threadId: string; readonly granteeUserId: string }) =>
        getActiveByThreadAndGranteeRow(input).pipe(
          Effect.map(Option.map(toRecord)),
          Effect.mapError(sqlError("AuthThreadShareRepository.getActiveByThreadAndGrantee")),
        ),
    ),
    getAnyActiveByGrantee: Effect.fn("AuthThreadShareRepository.getAnyActiveByGrantee")(
      (granteeUserId: string) =>
        getAnyActiveByGranteeRow({ granteeUserId }).pipe(
          Effect.map(Option.map(toRecord)),
          Effect.mapError(sqlError("AuthThreadShareRepository.getAnyActiveByGrantee")),
        ),
    ),
    upsert: Effect.fn("AuthThreadShareRepository.upsert")(
      (
        input: Omit<typeof UpsertThreadShareDbInput.Type, "nowIso"> & {
          readonly nowIso: string;
        },
      ) =>
        upsertRow(input).pipe(
          Effect.map(toRecord),
          Effect.mapError(sqlError("AuthThreadShareRepository.upsert")),
        ),
    ),
    revoke: Effect.fn("AuthThreadShareRepository.revoke")(
      (input: { readonly shareId: string; readonly revokedAt: string }) =>
        revokeRow(input).pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.mapError(sqlError("AuthThreadShareRepository.revoke")),
        ),
    ),
  });
});

export const layer = Layer.effect(AuthThreadShareRepository, make);
