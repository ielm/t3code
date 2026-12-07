CREATE TABLE "relay_thread_shares" (
	"share_id" varchar(128) PRIMARY KEY,
	"environment_id" varchar(191) NOT NULL,
	"thread_id" varchar(191) NOT NULL,
	"thread_title" text NOT NULL,
	"owner_user_id" varchar(191) NOT NULL,
	"grantee_user_id" varchar(191) NOT NULL,
	"role" varchar(32) NOT NULL,
	"capabilities_json" text NOT NULL,
	"status" varchar(32) NOT NULL,
	"expires_at" varchar(64),
	"created_at" varchar(64) NOT NULL,
	"updated_at" varchar(64) NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_relay_thread_shares_grantee" ON "relay_thread_shares" ("grantee_user_id","status");--> statement-breakpoint
CREATE INDEX "idx_relay_thread_shares_env_grantee" ON "relay_thread_shares" ("environment_id","grantee_user_id");--> statement-breakpoint
CREATE INDEX "idx_relay_thread_shares_thread" ON "relay_thread_shares" ("environment_id","thread_id");