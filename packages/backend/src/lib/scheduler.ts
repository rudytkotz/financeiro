/**
 * Agendador interno (custo zero): roda dentro do próprio servidor, que já fica
 * no ar o tempo todo. Não depende de cron externo.
 *
 * Tarefas:
 *  - gerar as ocorrências das contas recorrentes do mês atual e do próximo
 *    (logo após subir e depois a cada 6 horas);
 *  - a partir das 8h (Brasília), uma vez por dia: alertas do dia pelo Telegram;
 *    aos domingos, o resumo semanal; no dia 1, o fechamento do mês anterior;
 *  - a cada 30 minutos: alertas de preço de investimentos.
 *
 * Cada rotina diária grava o dia em que rodou na tabela job_runs. Assim um
 * reinício do servidor (deploy) não manda a mesma mensagem duas vezes.
 */
import { sql } from 'drizzle-orm'
import { db } from '../db/index.js'
import { nowParts, todayISO, currentMonthISO, shiftMonthISO } from './dates.js'
import { materializeUpcomingForAllUsers } from '../services/recurringService.js'
import { materializeDebtsForAllUsers } from '../services/debtService.js'
import { buildDailyDigest, buildWeeklySummary, buildMonthlyClose } from '../services/notificationService.js'
import { dispatchToLinked, sendToUser } from '../services/telegramBot.js'
import { checkPriceAlerts } from '../services/priceAlertService.js'
import { syncPluggyForAll } from '../services/pluggyService.js'

const SIX_HOURS = 6 * 60 * 60 * 1000
const TEN_MINUTES = 10 * 60 * 1000
const SEND_HOUR = 8
const THIRTY_MINUTES = 30 * 60 * 1000
let timers: NodeJS.Timeout[] = []

async function runRecurring(log: (msg: string) => void): Promise<void> {
  try {
    const { users, created } = await materializeUpcomingForAllUsers()
    if (created > 0) log(`Recorrentes: ${created} lançamento(s) gerado(s) para ${users} usuário(s).`)
    const installments = await materializeDebtsForAllUsers()
    if (installments > 0) log(`Dívidas: ${installments} parcela(s) gerada(s).`)
    const fromBanks = await syncPluggyForAll().catch((err) => { console.error('Agendador: falha na Pluggy', err); return 0 })
    if (fromBanks > 0) log(`Bancos (Pluggy): ${fromBanks} lançamento(s) importado(s).`)
  } catch (err) {
    console.error('Agendador: falha ao gerar recorrentes', err)
  }
}

/**
 * Marca a rotina como executada hoje. Devolve true só para quem marcou
 * primeiro (se houver duas instâncias do servidor, só uma envia).
 */
export async function claimJob(job: string, today: string): Promise<boolean> {
  const result = await db.execute(sql`
    INSERT INTO job_runs (job, last_run, updated_at) VALUES (${job}, ${today}, now())
    ON CONFLICT (job) DO UPDATE SET last_run = EXCLUDED.last_run, updated_at = now()
    WHERE job_runs.last_run <> EXCLUDED.last_run
    RETURNING job`)
  const rows = (result as unknown as { rows?: unknown[] }).rows ?? (result as unknown as unknown[])
  return Array.isArray(rows) && rows.length > 0
}

export async function runDailyJobs(log: (msg: string) => void, now: Date = new Date()): Promise<void> {
  const { hour, weekday, day } = nowParts(now)
  if (hour < SEND_HOUR) return
  const today = todayISO(now)
  try {
    if (await claimJob('daily_alerts', today)) {
      const r = await dispatchToLinked('daily', buildDailyDigest)
      log(`Alertas diários enviados para ${r.notified} usuário(s).`)
    }
    if (weekday === 0 && (await claimJob('weekly_summary', today))) {
      const r = await dispatchToLinked('weekly', (userId) => buildWeeklySummary(userId, today))
      log(`Resumo semanal enviado para ${r.notified} usuário(s).`)
    }
    if (day === 1 && (await claimJob('monthly_close', today))) {
      const month = shiftMonthISO(currentMonthISO(now), -1)
      const r = await dispatchToLinked('monthly', (userId) => buildMonthlyClose(userId, month))
      log(`Fechamento de ${month} enviado para ${r.notified} usuário(s).`)
    }
  } catch (err) {
    console.error('Agendador: falha nas rotinas diárias', err)
  }
}

async function runPriceAlerts(log: (msg: string) => void): Promise<void> {
  try {
    const fired = await checkPriceAlerts(sendToUser)
    if (fired > 0) log(`Alertas de preço: ${fired} disparado(s).`)
  } catch (err) {
    console.error('Agendador: falha nos alertas de preço', err)
  }
}

export function startScheduler(log: (msg: string) => void = console.log): void {
  stopScheduler()
  timers.push(setTimeout(() => void runRecurring(log), 15_000))
  timers.push(setInterval(() => void runRecurring(log), SIX_HOURS))
  timers.push(setTimeout(() => void runDailyJobs(log), 60_000))
  timers.push(setInterval(() => void runDailyJobs(log), TEN_MINUTES))
  timers.push(setInterval(() => void runPriceAlerts(log), THIRTY_MINUTES))
  for (const t of timers) t.unref()
}

export function stopScheduler(): void {
  for (const t of timers) clearTimeout(t)
  timers = []
}
