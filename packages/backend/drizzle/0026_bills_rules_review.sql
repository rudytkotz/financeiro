-- Migration: contas a pagar, regras de categorização, revisão e faturas
--
-- 1. transactions.paid / paid_at: status pago ou a pagar (a receber, para
--    receitas). Tudo o que já existe fica como pago.
-- 2. transactions.needs_review: lançamentos que pedem revisão (Telegram,
--    importação) até o usuário marcar como revisado.
-- 3. transactions.invoice_month: em pagamentos de fatura (transferência para
--    o cartão), o mês da fatura que está sendo paga.
-- 4. categorization_rules: "se a descrição contém X, então categoria/
--    dependente/conta".

ALTER TABLE "transactions"
  ADD COLUMN IF NOT EXISTS "paid" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "paid_at" date,
  ADD COLUMN IF NOT EXISTS "needs_review" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "invoice_month" varchar(7);

UPDATE "transactions" SET "paid_at" = "date" WHERE "paid" = true AND "paid_at" IS NULL;

-- Ocorrências de recorrentes com data futura (fora de cartão) passam a ficar
-- "a pagar": ainda não aconteceram.
UPDATE "transactions" t
SET "paid" = false, "paid_at" = NULL
WHERE t."recurring_id" IS NOT NULL
  AND t."deleted_at" IS NULL
  AND t."date" > (now() AT TIME ZONE 'America/Sao_Paulo')::date
  AND NOT EXISTS (
    SELECT 1 FROM "accounts" a WHERE a."id" = t."account_id" AND a."type" = 'cartao'
  );

CREATE INDEX IF NOT EXISTS "transactions_unpaid_idx"
  ON "transactions" ("user_id", "date") WHERE "paid" = false AND "deleted_at" IS NULL;
CREATE INDEX IF NOT EXISTS "transactions_invoice_month_idx"
  ON "transactions" ("account_id", "invoice_month") WHERE "invoice_month" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "categorization_rules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "match_text" varchar(100) NOT NULL,
  "category_id" uuid REFERENCES "categories"("id") ON DELETE CASCADE,
  "dependent_id" uuid REFERENCES "dependents"("id") ON DELETE SET NULL,
  "account_id" uuid REFERENCES "accounts"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "categorization_rules_user_idx" ON "categorization_rules" ("user_id");
