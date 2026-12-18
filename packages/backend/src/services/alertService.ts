import { eq, and, sql } from 'drizzle-orm'
import { db } from '../db/index.js'
import { currentMonthISO, todayISO } from '../lib/dates.js'
import { budgets, categories, transactions, recurringTransactions } from '../db/schema.js'
import { listGoals } from './goalService.js'
import { escapeMarkdown } from '../lib/markdown.js'

export interface Alert {
  kind: 'budget' | 'bill' | 'goal'
  severity: 'info' | 'warning' | 'danger'
  message: string
}

const currentMonth = currentMonthISO

function nextMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

/** YYYY-MM-DD do dia `day` no mês `ym`, limitado ao último dia do mês. */
function clampedDate(ym: string, day: number): string {
  const [y, m] = ym.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${ym}-${String(Math.min(day, last)).padStart(2, '0')}`
}

function formatCurrency(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

/**
 * Calcula os alertas relevantes de um usuário no momento:
 *  - Orçamentos estourados ou próximos do limite (>= 90%)
 *  - Contas recorrentes (despesas) a vencer nos próximos 5 dias
 *  - Metas atingidas
 */
export async function getAlerts(userId: string): Promise<Alert[]> {
  const month = currentMonth()
  const alerts: Alert[] = []

  // --- Orçamentos ---
  const budgetRows = await db
    .select({ categoryId: budgets.categoryId, amount: budgets.amount, name: categories.name })
    .from(budgets)
    .innerJoin(categories, eq(budgets.categoryId, categories.id))
    .where(and(eq(budgets.userId, userId), eq(budgets.month, month)))

  if (budgetRows.length > 0) {
    const spentRows = await db
      .select({
        categoryId: transactions.categoryId,
        total: sql<string>`COALESCE(SUM(${transactions.amount}), 0)`,
      })
      .from(transactions)
      .where(sql`${transactions.referenceMonth} = ${month}
        AND ${transactions.userId} = ${userId}
        AND ${transactions.kind} = 'despesa'
        AND ${transactions.deletedAt} IS NULL`)
      .groupBy(transactions.categoryId)

    const spentByCat = new Map(spentRows.map((s) => [s.categoryId, Number(s.total)]))

    for (const b of budgetRows) {
      const spent = spentByCat.get(b.categoryId) ?? 0
      if (b.amount <= 0) continue
      const pct = (spent / b.amount) * 100
      if (spent > b.amount) {
        alerts.push({
          kind: 'budget',
          severity: 'danger',
          message: `Orçamento de "${b.name}" estourado: ${formatCurrency(spent)} de ${formatCurrency(b.amount)}.`,
        })
      } else if (pct >= 90) {
        alerts.push({
          kind: 'budget',
          severity: 'warning',
          message: `Orçamento de "${b.name}" quase no limite: ${pct.toFixed(0)}% usado.`,
        })
      }
    }
  }

  // --- Contas recorrentes a vencer (próximos 5 dias) ---
  // Considera o próximo vencimento, inclusive na virada do mês (ex: hoje 29,
  // conta dia 2) e dias que não existem no mês (dia 31 em mês de 30 dias).
  const today = todayISO()
  const todayUtc = Date.parse(`${today}T00:00:00Z`)
  const recurring = await db
    .select()
    .from(recurringTransactions)
    .where(and(eq(recurringTransactions.userId, userId), eq(recurringTransactions.active, true), eq(recurringTransactions.kind, 'despesa')))

  for (const r of recurring) {
    for (const ym of [month, nextMonth(month)]) {
      // Vigência cobre o mês?
      if (r.startMonth > ym) continue
      if (r.endMonth && r.endMonth < ym) continue
      const dueDate = clampedDate(ym, r.dayOfMonth)
      const daysUntil = Math.round((Date.parse(`${dueDate}T00:00:00Z`) - todayUtc) / 86_400_000)
      if (daysUntil < 0) continue
      if (daysUntil <= 5) {
        const when = daysUntil === 0 ? 'hoje' : daysUntil === 1 ? 'amanhã' : `em ${daysUntil} dias`
        alerts.push({
          kind: 'bill',
          severity: daysUntil <= 1 ? 'warning' : 'info',
          message: `Conta "${r.description}" (${formatCurrency(r.amount)}) vence ${when} (dia ${Number(dueDate.slice(8))}).`,
        })
      }
      break // só o próximo vencimento
    }
  }

  // --- Metas atingidas (inclusive as ligadas ao saldo de uma conta) ---
  const goalRows = await listGoals(userId)
  for (const g of goalRows) {
    if (g.archived) continue
    if (g.targetAmount > 0 && g.currentAmount >= g.targetAmount) {
      alerts.push({
        kind: 'goal',
        severity: 'info',
        message: `🎉 Meta "${g.name}" atingida! Você juntou ${formatCurrency(g.currentAmount)}.`,
      })
    }
  }

  return alerts
}

/** Formata os alertas numa mensagem de texto para o Telegram. */
export function formatAlertsMessage(alerts: Alert[]): string {
  if (alerts.length === 0) return '✅ Tudo em dia! Nenhum alerta no momento.'

  const icon = (s: Alert['severity']) => (s === 'danger' ? '🔴' : s === 'warning' ? '🟡' : 'ℹ️')
  const lines = alerts.map((a) => `${icon(a.severity)} ${escapeMarkdown(a.message)}`)
  return `🔔 *Seus alertas:*\n\n${lines.join('\n')}`
}
