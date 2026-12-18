-- Conciliação de saldo: data e valor da última conferência com o banco
ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "reconciled_at" date;
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "reconciled_balance" bigint;
