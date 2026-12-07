import type { EnvironmentAuditLogEntry } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import { PersistenceSqlError } from "./Errors.ts";

const AuditLogDbRow = Schema.Struct({
  id: Schema.Int,
  occurredAt: Schema.String,
  actorUserId: Schema.String,
  actorDisplayName: Schema.String,
  sessionId: Schema.NullOr(Schema.String),
  action: Schema.String,
  targetType: Schema.NullOr(Schema.String),
  targetId: Schema.NullOr(Schema.String),
  summary: Schema.String,
});

const AppendAuditLogInput = Schema.Struct({
  occurredAt: Schema.String,
  actorUserId: Schema.String,
  actorDisplayName: Schema.String,
  sessionId: Schema.NullOr(Schema.String),
  action: Schema.String,
  targetType: Schema.NullOr(Schema.String),
  targetId: Schema.NullOr(Schema.String),
  summary: Schema.String,
});

export type AuthAccessAuditLogRepositoryError = PersistenceSqlError;

const sqlError = (operation: string) => (cause: unknown) =>
  new PersistenceSqlError({ operation, cause });

/**
 * Append-only host activity audit log for shared sessions ("no funny business").
 * Intentionally exposes no delete or truncate methods.
 */
export class AuthAccessAuditLogRepository extends Context.Service<
  AuthAccessAuditLogRepository,
  {
    readonly append: (
      input: typeof AppendAuditLogInput.Type,
    ) => Effect.Effect<void, AuthAccessAuditLogRepositoryError>;
    readonly list: (input: {
      readonly actorUserId?: string;
      readonly limit: number;
      readonly beforeId?: number;
    }) => Effect.Effect<
      { readonly entries: ReadonlyArray<EnvironmentAuditLogEntry>; readonly hasMore: boolean },
      AuthAccessAuditLogRepositoryError
    >;
  }
>()("t3/persistence/AuthAccessAuditLog/AuthAccessAuditLogRepository") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const insertRow = SqlSchema.void({
    Request: AppendAuditLogInput,
    execute: (input) =>
      sql`
        INSERT INTO auth_access_audit_log (
          occurred_at,
          actor_user_id,
          actor_display_name,
          session_id,
          action,
          target_type,
          target_id,
          summary_json
        )
        VALUES (
          ${input.occurredAt},
          ${input.actorUserId},
          ${input.actorDisplayName},
          ${input.sessionId},
          ${input.action},
          ${input.targetType},
          ${input.targetId},
          ${input.summary}
        )
      `,
  });

  const listAll = SqlSchema.findAll({
    Request: Schema.Struct({ limitPlusOne: Schema.Int, beforeId: Schema.NullOr(Schema.Int) }),
    Result: AuditLogDbRow,
    execute: ({ limitPlusOne, beforeId }) =>
      beforeId === null
        ? sql`
            SELECT
              id AS "id",
              occurred_at AS "occurredAt",
              actor_user_id AS "actorUserId",
              actor_display_name AS "actorDisplayName",
              session_id AS "sessionId",
              action AS "action",
              target_type AS "targetType",
              target_id AS "targetId",
              summary_json AS "summary"
            FROM auth_access_audit_log
            ORDER BY id DESC
            LIMIT ${limitPlusOne}
          `
        : sql`
            SELECT
              id AS "id",
              occurred_at AS "occurredAt",
              actor_user_id AS "actorUserId",
              actor_display_name AS "actorDisplayName",
              session_id AS "sessionId",
              action AS "action",
              target_type AS "targetType",
              target_id AS "targetId",
              summary_json AS "summary"
            FROM auth_access_audit_log
            WHERE id < ${beforeId}
            ORDER BY id DESC
            LIMIT ${limitPlusOne}
          `,
  });

  const listByActor = SqlSchema.findAll({
    Request: Schema.Struct({
      actorUserId: Schema.String,
      limitPlusOne: Schema.Int,
      beforeId: Schema.NullOr(Schema.Int),
    }),
    Result: AuditLogDbRow,
    execute: ({ actorUserId, limitPlusOne, beforeId }) =>
      beforeId === null
        ? sql`
            SELECT
              id AS "id",
              occurred_at AS "occurredAt",
              actor_user_id AS "actorUserId",
              actor_display_name AS "actorDisplayName",
              session_id AS "sessionId",
              action AS "action",
              target_type AS "targetType",
              target_id AS "targetId",
              summary_json AS "summary"
            FROM auth_access_audit_log
            WHERE actor_user_id = ${actorUserId}
            ORDER BY id DESC
            LIMIT ${limitPlusOne}
          `
        : sql`
            SELECT
              id AS "id",
              occurred_at AS "occurredAt",
              actor_user_id AS "actorUserId",
              actor_display_name AS "actorDisplayName",
              session_id AS "sessionId",
              action AS "action",
              target_type AS "targetType",
              target_id AS "targetId",
              summary_json AS "summary"
            FROM auth_access_audit_log
            WHERE actor_user_id = ${actorUserId} AND id < ${beforeId}
            ORDER BY id DESC
            LIMIT ${limitPlusOne}
          `,
  });

  return {
    append: (input) =>
      insertRow(input).pipe(Effect.mapError(sqlError("AuthAccessAuditLogRepository.append"))),
    list: ({ actorUserId, limit, beforeId }) => {
      const clampedLimit = Math.min(Math.max(limit, 1), 200);
      const query = actorUserId
        ? listByActor({ actorUserId, limitPlusOne: clampedLimit + 1, beforeId: beforeId ?? null })
        : listAll({ limitPlusOne: clampedLimit + 1, beforeId: beforeId ?? null });
      return query.pipe(
        Effect.map((rows) => ({
          entries: rows.slice(0, clampedLimit),
          hasMore: rows.length > clampedLimit,
        })),
        Effect.mapError(sqlError("AuthAccessAuditLogRepository.list")),
      );
    },
  } satisfies AuthAccessAuditLogRepository["Service"];
});

export const layer = Layer.effect(AuthAccessAuditLogRepository, make);
