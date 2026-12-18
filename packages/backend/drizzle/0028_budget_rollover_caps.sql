-- Orçamento que vale até ser alterado, com sobra acumulada e teto geral do mês
ALTER TABLE "budgets" ADD COLUMN IF NOT EXISTS "rollover" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "budget_caps" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "month" varchar(7) NOT NULL,
  "amount" bigint NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "budget_caps_user_month_idx" ON "budget_caps" ("user_id", "month");
