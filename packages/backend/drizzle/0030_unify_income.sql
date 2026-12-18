-- Uma forma só de lançar renda: a "renda fixa mensal" (tabela income) vira
-- uma recorrente de receita marcada como renda principal, e os meses passados
-- viram receitas lançadas (sem conta, para não mudar saldos já conferidos).
ALTER TABLE "recurring_transactions" ADD COLUMN IF NOT EXISTS "is_main_income" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
INSERT INTO "categories" ("name", "kind", "user_id")
SELECT DISTINCT 'Salário', 'receita', i.user_id FROM "income" i
WHERE i.user_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "categories" c WHERE c.user_id = i.user_id AND lower(c.name) = 'salário');
--> statement-breakpoint
UPDATE "categories" c SET "kind" = 'receita'
WHERE lower(c.name) = 'salário' AND c.user_id IN (SELECT user_id FROM "income")
  AND NOT EXISTS (SELECT 1 FROM "transactions" t WHERE t.category_id = c.id AND t.kind = 'despesa')
  AND NOT EXISTS (SELECT 1 FROM "budgets" b WHERE b.category_id = c.id);
--> statement-breakpoint
INSERT INTO "transactions" ("date", "description", "amount", "category_id", "source", "payment_method", "user_id", "reference_month", "account_id", "kind", "paid", "paid_at")
SELECT (i.month || '-05')::date, 'Renda mensal', i.amount,
       (SELECT c.id FROM "categories" c WHERE c.user_id = i.user_id AND lower(c.name) = 'salário' LIMIT 1),
       'manual', 'pix', i.user_id, i.month, NULL, 'receita', true, (i.month || '-05')::date
FROM "income" i
WHERE i.user_id IS NOT NULL AND i.amount > 0
  AND i.month < to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM');
--> statement-breakpoint
INSERT INTO "recurring_transactions" ("description", "amount", "kind", "category_id", "account_id", "payment_method", "day_of_month", "start_month", "active", "user_id", "is_main_income")
SELECT DISTINCT ON (i.user_id) 'Renda mensal', i.amount, 'receita',
       (SELECT c.id FROM "categories" c WHERE c.user_id = i.user_id AND lower(c.name) = 'salário' LIMIT 1),
       i.account_id, 'pix', 5, to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM'), true, i.user_id, true
FROM "income" i
WHERE i.user_id IS NOT NULL AND i.amount > 0
  AND i.month >= to_char((now() AT TIME ZONE 'America/Sao_Paulo') - interval '1 month', 'YYYY-MM')
ORDER BY i.user_id, i.month DESC;
--> statement-breakpoint
DELETE FROM "income" WHERE "user_id" IS NOT NULL;
