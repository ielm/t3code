import {
  AuthGrantScopes,
  EnvironmentGrantPreset,
  EnvironmentGrantRecord,
  RuntimeMode,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import { PersistenceSqlError } from "./Errors.ts";

const PORTAL_GRANT_SUBJECT_PREFIX = "portal-grant:" as const;

export function portalGrantSubject(grantId: string): string {
  return `${PORTAL_GRANT_SUBJECT_PREFIX}${grantId}`;
}

export function grantIdFromPortalSubject(subject: string): string | null {
  if (!subject.startsWith(PORTAL_GRANT_SUBJECT_PREFIX)) return null;
  const grantId = subject.slice(PORTAL_GRANT_SUBJECT_PREFIX.length).trim();
  return grantId.length > 0 ? grantId : null;
}

const EnvironmentGrantDbRow = Schema.Struct({
  grantId: Schema.String,
  granteeUserId: Schema.String,
  granteeEmail: Schema.NullOr(Schema.String),
  granteeDisplayName: Schema.String,
  granteeAvatarUrl: Schema.NullOr(Schema.String),
  preset: EnvironmentGrantPreset,
  scopes: Schema.fromJsonString(AuthGrantScopes),
  runtimeModeCeiling: Schema.NullOr(RuntimeMode),
  expiresAt: Schema.NullOr(Schema.String),
  revokedAt: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});

const UpsertEnvironmentGrantDbInput = Schema.Struct({
  grantId: Schema.String,
  granteeUserId: Schema.String,
  granteeEmail: Schema.NullOr(Schema.String),
  granteeDisplayName: Schema.String,
  granteeAvatarUrl: Schema.NullOr(Schema.String),
  preset: EnvironmentGrantPreset,
  scopes: Schema.fromJsonString(AuthGrantScopes),
  runtimeModeCeiling: Schema.NullOr(RuntimeMode),
  expiresAt: Schema.NullOr(Schema.String),
  nowIso: Schema.String,
});

const RevokeEnvironmentGrantDbInput = Schema.Struct({
  grantId: Schema.String,
  revokedAt: Schema.String,
});

const GrantIdInput = Schema.Struct({ grantId: Schema.String });
const GranteeUserIdInput = Schema.Struct({ granteeUserId: Schema.String });

export type AuthEnvironmentGrantRepositoryError = PersistenceSqlError;

const sqlError = (operation: string) => (cause: unknown) =>
  new PersistenceSqlError({ operation, cause });

function toRecord(row: typeof EnvironmentGrantDbRow.Type): EnvironmentGrantRecord {
  return {
    grantId: row.grantId,
    granteeUserId: row.granteeUserId,
    granteeEmail: row.granteeEmail,
    granteeDisplayName: row.granteeDisplayName,
    granteeAvatarUrl: row.granteeAvatarUrl,
    preset: row.preset,
    scopes: row.scopes,
    runtimeModeCeiling: row.runtimeModeCeiling,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class AuthEnvironmentGrantRepository extends Context.Service<
  AuthEnvironmentGrantRepository,
  {
    readonly listActive: () => Effect.Effect<
      ReadonlyArray<EnvironmentGrantRecord>,
      AuthEnvironmentGrantRepositoryError
    >;
    readonly getByGrantId: (
      grantId: string,
    ) => Effect.Effect<Option.Option<EnvironmentGrantRecord>, AuthEnvironmentGrantRepositoryError>;
    readonly getActiveByGranteeUserId: (
      granteeUserId: string,
    ) => Effect.Effect<Option.Option<EnvironmentGrantRecord>, AuthEnvironmentGrantRepositoryError>;
    readonly upsert: (
      input: Omit<typeof UpsertEnvironmentGrantDbInput.Type, "nowIso"> & {
        readonly nowIso: string;
      },
    ) => Effect.Effect<EnvironmentGrantRecord, AuthEnvironmentGrantRepositoryError>;
    readonly revoke: (input: {
      readonly grantId: string;
      readonly revokedAt: string;
    }) => Effect.Effect<boolean, AuthEnvironmentGrantRepositoryError>;
  }
>()("t3/persistence/AuthEnvironmentGrants/AuthEnvironmentGrantRepository") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const listActiveRows = SqlSchema.findAll({
    Request: Schema.Void,
    Result: EnvironmentGrantDbRow,
    execute: () =>
      sql`
        SELECT
          grant_id AS "grantId",
          grantee_user_id AS "granteeUserId",
          grantee_email AS "granteeEmail",
          grantee_display_name AS "granteeDisplayName",
          grantee_avatar_url AS "granteeAvatarUrl",
          preset AS "preset",
          scopes_json AS "scopes",
          runtime_mode_ceiling AS "runtimeModeCeiling",
          expires_at AS "expiresAt",
          revoked_at AS "revokedAt",
          created_at AS "createdAt",
          updated_at AS "updatedAt"
        FROM auth_environment_grants
        WHERE revoked_at IS NULL
        ORDER BY updated_at DESC, grant_id ASC
      `,
  });

  const getByGrantIdRow = SqlSchema.findOneOption({
    Request: GrantIdInput,
    Result: EnvironmentGrantDbRow,
    execute: ({ grantId }) =>
      sql`
        SELECT
          grant_id AS "grantId",
          grantee_user_id AS "granteeUserId",
          grantee_email AS "granteeEmail",
          grantee_display_name AS "granteeDisplayName",
          grantee_avatar_url AS "granteeAvatarUrl",
          preset AS "preset",
          scopes_json AS "scopes",
          runtime_mode_ceiling AS "runtimeModeCeiling",
          expires_at AS "expiresAt",
          revoked_at AS "revokedAt",
          created_at AS "createdAt",
          updated_at AS "updatedAt"
        FROM auth_environment_grants
        WHERE grant_id = ${grantId}
      `,
  });

  const getActiveByGranteeRow = SqlSchema.findOneOption({
    Request: GranteeUserIdInput,
    Result: EnvironmentGrantDbRow,
    execute: ({ granteeUserId }) =>
      sql`
        SELECT
          grant_id AS "grantId",
          grantee_user_id AS "granteeUserId",
          grantee_email AS "granteeEmail",
          grantee_display_name AS "granteeDisplayName",
          grantee_avatar_url AS "granteeAvatarUrl",
          preset AS "preset",
          scopes_json AS "scopes",
          runtime_mode_ceiling AS "runtimeModeCeiling",
          expires_at AS "expiresAt",
          revoked_at AS "revokedAt",
          created_at AS "createdAt",
          updated_at AS "updatedAt"
        FROM auth_environment_grants
        WHERE grantee_user_id = ${granteeUserId} AND revoked_at IS NULL
        LIMIT 1
      `,
  });

  const upsertRow = SqlSchema.findOne({
    Request: UpsertEnvironmentGrantDbInput,
    Result: EnvironmentGrantDbRow,
    execute: (input) =>
      sql`
        INSERT INTO auth_environment_grants (
          grant_id,
          grantee_user_id,
          grantee_email,
          grantee_display_name,
          grantee_avatar_url,
          preset,
          scopes_json,
          runtime_mode_ceiling,
          expires_at,
          revoked_at,
          created_at,
          updated_at
        )
        VALUES (
          ${input.grantId},
          ${input.granteeUserId},
          ${input.granteeEmail},
          ${input.granteeDisplayName},
          ${input.granteeAvatarUrl},
          ${input.preset},
          ${input.scopes},
          ${input.runtimeModeCeiling},
          ${input.expiresAt},
          NULL,
          ${input.nowIso},
          ${input.nowIso}
        )
        ON CONFLICT (grant_id) DO UPDATE SET
          grantee_email = excluded.grantee_email,
          grantee_display_name = excluded.grantee_display_name,
          grantee_avatar_url = excluded.grantee_avatar_url,
          preset = excluded.preset,
          scopes_json = excluded.scopes_json,
          runtime_mode_ceiling = excluded.runtime_mode_ceiling,
          expires_at = excluded.expires_at,
          revoked_at = NULL,
          updated_at = excluded.updated_at
        RETURNING
          grant_id AS "grantId",
          grantee_user_id AS "granteeUserId",
          grantee_email AS "granteeEmail",
          grantee_display_name AS "granteeDisplayName",
          grantee_avatar_url AS "granteeAvatarUrl",
          preset AS "preset",
          scopes_json AS "scopes",
          runtime_mode_ceiling AS "runtimeModeCeiling",
          expires_at AS "expiresAt",
          revoked_at AS "revokedAt",
          created_at AS "createdAt",
          updated_at AS "updatedAt"
      `,
  });

  const revokeRow = SqlSchema.findAll({
    Request: RevokeEnvironmentGrantDbInput,
    Result: Schema.Struct({ grantId: Schema.String }),
    execute: ({ grantId, revokedAt }) =>
      sql`
        UPDATE auth_environment_grants
        SET revoked_at = ${revokedAt}, updated_at = ${revokedAt}
        WHERE grant_id = ${grantId} AND revoked_at IS NULL
        RETURNING grant_id AS "grantId"
      `,
  });

  return {
    listActive: () =>
      listActiveRows().pipe(
        Effect.map((rows) => rows.map(toRecord)),
        Effect.mapError(sqlError("AuthEnvironmentGrantRepository.listActive")),
      ),
    getByGrantId: (grantId) =>
      getByGrantIdRow({ grantId }).pipe(
        Effect.map(Option.map(toRecord)),
        Effect.mapError(sqlError("AuthEnvironmentGrantRepository.getByGrantId")),
      ),
    getActiveByGranteeUserId: (granteeUserId) =>
      getActiveByGranteeRow({ granteeUserId }).pipe(
        Effect.map(Option.map(toRecord)),
        Effect.mapError(sqlError("AuthEnvironmentGrantRepository.getActiveByGranteeUserId")),
      ),
    upsert: (input) =>
      upsertRow(input).pipe(
        Effect.map(toRecord),
        Effect.mapError(sqlError("AuthEnvironmentGrantRepository.upsert")),
      ),
    revoke: (input) =>
      revokeRow(input).pipe(
        Effect.map((rows) => rows.length > 0),
        Effect.mapError(sqlError("AuthEnvironmentGrantRepository.revoke")),
      ),
  } satisfies AuthEnvironmentGrantRepository["Service"];
});

export const layer = Layer.effect(AuthEnvironmentGrantRepository, make);
