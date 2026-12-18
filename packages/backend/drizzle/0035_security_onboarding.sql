-- Segurança da conta e primeiros passos
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "token_version" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "two_factor" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "onboarding_done" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
-- Quem já usa o app não precisa ver o passo a passo inicial
UPDATE "users" u SET "onboarding_done" = true
WHERE EXISTS (SELECT 1 FROM "transactions" t WHERE t.user_id = u.id)
   OR EXISTS (SELECT 1 FROM "accounts" a WHERE a.user_id = u.id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "login_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "success" boolean NOT NULL,
  "ip" varchar(64),
  "user_agent" varchar(255),
  "method" varchar(20) NOT NULL DEFAULT 'senha',
  "created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "login_events_user_idx" ON "login_events" ("user_id", "created_at");
