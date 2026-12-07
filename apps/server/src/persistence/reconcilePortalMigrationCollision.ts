import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

import DropCommandReceiptSequenceIndex from "./Migrations/132_DropCommandReceiptSequenceIndex.ts";
import StripStoredToolOutputImageBytes from "./Migrations/133_StripStoredToolOutputImageBytes.ts";

type MigrationRow = { readonly id: number; readonly name: string };

const PORTAL_COLLISION_START_ID = 132;

// Portal v0.1.13010 shipped EnvironmentGrantsAndAuditLog at 132 and ThreadUserShares at 133 before
// upstream claimed 132/133. Reconcile existing Portal ledgers to upstream 132/133 + Portal 134/135.
function portalCollisionState(
  history: ReadonlyArray<MigrationRow>,
): "none" | "grants_only" | "grants_and_shares" | "invalid" {
  const later = history.filter((row) => row.id >= PORTAL_COLLISION_START_ID);
  const legacyGrants = later.find(
    (row) => row.id === 132 && row.name === "EnvironmentGrantsAndAuditLog",
  );
  if (!legacyGrants) return "none";
  const legacyShares = later.find((row) => row.id === 133 && row.name === "ThreadUserShares");
  const valid = later.every((row) => row === legacyGrants || row === legacyShares);
  if (!valid) return "invalid";
  return legacyShares ? "grants_and_shares" : "grants_only";
}

export const reconcilePortalMigrationCollision = Effect.fn("reconcilePortalMigrationCollision")(
  function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const tables = yield* sql`
          SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'
        `;
        if (tables.length === 0) return [];
        const history = yield* sql<{ readonly migration_id: number; readonly name: string }>`
          SELECT migration_id, name FROM effect_sql_migrations WHERE migration_id >= ${PORTAL_COLLISION_START_ID}
        `;
        const state = portalCollisionState(
          history.map((row) => ({ id: row.migration_id, name: row.name })),
        );
        if (state === "none") return [];
        if (state === "invalid") {
          return yield* new Migrator.MigrationError({
            kind: "BadState",
            message: "Cannot upgrade Portal migration history with unexpected later migrations.",
          });
        }
        yield* DropCommandReceiptSequenceIndex;
        yield* StripStoredToolOutputImageBytes;
        // Shift later rows first to avoid a primary-key collision.
        if (state === "grants_and_shares") {
          yield* sql`UPDATE effect_sql_migrations SET migration_id = 135 WHERE migration_id = 133 AND name = 'ThreadUserShares'`;
        }
        yield* sql`UPDATE effect_sql_migrations SET migration_id = 134 WHERE migration_id = 132 AND name = 'EnvironmentGrantsAndAuditLog'`;
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (132, 'DropCommandReceiptSequenceIndex')`;
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (133, 'StripStoredToolOutputImageBytes')`;
        return [
          [132, "DropCommandReceiptSequenceIndex"] as const,
          [133, "StripStoredToolOutputImageBytes"] as const,
        ];
      }),
    );
  },
);
