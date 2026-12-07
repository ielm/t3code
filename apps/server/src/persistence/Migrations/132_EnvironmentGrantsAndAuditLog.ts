import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS auth_environment_grants (
      grant_id TEXT PRIMARY KEY,
      grantee_user_id TEXT NOT NULL,
      grantee_email TEXT,
      grantee_display_name TEXT NOT NULL,
      grantee_avatar_url TEXT,
      preset TEXT NOT NULL,
      scopes_json TEXT NOT NULL,
      runtime_mode_ceiling TEXT,
      expires_at TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_auth_environment_grants_active_grantee
    ON auth_environment_grants (grantee_user_id)
    WHERE revoked_at IS NULL
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS auth_access_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      occurred_at TEXT NOT NULL,
      actor_user_id TEXT NOT NULL,
      actor_display_name TEXT NOT NULL,
      session_id TEXT,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      summary_json TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_auth_access_audit_log_occurred
    ON auth_access_audit_log (id DESC)
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_auth_access_audit_log_actor
    ON auth_access_audit_log (actor_user_id, id DESC)
  `;
});
