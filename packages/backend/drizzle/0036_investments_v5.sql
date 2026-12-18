ALTER TABLE "investment_transactions" ALTER COLUMN "operation" TYPE varchar(15);--> statement-breakpoint
ALTER TABLE "investments" ADD COLUMN IF NOT EXISTS "bond_type" varchar(60);--> statement-breakpoint
ALTER TABLE "investments" ADD COLUMN IF NOT EXISTS "bond_quantity" double precision;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "price_alerts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "investment_id" uuid NOT NULL REFERENCES "investments"("id") ON DELETE CASCADE,
  "direction" varchar(10) NOT NULL,
  "target_price" bigint NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "triggered_at" timestamp with time zone,
  "triggered_price" bigint,
  "created_at" timestamp with time zone DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "price_alerts_user_id_idx" ON "price_alerts" ("user_id");
