-- Preferências de notificação do Telegram e controle de execução das rotinas
ALTER TABLE "telegram_links" ADD COLUMN IF NOT EXISTS "notify_daily" boolean NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE "telegram_links" ADD COLUMN IF NOT EXISTS "notify_weekly" boolean NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE "telegram_links" ADD COLUMN IF NOT EXISTS "notify_monthly" boolean NOT NULL DEFAULT true;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "job_runs" (
  "job" varchar(40) PRIMARY KEY NOT NULL,
  "last_run" varchar(10) NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now()
);
