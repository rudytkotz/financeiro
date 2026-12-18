/**
 * Agendador interno (custo zero): roda dentro do próprio servidor, que já fica
 * no ar o tempo todo. Não depende de cron externo.
 *
 * Tarefas:
 *  - gerar as ocorrências das contas recorrentes do mês atual e do próximo
 *    (logo após subir e depois a cada 6 horas).
 */
import { materializeUpcomingForAllUsers } from '../services/recurringService.js'

const SIX_HOURS = 6 * 60 * 60 * 1000
let timers: NodeJS.Timeout[] = []

async function runRecurring(log: (msg: string) => void): Promise<void> {
  try {
    const { users, created } = await materializeUpcomingForAllUsers()
    if (created > 0) log(`Recorrentes: ${created} lançamento(s) gerado(s) para ${users} usuário(s).`)
  } catch (err) {
    console.error('Agendador: falha ao gerar recorrentes', err)
  }
}

export function startScheduler(log: (msg: string) => void = console.log): void {
  stopScheduler()
  timers.push(setTimeout(() => void runRecurring(log), 15_000))
  timers.push(setInterval(() => void runRecurring(log), SIX_HOURS))
  for (const t of timers) t.unref()
}

export function stopScheduler(): void {
  for (const t of timers) clearTimeout(t)
  timers = []
}
