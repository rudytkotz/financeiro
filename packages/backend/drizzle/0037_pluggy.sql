ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "external_id" varchar(100);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "transactions_user_external_idx" ON "transactions" ("user_id", "external_id") WHERE "external_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "pluggy_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "item_id" varchar(64) NOT NULL,
  "pluggy_account_id" varchar(64) NOT NULL,
  "name" varchar(120) NOT NULL,
  "type" varchar(20) NOT NULL,
  "subtype" varchar(40),
  "number" varchar(40),
  "account_id" uuid REFERENCES "accounts"("id") ON DELETE SET NULL,
  "last_sync_at" timestamp with time zone,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pluggy_accounts_user_id_idx" ON "pluggy_accounts" ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pluggy_accounts_user_pluggy_idx" ON "pluggy_accounts" ("user_id", "pluggy_account_id");
