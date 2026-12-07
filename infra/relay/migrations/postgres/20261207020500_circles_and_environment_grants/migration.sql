CREATE TABLE "relay_circle_members" (
	"circle_id" varchar(64),
	"user_id" varchar(191),
	"role" varchar(32) DEFAULT 'member' NOT NULL,
	"joined_at" varchar(64) NOT NULL,
	CONSTRAINT "relay_circle_members_pkey" PRIMARY KEY("circle_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "relay_circles" (
	"id" varchar(64) PRIMARY KEY,
	"slug" varchar(64) NOT NULL,
	"name" text NOT NULL,
	"created_at" varchar(64) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "relay_environment_grants" (
	"grant_id" varchar(128) PRIMARY KEY,
	"environment_id" varchar(191) NOT NULL,
	"owner_user_id" varchar(191) NOT NULL,
	"grantee_user_id" varchar(191) NOT NULL,
	"role" varchar(32) NOT NULL,
	"scope_summary" text NOT NULL,
	"status" varchar(32) NOT NULL,
	"expires_at" varchar(64),
	"created_at" varchar(64) NOT NULL,
	"updated_at" varchar(64) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "relay_users" (
	"user_id" varchar(191) PRIMARY KEY,
	"display_name" text NOT NULL,
	"primary_email" varchar(320),
	"avatar_url" text,
	"auto_accept_shares" boolean DEFAULT false NOT NULL,
	"updated_at" varchar(64) NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_relay_circle_members_user" ON "relay_circle_members" ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_relay_circles_slug" ON "relay_circles" ("slug");--> statement-breakpoint
CREATE INDEX "idx_relay_environment_grants_grantee" ON "relay_environment_grants" ("grantee_user_id","status");--> statement-breakpoint
CREATE INDEX "idx_relay_environment_grants_environment" ON "relay_environment_grants" ("environment_id","grantee_user_id");--> statement-breakpoint
CREATE INDEX "idx_relay_users_primary_email" ON "relay_users" ("primary_email");