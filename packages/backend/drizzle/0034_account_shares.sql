-- Compartilhar as finanças com outra pessoa (ver ou editar)
CREATE TABLE IF NOT EXISTS "account_shares" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "owner_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "member_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "permission" varchar(10) NOT NULL DEFAULT 'ver',
  "created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "account_shares_owner_member_idx" ON "account_shares" ("owner_id", "member_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_shares_member_idx" ON "account_shares" ("member_id");
