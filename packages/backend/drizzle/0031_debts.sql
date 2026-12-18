-- Dívidas, empréstimos e financiamentos
CREATE TABLE IF NOT EXISTS "debts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" varchar(80) NOT NULL,
  "kind" varchar(20) NOT NULL DEFAULT 'emprestimo',
  "principal" bigint NOT NULL,
  "monthly_rate" numeric(10, 6) NOT NULL DEFAULT 0,
  "installments" integer NOT NULL,
  "system" varchar(10) NOT NULL DEFAULT 'price',
  "first_due_date" date NOT NULL,
  "paid_before" integer NOT NULL DEFAULT 0,
  "account_id" uuid REFERENCES "accounts"("id") ON DELETE SET NULL,
  "category_id" uuid REFERENCES "categories"("id") ON DELETE SET NULL,
  "prepayments" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "archived" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone DEFAULT now(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "debts_user_idx" ON "debts" ("user_id");
--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "debt_id" uuid REFERENCES "debts"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "debt_installment" integer;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "transactions_debt_idx" ON "transactions" ("debt_id");
