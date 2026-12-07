import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS auth_thread_shares (
      share_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      grantee_user_id TEXT NOT NULL,
      grantee_email TEXT,
      grantee_display_name TEXT NOT NULL,
      grantee_avatar_url TEXT,
      preset TEXT NOT NULL,
      capabilities_json TEXT NOT NULL,
      expires_at TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_auth_thread_shares_thread
    ON auth_thread_shares(thread_id, revoked_at)
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_auth_thread_shares_grantee
    ON auth_thread_shares(grantee_user_id, revoked_at)
  `;
});
