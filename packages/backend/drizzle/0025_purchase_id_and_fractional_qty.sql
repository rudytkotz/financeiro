-- Migration: identificador de compra (parcelas) e quantidade fracionada
--
-- 1. transactions.purchase_id: todas as parcelas de uma mesma compra parcelada
--    compartilham o mesmo id. Antes, as parcelas eram "adivinhadas" por
--    descrição/importação + total de parcelas, o que fazia alterações (ex:
--    dependente) vazarem para outras compras.
-- 2. investment_transactions.quantity passa a aceitar frações (ex: 0,01 BTC).

ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "purchase_id" uuid;
CREATE INDEX IF NOT EXISTS "transactions_purchase_id_idx" ON "transactions" ("purchase_id");

-- Backfill: compras importadas (CSV). Mesma fórmula usada pelo código de
-- importação (computePurchaseId): usuário + descrição + total de parcelas +
-- valor da parcela + mês da 1ª parcela.
UPDATE "transactions"
SET "purchase_id" = md5(
  COALESCE("user_id"::text, '') || '|' || "description" || '|' || "installment_total"::text || '|' ||
  "amount"::text || '|' ||
  to_char(to_date("reference_month" || '-01', 'YYYY-MM-DD') - make_interval(months => "installment_current" - 1), 'YYYY-MM')
)::uuid
WHERE "purchase_id" IS NULL
  AND "source" = 'csv'
  AND "installment_total" > 1
  AND "installment_current" IS NOT NULL
  AND "reference_month" IS NOT NULL;

-- Backfill: compras manuais. Todas as parcelas são criadas num único INSERT,
-- então compartilham o mesmo created_at.
UPDATE "transactions"
SET "purchase_id" = md5(
  'manual|' || COALESCE("user_id"::text, '') || '|' || "description" || '|' ||
  "installment_total"::text || '|' || COALESCE("created_at"::text, "id"::text)
)::uuid
WHERE "purchase_id" IS NULL
  AND "source" = 'manual'
  AND "installment_total" > 1;

ALTER TABLE "investment_transactions"
  ALTER COLUMN "quantity" TYPE double precision USING "quantity"::double precision;
